// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The search for a node in every graph of a test case: by its name, its type, the text of its
// locators or the name of its measure.

import {
  nodeName,
  type GraphRef,
  type GraphView,
  type Node,
  type TestcaseModel,
} from "@alyvix/graph-model";
import { typeLineOf } from "../canvas/adapter.js";

/** A node that the search found. */
export interface FoundNode {
  readonly graph: GraphRef;
  readonly node: string;
  /** The name and the type, as the block of the node shows them. */
  readonly name: string;
  readonly type: string;
}

/** No list longer than this is shown: typing more words finds the rest. */
export const MAX_FOUND = 50;

/** Every text inside a value, in any depth. */
function textsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value !== "object" || value === null) return [];
  return Object.values(value).flatMap(textsOf);
}

/** What the search looks at for one node, in lower case. */
function searchedText(graph: GraphView, node: Node, name: string, type: string): string {
  const locators = Object.entries(node.inputs ?? {}).flatMap(([input, source]) => {
    const pin = graph.pin({ node: node.id, pin: input, side: "input" });
    return "value" in source && pin?.kind === "data" && pin.type === "locator"
      ? textsOf(source.value)
      : [];
  });
  return [name, type, node.type, node.measure?.name ?? "", ...locators].join("\n").toLowerCase();
}

/** The nodes of every graph whose text holds every word of `query`, graph by graph. */
export function findNodes(model: TestcaseModel, query: string): FoundNode[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) return [];
  const found: FoundNode[] = [];
  for (const graph of model.graphs) {
    for (const node of graph.nodes) {
      const name = nodeName(graph, node);
      const type = typeLineOf(graph, node);
      const text = searchedText(graph, node, name, type);
      if (!words.every((word) => text.includes(word))) continue;
      found.push({ graph: graph.ref, node: node.id, name, type });
      if (found.length === MAX_FOUND) return found;
    }
  }
  return found;
}
