// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What a host of a runtime session without a window shares with the editor: the agreement on the
// protocol, the documents of a test case, a run followed from its events, the nodes of a
// recording and the pins of code nodes. None of it keeps state or imports the user interface.

export { agreeOnProtocol } from "../app/runtime.js";
export {
  asJson,
  loadFile,
  problemsOf,
  savedScreenshots,
  sentScreenshot,
  withStarterCode,
} from "../app/testcase-documents.js";
export type { Opened } from "../app/testcase-documents.js";
export {
  isActive,
  newRun,
  runEvent,
  runRefused,
  runStarted,
  runtimeLost,
} from "../app/run-record.js";
export type { RunSpan, RunState } from "../app/run-record.js";
export { runResult } from "../app/run-result.js";
export { anchorOf, browserSettings, recordedAction, restMoved } from "../app/record-nodes.js";
export type { RecordingPlace } from "../app/record-nodes.js";
export { changedPins, codePinsOf, updatePins } from "../app/code-pins.js";
