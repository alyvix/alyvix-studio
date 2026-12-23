// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the stop of a run ended. The runtime writes it as `failed`, but nothing went wrong there.
// It says `stop_requested` only on the innermost measured node: the calls, groups and graphs
// around it, and a node without a measure, are failed without a code. They are told apart from a
// real failure by when they ended: after the stop no node of the event graph begins any more.

import type { ReportContent, ReportSpan, ReportStep } from "@alyvix/graph-model";

const STOP_CODE = "stop_requested";

/** The run ended because it was stopped; its `exit` is `failed` all the same. */
export function wasStopped(run: ReportContent["run"]): boolean {
  return run.error_code === STOP_CODE;
}

export interface Stopped {
  /** The spans that the stop ended, by their id. */
  readonly spans: ReadonlySet<number>;
  /** The lines of the flow without a span that the stop ended. */
  readonly steps: ReadonlySet<ReportStep>;
}

/** What the stop of the run ended; nothing when the run was not stopped. */
export function stoppedIn(report: ReportContent): Stopped {
  const stopped = { spans: new Set<number>(), steps: new Set<ReportStep>() };
  if (!wasStopped(report.run)) return stopped;
  const spans = new Map(report.spans.map((span) => [span.span_id, span]));
  const eventGraphOf = (span: ReportSpan | undefined): string | undefined => {
    let above = span;
    while (above !== undefined && above.kind !== "graph") {
      above = above.parent_span_id === null ? undefined : spans.get(above.parent_span_id);
    }
    return above?.ref.graph;
  };
  const graphOfStep = ({ ref, call_stack: calls }: ReportStep): string =>
    calls?.[0].graph ?? ref.graph;

  // After a failure of `main` the runtime runs `fail`: without it, the stop ended `main`.
  const graphs = report.spans.filter(({ kind }) => kind === "graph");
  const failed = graphs.filter(({ status }) => status === "failed").map(({ ref }) => ref.graph);
  const failRan = graphs.some(
    ({ ref, status }) => ref.graph === "fail" && status !== "not_executed",
  );
  const graph =
    failed.includes("main") && !failRan ? "main" : failed.findLast((id) => id !== "main");

  const starts =
    report.flow.length > 0
      ? report.flow
          .filter((step) => graphOfStep(step) === graph)
          .map((step) => step.start_offset_us)
      : report.spans
          .filter((span) => span.kind === "node" && eventGraphOf(span) === graph)
          .map((span) => span.start_offset_us ?? 0);
  const last = starts.reduce((one, other) => Math.max(one, other), 0);
  const atTheEnd = (start = 0, wall = 0): boolean => start + wall >= last;

  for (const span of report.spans) {
    const { status, error_code: code } = span;
    if (status !== "failed") continue;
    const unsaid =
      code === undefined &&
      eventGraphOf(span) === graph &&
      atTheEnd(span.start_offset_us, span.wall_us);
    if (code === STOP_CODE || unsaid || span.kind === "run") stopped.spans.add(span.span_id);
  }
  for (const step of report.flow) {
    if (step.span_id !== undefined) continue;
    const ended =
      step.status === "failed" &&
      graphOfStep(step) === graph &&
      atTheEnd(step.start_offset_us, step.wall_us);
    // Without a status the node still ran when the run was over.
    if (ended || step.status === undefined) stopped.steps.add(step);
  }
  return stopped;
}
