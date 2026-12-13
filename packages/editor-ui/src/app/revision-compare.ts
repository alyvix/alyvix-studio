// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What differs between the newer revision of a server and the test case of the user, node by
// node in each graph: what saving the user's version on top would change in the newer revision.

import type { GraphView, TestcaseModel } from "@alyvix/graph-model";
import type { NodeDifference } from "../canvas/view.js";
import { viewportKey } from "./testcase-file.js";

/** The marks of the nodes of one graph, by node id, on each side of the compare. */
export interface GraphDifferences {
  /** The nodes of the newer revision that the user's version takes away or changes. */
  readonly theirs: ReadonlyMap<string, NodeDifference>;
  /** The nodes that the user's version adds or changes. */
  readonly yours: ReadonlyMap<string, NodeDifference>;
}

/** A JSON value as text with its keys in order, so that the order of the keys does not count. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const fields = Object.entries(value)
      .filter(([, field]) => field !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, field]) => `${JSON.stringify(key)}:${canonical(field)}`);
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** A node with the edges that touch it: a node whose connections changed is changed too. */
function signatures(graph: GraphView | undefined): Map<string, string> {
  const found = new Map<string, string>();
  for (const node of graph?.nodes ?? []) {
    const edges = graph?.edgesOfNode(node.id).map(canonical).sort() ?? [];
    found.set(node.id, canonical([node, edges]));
  }
  return found;
}

/** The differences of every graph that either side has, by `viewportKey` of the graph. */
export function differencesOf(
  theirs: TestcaseModel,
  yours: TestcaseModel,
): Map<string, GraphDifferences> {
  const refs = new Map(
    [...theirs.graphs, ...yours.graphs].map(({ ref }) => [viewportKey(ref), ref]),
  );
  const all = new Map<string, GraphDifferences>();
  for (const [key, ref] of refs) {
    const before = signatures(theirs.graph(ref));
    const after = signatures(yours.graph(ref));
    const marksOfTheirs = new Map<string, NodeDifference>();
    const marksOfYours = new Map<string, NodeDifference>();
    for (const [id, signature] of before) {
      const other = after.get(id);
      if (other === undefined) marksOfTheirs.set(id, "removed");
      else if (other !== signature) {
        marksOfTheirs.set(id, "changed");
        marksOfYours.set(id, "changed");
      }
    }
    for (const id of after.keys()) if (!before.has(id)) marksOfYours.set(id, "added");
    all.set(key, { theirs: marksOfTheirs, yours: marksOfYours });
  }
  return all;
}
