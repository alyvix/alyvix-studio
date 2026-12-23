// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Where something of a test case is, in the words that the user sees on the screen: a graph has
// the name of its tab, and a node the name of its block on the canvas.

import type { TFunction } from "i18next";
import { nodeName, type GraphRef, type TestcaseModel } from "@alyvix/graph-model";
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
