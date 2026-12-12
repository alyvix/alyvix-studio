// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the report says at a moment of the replay, besides the graph: the values known then, the
// lines of the log written until then, the details of a measure, and the list of the measures
// of the whole run. Times are microseconds from the start of the run, as in `Moment.run`.

import type { ReportContent, ReportLog, ReportSpan, ReportValue } from "@alyvix/graph-model";
import type { Timeline } from "./timeline.js";

/** The last value of each variable, output and text read, as it was at `run`. */
export function valuesAt(report: ReportContent, run: number): ReportValue[] {
  const last = new Map<string, ReportValue>();
  for (const value of report.values) {
    if (value.offset_us > run) continue;
    const key = `${value.kind}\u0000${value.name}`;
    const known = last.get(key);
    if (known === undefined || known.offset_us <= value.offset_us) last.set(key, value);
  }
  return [...last.values()].sort(
    (one, other) => one.kind.localeCompare(other.kind) || one.name.localeCompare(other.name),
  );
}

/**
 * The moment `run` on the clock of the machine, in microseconds from the start of the run: where
 * a video of the run shows it. The clock of the run stood still while the browser started, while
 * a screenshot was taken and while a host held the run, and each step of the flow says for how
 * long it had stood still when the step began. Undefined for a report that does not say it.
 */
export function machineTime(report: ReportContent, run: number): number | undefined {
  // The last step that had begun at `run`, on the two clocks, and the step after it.
  let began = 0;
  let machine = 0;
  let next = Infinity;
  for (const step of report.flow) {
    if (step.unmeasured_us === undefined) return undefined;
    if (step.start_offset_us > run) {
      next = step.start_offset_us + step.unmeasured_us;
      break;
    }
    began = step.start_offset_us;
    machine = began + step.unmeasured_us;
  }
  if (report.flow.length === 0) return undefined;
  // The clock of the run stands still after a step did its work (its screenshot, a held run),
  // so the two clocks go on together until the next step begins.
  return Math.min(machine + Math.max(0, run - began), next);
}

/** The lines of the log written until `run`, in the order they were written. */
export function logUntil(report: ReportContent, run: number): ReportLog[] {
  return report.log.filter((line) => line.offset_us <= run);
}

/** The detail spans of a measure (the phases that its detail level asked for). */
export function detailsOf(report: ReportContent, span: ReportSpan): ReportSpan[] {
  return report.spans.filter(
    (each) => each.kind === "detail" && each.parent_span_id === span.span_id,
  );
}

/**
 * The transactions of the run, as the classic list of a report shows them: every measure of a
 * node, a group or a function call, in the order they were made, also those not executed.
 */
export function transactionsOf(report: ReportContent): ReportSpan[] {
  return report.spans.filter(
    (span) => span.kind === "node" || span.kind === "group" || span.kind === "function_call",
  );
}

/**
 * The step of the timeline where a measure begins: the step of its node, or for a group the
 * first step at its start. -1 for a measure that was not executed or that no step shows.
 */
export function stepOfSpan(timeline: Timeline, span: ReportSpan): number {
  const start = span.start_offset_us;
  if (start === undefined) return -1;
  const own = timeline.steps.findIndex((step) => step.span?.span_id === span.span_id);
  if (own >= 0) return own;
  return timeline.steps.findIndex((step) => step.start >= start);
}
