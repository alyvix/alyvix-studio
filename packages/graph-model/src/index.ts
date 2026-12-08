// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

export { builtinCatalog, NodeCatalog } from "./catalog.js";
export { applyCommand } from "./commands.js";
export type {
  Command,
  CommandOptions,
  CommandOutcome,
  CommandRefusal,
  FunctionChanges,
  GroupChanges,
  NodeChanges,
  PinRef,
  Position,
} from "./commands.js";
export { checkConnection } from "./compatibility.js";
export type { ConnectionCheck, ConnectionOptions, ConnectionRefusal } from "./compatibility.js";
export { parseDataType } from "./data-types.js";
export type { DataType, TypeFit } from "./data-types.js";
export { DocumentError } from "./documents.js";
export { collapsedGroups } from "./groups.js";
export type { CollapsedGroup, GroupPin } from "./groups.js";
export { TestcaseEditor } from "./editor.js";
export type { EditResult } from "./editor.js";
export type { DocumentIssue, DocumentName } from "./documents.js";
export type { BuiltinNodeType } from "./generated/spec-data.js";
export type {
  Category,
  DataPin,
  Edge,
  Graph,
  GraphLayout,
  Group,
  InputSource,
  Layout,
  Node,
  NodeDescriptor,
  NodeDescriptorFile,
  Orientation,
  PinDefinition,
  Testcase,
  TestcaseFunction,
} from "./generated/spec-types.js";
export { GraphView, TestcaseModel } from "./model.js";
export type { EventGraphId, GraphRef, NodePin, NodePins, PinAddress, PinSide } from "./model.js";
