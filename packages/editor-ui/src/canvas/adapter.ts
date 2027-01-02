// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Between the model of a test case and the canvas library: a graph becomes the nodes and edges
// that the library draws, and what the user does on the canvas becomes commands of the model.
// The canvas never changes a test case by itself.

import {
  applyCommand,
  CALL_FUNCTION,
  callableFunctions,
  calledFunction,
  checkConnection,
  collapsedGroups,
  isCollapsed,
  isGraphEntry,
  nodeName,
  openGroups,
  parseDataType,
  type BuiltinNodeType,
  type CollapsedGroup,
  type Command,
  type GraphRef,
  type GraphView,
  type Group,
  type Node,
  type NodeDescriptor,
  type NodePin,
  type Orientation,
  type PinAddress,
  type PinRef,
  type PinSide,
  type TestcaseModel,
} from "@alyvix/graph-model";
import type {
  Connection,
  Edge as CanvasEdge,
  Node as CanvasNode,
  OnConnectStartParams,
  XYPosition,
} from "@xyflow/vue";
import { inlineLiteral, type InlineLiteral } from "../properties/editors.js";
import { hiddenPins } from "../vision/components.js";
import type { FrameContent, Rect } from "./group-box.js";
import { groupings, leaving, type Grouping } from "./grouping.js";

/** The node type that the canvas registers its node component under. */
export const NODE_TYPE = "testcase-node";
/** The type of the one node that a collapsed group is drawn as. */
export const GROUP_TYPE = "testcase-group";

// A node id is an identifier, so no node can have the id of a group on the canvas.
const GROUP_PREFIX = "group:";

/** The id on the canvas of the node that a collapsed group is drawn as. */
export function groupNodeId(group: string): string {
  return `${GROUP_PREFIX}${group}`;
}

/** The id of the group that a node of the canvas stands for, when it stands for one. */
export function groupOf(canvasNode: string): string | undefined {
  return canvasNode.startsWith(GROUP_PREFIX) ? canvasNode.slice(GROUP_PREFIX.length) : undefined;
}

/**
 * The nodes of the test case behind nodes of the canvas: a collapsed group stands for every node
 * inside it.
 */
export function nodesBehind(graph: GraphView, boxes: readonly string[]): string[] {
  return boxes.flatMap((id) => {
    const group = graph.group(groupOf(id) ?? "");
    return group === undefined ? [id] : graph.nodesIn(group.id);
  });
}

/**
 * The nodes of the canvas that an open group can have inside it: its nodes at any depth, and
 * each group inside it as the one node that it is drawn as while it is collapsed.
 */
export function boxesInside(graph: GraphView, group: string): Set<string> {
  return new Set([
    ...graph.nodesIn(group),
    ...graph.groupsInside(group).map(({ id }) => groupNodeId(id)),
  ]);
}

/**
 * The open group that a node of the canvas lies in itself; undefined for one that lies in no
 * group.
 */
export function homeOf(graph: GraphView, canvasNode: string): string | undefined {
  const group = groupOf(canvasNode);
  return group === undefined ? graph.groupOfNode(canvasNode)?.id : graph.group(group)?.parent;
}

/**
 * What the frame of each open group is drawn around (`framesOf`). `boxOf` gives the box of a
 * node of the canvas; a node without one is left out.
 */
export function frameContents(
  graph: GraphView,
  boxOf: (canvasNode: string) => Rect | undefined,
): FrameContent[] {
  return openGroups(graph).map((group) => {
    const inside = graph.groupsIn(group.id);
    const closed = inside.filter(({ id }) => isCollapsed(graph, id));
    return {
      id: group.id,
      boxes: [...group.nodes, ...closed.map(({ id }) => groupNodeId(id))].flatMap(
        (id) => boxOf(id) ?? [],
      ),
      groups: inside.filter((each) => !closed.includes(each)).map(({ id }) => id),
    };
  });
}

export const COMMENT_TYPE: BuiltinNodeType = "flow.comment";
const REROUTE: BuiltinNodeType = "flow.reroute";
const REROUTE_EXEC: BuiltinNodeType = "flow.reroute_exec";
export const REROUTE_TYPES: ReadonlySet<string> = new Set([REROUTE, REROUTE_EXEC]);

/** The size of a comment box that the user has not resized yet. */
const COMMENT_SIZE = { width: 240, height: 120 };

/** What the context menu of a node or of a group can do. */
export type CanvasAction =
  | "turn"
  | Grouping
  | "leave_group"
  | "ungroup"
  | "collapse"
  | "collapse_all"
  | "expand"
  | "expand_all"
  | "create_function"
  | "open_function"
  | "expand_function";

/**
 * What the context menu offers, in its order. `target` is the node of the canvas the menu was
 * opened on, or `groupNodeId` of a group opened from its name; `nodes` are the nodes of the test
 * case the menu acts on.
 */
export function actionsOf(
  graph: GraphView,
  target: string,
  nodes: readonly string[],
): CanvasAction[] {
  const grouping: CanvasAction[] = groupings(graph, nodes).map(({ action }) => action);
  if (leaving(graph, nodes) !== undefined) grouping.push("leave_group");
  const group = graph.group(groupOf(target) ?? "");
  if (group !== undefined) {
    const collapsed = isCollapsed(graph, group.id);
    // With groups inside it, a group closes or opens alone, or with all of them.
    const deep = graph.groupsIn(group.id).length > 0;
    return [
      collapsed ? "expand" : "collapse",
      ...(deep ? [collapsed ? ("expand_all" as const) : ("collapse_all" as const)] : []),
      "ungroup",
      ...grouping,
    ];
  }
  const node = graph.node(target);
  if (node === undefined) return [];
  const actions: CanvasAction[] = ["turn", ...grouping];
  actions.push("create_function");
  if (calledFunction(node) !== undefined) actions.push("open_function", "expand_function");
  return actions;
}

/** A pin as the canvas draws it. */
export interface CanvasPin {
  readonly kind: "exec" | "data";
  readonly side: PinSide;
  readonly id: string;
  /** The title a rule of the descriptor gives the pin, or its id in plain words. */
  readonly label: string;
  /** What gives a data pin its color: a scalar type, or `variable` while its type is still free. */
  readonly element?: string;
  /** The whole type of a data pin, for example `list<string>`. */
  readonly type?: string;
  /** A list or a map, drawn as a square. */
  readonly collection: boolean;
  /** A pin with an edge is drawn filled, a pin without one as an outline. */
  readonly connected: boolean;
  /** The editor of a data input that has no edge, when its type has a small one. */
  readonly literal?: InlineLiteral;
}

/** What the canvas draws as one box with a title and pins: a node, or a collapsed group. */
interface CanvasBoxData extends Record<string, unknown> {
  /** The name of the node or of the group. */
  readonly title: string;
  /** What the node is; missing for a group, a comment box and a reroute point. */
  readonly typeLine?: string;
  /** The category of its type in the catalog, for example `web`: it gives the header its color. */
  readonly category: string;
  /** In the order of the specification; empty when the editor cannot know them. */
  readonly pins: readonly CanvasPin[];
  readonly orientation: Orientation;
  /** Why the editor does not know the pins of this node. */
  readonly problem?: "unknown_type" | "unknown_version";
}

export interface CanvasNodeData extends CanvasBoxData {
  /** The node as the test case has it. */
  readonly node: Node;
  /**
   * The functions a Call function node can take, while it has none: the node asks for one in its
   * own box. Empty when the test case has no function for it yet.
   */
  readonly functions?: ReturnType<typeof callableFunctions>;
}

export interface CanvasGroupData extends CanvasBoxData {
  /** The collapsed group as the test case has it. */
  readonly group: Group;
}

export type TestcaseCanvasNode = CanvasNode<CanvasNodeData, typeof NODE_TYPE>;
export type GroupCanvasNode = CanvasNode<CanvasGroupData, typeof GROUP_TYPE>;
/** Anything in the list of nodes of the canvas. */
export type CanvasBox = TestcaseCanvasNode | GroupCanvasNode;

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

/** The id of a pin of a collapsed group: the node inside the group and its pin. */
function groupPinId(node: string, pin: string): string {
  return `${node}.${pin}`;
}

/**
 * The pin of the test case behind a handle of the canvas. A handle of a collapsed group stands
 * for the pin of a node inside the group.
 */
function pinBehind(
  canvasNode: string,
  handle: string | null | undefined,
  side: PinSide,
): PinRef | undefined {
  const pin = pinOf(handle, side);
  if (pin === undefined) return undefined;
  if (groupOf(canvasNode) === undefined) return [canvasNode, pin];
  const dot = pin.indexOf(".");
  return dot < 0 ? undefined : [pin.slice(0, dot), pin.slice(dot + 1)];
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
    type: pin.type,
    collection: parseDataType(pin.type).container !== undefined,
    ...(literal === undefined ? {} : { literal }),
  };
}

/** The longest value a type line shows. */
const VALUE_LENGTH = 24;

/**
 * What a node is: the title of its type, with what the settings of the node name: the variable of
 * Get and Set variable ("Set variable: retries"), the parameter of Get parameter, the value of a
 * Literal, the function of Call function.
 */
export function typeLineOf(graph: GraphView, node: Node): string {
  const descriptor = graph.catalog.get(node.type);
  if (descriptor === undefined) return node.type;
  const called = graph.function(calledFunction(node) ?? "")?.name;
  if (called !== undefined) return `${descriptor.title}: ${called}`;
  const binding = Object.values(descriptor.type_bindings ?? {})[0];
  if (binding === undefined) return descriptor.title;
  const named = node.config?.[binding.from === "config" ? "value" : binding.config];
  const text = typeof named === "string" ? named : (JSON.stringify(named) ?? "");
  if (text === "") return descriptor.title;
  const shown = text.length > VALUE_LENGTH ? `${text.slice(0, VALUE_LENGTH)}…` : text;
  return `${descriptor.title}: ${shown}`;
}

function canvasNode(graph: GraphView, node: Node, fallback: Orientation): TestcaseCanvasNode {
  const place = graph.layout?.nodes[node.id];
  const pins = graph.pins(node.id);
  const title = nodeName(graph, node);
  const typeLine =
    node.type === COMMENT_TYPE || REROUTE_TYPES.has(node.type)
      ? undefined
      : typeLineOf(graph, node);
  const asks =
    node.type === CALL_FUNCTION && graph.function(calledFunction(node) ?? "") === undefined;
  const shared = {
    node,
    title,
    ...(typeLine === undefined ? {} : { typeLine }),
    ...(asks ? { functions: callableFunctions(graph) } : {}),
    category: graph.catalog.category(node.type) ?? "",
    orientation: place?.orientation ?? fallback,
  };
  const hidden = hiddenPins(node);
  const data: CanvasNodeData = pins.found
    ? {
        ...shared,
        pins: pins.pins
          .map((pin) => canvasPin(graph, node, pins.descriptor, pin))
          .filter((pin) => pin.side === "input" || pin.connected || !hidden.has(pin.id)),
      }
    : {
        ...shared,
        pins: [],
        problem: pins.reason === "unknown_version" ? pins.reason : "unknown_type",
      };
  return {
    id: node.id,
    type: NODE_TYPE,
    position: { x: place?.x ?? 0, y: place?.y ?? 0 },
    ariaLabel: typeLine === undefined ? title : `${title}, ${typeLine}`,
    // A comment box has the size the user gave it; every other node is as large as its content.
    ...(node.type === COMMENT_TYPE
      ? {
          width: place?.width ?? COMMENT_SIZE.width,
          height: place?.height ?? COMMENT_SIZE.height,
        }
      : {}),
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
  "type",
  "collection",
  "connected",
] as const satisfies readonly (keyof CanvasPin)[];

/**
 * A collapsed group as one node, with the pins its border gives it. The test case has no place
 * for it: it is drawn where its nodes have their top left corner, and the canvas moves them when
 * the group closes or opens, so that the node lies in the middle of the frame of the open group.
 */
function canvasGroup(graph: GraphView, { group, nodes, pins }: CollapsedGroup): GroupCanvasNode {
  return {
    id: groupNodeId(group.id),
    type: GROUP_TYPE,
    position: cornerOf(graph, nodes),
    ariaLabel: group.name,
    data: {
      group,
      title: group.name,
      category: "group",
      orientation: graph.layout?.orientation ?? "vertical",
      pins: pins.map((pin): CanvasPin => {
        const shared = {
          kind: pin.kind,
          side: pin.side,
          id: groupPinId(pin.node, pin.pin),
          label: pin.title.replaceAll("_", " "),
          connected: true,
        };
        return pin.type === undefined
          ? { ...shared, collection: false }
          : {
              ...shared,
              element: colorOf(pin.type),
              collection: parseDataType(pin.type).container !== undefined,
            };
      }),
    },
  };
}

/** Where a collapsed group is drawn: the top left corner of the nodes inside it that have a place. */
function cornerOf(graph: GraphView, nodes: readonly string[]): XYPosition {
  const places = nodes.flatMap((id) => graph.layout?.nodes[id] ?? []);
  if (places.length === 0) return { x: 0, y: 0 };
  return {
    x: Math.min(...places.map((place) => place.x)),
    y: Math.min(...places.map((place) => place.y)),
  };
}

function samePlace(one: CanvasBox, other: CanvasBox): boolean {
  return (
    one.position.x === other.position.x &&
    one.position.y === other.position.y &&
    // Only a comment box has a size of its own; the library may give one to the others.
    (other.width === undefined || one.width === other.width) &&
    (other.height === undefined || one.height === other.height)
  );
}

function sameContent(one: CanvasBox, other: CanvasBox): boolean {
  const [a, b] = [one.data, other.data];
  return (
    one.type === other.type &&
    a["node"] === b["node"] &&
    a["group"] === b["group"] &&
    a.title === b.title &&
    a.typeLine === b.typeLine &&
    a.orientation === b.orientation &&
    a.problem === b.problem &&
    // A short list that only a call without a function has.
    JSON.stringify(a["functions"]) === JSON.stringify(b["functions"]) &&
    a.pins.length === b.pins.length &&
    a.pins.every((pin, index) =>
      pinProperties.every((property) => pin[property] === b.pins[index]?.[property]),
    )
  );
}

/**
 * The nodes of a graph for the canvas. A node without a place is drawn at the origin. A collapsed
 * group is one node, and its own nodes are not drawn.
 *
 * `previous` are the nodes the canvas has now. A node that did not change stays the same object,
 * so the library does not draw it again; a node that changed keeps what the library knows about
 * it (its size, whether it is selected). `data` is another object only when what the node shows
 * changed, not when the node moved.
 */
export function canvasNodes(graph: GraphView, previous: readonly CanvasBox[] = []): CanvasBox[] {
  const before = new Map(previous.map((node) => [node.id, node]));
  const fallback = graph.layout?.orientation ?? "vertical";
  const collapsed = collapsedGroups(graph);
  const hidden = new Set(collapsed.flatMap(({ nodes }) => nodes));
  const fresh: CanvasBox[] = [
    ...graph.nodes
      .filter((node) => !hidden.has(node.id))
      .map((node) => canvasNode(graph, node, fallback)),
    ...collapsed.map((group) => canvasGroup(graph, group)),
  ];
  return fresh.map((box) => {
    const old = before.get(box.id);
    if (old === undefined) return box;
    if (!sameContent(old, box)) return { ...old, ...box } as CanvasBox;
    return samePlace(old, box) ? old : ({ ...old, ...box, data: old.data } as CanvasBox);
  });
}

/**
 * The edges of a graph for the canvas. As with the nodes, an edge of `previous` that did not
 * change stays the same object. An edge to a node of a collapsed group ends at the group; an
 * edge inside a collapsed group is not drawn.
 */
export function canvasEdges(
  graph: GraphView,
  previous: readonly TestcaseCanvasEdge[] = [],
): TestcaseCanvasEdge[] {
  const before = new Map(previous.map((edge) => [edge.id, edge]));
  const groupOfNode = new Map(
    collapsedGroups(graph).flatMap(({ group, nodes }) => nodes.map((id) => [id, group.id])),
  );
  /** Where an end of an edge is drawn: at its node, or at the collapsed group of its node. */
  const shown = ([node, pin]: PinRef, side: PinSide): { node: string; handle: string } => {
    const group = groupOfNode.get(node);
    return group === undefined
      ? { node, handle: handleId(side, pin) }
      : { node: groupNodeId(group), handle: handleId(side, groupPinId(node, pin)) };
  };
  const nameOf = (node: string): string => {
    const found = graph.node(node);
    return (
      graph.group(groupOfNode.get(node) ?? "")?.name ?? (found && nodeName(graph, found)) ?? node
    );
  };
  return graph.edges.flatMap(({ kind, from, to }) => {
    const source = shown(from, "output");
    const target = shown(to, "input");
    if (source.node === target.node && groupOf(source.node) !== undefined) return [];
    const id = edgeId({ from, to });
    const pin = graph.pin({ node: from[0], pin: from[1], side: "output" });
    // A data edge has the color of the type it carries.
    const look = pin?.kind === "data" ? `edge-data type-${colorOf(pin.type)}` : `edge-${kind}`;
    // Without it the library would say the ids of the two nodes to a screen reader.
    const ariaLabel = `${nameOf(from[0])} → ${nameOf(to[0])}`;
    const old = before.get(id);
    if (
      old?.class === look &&
      old.source === source.node &&
      old.target === target.node &&
      old.ariaLabel === ariaLabel
    ) {
      return [old];
    }
    return [
      {
        ...old,
        id,
        source: source.node,
        sourceHandle: source.handle,
        target: target.node,
        targetHandle: target.handle,
        class: look,
        ariaLabel,
        data: { kind },
        // The arrow head says which way the execution goes.
        ...(kind === "exec" ? { markerEnd: "arrowclosed" } : {}),
      },
    ];
  });
}

interface Ends {
  readonly from: PinRef;
  readonly to: PinRef;
}

/** The id of an edge on the canvas: the two pins it joins. */
export function edgeId({ from, to }: Ends): string {
  return `${from[0]}.${from[1]}>${to[0]}.${to[1]}`;
}

/** The two pins that a connection of the canvas names, or nothing when it names no pins. */
function endsOf(link: Connection | CanvasEdge): Ends | undefined {
  const from = pinBehind(link.source, link.sourceHandle, "output");
  const to = pinBehind(link.target, link.targetHandle, "input");
  return from === undefined || to === undefined ? undefined : { from, to };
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

/**
 * The command for what the user dragged, with the places where it was dropped. A collapsed group
 * takes its nodes with it: each one moves as far as the group did.
 */
export function moveCommand(
  graph: GraphView,
  moved: readonly { readonly id: string; readonly position: XYPosition }[],
): Command {
  const positions: Record<string, XYPosition> = {};
  for (const { id, position } of moved) {
    const group = graph.group(groupOf(id) ?? "");
    if (group === undefined) {
      positions[id] = { x: position.x, y: position.y };
      continue;
    }
    const inside = graph.nodesIn(group.id);
    const corner = cornerOf(graph, inside);
    for (const member of inside) {
      const place = graph.layout?.nodes[member] ?? { x: 0, y: 0 };
      positions[member] = {
        x: place.x + position.x - corner.x,
        y: place.y + position.y - corner.y,
      };
    }
  }
  return { type: "move_nodes", graph: graph.ref, positions };
}

/**
 * The command that turns the selected nodes: all of them take the direction that the first one
 * does not have. A node that ends up in the direction of its graph follows the graph again.
 */
export function turnCommand(graph: GraphView, selected: readonly CanvasBox[]): Command | undefined {
  // A collapsed group has no direction of its own: it follows its graph.
  const nodes = selected.filter((box) => box.type === NODE_TYPE);
  const first = nodes[0];
  if (first === undefined) return undefined;
  const turned: Orientation = first.data.orientation === "vertical" ? "horizontal" : "vertical";
  return {
    type: "orient_nodes",
    graph: graph.ref,
    nodes: nodes.map((node) => node.id),
    orientation: turned === graph.layout?.orientation ? null : turned,
  };
}

/** The end of the edge the user drags, from what the library says about the start of the drag. */
export function dragStart(start: OnConnectStartParams): PinAddress | undefined {
  const side: PinSide = start.handleType === "source" ? "output" : "input";
  const pin = start.nodeId === null ? undefined : pinBehind(start.nodeId, start.handleId, side);
  return pin === undefined ? undefined : { node: pin[0], pin: pin[1], side };
}

/** A node to add: its type, and its config when the node needs one (a variable, a function). */
export type NewNode = Pick<Node, "type" | "config">;

function addCommand(graph: GraphRef, node: NewNode, { x, y }: XYPosition, id?: string): Command {
  return {
    type: "add_node",
    graph,
    node: id === undefined ? node : { ...node, id },
    position: { x, y },
  };
}

/** A node of a type as `add_node` would add it: the graph with the node, its id and its pins. */
interface Trial {
  readonly graph: GraphView;
  readonly id: string;
  readonly pins: readonly NodePin[];
}

function trial(model: TestcaseModel, graph: GraphRef, node: NewNode): Trial | undefined {
  // The direction of a graph that has no layout yet does not change the pins of a node.
  const outcome = applyCommand(model, addCommand(graph, node, { x: 0, y: 0 }), {
    defaultOrientation: "vertical",
  });
  if (!outcome.ok) return undefined;
  const id = outcome.created[0];
  const view = outcome.model.graph(graph);
  const pins = id === undefined ? undefined : view?.pins(id);
  if (id === undefined || view === undefined || pins?.found !== true) return undefined;
  return { graph: view, id, pins: pins.pins };
}

/**
 * The commands for a node type dropped from the palette, or a node dropped from the outline, as
 * one step. Dropped on an execution edge, a node with an execution input and output goes between
 * the two ends of the edge.
 */
export function dropCommands(
  model: TestcaseModel,
  graph: GraphRef,
  dropped: string | NewNode,
  position: XYPosition,
  edge?: TestcaseCanvasEdge,
): Command[] {
  const node = typeof dropped === "string" ? { type: dropped } : dropped;
  const ends = edge?.data?.kind === "exec" ? endsOf(edge) : undefined;
  const added = ends === undefined ? undefined : trial(model, graph, node);
  const input = added?.pins.find((pin) => pin.kind === "exec" && pin.side === "input");
  const output = added?.pins.find((pin) => pin.kind === "exec" && pin.side === "output");
  if (ends === undefined || added === undefined || input === undefined || output === undefined) {
    return [addCommand(graph, node, position)];
  }
  return [
    addCommand(graph, node, position, added.id),
    { type: "disconnect", graph, ...ends },
    { type: "connect", graph, from: ends.from, to: [added.id, input.id] },
    { type: "connect", graph, from: [added.id, output.id], to: ends.to },
  ];
}

/**
 * The commands that add a node of `type` and connect the edge the user dragged from `end` to the
 * first pin of the node that can take it, as one step. Undefined when no pin of the node can.
 */
export function addConnectedCommands(
  model: TestcaseModel,
  graph: GraphRef,
  type: string,
  position: XYPosition,
  end: PinAddress,
): Command[] | undefined {
  const added = trial(model, graph, { type });
  if (added === undefined) return undefined;
  const link = added.pins
    .filter((pin) => pin.side !== end.side)
    .map((pin): Connection =>
      end.side === "output"
        ? {
            source: end.node,
            sourceHandle: handleId("output", end.pin),
            target: added.id,
            targetHandle: handleId("input", pin.id),
          }
        : {
            source: added.id,
            sourceHandle: handleId("output", pin.id),
            target: end.node,
            targetHandle: handleId("input", end.pin),
          },
    )
    .find((candidate) => canConnect(added.graph, candidate));
  if (link === undefined) return undefined;
  return [addCommand(graph, { type }, position, added.id), ...connectCommands(added.graph, link)];
}

/**
 * The commands that put a reroute point on an edge, with its top left corner at `position`, as one
 * step: the edge then goes through the point.
 */
export function rerouteCommands(
  model: TestcaseModel,
  graph: GraphRef,
  edge: TestcaseCanvasEdge,
  position: XYPosition,
): Command[] {
  const ends = endsOf(edge);
  const type = edge.data?.kind === "exec" ? REROUTE_EXEC : REROUTE;
  const added = ends === undefined ? undefined : trial(model, graph, { type });
  const input = added?.pins.find((pin) => pin.side === "input");
  const output = added?.pins.find((pin) => pin.side === "output");
  if (ends === undefined || added === undefined || input === undefined || output === undefined) {
    return [];
  }
  return [
    addCommand(graph, { type }, position, added.id),
    { type: "disconnect", graph, ...ends },
    { type: "connect", graph, from: ends.from, to: [added.id, input.id] },
    { type: "connect", graph, from: [added.id, output.id], to: ends.to },
  ];
}

/**
 * The commands for the nodes and edges that the user deleted, to run as one step. Removing a
 * node removes its edges too, so those edges get no command of their own.
 */
export function removeCommands(
  graph: GraphView,
  nodes: readonly string[],
  edges: readonly CanvasEdge[],
): Command[] {
  // Deleting a collapsed group deletes the nodes it is drawn for.
  const behind = nodesBehind(graph, nodes);
  // A graph keeps the node it begins at: deleted with other nodes, it is the one that stays.
  // Alone it goes into the command, and the refusal tells the user why it cannot go.
  const others = behind.filter((id) => !isGraphEntry(graph.node(id)?.type ?? ""));
  const removed = new Set(others.length > 0 ? others : behind);
  const commands: Command[] = [];
  for (const edge of edges) {
    const ends = endsOf(edge);
    if (ends === undefined || removed.has(ends.from[0]) || removed.has(ends.to[0])) continue;
    commands.push({ type: "disconnect", graph: graph.ref, ...ends });
  }
  if (removed.size > 0)
    commands.push({ type: "remove_nodes", graph: graph.ref, nodes: [...removed] });
  return commands;
}
