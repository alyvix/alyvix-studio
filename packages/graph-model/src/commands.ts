// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Every change to a test case is one of these commands. A command is plain data, so the canvas,
// the recorder, the converter and the assistant tools can all send the same ones. Applying a
// command never changes the documents it starts from: it gives back new ones, which share
// everything that did not change.

import { checkConnection } from "./compatibility.js";
import { partIssues, type DocumentPart } from "./documents.js";
import type { BuiltinNodeType } from "./generated/spec-data.js";
import type {
  Edge,
  Graph,
  GraphLayout,
  Group,
  InputSource,
  Node,
  Orientation,
  PinDefinition,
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

const editableGroupProperties = ["name", "nodes", "measure", "budget_ms"] as const;

/** A new value for each property to change; null takes an optional property away. */
export type GroupChanges = {
  readonly name?: string;
  /** The nodes of the group from now on. */
  readonly nodes?: readonly string[];
  readonly measure?: NonNullable<Group["measure"]> | null;
  readonly budget_ms?: number | null;
};

const editableFunctionProperties = ["name", "description", "inputs", "outputs", "measure"] as const;

/** A new value for each property to change; null takes an optional property away. */
export type FunctionChanges = {
  readonly name?: string;
  readonly description?: string | null;
  /**
   * The inputs and outputs are the pins of the entry node, of the return nodes and of every call
   * of the function. An edge to a pin that is gone goes with it.
   */
  readonly inputs?: readonly PinDefinition[];
  readonly outputs?: readonly PinDefinition[];
  readonly measure?: NonNullable<TestcaseFunction["measure"]> | null;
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
    }
  | {
      /** Puts a box with a name around nodes that are in no group yet. */
      readonly type: "add_group";
      readonly graph: GraphRef;
      /** Without an id the group gets the first free one of its graph. */
      readonly group: Pick<Group, "name"> & Partial<Pick<Group, "id">>;
      readonly nodes: readonly string[];
    }
  | {
      /** Takes the box away; its nodes stay. */
      readonly type: "remove_group";
      readonly graph: GraphRef;
      readonly group: string;
    }
  | {
      readonly type: "update_group";
      readonly graph: GraphRef;
      readonly group: string;
      readonly changes: GroupChanges;
    }
  | {
      /** Draws a group as one node, or as its nodes again. Only layout.json changes. */
      readonly type: "collapse_group";
      readonly graph: GraphRef;
      readonly group: string;
      readonly collapsed: boolean;
    }
  | {
      /** A new function: an entry node and a return node, connected. */
      readonly type: "add_function";
      /** Without an id the function gets the first free one of the test case. */
      readonly function: { readonly id?: string; readonly name: string };
    }
  | {
      /** Refused while a Call function node of the test case calls the function. */
      readonly type: "remove_function";
      readonly function: string;
    }
  | {
      readonly type: "update_function";
      readonly function: string;
      readonly changes: FunctionChanges;
    };

export type CommandRefusal =
  | "unknown_graph"
  | "unknown_node"
  | "unknown_type"
  | "unknown_input"
  | "unknown_edge"
  | "unknown_group"
  | "unknown_function"
  | "id_in_use"
  | "no_nodes"
  | "node_in_group"
  | "function_in_use"
  | "connection_refused"
  | "invalid_document";

export type CommandOutcome =
  | {
      readonly ok: true;
      readonly model: TestcaseModel;
      /** The ids of the nodes, groups or functions the command added. */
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
type GraphCommand = Extract<Command, { graph: GraphRef }>;
type TestcaseCommand = Exclude<Command, GraphCommand>;

const FUNCTION_ENTRY: BuiltinNodeType = "flow.function_entry";
const FUNCTION_RETURN: BuiltinNodeType = "flow.return";
const CALL_FUNCTION: BuiltinNodeType = "flow.call_function";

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
    if (!("graph" in command)) {
      return { ok: true, created: [], ...testcaseChangeOf(model, command, options) };
    }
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

function changeOf(graph: GraphView, command: GraphCommand, options: CommandOptions): GraphChange {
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
    case "add_group":
      return addGroup(graph, command);
    case "remove_group":
      return removeGroup(graph, command.group);
    case "update_group":
      return updateGroup(graph, command.group, command.changes);
    case "collapse_group":
      return collapseGroup(graph, command.group, command.collapsed, options);
  }
}

/** The change of a command that is about the test case, not about one graph. */
function testcaseChangeOf(
  model: TestcaseModel,
  command: TestcaseCommand,
  options: CommandOptions,
): { model: TestcaseModel; created?: readonly string[] } {
  switch (command.type) {
    case "add_function":
      return addFunction(model, command.function, options);
    case "remove_function":
      return { model: removeFunction(model, command.function) };
    case "update_function":
      return { model: updateFunction(model, command.function, command.changes) };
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
  const id = node.id ?? freeId("n", graph.nodes.length, (taken) => graph.node(taken) !== undefined);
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
  const updated = withChanges(existingNode(graph, nodeId), editableNodeProperties, changes);
  return { content: withNode(graph, checked("node", updated)), repinned: nodeId };
}

function addGroup(
  graph: GraphView,
  { group, nodes }: Extract<Command, { type: "add_group" }>,
): GraphChange {
  const id =
    group.id ?? freeId("g", graph.groups.length, (taken) => graph.group(taken) !== undefined);
  if (graph.group(id) !== undefined) {
    throw new Refused("id_in_use", `This graph already has a group with the id ${id}.`);
  }
  const added = checked("group", { id, name: group.name, nodes: members(graph, nodes) });
  return { content: { ...graph.content, groups: [...graph.groups, added] }, created: [id] };
}

function removeGroup(graph: GraphView, id: string): GraphChange {
  existingGroup(graph, id);
  const content = { ...graph.content, groups: graph.groups.filter((group) => group.id !== id) };
  if (graph.layout?.groups === undefined) return { content };
  const groups = without(graph.layout.groups, (group) => group === id);
  return { content, layout: { ...graph.layout, groups } };
}

function updateGroup(graph: GraphView, id: string, changes: GroupChanges): GraphChange {
  const group = existingGroup(graph, id);
  const nodes = changes.nodes === undefined ? group.nodes : members(graph, changes.nodes, id);
  const updated = checked("group", {
    ...withChanges(group, editableGroupProperties, changes),
    nodes,
  });
  return {
    content: {
      ...graph.content,
      groups: graph.groups.map((other) => (other.id === id ? updated : other)),
    },
  };
}

function collapseGroup(
  graph: GraphView,
  id: string,
  collapsed: boolean,
  options: CommandOptions,
): GraphChange {
  existingGroup(graph, id);
  const layout = layoutOf(graph, options);
  const place = checked("group_place", { ...layout.groups?.[id], collapsed });
  return { layout: { ...layout, groups: { ...layout.groups, [id]: place } } };
}

/** The nodes a group may hold: at least one, all of its graph, none of another group. */
function members(graph: GraphView, ids: readonly string[], groupId?: string): string[] {
  const nodes = [...new Set(ids)];
  if (nodes.length === 0) throw new Refused("no_nodes", "A group needs at least one node.");
  for (const id of nodes) {
    existingNode(graph, id);
    const other = graph.groups.find((group) => group.id !== groupId && group.nodes.includes(id));
    if (other !== undefined) {
      throw new Refused("node_in_group", `The node ${id} is already in the group ${other.name}.`);
    }
  }
  return nodes;
}

function addFunction(
  model: TestcaseModel,
  given: Extract<Command, { type: "add_function" }>["function"],
  options: CommandOptions,
): { model: TestcaseModel; created: readonly string[] } {
  const { testcase, layout } = model;
  const id = checked(
    "identifier",
    given.id ??
      freeId(
        "fn",
        Object.keys(testcase.functions).length,
        (taken) => model.function(taken) !== undefined,
      ),
  );
  if (model.function(id) !== undefined) {
    throw new Refused("id_in_use", `The test case already has a function with the id ${id}.`);
  }
  const added = checked("function", {
    name: given.name,
    inputs: [],
    outputs: [],
    nodes: [
      { id: "n1", type: FUNCTION_ENTRY },
      { id: "n2", type: FUNCTION_RETURN },
    ],
    edges: [{ kind: "exec", from: ["n1", "then"], to: ["n2", "in"] }],
  });
  const orientation = options.defaultOrientation;
  const drawing: GraphLayout = {
    orientation,
    nodes: {
      n1: { x: 0, y: 0 },
      n2: orientation === "vertical" ? { x: 0, y: 200 } : { x: 320, y: 0 },
    },
  };
  return {
    model: model.changed(
      { ...testcase, functions: { ...testcase.functions, [id]: added } },
      { ...layout, functions: { ...layout.functions, [id]: drawing } },
    ),
    created: [id],
  };
}

function removeFunction(model: TestcaseModel, id: string): TestcaseModel {
  existingFunction(model, id);
  if (model.graphs.some((graph) => graph.nodes.some((node) => callsFunction(node, id)))) {
    throw new Refused(
      "function_in_use",
      "This function is still called. Remove its Call function nodes first.",
    );
  }
  const { testcase, layout } = model;
  return model.changed(
    { ...testcase, functions: without(testcase.functions, (other) => other === id) },
    { ...layout, functions: without(layout.functions, (other) => other === id) },
  );
}

function updateFunction(model: TestcaseModel, id: string, changes: FunctionChanges): TestcaseModel {
  const definition = existingFunction(model, id);
  // The nodes and the edges do not change here, so they are not checked again.
  const header = checked("function", {
    ...withChanges(definition, editableFunctionProperties, changes),
    nodes: [],
    edges: [],
  });
  const reserved = model.catalog.get(CALL_FUNCTION)?.data_outputs.map((pin) => pin.id) ?? [];
  for (const [pins, taken] of [
    [header.inputs, []],
    [header.outputs, reserved],
  ] as const) {
    const seen = new Set<string>(taken);
    for (const pin of pins) {
      if (seen.has(pin.id)) {
        throw new Refused("id_in_use", `A function cannot have two pins with the id ${pin.id}.`);
      }
      seen.add(pin.id);
    }
  }
  const { testcase, layout } = model;
  let next = model.changed(
    {
      ...testcase,
      functions: {
        ...testcase.functions,
        [id]: { ...header, nodes: definition.nodes, edges: definition.edges },
      },
    },
    layout,
  );
  if (changes.inputs === undefined && changes.outputs === undefined) return next;
  // The pins of the function are on its entry and return nodes and on every node that calls it.
  for (const graph of next.graphs) {
    const inside = graph.ref.kind === "function" && graph.ref.id === id;
    for (const node of graph.nodes) {
      const ownPins = inside && (node.type === FUNCTION_ENTRY || node.type === FUNCTION_RETURN);
      if (ownPins || callsFunction(node, id)) next = withoutLostPins(next, graph.ref, node.id);
    }
  }
  return next;
}

function callsFunction(node: Node, id: string): boolean {
  return node.type === CALL_FUNCTION && node.config?.["function"] === id;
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
  group: Group;
  group_place: NonNullable<GraphLayout["groups"]>[string];
  function: TestcaseFunction;
  identifier: string;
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

function existingGroup(graph: GraphView, id: string): Group {
  const group = graph.group(id);
  if (group === undefined) throw new Refused("unknown_group", `This graph has no group ${id}.`);
  return group;
}

function existingFunction(model: TestcaseModel, id: string): TestcaseFunction {
  const definition = model.function(id);
  if (definition === undefined) {
    throw new Refused("unknown_function", `The test case has no function ${id}.`);
  }
  return definition;
}

/** The object with its changes: null takes a property away, a property that is not named stays. */
function withChanges(
  target: object,
  properties: readonly string[],
  changes: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const named = new Set(properties);
  const entries = Object.entries(target).filter(
    ([key]) => !named.has(key) || changes[key] !== null,
  );
  for (const property of properties) {
    const value = changes[property];
    if (value !== null && value !== undefined) entries.push([property, value]);
  }
  return Object.fromEntries(entries);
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

/** The first id that is not taken, counting on from the number of things that exist. */
function freeId(prefix: string, count: number, taken: (id: string) => boolean): string {
  for (let number = count + 1; ; number++) {
    if (!taken(`${prefix}${number}`)) return `${prefix}${number}`;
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
