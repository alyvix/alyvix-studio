// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

export { builtinCatalog, NodeCatalog } from "./catalog.js";
export { checkConnection } from "./compatibility.js";
export type { ConnectionCheck, ConnectionRefusal } from "./compatibility.js";
export type { TypeFit } from "./data-types.js";
export { DocumentError } from "./documents.js";
export type { DocumentIssue, DocumentName } from "./documents.js";
export type { BuiltinNodeType } from "./generated/spec-data.js";
export type {
  DataPin,
  Edge,
  Graph,
  GraphLayout,
  Group,
  InputSource,
  Layout,
  Node,
  NodeDescriptor,
  PinDefinition,
  Testcase,
  TestcaseFunction,
} from "./generated/spec-types.js";
export { GraphView, TestcaseModel } from "./model.js";
export type { EventGraphId, GraphRef, NodePin, NodePins, PinAddress, PinSide } from "./model.js";
