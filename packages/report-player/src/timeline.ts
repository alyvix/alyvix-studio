// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The replay of a run as data: the nodes that the flow reached, in order (the steps), the map
// between the time of the run and the time of the replay, and what each node shows at a moment.
// Nothing here knows a canvas or a clock: a view asks "what is there at this position".

import type { ReportContent, ReportSpan } from "@alyvix/graph-model";
import { stoppedIn, wasStopped } from "./stop.js";

/**
 * What a node shows at a moment of the replay. `skipped`: the flow stopped before it. `stopped`:
 * it ended because the run was stopped.
 */
export type ReplayStatus =
  "running" | "ok" | "warning" | "critical" | "failed" | "stopped" | "skipped";
/** How a step ended. */
export type StepStatus = Exclude<ReplayStatus, "running" | "skipped">;

export interface NodeRef {
  readonly graph: string;
  readonly node: string;
}

/** One node that the flow of the run reached. Times are microseconds from the start of the run. */
export interface ReplayStep extends NodeRef {
  /** The nodes that called the functions that lead here, outermost first. */
  readonly callStack: readonly NodeRef[];
  readonly start: number;
  /** After the nodes that the node runs itself: the body of a loop, a called function. */
  readonly end: number;
  readonly status: StepStatus;
  /** The span of the node, when it is measured. */
  readonly span?: ReportSpan | undefined;
  /** Why the node failed, as a sentence that is safe to show. */
  readonly message?: string | undefined;
  /**
   * Until when the report tells one by one what the node did inside itself: the calls of its
   * code, its watched requests. That time is no wait, and a video shows it.
   */
  readonly busyUntil?: number | undefined;
}

export interface ReplayOptions {
  /**
   * The replay does not wait as the run did: of a long step, the time in which the report tells
   * nothing is played in `MAX_DWELL_MS`.
   */
  readonly skipWaits: boolean;
  /** The nodes inside the called functions are steps too; without it a call is one step. */
  readonly follow: boolean;
}

/** How long the marker travels along the edge into a node, in milliseconds of the replay. */
export const TRAVEL_MS = 300;
/** The shortest time a step is shown: a node that took microseconds must still be seen. */
export const MIN_DWELL_MS = 200;
/** The longest time of a step when the waits are skipped. */
export const MAX_DWELL_MS = 1500;
/**
 * For how long, at least, a step shows how it ended before the next one begins. A step often
 * ends a moment before the next begins, which nobody would see.
 */
export const SHOWN_END_MS = 100;

/** A position of the replay. */
export interface Moment {
  /** Milliseconds from the start of the replay. */
  readonly play: number;
  /** Microseconds from the start of the run. */
  readonly run: number;
  /** The last step that began, by its index in `Timeline.steps`; -1 before the first. */
  readonly step: number;
  /** The marker is on its way into the step `step + 1`, this far (from 0 to 1). */
  readonly travel?: number | undefined;
  /** The current step has been shown long enough to take its last status. */
  readonly settled: boolean;
}

function statusOf(status: string | undefined): StepStatus {
  if (status === "ok" || status === "warning" || status === "critical") return status;
  return "failed";
}

/** The call nodes above a span, outermost first: the call stack of a report without its flow. */
function callsAbove(span: ReportSpan, spans: ReadonlyMap<number, ReportSpan>): NodeRef[] {
  const calls: NodeRef[] = [];
  let parent = span.parent_span_id === null ? undefined : spans.get(span.parent_span_id);
  while (parent !== undefined) {
    const { graph, node } = parent.ref;
    if (parent.kind === "function_call" && graph !== undefined && node !== undefined) {
      calls.unshift({ graph, node });
    }
    parent = parent.parent_span_id === null ? undefined : spans.get(parent.parent_span_id);
  }
  return calls;
}

/** Until when each node has detail spans under it, by the id of the span of the node. */
function busyUntil(spans: ReadonlyMap<number, ReportSpan>): Map<number, number> {
  const until = new Map<number, number>();
  for (const span of spans.values()) {
    if (span.kind !== "detail" || span.start_offset_us === undefined) continue;
    let owner = span.parent_span_id === null ? undefined : spans.get(span.parent_span_id);
    // A detail can be inside another one, as a call inside a test of a test file.
    while (owner?.kind === "detail") {
      owner = owner.parent_span_id === null ? undefined : spans.get(owner.parent_span_id);
    }
    if (owner === undefined) continue;
    const end = span.start_offset_us + (span.wall_us ?? 0);
    until.set(owner.span_id, Math.max(until.get(owner.span_id) ?? 0, end));
  }
  return until;
}

/**
 * The failed step that the failure of the run comes from, by its index: the first one that
 * failed, and inside it (a call, a loop) the step that failed there. -1 when no step failed.
 */
export function originOf(steps: readonly ReplayStep[]): number {
  let origin = steps.findIndex((step) => step.status === "failed");
  if (origin < 0) return -1;
  for (let next = origin + 1; next < steps.length; next += 1) {
    const [outer, inner] = [steps[origin], steps[next]];
    if (outer === undefined || inner === undefined || inner.start >= outer.end) break;
    if (inner.status === "failed") origin = next;
  }
  return origin;
}

/**
 * The steps of a run, in the order they began. A report with its flow gives every node the flow
 * reached; one without it (written before the flow was kept) gives only the measured nodes.
 */
export function stepsOf(report: ReportContent): ReplayStep[] {
  const spans = new Map(report.spans.map((span) => [span.span_id, span]));
  const duration = report.run.duration_us;
  const busy = busyUntil(spans);
  const stopped = stoppedIn(report);
  let steps: ReplayStep[];
  if (report.flow.length > 0) {
    steps = report.flow.map((line) => {
      const span = line.span_id === undefined ? undefined : spans.get(line.span_id);
      return {
        ...line.ref,
        callStack: line.call_stack ?? [],
        start: line.start_offset_us,
        // A step without its end: the run was over before the node was.
        end: line.start_offset_us + (line.wall_us ?? Math.max(0, duration - line.start_offset_us)),
        status:
          (span !== undefined && stopped.spans.has(span.span_id)) || stopped.steps.has(line)
            ? "stopped"
            : statusOf(span?.status ?? line.status),
        span,
        message: span?.error_message,
        busyUntil: span === undefined ? undefined : busy.get(span.span_id),
      };
    });
  } else {
    steps = report.spans
      .flatMap((span): ReplayStep[] => {
        const { graph, node } = span.ref;
        const ran = span.kind === "node" || span.kind === "function_call";
        if (!ran || graph === undefined || node === undefined) return [];
        if (span.start_offset_us === undefined) return [];
        return [
          {
            graph,
            node,
            callStack: callsAbove(span, spans),
            start: span.start_offset_us,
            end: span.start_offset_us + (span.wall_us ?? 0),
            status: stopped.spans.has(span.span_id) ? "stopped" : statusOf(span.status),
            span,
            message: span.error_message,
            busyUntil: busy.get(span.span_id),
          },
        ];
      })
      .sort((one, other) => one.start - other.start);
  }
  if (wasStopped(report.run)) return steps;
  // The sentence of the run belongs to the node the failure comes from, when it has none.
  const origin = originOf(steps);
  const failed = steps[origin];
  if (failed !== undefined && failed.message === undefined && report.run.exit === "failed") {
    steps[origin] = { ...failed, message: report.run.error_message };
  }
  return steps;
}

interface Segment {
  /** The step the segment belongs to; -1 for the time before the first step. */
  readonly step: number;
  readonly travel: boolean;
  /** Where the segment begins and how long it is, in milliseconds of the replay. */
  readonly play: number;
  readonly length: number;
  /** The same in microseconds of the run; a travel takes no time of the run. */
  readonly run: number;
  readonly span: number;
  /** The first microseconds of `span` that are played as long as they took. */
  readonly busy: number;
}

/** The time of the run, from the start of a segment, after `played` milliseconds of its replay. */
function runIn(segment: Segment, played: number): number {
  const real = segment.busy / 1000;
  if (played <= real) return played * 1000;
  const rest = segment.length - real;
  const part = rest > 0 ? Math.min((played - real) / rest, 1) : 1;
  return segment.busy + part * (segment.span - segment.busy);
}

/** How far into the replay of a segment a time of the run is, counted from its start. */
function playedIn(segment: Segment, run: number): number {
  const real = segment.busy / 1000;
  if (run <= segment.busy) return run / 1000;
  const rest = segment.span - segment.busy;
  return real + Math.min((run - segment.busy) / rest, 1) * (segment.length - real);
}

/** The index of the last item that is not after `value`; -1 when all are. */
function lastNotAfter<T>(items: readonly T[], value: number, of: (item: T) => number): number {
  let [low, high] = [0, items.length - 1];
  while (low <= high) {
    const middle = (low + high) >> 1;
    const item = items[middle];
    if (item !== undefined && of(item) <= value) low = middle + 1;
    else high = middle - 1;
  }
  return high;
}

/**
 * The replay of the steps of a run. Each step is a travel of the marker into its node, then the
 * time until the next step begins; the time of the run is played as it was, but never shorter
 * than `MIN_DWELL_MS` for a step. When the waits are skipped, the time of a step after the last
 * thing that the report tells of it (`busyUntil`) is never longer than `MAX_DWELL_MS`.
 */
export class Timeline {
  /** The steps that are played: all, or without the nodes inside the functions. */
  readonly steps: readonly ReplayStep[];
  /** The whole replay, in milliseconds. */
  readonly length: number;
  /** Where the part of each step begins and ends on the replay, its travel included. */
  readonly blocks: readonly { readonly from: number; readonly to: number }[];
  private readonly segments: readonly Segment[];
  private readonly dwells: readonly Segment[];
  /** The time of the run from which each step shows how it ended. */
  private readonly shown: readonly number[];
  /** When something changes that no step start tells: a step shows its end. Sorted. */
  private readonly ends: readonly number[];

  constructor(
    all: readonly ReplayStep[],
    /** The duration of the run, in microseconds. */
    readonly duration: number,
    options: ReplayOptions,
  ) {
    this.steps = options.follow ? all : all.filter((step) => step.callStack.length === 0);
    const longest = options.skipWaits ? MAX_DWELL_MS : Infinity;
    const segments: Segment[] = [];
    let play = 0;
    const add = (step: number, travel: boolean, run: number, span: number, known = 0): void => {
      const busy = Math.min(Math.max(known, 0), span);
      const dwell = Math.max(busy / 1000 + Math.min((span - busy) / 1000, longest), MIN_DWELL_MS);
      const length = travel ? TRAVEL_MS : dwell;
      segments.push({ step, travel, play, length, run, span, busy });
      play += length;
    };
    const first = this.steps[0]?.start ?? duration;
    // Before the first node: what the run prepares. Left out when it took no time.
    if (first > 0) add(-1, false, 0, first);
    this.steps.forEach((step, index) => {
      const next = this.steps[index + 1]?.start ?? Math.max(duration, step.end);
      add(index, true, step.start, 0);
      const known = (step.busyUntil ?? step.start) - step.start;
      add(index, false, step.start, Math.max(0, next - step.start), known);
    });
    this.segments = segments;
    this.dwells = segments.filter((segment) => !segment.travel);
    this.blocks = this.dwells
      .filter((segment) => segment.step >= 0)
      .map((segment) => ({ from: segment.play - TRAVEL_MS, to: segment.play + segment.length }));
    this.length = play;
    const own = this.dwells.filter((segment) => segment.step >= 0);
    this.shown = this.steps.map((step, index) => {
      const part = own[index];
      // A step that goes on after its own part, such as a call, ends when the run says.
      if (part === undefined || step.end > part.run + part.span) return step.end;
      return Math.min(step.end, part.run + runIn(part, part.length - SHOWN_END_MS));
    });
    this.ends = [...this.shown].sort((one, other) => one - other);
  }

  /** The moment at a position of the replay; a position outside it is brought to its border. */
  at(play: number): Moment {
    const position = Math.min(Math.max(play, 0), this.length);
    const segment = this.segments[lastNotAfter(this.segments, position, (one) => one.play)];
    if (segment === undefined) return { play: 0, run: 0, step: -1, settled: true };
    const part = segment.length > 0 ? Math.min((position - segment.play) / segment.length, 1) : 1;
    if (segment.travel) {
      return {
        play: position,
        run: segment.run,
        step: segment.step - 1,
        travel: part,
        settled: true,
      };
    }
    return {
      play: position,
      run: segment.run + runIn(segment, part * segment.length),
      step: segment.step,
      settled: part >= 0.5 || position >= this.length,
    };
  }

  /** The position of the replay where the run was at a time of its own. */
  playOf(run: number): number {
    const segment = this.dwells[lastNotAfter(this.dwells, run, (one) => one.run)];
    if (segment === undefined) return 0;
    return segment.play + playedIn(segment, run - segment.run);
  }

  /** A position where a step that ended in its own part shows how it ended. */
  playOfEnd(index: number): number {
    return (this.blocks[index]?.to ?? SHOWN_END_MS / 2) - SHOWN_END_MS / 2;
  }

  /** The position where a step has just begun: the marker arrived at its node. */
  playOfStep(index: number): number {
    return (this.blocks[index]?.from ?? -TRAVEL_MS) + TRAVEL_MS;
  }

  /**
   * A text that changes only when the picture of the graph does: a view draws the statuses again
   * when it differs, not at every frame.
   */
  stamp(moment: Moment): string {
    const ended = lastNotAfter(this.ends, moment.run, (end) => end);
    const last = moment.play >= this.length;
    return `${moment.step}:${ended}:${moment.settled}:${moment.travel === undefined}:${last}`;
  }

  /** What every node that the replay reached shows at a moment, by graph and node. */
  statuses(moment: Moment): Map<string, Map<string, ReplayStatus>> {
    const all = new Map<string, Map<string, ReplayStatus>>();
    const set = (graph: string, node: string, status: ReplayStatus): void => {
      let nodes = all.get(graph);
      if (nodes === undefined) all.set(graph, (nodes = new Map()));
      nodes.set(node, status);
    };
    for (let index = 0; index <= moment.step; index += 1) {
      const step = this.steps[index];
      if (step === undefined) break;
      const end = this.shown[index] ?? step.end;
      const over = moment.run >= end && (index < moment.step || moment.settled);
      set(step.graph, step.node, over ? step.status : "running");
    }
    return all;
  }
}

type Statuses = Map<string, Map<string, ReplayStatus>>;

/**
 * What the report says and no step tells, by graph: the nodes that were not executed, and the
 * status of each measured group. A view shows them at the end of the replay.
 */
export function restOf(report: ReportContent): { nodes: Statuses; groups: Statuses } {
  const rest = { nodes: new Map() as Statuses, groups: new Map() as Statuses };
  const stopped = stoppedIn(report);
  for (const span of report.spans) {
    const { graph, node, group, detail } = span.ref;
    const skipped = span.status === "not_executed";
    const name = span.kind === "group" ? group : skipped ? node : undefined;
    if (graph === undefined || name === undefined || detail !== undefined) continue;
    const all = span.kind === "group" ? rest.groups : rest.nodes;
    let named = all.get(graph);
    if (named === undefined) all.set(graph, (named = new Map()));
    if (stopped.spans.has(span.span_id)) named.set(name, "stopped");
    else named.set(name, skipped ? "skipped" : statusOf(span.status));
  }
  return rest;
}
