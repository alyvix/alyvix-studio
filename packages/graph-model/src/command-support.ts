// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the commands share: the refusal, the check of a changed part, lookups that refuse, and
// the model with one graph changed.

import type { CommandOptions, CommandRefusal } from "./commands.js";
import { partIssues, type DocumentPart } from "./documents.js";
import type { BuiltinNodeType } from "./generated/spec-data.js";
import type {
  Edge,
  Graph,
  GraphLayout,
  Group,
  Node,
  Parameter,
  Settings,
  TestcaseFunction,
  Variable,
} from "./generated/spec-types.js";
import type { GraphRef, GraphView, TestcaseModel } from "./model.js";
import type { DefinitionScreenshot } from "./screenshots.js";

export type GraphContent = Graph | TestcaseFunction;

export const GRAPH_START: BuiltinNodeType = "flow.start";
export const FUNCTION_ENTRY: BuiltinNodeType = "flow.function_entry";
export const FUNCTION_RETURN: BuiltinNodeType = "flow.return";
export const CALL_FUNCTION: BuiltinNodeType = "flow.call_function";

/**
 * True for the node a graph begins at: the Start of an event graph, the entry of a function. A
 * graph has it from the beginning and exactly once, so it is never added, copied or taken away.
 */
export function isGraphEntry(type: string): boolean {
  return type === GRAPH_START || type === FUNCTION_ENTRY;
}

/** Whether a node of this type can be put into a graph. A Return node belongs in a function. */
export function canBeAdded(type: string, graph: GraphRef): boolean {
  return !isGraphEntry(type) && (type !== FUNCTION_RETURN || graph.kind === "function");
}

/** What a command changes in its graph. A part that is missing stays as it is. */
export interface GraphChange {
  readonly content?: GraphContent;
  readonly layout?: GraphLayout;
  readonly created?: readonly string[];
  /** The code that came along with a copied code node, by the id of the new node. */
  readonly code?: Readonly<Record<string, string>>;
  /** A node whose pins may have changed: edges to pins it has no more are taken away. */
  readonly repinned?: string;
}

export class Refused extends Error {
  constructor(
    readonly reason: CommandRefusal,
    message: string,
  ) {
    super(message);
  }
}

/** The model with the change of one graph. */
export function withGraph(
  model: TestcaseModel,
  graph: GraphView,
  change: GraphChange,
): TestcaseModel {
  const { ref } = graph;
  let { testcase, layout } = model;
  if (change.content !== undefined) {
    testcase =
      ref.kind === "event"
        ? { ...testcase, graphs: { ...testcase.graphs, [ref.id]: change.content } }
        : {
            ...testcase,
            functions: { ...testcase.functions, [ref.id]: change.content as TestcaseFunction },
          };
  }
  if (change.layout !== undefined) {
    layout =
      ref.kind === "event"
        ? { ...layout, graphs: { ...layout.graphs, [ref.id]: change.layout } }
        : { ...layout, functions: { ...layout.functions, [ref.id]: change.layout } };
  }
  return model.changed(testcase, layout);
}

/** Each part of a document that a command checks, with its type. */
export interface Parts {
  node: Node;
  node_place: GraphLayout["nodes"][string];
  edge: Edge;
  group: Group;
  group_place: NonNullable<GraphLayout["groups"]>[string];
  function: TestcaseFunction;
  variable: Variable;
  parameter: Parameter;
  identifier: string;
  settings: Settings;
  screenshot: DefinitionScreenshot;
}

/** The value as the part of a document it must be; the schema of the part decides. */
export function checked<Part extends DocumentPart>(part: Part, value: unknown): Parts[Part] {
  const issue = partIssues(part, value)[0];
  if (issue !== undefined) {
    throw new Refused(
      "invalid_document",
      `The change would make the test case invalid (${issue.path}: ${issue.message}).`,
    );
  }
  return value as Parts[Part];
}

export function existingNode(graph: GraphView, id: string): Node {
  const node = graph.node(id);
  if (node === undefined) throw new Refused("unknown_node", `This graph has no node ${id}.`);
  return node;
}

export function existingFunction(model: TestcaseModel, id: string): TestcaseFunction {
  const definition = model.function(id);
  if (definition === undefined) {
    throw new Refused("unknown_function", `The test case has no function ${id}.`);
  }
  return definition;
}

/** The id of a new function: the given one when it is a free identifier, or else the first free one. */
export function newFunctionId(model: TestcaseModel, given: string | undefined): string {
  const taken = (id: string): boolean => model.function(id) !== undefined;
  const id = checked(
    "identifier",
    given ?? freeId("fn", Object.keys(model.testcase.functions).length, taken),
  );
  if (taken(id)) {
    throw new Refused("id_in_use", `The test case already has a function with the id ${id}.`);
  }
  return id;
}

/** The first id that is not taken, counting on from the number of things that exist. */
export function freeId(prefix: string, count: number, taken: (id: string) => boolean): string {
  for (let number = count + 1; ; number++) {
    if (!taken(`${prefix}${number}`)) return `${prefix}${number}`;
  }
}

/**
 * The id of a new node of a type: the first one that is free in its graph. The file of a code
 * node is named after the id of the node alone (`code/n7.py`), so a code node gets an id that
 * no node of the whole test case has, and that no code file the editor still keeps has: two
 * code nodes never share a file, and a new one never starts with the code of a deleted one.
 */
export function freeNodeId(
  model: TestcaseModel,
  graph: GraphView,
  type: string,
  options: CommandOptions,
  taken: (id: string) => boolean = () => false,
): string {
  const free =
    model.catalog.category(type) === "code"
      ? (id: string): boolean =>
          options.codeOf?.(id) === undefined &&
          model.graphs.every((one) => one.node(id) === undefined)
      : (id: string): boolean => graph.node(id) === undefined;
  return freeId("n", graph.nodes.length, (id) => taken(id) || !free(id));
}

/** The groups without the ones that have nothing in them, and so on for the groups around. */
export function withoutEmpty(groups: readonly Group[]): Group[] {
  const kept = groups.filter(
    (group) => group.nodes.length > 0 || groups.some((other) => other.parent === group.id),
  );
  return kept.length === groups.length ? kept : withoutEmpty(kept);
}

export function without<Value>(
  record: Readonly<Record<string, Value>>,
  leftOut: (key: string) => boolean,
): Record<string, Value> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !leftOut(key)));
}
