// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

export { builtinCatalog, NodeCatalog } from "./catalog.js";
export { copyNodes, pasteCommands } from "./clipboard.js";
export { CALL_FUNCTION, canBeAdded, freeId, isGraphEntry } from "./command-support.js";
export { applyCommand } from "./commands.js";
export type {
  Command,
  CommandOptions,
  CommandOutcome,
  CommandRefusal,
  FunctionChanges,
  GroupChanges,
  NodeChanges,
  ParameterChanges,
  PinRef,
  Placement,
  Position,
  SettingChanges,
  SettingsChanges,
  VariableChanges,
} from "./commands.js";
export { checkConnection } from "./compatibility.js";
export type { ConnectionCheck, ConnectionOptions, ConnectionRefusal } from "./compatibility.js";
export { parameterReadType, parseDataType, typeFits } from "./data-types.js";
export type { DataType, TypeFit } from "./data-types.js";
export { DocumentError } from "./documents.js";
export { closedGroups, collapsedGroups, isCollapsed, isHidden, openGroups } from "./groups.js";
export type { ClosedGroup, CollapsedGroup, GroupPin } from "./groups.js";
export { TestcaseEditor } from "./editor.js";
export type { EditResult } from "./editor.js";
export type { DocumentIssue, DocumentName } from "./documents.js";
export type { BuiltinNodeType } from "./generated/spec-data.js";
export { scalarTypes } from "./generated/spec-data.js";
export type {
  Category,
  DataPin,
  Edge,
  Graph,
  GraphLayout,
  Group,
  InputSource,
  Layout,
  MeasureSettings,
  Node,
  NodeDescriptor,
  NodeDescriptorFile,
  Orientation,
  Parameter,
  PinDefinition,
  Rect,
  ReportContent,
  ReportLog,
  ReportRun,
  ReportSpan,
  ReportStep,
  ReportValue,
  Settings,
  Testcase,
  TestcaseFunction,
  Variable,
} from "./generated/spec-types.js";
export { GraphView, TestcaseModel } from "./model.js";
export { reportContent } from "./report.js";
export type { EventGraphId, GraphRef, NodePin, NodePins, PinAddress, PinSide } from "./model.js";
export { newScreenshotId, screenshotsOf, screenshotUsers } from "./screenshots.js";
export type { DefinitionScreenshot } from "./screenshots.js";
export { callableFunctions, calledFunction, nodeName } from "./names.js";
export { literalProblem } from "./values.js";
export type { LiteralProblem } from "./values.js";
