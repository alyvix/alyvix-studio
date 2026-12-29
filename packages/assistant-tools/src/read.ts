// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the reading tools answer. Everything here comes from the documents of the test case, which
// never hold the value of a secret: a secret parameter has no default in the file.

import {
  nodeName,
  type GraphRef,
  type NodeDescriptor,
  type TestcaseModel,
} from "@alyvix/graph-model";

type JsonObject = Readonly<Record<string, unknown>>;

/** The test case in short: enough to find a node and to see how the graphs are wired. */
export function outline(model: TestcaseModel): JsonObject {
  const { settings, parameters, variables } = model.testcase;
  return {
    settings,
    parameters,
    variables,
    graphs: model.graphs.map((graph) => ({
      graph: graph.ref,
      ...(graph.definition === undefined
        ? {}
        : {
            name: graph.definition.name,
            inputs: graph.definition.inputs,
            outputs: graph.definition.outputs,
            variables: graph.definition.variables ?? [],
          }),
      orientation: graph.layout?.orientation,
      nodes: graph.nodes.map((node) => ({
        id: node.id,
        type: node.type,
        ...(node.title === undefined ? {} : { title: node.title }),
        name: nodeName(graph, node),
        position: positionOf(graph.layout?.nodes[node.id]),
      })),
      edges: graph.edges,
      groups: graph.groups.map(({ id, name, nodes, parent }) => ({
        id,
        name,
        nodes,
        ...(parent === undefined ? {} : { parent }),
      })),
    })),
  };
}

function positionOf(place: { x: number; y: number } | undefined): JsonObject | undefined {
  return place === undefined ? undefined : { x: place.x, y: place.y };
}

/** A node as the test case has it, with its pins and its edges; undefined when it is not there. */
export function nodeDetails(
  model: TestcaseModel,
  ref: GraphRef,
  nodeId: string,
): JsonObject | undefined {
  const graph = model.graph(ref);
  const node = graph?.node(nodeId);
  if (graph === undefined || node === undefined) return undefined;
  const pins = graph.pins(nodeId);
  return {
    node,
    position: positionOf(graph.layout?.nodes[nodeId]),
    pins: pins.found ? pins.pins : [],
    edges: graph.edgesOfNode(nodeId),
  };
}

/** The descriptor of a node type, as the specification writes it. */
export function nodeTypeDetails(model: TestcaseModel, type: string): NodeDescriptor | undefined {
  return model.catalog.get(type);
}

/** The path of the code file of a node, when the node is there and is a code node. */
export function codeFileOf(model: TestcaseModel, nodeId: string): string | undefined {
  for (const graph of model.graphs) {
    const node = graph.node(nodeId);
    if (node !== undefined && model.catalog.category(node.type) === "code") {
      return `code/${nodeId}.py`;
    }
  }
  return undefined;
}
