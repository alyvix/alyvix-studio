// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { RunSpan, RunState } from "./run-record.js";

/** The spans of the steps of a test case; the spans of the run and of its graphs are not measures. */
const MEASURED_KINDS: ReadonlySet<RunSpan["kind"]> = new Set([
  "node",
  "group",
  "function_call",
  "detail",
]);

/**
 * What `get_run_result` answers: the state of the run and, once it is over, how it ended. Every
 * text comes from the events of the runtime, which mask the values of secrets.
 */
export function runResult(state: RunState): Readonly<Record<string, unknown>> {
  const failedNodes = [...state.nodes].flatMap(([graph, statuses]) =>
    [...statuses].flatMap(([node, status]) => (status === "failed" ? [{ graph, node }] : [])),
  );
  const measures = state.spans
    .filter((span) => MEASURED_KINDS.has(span.kind))
    .map((span) => ({
      name: span.name,
      kind: span.kind,
      graph: span.graph,
      node: span.node,
      group: span.group,
      status: span.status,
      duration_ms: span.durationMs,
      warning_ms: span.warningMs,
      critical_ms: span.criticalMs,
      message: span.errorMessage,
    }));
  const { end } = state;
  return {
    state: state.phase,
    run_id: state.runId,
    ...(end === undefined
      ? {}
      : {
          // The runtime ends a stopped run as failed.
          exit: end.stopped ? "stopped" : end.exit,
          stopped: end.stopped,
          duration_ms: end.durationMs,
          message: end.errorMessage,
        }),
    ...(state.phase === "refused"
      ? {
          message:
            state.browserStopped === true
              ? "The user stopped getting the browser ready, so the run did not start."
              : state.refusal,
        }
      : {}),
    ...(state.phase === "lost" ? { message: "The Alyvix runtime ended during the run." } : {}),
    failed_nodes: failedNodes,
    measures,
  };
}
