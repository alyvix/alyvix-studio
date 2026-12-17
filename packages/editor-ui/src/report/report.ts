// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { reportContent, TestcaseModel, type ReportContent } from "@alyvix/graph-model";
import type { JsonObject } from "../host/index.js";

/** The report of a run, as the editor shows and replays it. */
export interface OpenedReport {
  /** The test case that ran, as the report keeps it: it is looked at, never changed. */
  readonly model: TestcaseModel;
  readonly content: ReportContent;
  /** The report file, which the runtime reads again for a picture of a step. */
  readonly path: string;
  /** The identity of the test case that ran (`testcase_id` of the manifest of the report). */
  readonly testcaseId: string | undefined;
  /** The tab of the panels that is in front when the report opens; the step when undefined. */
  readonly panel?: "vision" | undefined;
  /** The report of the last run of the window: the host removes it at the next run. */
  readonly lastRun?: boolean;
}

/**
 * The test case and the run in the answer of the runtime to `load` of a report. Throws a
 * DocumentError when the answer does not hold a test case and a report that follow the
 * specification.
 */
export function reportOf(answer: JsonObject): Pick<OpenedReport, "model" | "content"> {
  return {
    model: TestcaseModel.load(answer["testcase"], answer["layout"]),
    content: reportContent(answer["report"]),
  };
}
