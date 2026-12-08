// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Between the model of a test case and the canvas library: a graph becomes the nodes and edges
// that the library draws, and what the user does on the canvas becomes commands of the model.
// The canvas never changes a test case by itself.

import {
  checkConnection,
  parseDataType,
  type Command,
  type GraphRef,
  type GraphView,
  type Node,
  type NodeDescriptor,
  type NodePin,
  type Orientation,
  type PinAddress,
  type PinRef,
  type PinSide,
} from "@alyvix/graph-model";
import type { Connection, Edge as CanvasEdge, Node as CanvasNode, XYPosition } from "@xyflow/vue";
import { inlineLiteral, type InlineLiteral } from "../properties/editors.js";

/** The node type that the canvas registers its node component under. */
export const NODE_TYPE = "testcase-node";

/** A pin as the canvas draws it. */
export interface CanvasPin {
  readonly kind: "exec" | "data";
  readonly side: PinSide;
  readonly id: string;
  /** The title a rule of the descriptor gives the pin, or its id in plain words. */
  readonly label: string;
  /** What gives a data pin its color: a scalar type, or `variable` while its type is still free. */
  readonly element?: string;
  /** A list or a map, drawn as a square. */
  readonly collection: boolean;
  /** A pin with an edge is drawn filled, a pin without one as an outline. */
  readonly connected: boolean;
  /** The editor of a data input that has no edge, when its type has a small one. */
  readonly literal?: InlineLiteral;
}

export interface CanvasNodeData extends Record<string, unknown> {
  /** The node as the test case has it. */
  readonly node: Node;
  /** Its own title, or the title of its type. */
  readonly title: string;
  /** The first part of its type, for example `web`: it gives the header its color. */
  readonly category: string;
  /** In the order of the specification; empty when the editor cannot know them. */
  readonly pins: readonly CanvasPin[];
  readonly orientation: Orientation;
  /** Why the editor does not know the pins of this node. */
  readonly problem?: "unknown_type" | "unknown_version";
}

export type TestcaseCanvasNode = CanvasNode<CanvasNodeData, typeof NODE_TYPE>;

export interface CanvasEdgeData extends Record<string, unknown> {
  readonly kind: "exec" | "data";
}

export type TestcaseCanvasEdge = CanvasEdge<CanvasEdgeData>;

/** The id of the handle of a pin. An input and an output of one node may share a pin id. */
export function handleId(side: PinSide, pin: string): string {
  return `${side}:${pin}`;
}

function pinOf(handle: string | null | undefined, side: PinSide): string | undefined {
  const prefix = `${side}:`;
  return handle?.startsWith(prefix) === true ? handle.slice(prefix.length) : undefined;
}

/** The name of the color of a data type: its scalar type, also for a list or a map of it. */
function colorOf(type: string): string {
  const { element } = parseDataType(type);
  return /^[A-Z]$/.test(element) ? "variable" : element;
}

function canvasPin(
  graph: GraphView,
  node: Node,
  descriptor: NodeDescriptor,
  pin: NodePin,
): CanvasPin {
  const shared = {
    kind: pin.kind,
    side: pin.side,
    id: pin.id,
    label: pin.title ?? pin.id.replaceAll("_", " "),
    connected: graph.edgesOf({ node: node.id, pin: pin.id, side: pin.side }).length > 0,
  };
  if (pin.kind === "exec") return { ...shared, collection: false };
  const literal =
    pin.side === "input" && !shared.connected
      ? inlineLiteral(
          descriptor.data_inputs.find((listed) => listed.id === pin.id),
          pin.type,
          descriptor.type_variables,
          node.inputs?.[pin.id],
        )
      : undefined;
  return {
    ...shared,
    element: colorOf(pin.type),
    collection: parseDataType(pin.type).container !== undefined,
    ...(literal === undefined ? {} : { literal }),
  };
}

function canvasNode(graph: GraphView, node: Node, fallback: Orientation): TestcaseCanvasNode {
  const place = graph.layout?.nodes[node.id];
  const pins = graph.pins(node.id);
  const shared = {
    node,
    title: node.title ?? (pins.found ? pins.descriptor.title : node.type),
    category: node.type.split(".", 1)[0] ?? "",
    orientation: place?.orientation ?? fallback,
  };
  const data: CanvasNodeData = pins.found
    ? { ...shared, pins: pins.pins.map((pin) => canvasPin(graph, node, pins.descriptor, pin)) }
    : {
        ...shared,
        pins: [],
        problem: pins.reason === "unknown_version" ? pins.reason : "unknown_type",
      };
  return {
    id: node.id,
    type: NODE_TYPE,
    position: { x: place?.x ?? 0, y: place?.y ?? 0 },
    data,
  };
}

// `literal` is left out: it comes from the node and the pin, which are compared.
const pinProperties = [
  "kind",
  "side",
  "id",
  "label",
  "element",
  "collection",
  "connected",
] as const satisfies readonly (keyof CanvasPin)[];

function sameNode(one: TestcaseCanvasNode, other: TestcaseCanvasNode): boolean {
  const [a, b] = [one.data, other.data];
  return (
    one.position.x === other.position.x &&
    one.position.y === other.position.y &&
    a.node === b.node &&
    a.title === b.title &&
    a.orientation === b.orientation &&
    a.problem === b.problem &&
    a.pins.length === b.pins.length &&
    a.pins.every((pin, index) =>
      pinProperties.every((property) => pin[property] === b.pins[index]?.[property]),
    )
  );
}

/**
 * The nodes of a graph for the canvas. A node without a place is drawn at the origin.
 *
 * `previous` are the nodes the canvas has now. A node that did not change stays the same object,
 * so the library does not draw it again; a node that changed keeps what the library knows about
 * it (its size, whether it is selected).
 */
export function canvasNodes(
  graph: GraphView,
  previous: readonly TestcaseCanvasNode[] = [],
): TestcaseCanvasNode[] {
  const before = new Map(previous.map((node) => [node.id, node]));
  const fallback = graph.layout?.orientation ?? "vertical";
  return graph.nodes.map((node) => {
    const fresh = canvasNode(graph, node, fallback);
    const old = before.get(node.id);
    if (old === undefined) return fresh;
    return sameNode(old, fresh) ? old : { ...old, position: fresh.position, data: fresh.data };
  });
}

/**
 * The edges of a graph for the canvas. As with the nodes, an edge of `previous` that did not
 * change stays the same object.
 */
export function canvasEdges(
  graph: GraphView,
  previous: readonly TestcaseCanvasEdge[] = [],
): TestcaseCanvasEdge[] {
  const before = new Map(previous.map((edge) => [edge.id, edge]));
  return graph.edges.map(({ kind, from, to }) => {
    const id = `${from[0]}.${from[1]}>${to[0]}.${to[1]}`;
    const source = graph.pin({ node: from[0], pin: from[1], side: "output" });
    // A data edge has the color of the type it carries.
    const look =
      source?.kind === "data" ? `edge-data type-${colorOf(source.type)}` : `edge-${kind}`;
    const old = before.get(id);
    if (old?.class === look) return old;
    return {
      ...old,
      id,
      source: from[0],
      sourceHandle: handleId("output", from[1]),
      target: to[0],
      targetHandle: handleId("input", to[1]),
      class: look,
      data: { kind },
      // The arrow head says which way the execution goes.
      ...(kind === "exec" ? { markerEnd: "arrowclosed" } : {}),
    };
  });
}

interface Ends {
  readonly from: PinRef;
  readonly to: PinRef;
}

/** The two pins that a connection of the canvas names, or nothing when it names no pins. */
function endsOf(link: Connection | CanvasEdge): Ends | undefined {
  const output = pinOf(link.sourceHandle, "output");
  const input = pinOf(link.targetHandle, "input");
  if (output === undefined || input === undefined) return undefined;
  return { from: [link.source, output], to: [link.target, input] };
}

function addresses({ from, to }: Ends): [PinAddress, PinAddress] {
  return [
    { node: from[0], pin: from[1], side: "output" },
    { node: to[0], pin: to[1], side: "input" },
  ];
}

/**
 * Whether the edge the user is dragging may end here: the answer to the library while dragging.
 * A pin that is full accepts the edge, which then takes the place of the old one.
 */
export function canConnect(graph: GraphView, connection: Connection): boolean {
  const ends = endsOf(connection);
  if (ends === undefined) return false;
  return checkConnection(graph, ...addresses(ends), { replacing: true }).allowed;
}

/**
 * The commands for an edge that the user drew, to run as one step. An execution output has one
 * edge and a data input one source, so the edge that is there is taken away first. No commands
 * when the edge is already there.
 */
export function connectCommands(graph: GraphView, connection: Connection): Command[] {
  const ends = endsOf(connection);
  if (ends === undefined) return [];
  const [output, input] = addresses(ends);
  const replaced =
    graph.pin(output)?.kind === "exec" ? graph.edgesOf(output) : graph.edgesOf(input);
  const isNew = (edge: Ends): boolean =>
    edge.from[0] !== ends.from[0] ||
    edge.from[1] !== ends.from[1] ||
    edge.to[0] !== ends.to[0] ||
    edge.to[1] !== ends.to[1];
  if (!replaced.every(isNew)) return [];
  return [
    ...replaced.map(({ from, to }): Command => ({
      type: "disconnect",
      graph: graph.ref,
      from,
      to,
    })),
    { type: "connect", graph: graph.ref, ...ends },
  ];
}

/** The command for the nodes that the user dragged, with the places where they were dropped. */
export function moveCommand(
  graph: GraphRef,
  moved: readonly { readonly id: string; readonly position: XYPosition }[],
): Command {
  const positions = Object.fromEntries(
    moved.map(({ id, position }) => [id, { x: position.x, y: position.y }]),
  );
  return { type: "move_nodes", graph, positions };
}

/**
 * The command that turns the selected nodes: all of them take the direction that the first one
 * does not have. A node that ends up in the direction of its graph follows the graph again.
 */
export function turnCommand(
  graph: GraphView,
  selected: readonly TestcaseCanvasNode[],
): Command | undefined {
  const first = selected[0];
  if (first === undefined) return undefined;
  const turned: Orientation = first.data.orientation === "vertical" ? "horizontal" : "vertical";
  return {
    type: "orient_nodes",
    graph: graph.ref,
    nodes: selected.map((node) => node.id),
    orientation: turned === graph.layout?.orientation ? null : turned,
  };
}

/**
 * The commands for the nodes and edges that the user deleted, to run as one step. Removing a
 * node removes its edges too, so those edges get no command of their own.
 */
export function removeCommands(
  graph: GraphRef,
  nodes: readonly string[],
  edges: readonly CanvasEdge[],
): Command[] {
  const removed = new Set(nodes);
  const commands: Command[] = [];
  for (const edge of edges) {
    const ends = endsOf(edge);
    if (ends === undefined || removed.has(edge.source) || removed.has(edge.target)) continue;
    commands.push({ type: "disconnect", graph, ...ends });
  }
  if (nodes.length > 0) commands.push({ type: "remove_nodes", graph, nodes });
  return commands;
}
