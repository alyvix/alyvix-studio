// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { reportContent, TestcaseModel, type ReportContent } from "@alyvix/graph-model";
import type { JsonObject } from "../host/index.js";

/** The report of a run, as the editor shows and replays it. */
export interface OpenedReport {
  /** The test case that ran, as the report keeps it: it is looked at, never changed. */
  readonly model: TestcaseModel;
  readonly content: ReportContent;
}

/**
 * The report in the answer of the runtime to `load`. Throws a DocumentError when the answer does
 * not hold a test case and a report that follow the specification.
 */
export function reportOf(answer: JsonObject): OpenedReport {
  return {
    model: TestcaseModel.load(answer["testcase"], answer["layout"]),
    content: reportContent(answer["report"]),
  };
}
