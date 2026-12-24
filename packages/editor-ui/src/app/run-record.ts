// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What a run of the test case did, built from the events of the session protocol: the state of
// the run, its spans and log lines, and what the canvas shows on each node. The events come from
// the runtime, so each one is checked before it is used; an event of another shape is left out.
//
// A run that was stopped did not fail. The runtime ends as `failed` everything that a stop ends,
// and says `stop_requested` only on the innermost measured node: the calls, groups and graphs
// around it, and a node without a measure, end without a code, as after a failure inside them.
// So this record keeps what ended that way since the last node that began, for each event graph
// (`ended`), and shows it as stopped once it is known that the stop ended that graph.

import type { EventGraphId } from "@alyvix/graph-model";
import {
  IDE_NOT_OPENED_EVENT,
  type JsonObject,
  type JsonValue,
  type SessionEvent,
} from "../host/index.js";
import { groupNodeId } from "../canvas/adapter.js";
import type { NodeRunStatus } from "../canvas/run-status.js";

/** `status` of a span in the report schema of the specification. */
export type SpanStatus = "ok" | "warning" | "critical" | "failed" | "timed_out" | "not_executed";
export type SpanKind = "run" | "graph" | "function_call" | "group" | "node" | "detail";
/** `exit` of a run: the result of the whole run. */
export type RunExit = "ok" | "warning" | "critical" | "failed";

/**
 * - `starting`: the `run` command is sent; events may already come.
 * - `running`, `stopping`: until `run.finished`; `stopping` after the user asked to stop.
 * - `finished`: `run.finished` came. `refused`: the run did not start. `lost`: the runtime went
 *   away during the run.
 */
export type RunPhase = "starting" | "running" | "stopping" | "finished" | "refused" | "lost";

export interface RunSpan {
  readonly id: number;
  readonly kind: SpanKind;
  readonly name: string;
  /** How many spans it is inside, for the indentation of the list. */
  readonly depth: number;
  /** `main`, `fail`, `exit` or the id of a function. */
  readonly graph?: string | undefined;
  readonly node?: string | undefined;
  readonly group?: string | undefined;
  /** `stopped`: the span ended because the run was stopped, which the runtime calls `failed`. */
  readonly status: SpanStatus | "running" | "stopped";
  readonly durationMs?: number | undefined;
  readonly warningMs?: number | undefined;
  readonly criticalMs?: number | undefined;
  /** The stable code of the failure of the span: `tests_invalid`, for example. */
  readonly errorCode?: string | undefined;
  /** The sentence of the runtime when the span failed: safe to show, by the protocol. */
  readonly errorMessage?: string | undefined;
  /** The run took a picture of the page at the end of the span, for its report. */
  readonly picture?: boolean | undefined;
}

export interface RunLogLine {
  readonly level: "debug" | "info" | "warning" | "error";
  readonly source: "runtime" | "browser_console" | "user";
  readonly message: string;
}

/** What `run.finished` says. */
export interface RunEnd {
  readonly exit: RunExit;
  /** The state number of monitoring, from 0 (ok) to 3. */
  readonly state: number;
  readonly durationMs: number;
  /**
   * The run ended because the user stopped it. A node that was running when Stop came still
   * ends first; when it fails, the run failed and was not stopped.
   */
  readonly stopped: boolean;
  /** The stable code of the failure of the run: `node_invalid`, for example. */
  readonly errorCode?: string | undefined;
  readonly errorMessage?: string | undefined;
  /** The report file of the run, when one was written. */
  readonly reportPath?: string | undefined;
}

/** A node of a graph, as the session protocol names it (`nodeReference`). */
export type NodeReference = { readonly graph: string; readonly node: string };

/** `reason` of the event `paused`. */
export type PauseReason = "entry" | "breakpoint" | "pause" | "step" | "until" | "code_breakpoint";

/** Where a run waits, from the event `paused`. */
export type PausedAt = NodeReference & {
  readonly reason: PauseReason;
  /** The nodes that called the functions that lead here, outermost first. */
  readonly callStack: readonly NodeReference[];
};

/** Where the code of a debug run waits for the IDE of the user, from the event `debug.attach`. */
export interface IdeWait {
  /** The code file in the workspace folder of the test case, as a full path. */
  readonly file: string;
  readonly line: number;
  /** The port of the debug server on this machine, for the attach configuration of the IDE. */
  readonly port: number;
  /** The host could not bring the IDE to the line: the user opens the file and attaches. */
  readonly notOpened?: boolean | undefined;
}

/** What ended as `failed` without saying why, since the last node of the event graph began. */
interface Ended {
  readonly spans: readonly number[];
  readonly nodes: readonly NodeReference[];
}

export interface RunState {
  readonly phase: RunPhase;
  readonly runId?: string | undefined;
  /** The run waits at a node (event `paused`) until it goes on (`resumed`) or ends. */
  readonly paused?: PausedAt | undefined;
  /** A command that lets the waiting run go on is sent; `resumed` has not come yet. */
  readonly resuming?: boolean | undefined;
  /** The code of the run reached a marked line and no IDE is attached yet. */
  readonly attach?: IdeWait | undefined;
  readonly end?: RunEnd | undefined;
  /** Why the run did not start, as a sentence for the user. */
  readonly refusal?: string | undefined;
  /** The run did not start because the user stopped getting the browser ready: no failure. */
  readonly browserStopped?: boolean | undefined;
  /** In the order they started; a span that never ran comes when it is reported. */
  readonly spans: readonly RunSpan[];
  /** The newest lines, at most `MAX_LOG_LINES`. */
  readonly log: readonly RunLogLine[];
  /**
   * By graph, the status of each node of the canvas that the run reached. A collapsed group is
   * named by its id on the canvas (`groupNodeId`).
   */
  readonly nodes: ReadonlyMap<string, ReadonlyMap<string, NodeRunStatus>>;
  /** By event graph: what the stop ended, if it was the stop that ended the graph. */
  readonly ended: ReadonlyMap<EventGraphId, Ended>;
}

/** A browser console can write a lot; older lines are dropped from the panel. */
export const MAX_LOG_LINES = 1000;

const NO_STATUSES: ReadonlyMap<string, NodeRunStatus> = new Map();
const NOTHING_ENDED: Ended = { spans: [], nodes: [] };

export function newRun(): RunState {
  return { phase: "starting", spans: [], log: [], nodes: new Map(), ended: new Map() };
}

/** A run is going on: the test case must not change, and only Stop is offered. */
export function isActive(state: RunState | undefined): boolean {
  return state?.phase === "starting" || state?.phase === "running" || state?.phase === "stopping";
}

/**
 * The status of each node of one graph. The node where the run waits did not start yet, so it is
 * the next one; after `until` it is over and keeps its status.
 */
export function statusesOf(
  state: RunState | undefined,
  graph: string,
): ReadonlyMap<string, NodeRunStatus> {
  const statuses = state?.nodes.get(graph) ?? NO_STATUSES;
  const at = state?.paused;
  if (at === undefined || at.graph !== graph || at.reason === "until") return statuses;
  return new Map(statuses).set(at.node, at.reason === "code_breakpoint" ? "ide" : "next");
}

/** The run waits at a node and takes the commands of a run that waits. */
export function isWaiting(state: RunState | undefined): boolean {
  return (
    state?.phase === "running" &&
    state.paused !== undefined &&
    state.paused.reason !== "code_breakpoint" &&
    state.resuming !== true
  );
}

/** A command that lets the waiting run go on was sent. */
export function resumeRequested(state: RunState): RunState {
  return isWaiting(state) ? { ...state, resuming: true } : state;
}

/** The answer to `run` came with the id of the run. */
export function runStarted(state: RunState, runId: string): RunState {
  if (state.phase !== "starting" && state.phase !== "running") return state;
  return { ...state, phase: state.phase === "starting" ? "running" : state.phase, runId };
}

/** The run did not start; `reason` is the sentence of the host or the runtime, when there is one. */
export function runRefused(state: RunState, reason?: string, browserStopped = false): RunState {
  return { ...state, phase: "refused", refusal: reason, browserStopped };
}

export function stopRequested(state: RunState): RunState {
  return isActive(state) ? { ...state, phase: "stopping" } : state;
}

/** The runtime ended during the run: what was running did not end well. */
export function runtimeLost(state: RunState): RunState {
  return isActive(state) ? settled({ ...state, phase: "lost" }) : state;
}

/** The test case changed: the states of its nodes say nothing any more. */
export function withoutNodeStates(state: RunState): RunState {
  return state.nodes.size === 0 ? state : { ...state, nodes: new Map() };
}

/** The state after one event of the session. Events after the end of the run are left out. */
export function runEvent(state: RunState, event: SessionEvent): RunState {
  if (!isActive(state)) return state;
  const { params } = event;
  switch (event.method) {
    case "run.started": {
      const runId = params["run_id"];
      return typeof runId === "string" ? runStarted(state, runId) : state;
    }
    case "span.started":
    case "span.finished": {
      const span = spanOf(params, event.method === "span.finished");
      if (span === undefined) return state;
      // After a failure of `main` the runtime runs `fail`: when `exit` comes at once, it was a
      // stop that ended `main`.
      const atExit = event.method === "span.started" && isEventGraph(span) && span.graph === "exit";
      return withSpan(atExit && endedGraph(state) === "main" ? shownStopped(state) : state, span);
    }
    case "node.started":
    case "node.finished": {
      const reached = nodeOf(params, event.method === "node.finished");
      if (reached === undefined) return state;
      const { graph, node, status } = reached;
      const { spans, nodes } = endedIn(state);
      const next = withNodeStatus(state, graph, node, status);
      if (event.method === "node.started") return withEnded(next, NOTHING_ENDED);
      return params["status"] === "failed"
        ? withEnded(next, { spans, nodes: [...nodes, { graph, node }] })
        : next;
    }
    case "log": {
      const line = logLineOf(params);
      return line === undefined
        ? state
        : { ...state, log: [...state.log, line].slice(-MAX_LOG_LINES) };
    }
    case "paused": {
      const at = pausedOf(params);
      return at === undefined
        ? state
        : { ...state, paused: at, resuming: false, attach: undefined };
    }
    case "resumed":
      return { ...state, paused: undefined, resuming: false, attach: undefined };
    case "debug.attach": {
      const { file, line, port } = params;
      return typeof file === "string" && typeof line === "number" && typeof port === "number"
        ? { ...state, attach: { file, line, port } }
        : state;
    }
    case IDE_NOT_OPENED_EVENT:
      return state.attach === undefined
        ? state
        : { ...state, attach: { ...state.attach, notOpened: true } };
    case "run.finished":
      return finished(state, params);
    default:
      return state;
  }
}

const SPAN_KINDS: readonly SpanKind[] = [
  "run",
  "graph",
  "function_call",
  "group",
  "node",
  "detail",
];
const SPAN_STATUSES: readonly SpanStatus[] = [
  "ok",
  "warning",
  "critical",
  "failed",
  "timed_out",
  "not_executed",
];
const PAUSE_REASONS: readonly PauseReason[] = [
  "entry",
  "breakpoint",
  "pause",
  "step",
  "until",
  "code_breakpoint",
];
const LOG_LEVELS: readonly RunLogLine["level"][] = ["debug", "info", "warning", "error"];
const LOG_SOURCES: readonly RunLogLine["source"][] = ["runtime", "browser_console", "user"];
const EXITS: readonly RunExit[] = ["ok", "warning", "critical", "failed"];

function oneOf<Value extends string>(
  values: readonly Value[],
  value: JsonValue | undefined,
): Value | undefined {
  return values.find((known) => known === value);
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function count(value: JsonValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** The status of a span that ended. */
function spanStatusOf(params: JsonObject): RunSpan["status"] | undefined {
  const status = oneOf(SPAN_STATUSES, params["status"]);
  return status === "failed" && params["error_code"] === STOP_CODE ? "stopped" : status;
}

/** A span of a `span.started` or `span.finished` event, without its depth. */
type ReportedSpan = Omit<RunSpan, "depth"> & { readonly parent: number | null };

function spanOf(params: JsonObject, finished: boolean): ReportedSpan | undefined {
  const id = params["span_id"];
  const parent = params["parent_span_id"];
  const kind = oneOf(SPAN_KINDS, params["kind"]);
  const name = text(params["name"]);
  const ref = params["ref"];
  const status = finished ? spanStatusOf(params) : "running";
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return undefined;
  if (parent !== null && (typeof parent !== "number" || !Number.isSafeInteger(parent))) {
    return undefined;
  }
  if (kind === undefined || name === undefined || !isObject(ref) || status === undefined) {
    return undefined;
  }
  const duration = count(params["duration_us"]);
  return {
    id,
    parent,
    kind,
    name,
    graph: text(ref["graph"]),
    node: text(ref["node"]),
    group: text(ref["group"]),
    status,
    durationMs: duration === undefined ? undefined : duration / 1000,
    warningMs: count(params["warning_ms"]),
    criticalMs: count(params["critical_ms"]),
    errorCode: text(params["error_code"]),
    errorMessage: text(params["error_message"]),
    picture: isObject(params["screenshots"]) && Object.keys(params["screenshots"]).length > 0,
  };
}

/**
 * The span of the node where the run failed: the last failed span of a node, which is the
 * innermost one, since a span starts after the spans it is inside. Undefined when no node failed.
 */
export function failedStep(run: RunState): RunSpan | undefined {
  return run.spans.findLast(
    ({ node, status }) => node !== undefined && (status === "failed" || status === "timed_out"),
  );
}

/** The runtime writes it on a span that the stop of the run ended, and on the run. */
const STOP_CODE = "stop_requested";
const NODE_ENDS: readonly SpanStatus[] = ["ok", "failed", "timed_out"];

/**
 * The node of a `node.started` or `node.finished` event and its state. The runtime sends them for
 * every node that runs, also one without a span. The span of a measured node ends after its
 * `node.finished`, so the status of the span, which knows the limits, is the one that stays.
 */
function nodeOf(
  params: JsonObject,
  finished: boolean,
): { graph: string; node: string; status: NodeRunStatus } | undefined {
  const ref = params["ref"];
  if (!isObject(ref)) return undefined;
  const graph = text(ref["graph"]);
  const node = text(ref["node"]);
  const status = finished ? oneOf(NODE_ENDS, params["status"]) : "running";
  if (graph === undefined || node === undefined || status === undefined) return undefined;
  return { graph, node, status: displayStatus(status) };
}

function referenceOf(value: JsonValue | undefined): NodeReference | undefined {
  if (!isObject(value)) return undefined;
  const graph = text(value["graph"]);
  const node = text(value["node"]);
  return graph === undefined || node === undefined ? undefined : { graph, node };
}

function pausedOf(params: JsonObject): PausedAt | undefined {
  const reason = oneOf(PAUSE_REASONS, params["reason"]);
  const at = referenceOf(params);
  const stack = params["call_stack"];
  if (reason === undefined || at === undefined || !Array.isArray(stack)) return undefined;
  const callStack = stack.map(referenceOf);
  if (!callStack.every((call) => call !== undefined)) return undefined;
  return { ...at, reason, callStack };
}

function logLineOf(params: JsonObject): RunLogLine | undefined {
  const level = oneOf(LOG_LEVELS, params["level"]);
  const source = oneOf(LOG_SOURCES, params["source"]);
  const message = text(params["message"]);
  return level === undefined || source === undefined || message === undefined
    ? undefined
    : { level, source, message };
}

/** How a span is shown, on the canvas and in the panels: a timeout is a failure there. */
export function displayStatus(status: RunSpan["status"]): NodeRunStatus {
  switch (status) {
    case "timed_out":
      return "failed";
    case "not_executed":
      return "skipped";
    default:
      return status;
  }
}

/** The node of the canvas that a span belongs to, when it belongs to one. */
function canvasNodeOf(span: ReportedSpan): string | undefined {
  if (span.kind === "node" || span.kind === "function_call") return span.node;
  if (span.kind === "group" && span.group !== undefined) return groupNodeId(span.group);
  return undefined;
}

function withSpan(state: RunState, { parent, ...span }: ReportedSpan): RunState {
  const index = state.spans.findLastIndex((known) => known.id === span.id);
  const spans = [...state.spans];
  if (index < 0) {
    const above = spans.findLast((known) => known.id === parent);
    spans.push({ ...span, depth: above === undefined ? 0 : above.depth + 1 });
  } else {
    // A span that ended stays ended: a late start of it changes nothing.
    const known = spans[index];
    if (known === undefined || (known.status !== "running" && span.status === "running")) {
      return state;
    }
    spans[index] = { ...span, depth: known.depth };
  }
  const node = canvasNodeOf({ parent, ...span });
  const { graph } = span;
  const reached = node === undefined || graph === undefined ? [] : [{ graph, node }];
  let next: RunState = { ...state, spans };
  for (const at of reached) {
    next = withNodeStatus(next, at.graph, at.node, displayStatus(span.status));
  }
  if (span.status !== "failed" && span.status !== "timed_out") return next;
  // A failure that says why is a real one, and so is the end of its node.
  if (span.status === "timed_out" || span.errorCode !== undefined) {
    return withEnded(next, NOTHING_ENDED);
  }
  const { spans: ids, nodes } = endedIn(next);
  return withEnded(next, { spans: [...ids, span.id], nodes: [...nodes, ...reached] });
}

const EVENT_GRAPHS: readonly EventGraphId[] = ["main", "fail", "exit"];

function isEventGraph(span: Pick<RunSpan, "kind" | "graph">): boolean {
  return span.kind === "graph" && EVENT_GRAPHS.some((id) => id === span.graph);
}

/** The event graph that runs, or ran last. */
function eventGraphOf(state: RunState): EventGraphId {
  const last = state.spans.findLast(isEventGraph);
  return EVENT_GRAPHS.find((id) => id === last?.graph) ?? "main";
}

/**
 * The event graph that a stop of the run ended, if there was one: the last one that did not end
 * well. Not `main` when `fail` ran, because then `main` failed. Undefined when none did, or when
 * the stopped one is known already.
 */
function endedGraph(state: RunState): EventGraphId | undefined {
  const graphs = state.spans.filter(isEventGraph);
  if (graphs.some(({ status }) => status === "stopped")) return undefined;
  const last = graphs.findLast(({ status }) => status === "failed")?.graph;
  if (last === "main" && graphs.some(({ graph }) => graph === "fail")) return undefined;
  return EVENT_GRAPHS.find((id) => id === last);
}

function endedIn(state: RunState): Ended {
  return state.ended.get(eventGraphOf(state)) ?? NOTHING_ENDED;
}

function withEnded(state: RunState, ended: Ended): RunState {
  return { ...state, ended: new Map(state.ended).set(eventGraphOf(state), ended) };
}

/** Shows as stopped what the stop of the run ended. */
function shownStopped(state: RunState): RunState {
  const graph = endedGraph(state);
  if (graph === undefined) return state;
  const { spans, nodes } = state.ended.get(graph) ?? NOTHING_ENDED;
  const ids = new Set(spans);
  let shown: RunState = {
    ...state,
    spans: state.spans.map((span) => (ids.has(span.id) ? { ...span, status: "stopped" } : span)),
  };
  for (const node of nodes) shown = withNodeStatus(shown, node.graph, node.node, "stopped");
  return shown;
}

function withNodeStatus(
  state: RunState,
  graph: string,
  node: string,
  status: NodeRunStatus,
): RunState {
  const statuses = new Map(state.nodes.get(graph));
  statuses.set(node, status);
  return { ...state, nodes: new Map(state.nodes).set(graph, statuses) };
}

function finished(state: RunState, params: JsonObject): RunState {
  const runId = text(params["run_id"]);
  const exit = oneOf(EXITS, params["exit"]);
  const end = params["state"];
  const duration = count(params["duration_us"]);
  if (runId === undefined || exit === undefined || duration === undefined) return state;
  if (typeof end !== "number" || !Number.isInteger(end) || end < 0 || end > 3) return state;
  // Another run of this session: not the one this record follows.
  if (state.runId !== undefined && state.runId !== runId) return state;
  const stopped = params["error_code"] === STOP_CODE;
  return settled({
    ...(stopped ? shownStopped(state) : state),
    phase: "finished",
    runId,
    end: {
      exit,
      state: end,
      durationMs: duration / 1000,
      stopped,
      errorCode: text(params["error_code"]),
      errorMessage: text(params["error_message"]),
      reportPath: text(params["report_path"]),
    },
  });
}

/**
 * After the end of a run nothing is running or waiting any more: the stop ended what still was
 * running, or it did not end well.
 */
function settled(state: RunState): RunState {
  const stopped = state.end?.stopped === true;
  const left = stopped ? "stopped" : "failed";
  const nodes = new Map<string, ReadonlyMap<string, NodeRunStatus>>();
  for (const [graph, statuses] of state.nodes) {
    const ended = new Map<string, NodeRunStatus>();
    for (const [node, status] of statuses) ended.set(node, status === "running" ? left : status);
    nodes.set(graph, ended);
  }
  return {
    ...state,
    paused: undefined,
    resuming: false,
    attach: undefined,
    spans: state.spans.map((span) =>
      span.status === "running" || (stopped && span.kind === "run")
        ? { ...span, status: left }
        : span,
    ),
    nodes,
  };
}
