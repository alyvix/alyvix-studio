// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Between the model of a test case and the canvas library: a graph becomes the nodes and edges
// that the library draws, and what the user does on the canvas becomes commands of the model.
// The canvas never changes a test case by itself.

import {
  checkConnection,
  type Command,
  type GraphRef,
  type GraphView,
  type Node,
  type NodePin,
  type Orientation,
  type PinRef,
  type PinSide,
} from "@alyvix/graph-model";
import type { Connection, Edge as CanvasEdge, Node as CanvasNode, XYPosition } from "@xyflow/vue";

/** The node type that the canvas registers its node component under. */
export const NODE_TYPE = "testcase-node";

export interface CanvasNodeData extends Record<string, unknown> {
  /** The node as the test case has it. */
  readonly node: Node;
  /** Its own title, or the title of its type. */
  readonly title: string;
  /** In the order of the specification; empty when the editor cannot know them. */
  readonly pins: readonly NodePin[];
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

/** The nodes of a graph for the canvas. A node without a place is drawn at the origin. */
export function canvasNodes(graph: GraphView): TestcaseCanvasNode[] {
  const fallback = graph.layout?.orientation ?? "vertical";
  return graph.nodes.map((node) => {
    const place = graph.layout?.nodes[node.id];
    const pins = graph.pins(node.id);
    const shared = {
      node,
      title: node.title ?? (pins.found ? pins.descriptor.title : node.type),
      orientation: place?.orientation ?? fallback,
    };
    const data: CanvasNodeData = pins.found
      ? { ...shared, pins: pins.pins }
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
  });
}

/** The edges of a graph for the canvas. */
export function canvasEdges(graph: GraphView): TestcaseCanvasEdge[] {
  return graph.edges.map(({ kind, from, to }) => ({
    id: `${from[0]}.${from[1]}>${to[0]}.${to[1]}`,
    source: from[0],
    sourceHandle: handleId("output", from[1]),
    target: to[0],
    targetHandle: handleId("input", to[1]),
    data: { kind },
  }));
}

/** The two pins that a connection of the canvas names, or nothing when it names no pins. */
function endsOf(link: Connection | CanvasEdge): { from: PinRef; to: PinRef } | undefined {
  const output = pinOf(link.sourceHandle, "output");
  const input = pinOf(link.targetHandle, "input");
  if (output === undefined || input === undefined) return undefined;
  return { from: [link.source, output], to: [link.target, input] };
}

/** Whether the edge the user is dragging may end here: the answer to the library while dragging. */
export function canConnect(graph: GraphView, connection: Connection): boolean {
  const ends = endsOf(connection);
  if (ends === undefined) return false;
  return checkConnection(
    graph,
    { node: ends.from[0], pin: ends.from[1], side: "output" },
    { node: ends.to[0], pin: ends.to[1], side: "input" },
  ).allowed;
}

/** The command for an edge that the user drew. */
export function connectCommand(graph: GraphRef, connection: Connection): Command | undefined {
  const ends = endsOf(connection);
  return ends === undefined ? undefined : { type: "connect", graph, ...ends };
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
