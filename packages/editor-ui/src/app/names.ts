// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Where something of a test case is, in the words that the user sees on the screen: a graph has
// the name of its tab, and a node the name of its block on the canvas.

import type { TFunction } from "i18next";
import {
  nodeName,
  type GraphRef,
  type GraphView,
  type Group,
  type TestcaseModel,
} from "@alyvix/graph-model";
import type { RunSpan } from "./run-record.js";
import { graphOfProblem } from "./testcase-file.js";

export function graphName(model: TestcaseModel, ref: GraphRef, t: TFunction): string {
  return ref.kind === "event" ? t(`graphs.${ref.id}`) : (model.function(ref.id)?.name ?? ref.id);
}

/** The name of a span of a run. The runtime names the span of an event graph by its id. */
export function spanName(span: Pick<RunSpan, "kind" | "name">, t: TFunction): string {
  const { kind, name } = span;
  return kind === "graph" && (name === "main" || name === "fail" || name === "exit")
    ? t(`graphs.${name}`)
    : name;
}

/** The place that the runtime names by the ids of a graph and of a node, when it names a node. */
export function placeName(
  model: TestcaseModel,
  place: { readonly graph?: string | undefined; readonly node?: string | undefined },
  t: TFunction,
): string {
  if (place.graph === undefined) return "";
  const ref = graphOfProblem(place, model);
  const graph = ref === undefined ? undefined : model.graph(ref);
  if (graph === undefined) return t("place.graph_gone");
  const name = graphName(model, graph.ref, t);
  if (place.node === undefined) return name;
  const node = graph.node(place.node);
  return t("place.node", {
    graph: name,
    node: node === undefined ? t("place.node_gone") : nodeName(graph, node),
  });
}

/** A node or a group of a run, as the runtime names it: by the id of its graph and its own id. */
export function placeKey(graph: string, id: string): string {
  return `${graph}\u0000${id}`;
}

/** A group with the groups around it, from the outermost one: the group itself is the last. */
export function groupChain(view: GraphView, group: Group): Group[] {
  return [...view.groupsAround(group.id).reverse(), group];
}

/** The name of a group in a list, with the names of the groups around it: `Page › Login`. */
export function chainName(names: readonly string[]): string {
  return names.join(" › ");
}

/**
 * For each span of a run, in the order they began, the groups it was made in, as one name from
 * the outermost group: the groups of its node, after those of what it is inside (a call of a
 * function from a node of a group). The span of a group has the groups around that group.
 * Undefined outside every group.
 */
export function groupNamesOf(
  model: TestcaseModel,
  spans: readonly Pick<RunSpan, "depth" | "graph" | "node" | "group">[],
): (string | undefined)[] {
  // The spans above one are the last of each depth before it. Each has the names for the spans
  // of its own graph (`base`) and for what it calls in another graph (`inside`).
  const above: { graph: string | undefined; base: string[]; inside: string[] }[] = [];
  return spans.map(({ depth, graph, node, group }) => {
    const parent = depth > 0 ? above[depth - 1] : undefined;
    const base = parent === undefined ? [] : parent.graph === graph ? parent.base : parent.inside;
    const ref = graph === undefined ? undefined : graphOfProblem({ graph }, model);
    const view = ref === undefined ? undefined : model.graph(ref);
    const home = node === undefined ? view?.group(group ?? "") : view?.groupOfNode(node);
    const own =
      view === undefined || home === undefined
        ? []
        : groupChain(view, home).map((each) => each.name);
    const inside = [...base, ...own];
    above[depth] = { graph, base, inside };
    const shown = node === undefined && home !== undefined ? inside.slice(0, -1) : inside;
    return shown.length === 0 ? undefined : chainName(shown);
  });
}
