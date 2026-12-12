// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { DocumentError, documentIssues } from "./documents.js";
import type { ReportContent } from "./generated/spec-types.js";

/**
 * What a session (`load`) or a server gives for a report: the run, its spans, its flow, its
 * values and its log. Throws DocumentError, with every issue found, when it does not follow the
 * specification.
 */
export function reportContent(value: unknown): ReportContent {
  const issues = documentIssues("report", value);
  if (issues.length > 0) throw new DocumentError(issues);
  return value as ReportContent;
}
