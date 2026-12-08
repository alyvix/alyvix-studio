// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Every change to a test case is one of these commands. A command is plain data, so the canvas,
// the recorder, the converter and the assistant tools can all send the same ones. Applying a
// command never changes the documents it starts from: it gives back new ones, which share
// everything that did not change.

import { checkConnection } from "./compatibility.js";
import { partIssues, type DocumentPart } from "./documents.js";
import type {
  Edge,
  Graph,
  GraphLayout,
  InputSource,
  Node,
  Orientation,
  TestcaseFunction,
} from "./generated/spec-types.js";
import type { GraphRef, GraphView, TestcaseModel } from "./model.js";

/** A node and one of its pins, as an edge names them. */
export type PinRef = readonly [node: string, pin: string];

export interface Position {
  readonly x: number;
  readonly y: number;
}

/** The properties of a node that `update_node` may change. Its id and its type are not among them. */
const editableNodeProperties = [
  "title",
  "config",
  "measure",
  "timeout_ms",
  "on_failure",
  "screenshot_id",
  "screenshots",
] as const satisfies readonly (keyof Node)[];

type EditableNodeProperty = (typeof editableNodeProperties)[number];

/** A new value for each property to change; null takes the property away. */
export type NodeChanges = {
  readonly [Property in EditableNodeProperty]?: NonNullable<Node[Property]> | null;
};

export type Command =
  | {
      readonly type: "add_node";
      readonly graph: GraphRef;
      /** Without an id the node gets the first free one of its graph. */
      readonly node: Pick<Node, "type"> & Partial<Pick<Node, "id" | "title" | "inputs" | "config">>;
      readonly position: Position;
    }
  | {
      /** Takes the nodes away with their edges, their places and their membership of groups. */
      readonly type: "remove_nodes";
      readonly graph: GraphRef;
      readonly nodes: readonly string[];
    }
  | {
      readonly type: "move_nodes";
      readonly graph: GraphRef;
      readonly positions: Readonly<Record<string, Position>>;
    }
  | {
      /** Turns nodes alone; null gives them the direction of their graph again. */
      readonly type: "orient_nodes";
      readonly graph: GraphRef;
      readonly nodes: readonly string[];
      readonly orientation: Orientation | null;
    }
  | {
      /** Adds an edge from an output pin to an input pin, when `checkConnection` allows it. */
      readonly type: "connect";
      readonly graph: GraphRef;
      readonly from: PinRef;
      readonly to: PinRef;
    }
  | {
      readonly type: "disconnect";
      readonly graph: GraphRef;
      readonly from: PinRef;
      readonly to: PinRef;
    }
  | {
      /** Says where a data input takes its value from; null leaves it to its default. */
      readonly type: "set_input";
      readonly graph: GraphRef;
      readonly node: string;
      readonly input: string;
      readonly source: InputSource | null;
    }
  | {
      readonly type: "update_node";
      readonly graph: GraphRef;
      readonly node: string;
      readonly changes: NodeChanges;
    };

export type CommandRefusal =
  | "unknown_graph"
  | "unknown_node"
  | "unknown_type"
  | "unknown_input"
  | "unknown_edge"
  | "id_in_use"
  | "connection_refused"
  | "invalid_document";

export type CommandOutcome =
  | {
      readonly ok: true;
      readonly model: TestcaseModel;
      /** The ids of the nodes the command added. */
      readonly created: readonly string[];
    }
  | {
      readonly ok: false;
      readonly reason: CommandRefusal;
      /** Can be shown to the user. */
      readonly message: string;
    };

export interface CommandOptions {
  /** The direction of a graph that has no layout yet. */
  readonly defaultOrientation: Orientation;
}

type GraphContent = Graph | TestcaseFunction;

/** What a command changes in its graph. A part that is missing stays as it is. */
interface GraphChange {
  readonly content?: GraphContent;
  readonly layout?: GraphLayout;
  readonly created?: readonly string[];
  /** A node whose pins may have changed: edges to pins it has no more are taken away. */
  readonly repinned?: string;
}

class Refused extends Error {
  constructor(
    readonly reason: CommandRefusal,
    message: string,
  ) {
    super(message);
  }
}

/** Applies one command to a model and gives back the new model, or why the command is refused. */
export function applyCommand(
  model: TestcaseModel,
  command: Command,
  options: CommandOptions,
): CommandOutcome {
  try {
    const graph = model.graph(command.graph);
    if (graph === undefined) throw new Refused("unknown_graph", "This graph does not exist.");
    const change = changeOf(graph, command, options);
    let next = rebuilt(model, graph, change);
    if (change.repinned !== undefined) next = withoutLostPins(next, command.graph, change.repinned);
    return { ok: true, model: next, created: change.created ?? [] };
  } catch (error) {
    if (error instanceof Refused)
      return { ok: false, reason: error.reason, message: error.message };
    throw error;
  }
}

function changeOf(graph: GraphView, command: Command, options: CommandOptions): GraphChange {
  switch (command.type) {
    case "add_node":
      return addNode(graph, command, options);
    case "remove_nodes":
      return removeNodes(graph, command.nodes);
    case "move_nodes":
      return moveNodes(graph, command.positions, options);
    case "orient_nodes":
      return orientNodes(graph, command.nodes, command.orientation, options);
    case "connect":
      return connect(graph, command.from, command.to);
    case "disconnect":
      return disconnect(graph, command.from, command.to);
    case "set_input":
      return setInput(graph, command.node, command.input, command.source);
    case "update_node":
      return updateNode(graph, command.node, command.changes);
  }
}

function addNode(
  graph: GraphView,
  { node, position }: Extract<Command, { type: "add_node" }>,
  options: CommandOptions,
): GraphChange {
  const descriptor = graph.catalog.get(node.type);
  if (descriptor === undefined) {
    throw new Refused("unknown_type", `The editor does not know the node type ${node.type}.`);
  }
  const id = node.id ?? freeNodeId(graph);
  if (graph.node(id) !== undefined) {
    throw new Refused("id_in_use", `This graph already has a node with the id ${id}.`);
  }
  const added = checked("node", {
    ...node,
    id,
    // A node without a version is of version 1.
    ...(descriptor.version === 1 ? {} : { version: descriptor.version }),
  });
  const place = checked("node_place", { x: position.x, y: position.y });
  const layout = layoutOf(graph, options);
  return {
    content: { ...graph.content, nodes: [...graph.nodes, added] },
    layout: { ...layout, nodes: { ...layout.nodes, [id]: place } },
    created: [id],
  };
}

function removeNodes(graph: GraphView, ids: readonly string[]): GraphChange {
  const removed = new Set(ids);
  for (const id of removed) existingNode(graph, id);
  // A group is a box around its nodes: without nodes there is nothing to draw it around.
  const groups = graph.groups
    .map((group) => ({ ...group, nodes: group.nodes.filter((id) => !removed.has(id)) }))
    .filter((group) => group.nodes.length > 0);
  const content: GraphContent = {
    ...graph.content,
    nodes: graph.nodes.filter((node) => !removed.has(node.id)),
    edges: graph.edges.filter((edge) => !removed.has(edge.from[0]) && !removed.has(edge.to[0])),
    ...(graph.content.groups === undefined ? {} : { groups }),
  };
  if (graph.layout === undefined) return { content };
  const keptGroups = new Set(groups.map((group) => group.id));
  return {
    content,
    layout: {
      ...graph.layout,
      nodes: without(graph.layout.nodes, (id) => removed.has(id)),
      ...(graph.layout.groups === undefined
        ? {}
        : { groups: without(graph.layout.groups, (id) => !keptGroups.has(id)) }),
    },
  };
}

function moveNodes(
  graph: GraphView,
  positions: Readonly<Record<string, Position>>,
  options: CommandOptions,
): GraphChange {
  const layout = layoutOf(graph, options);
  const nodes = { ...layout.nodes };
  for (const [id, { x, y }] of Object.entries(positions)) {
    existingNode(graph, id);
    nodes[id] = checked("node_place", { ...nodes[id], x, y });
  }
  return { layout: { ...layout, nodes } };
}

function orientNodes(
  graph: GraphView,
  ids: readonly string[],
  orientation: Orientation | null,
  options: CommandOptions,
): GraphChange {
  const layout = layoutOf(graph, options);
  const nodes = { ...layout.nodes };
  for (const id of ids) {
    existingNode(graph, id);
    // A node without a place is drawn at the origin, so that is where it is turned.
    const { x, y } = nodes[id] ?? { x: 0, y: 0 };
    nodes[id] = checked("node_place", { x, y, ...(orientation === null ? {} : { orientation }) });
  }
  return { layout: { ...layout, nodes } };
}

function connect(graph: GraphView, from: PinRef, to: PinRef): GraphChange {
  const check = checkConnection(
    graph,
    { node: from[0], pin: from[1], side: "output" },
    { node: to[0], pin: to[1], side: "input" },
  );
  if (!check.allowed) throw new Refused("connection_refused", check.message);
  const edge: Edge = { kind: check.kind, from: [from[0], from[1]], to: [to[0], to[1]] };
  return { content: { ...graph.content, edges: [...graph.edges, edge] } };
}

function disconnect(graph: GraphView, from: PinRef, to: PinRef): GraphChange {
  const edges = graph.edges.filter((edge) => !samePin(edge.from, from) || !samePin(edge.to, to));
  if (edges.length === graph.edges.length) {
    throw new Refused("unknown_edge", "There is no edge between these two pins.");
  }
  return { content: { ...graph.content, edges } };
}

function setInput(
  graph: GraphView,
  nodeId: string,
  input: string,
  source: InputSource | null,
): GraphChange {
  const node = existingNode(graph, nodeId);
  if (graph.pin({ node: nodeId, pin: input, side: "input" })?.kind !== "data") {
    throw new Refused("unknown_input", `This node has no data input with the id ${input}.`);
  }
  const inputs =
    source === null
      ? without(node.inputs ?? {}, (id) => id === input)
      : { ...node.inputs, [input]: source };
  return { content: withNode(graph, checked("node", { ...node, inputs })), repinned: nodeId };
}

function updateNode(graph: GraphView, nodeId: string, changes: NodeChanges): GraphChange {
  const node: Readonly<Record<string, unknown>> = { ...existingNode(graph, nodeId) };
  const removed = new Set<string>();
  const set: Record<string, unknown> = {};
  for (const property of editableNodeProperties) {
    const value = changes[property];
    if (value === null) removed.add(property);
    else if (value !== undefined) set[property] = value;
  }
  const updated = { ...without(node, (property) => removed.has(property)), ...set };
  return { content: withNode(graph, checked("node", updated)), repinned: nodeId };
}

/** The model with the change of one graph. */
function rebuilt(model: TestcaseModel, graph: GraphView, change: GraphChange): TestcaseModel {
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

/** Takes away the edges that end at a pin the node does not have any more. */
function withoutLostPins(model: TestcaseModel, ref: GraphRef, nodeId: string): TestcaseModel {
  const graph = model.graph(ref);
  const pins = graph?.pins(nodeId);
  if (graph === undefined || pins?.found !== true) return model;
  const has = (side: "input" | "output", [node, pin]: PinRef): boolean =>
    node !== nodeId || pins.pins.some((known) => known.side === side && known.id === pin);
  const edges = graph.edges.filter((edge) => has("output", edge.from) && has("input", edge.to));
  if (edges.length === graph.edges.length) return model;
  return rebuilt(model, graph, { content: { ...graph.content, edges } });
}

interface Parts {
  node: Node;
  node_place: GraphLayout["nodes"][string];
}

/** The value as the part of a document it must be; the schema of the part decides. */
function checked<Part extends DocumentPart>(part: Part, value: unknown): Parts[Part] {
  const issue = partIssues(part, value)[0];
  if (issue !== undefined) {
    throw new Refused(
      "invalid_document",
      `The change would make the test case invalid (${issue.path}: ${issue.message}).`,
    );
  }
  return value as Parts[Part];
}

function existingNode(graph: GraphView, id: string): Node {
  const node = graph.node(id);
  if (node === undefined) throw new Refused("unknown_node", `This graph has no node ${id}.`);
  return node;
}

function withNode(graph: GraphView, node: Node): GraphContent {
  return {
    ...graph.content,
    nodes: graph.nodes.map((other) => (other.id === node.id ? node : other)),
  };
}

function layoutOf(graph: GraphView, options: CommandOptions): GraphLayout {
  return graph.layout ?? { orientation: options.defaultOrientation, nodes: {} };
}

function freeNodeId(graph: GraphView): string {
  for (let number = graph.nodes.length + 1; ; number++) {
    if (graph.node(`n${number}`) === undefined) return `n${number}`;
  }
}

function samePin(one: PinRef, other: PinRef): boolean {
  return one[0] === other[0] && one[1] === other[1];
}

function without<Value>(
  record: Readonly<Record<string, Value>>,
  leftOut: (key: string) => boolean,
): Record<string, Value> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !leftOut(key)));
}
