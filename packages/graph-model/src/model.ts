// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { builtinCatalog, type NodeCatalog } from "./catalog.js";
import { DocumentError, documentIssues, type DocumentIssue } from "./documents.js";
import type {
  DataPin,
  Edge,
  Graph,
  GraphLayout,
  Group,
  Layout,
  Node,
  NodeDescriptor,
  PinDefinition,
  Testcase,
  TestcaseFunction,
} from "./generated/spec-types.js";

export type EventGraphId = keyof Testcase["graphs"];

/** An event graph (main, fail, exit) or a function graph, by id. */
export type GraphRef =
  | { readonly kind: "event"; readonly id: EventGraphId }
  | { readonly kind: "function"; readonly id: string };

export type PinSide = "input" | "output";

/** A pin of a node as an edge or the editor names it. */
export interface PinAddress {
  readonly node: string;
  readonly pin: string;
  readonly side: PinSide;
}

export type NodePin =
  | { readonly kind: "exec"; readonly side: PinSide; readonly id: string }
  | { readonly kind: "data"; readonly side: PinSide; readonly id: string; readonly type: string };

/**
 * The pins of a node. `complete` is false when the descriptor has pins that depend on the test
 * case and the model cannot list them (see `dynamicPins`).
 */
export type NodePins =
  | {
      readonly found: true;
      readonly descriptor: NodeDescriptor;
      readonly pins: readonly NodePin[];
      readonly complete: boolean;
    }
  | { readonly found: false; readonly reason: "unknown_node" | "unknown_type" | "unknown_version" };

const eventGraphIds = ["main", "fail", "exit"] as const satisfies readonly EventGraphId[];

function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function execPins(ids: readonly string[] | undefined, side: PinSide): NodePin[] {
  return (ids ?? []).map((id) => ({ kind: "exec", side, id }));
}

function dataPins(definitions: readonly (DataPin | PinDefinition)[], side: PinSide): NodePin[] {
  return definitions.map(({ id, type }) => ({ kind: "data", side, id, type }));
}

/** One event graph or function graph of a test case, with its lookups. */
export class GraphView {
  readonly nodes: readonly Node[];
  readonly edges: readonly Edge[];
  readonly groups: readonly Group[];
  private readonly nodesById = new Map<string, Node>();
  private readonly groupsById = new Map<string, Group>();
  private readonly edgesByNode = new Map<string, Edge[]>();

  constructor(
    readonly ref: GraphRef,
    content: Graph | TestcaseFunction,
    /** The function when this is a function graph. */
    readonly definition: TestcaseFunction | undefined,
    readonly layout: GraphLayout | undefined,
    private readonly model: TestcaseModel,
  ) {
    this.nodes = content.nodes;
    this.edges = content.edges;
    this.groups = content.groups ?? [];
    for (const node of this.nodes) this.nodesById.set(node.id, node);
    for (const group of this.groups) this.groupsById.set(group.id, group);
    for (const edge of this.edges) {
      const ends = edge.from[0] === edge.to[0] ? [edge.from[0]] : [edge.from[0], edge.to[0]];
      for (const nodeId of ends) {
        const list = this.edgesByNode.get(nodeId);
        if (list === undefined) this.edgesByNode.set(nodeId, [edge]);
        else list.push(edge);
      }
    }
  }

  node(id: string): Node | undefined {
    return this.nodesById.get(id);
  }

  group(id: string): Group | undefined {
    return this.groupsById.get(id);
  }

  /** Every edge that touches a node, on any of its pins. */
  edgesOfNode(nodeId: string): readonly Edge[] {
    return this.edgesByNode.get(nodeId) ?? [];
  }

  /** The edges that start at an output pin or end at an input pin. */
  edgesOf(address: PinAddress): Edge[] {
    return this.edgesOfNode(address.node).filter((edge) => {
      const [node, pin] = address.side === "output" ? edge.from : edge.to;
      return node === address.node && pin === address.pin;
    });
  }

  /** The pins of a node: those of its descriptor, and those that come from a function. */
  pins(nodeId: string): NodePins {
    const node = this.node(nodeId);
    if (node === undefined) return { found: false, reason: "unknown_node" };
    const descriptor = this.model.catalog.get(node.type);
    if (descriptor === undefined) return { found: false, reason: "unknown_type" };
    // The runtime migrates nodes to the version of their descriptor when it loads a test case.
    if ((node.version ?? 1) !== descriptor.version) {
      return { found: false, reason: "unknown_version" };
    }

    const pins = [
      ...execPins(descriptor.exec?.inputs, "input"),
      ...execPins(descriptor.exec?.outputs, "output"),
      ...dataPins(descriptor.data_inputs, "input"),
      ...dataPins(descriptor.data_outputs, "output"),
    ];
    const dynamic = this.dynamicPins(node, descriptor);
    if (dynamic !== undefined) pins.push(...dynamic);
    return {
      found: true,
      descriptor,
      pins,
      complete: descriptor.dynamic_pins === undefined || dynamic !== undefined,
    };
  }

  /** The pin an address names, when the model knows it. */
  pin(address: PinAddress): NodePin | undefined {
    const pins = this.pins(address.node);
    if (!pins.found) return undefined;
    return pins.pins.find((pin) => pin.side === address.side && pin.id === address.pin);
  }

  /**
   * Pins that depend on the test case, or undefined when the model cannot list them. Only the
   * pins of functions are listed: the specification gives their ids and types.
   */
  private dynamicPins(node: Node, descriptor: NodeDescriptor): NodePin[] | undefined {
    switch (descriptor.dynamic_pins) {
      case "function_inputs_as_outputs":
        return this.definition ? dataPins(this.definition.inputs, "output") : undefined;
      case "function_outputs_as_inputs":
        return this.definition ? dataPins(this.definition.outputs, "input") : undefined;
      case "function_signature": {
        const name = node.config?.["function"];
        const called = typeof name === "string" ? this.model.function(name) : undefined;
        return called
          ? [...dataPins(called.inputs, "input"), ...dataPins(called.outputs, "output")]
          : undefined;
      }
      default:
        // shortcut: the ids and types of the other dynamic pins (code signature, config counts,
        // keys and cases, template names, vision components) are written only in the descriptions
        // of the specification; list them when the specification describes them in its data.
        return undefined;
    }
  }
}

/** A test case as the editor reads it: testcase.json and layout.json, validated. */
export class TestcaseModel {
  readonly graphs: readonly GraphView[];

  private constructor(
    readonly testcase: Testcase,
    readonly layout: Layout,
    readonly catalog: NodeCatalog,
  ) {
    this.graphs = [
      ...eventGraphIds.map(
        (id) =>
          new GraphView(
            { kind: "event", id },
            testcase.graphs[id],
            undefined,
            layout.graphs[id],
            this,
          ),
      ),
      ...Object.entries(testcase.functions).map(
        ([id, definition]) =>
          new GraphView(
            { kind: "function", id },
            definition,
            definition,
            own(layout.functions, id),
            this,
          ),
      ),
    ];
  }

  /**
   * Builds the model from the documents that the runtime (`load`) or the server (`graph`) sent.
   * Throws DocumentError, with every issue found, when a document is not valid.
   */
  static load(
    testcase: unknown,
    layout: unknown,
    catalog: NodeCatalog = builtinCatalog,
  ): TestcaseModel {
    const issues = [
      ...documentIssues("testcase.json", testcase),
      ...documentIssues("layout.json", layout),
    ];
    if (issues.length === 0) issues.push(...duplicateIds(testcase as Testcase));
    if (issues.length > 0) throw new DocumentError(issues);
    return new TestcaseModel(testcase as Testcase, layout as Layout, catalog);
  }

  graph(ref: GraphRef): GraphView | undefined {
    return this.graphs.find((graph) => graph.ref.kind === ref.kind && graph.ref.id === ref.id);
  }

  function(id: string): TestcaseFunction | undefined {
    return own(this.testcase.functions, id);
  }
}

/** Node ids and group ids must be unique in their graph, or the lookups would be ambiguous. */
function duplicateIds(testcase: Testcase): DocumentIssue[] {
  const graphs: [string, Graph | TestcaseFunction][] = [
    ...eventGraphIds.map((id): [string, Graph] => [`/graphs/${id}`, testcase.graphs[id]]),
    ...Object.entries(testcase.functions).map(([id, definition]): [string, TestcaseFunction] => [
      `/functions/${id}`,
      definition,
    ]),
  ];
  const issues: DocumentIssue[] = [];
  for (const [path, graph] of graphs) {
    for (const [list, items] of [
      ["nodes", graph.nodes],
      ["groups", graph.groups ?? []],
    ] as const) {
      const seen = new Set<string>();
      items.forEach((item, index) => {
        if (seen.has(item.id)) {
          issues.push({
            document: "testcase.json",
            path: `${path}/${list}/${index}/id`,
            message: `The id "${item.id}" is used twice in this graph.`,
          });
        }
        seen.add(item.id);
      });
    }
  }
  return issues;
}
