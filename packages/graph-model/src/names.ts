// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The name of a node, as every part of the product says it to a person. The runtime names the
// spans of a run by the same rule.

import { CALL_FUNCTION, FUNCTION_ENTRY, GRAPH_START } from "./command-support.js";
import type { BuiltinNodeType } from "./generated/spec-data.js";
import type { Node } from "./generated/spec-types.js";
import type { GraphView } from "./model.js";

/** A graph has one of these, or they are not steps: they need no number to be told apart. */
const WITHOUT_SUFFIX: ReadonlySet<string> = new Set<BuiltinNodeType>([
  GRAPH_START,
  FUNCTION_ENTRY,
  "flow.comment",
  "flow.reroute",
  "flow.reroute_exec",
]);

/** The id of the function that a node calls, when it is a node that calls one. */
export function calledFunction(node: Node): string | undefined {
  const called = node.type === CALL_FUNCTION ? node.config?.["function"] : undefined;
  return typeof called === "string" ? called : undefined;
}

/**
 * The name of a node: its own title, or a name made of what it is and of its id, so that two
 * nodes of one type have two names: node `n7` is "Click 7", node `submit` is "Click submit".
 */
export function nodeName(graph: GraphView, node: Node): string {
  if (node.title !== undefined && node.title !== "") return node.title;
  const base =
    graph.function(calledFunction(node) ?? "")?.name ??
    graph.catalog.get(node.type)?.title ??
    node.type;
  if (WITHOUT_SUFFIX.has(node.type)) return base;
  return `${base} ${/^n(\d+)$/.exec(node.id)?.[1] ?? node.id}`;
}
