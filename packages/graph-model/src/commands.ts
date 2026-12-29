// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Every change to a test case is one of these commands. A command is plain data, so the canvas,
// the recorder, the converter and the assistant tools can all send the same ones. Applying a
// command never changes the documents it starts from: it gives back new ones, which share
// everything that did not change.

import {
  CALL_FUNCTION,
  canBeAdded,
  checked,
  existingFunction,
  existingNode,
  freeId,
  freeNodeId,
  FUNCTION_ENTRY,
  isGraphEntry,
  newFunctionId,
  FUNCTION_RETURN,
  Refused,
  withoutEmpty,
  withGraph,
  without,
  type GraphChange,
  type GraphContent,
  type Parts,
} from "./command-support.js";
import { checkConnection } from "./compatibility.js";
import { configIssues } from "./documents.js";
import { isStartConfig, startConfig } from "./start-config.js";
import { expandFunction, functionFromNodes } from "./functions.js";
import type {
  Edge,
  GraphLayout,
  Group,
  InputSource,
  Node,
  Orientation,
  Parameter,
  PinDefinition,
  Settings,
  TestcaseFunction,
  Variable,
} from "./generated/spec-types.js";
import type { GraphRef, GraphView, TestcaseModel } from "./model.js";
import { nodeName } from "./names.js";
import {
  parameterTarget,
  variableTarget,
  withNamesKept,
  type NameChange,
  type Target,
} from "./references.js";
import { addScreenshot, removeScreenshot, type DefinitionScreenshot } from "./screenshots.js";
import { literalProblem, type LiteralProblem } from "./values.js";

/** A node and one of its pins, as an edge names them. */
export type PinRef = readonly [node: string, pin: string];

export interface Position {
  readonly x: number;
  readonly y: number;
}

/** Where a new node stands, with what else `layout.json` keeps of it. */
export type Placement = Position &
  Partial<Pick<GraphLayout["nodes"][string], "orientation" | "width" | "height">>;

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
  readonly [Property in EditableNodeProperty]?: Exclude<Node[Property], undefined> | null;
};

const editableGroupProperties = ["name", "parent", "nodes", "measure", "budget_ms"] as const;

/** A new value for each property to change; null takes an optional property away. */
export type GroupChanges = {
  readonly name?: string;
  /** The group that this group lies in from now on; null: in no group. */
  readonly parent?: string | null;
  /**
   * The nodes of the group itself from now on. A node it gets comes from no group or from a
   * group around this one; a node it loses goes to the group around this one.
   */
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

/**
 * A new value for each property to change; null takes `default` or `description` away (so a
 * default of an `any` variable cannot be null). A new name follows into every node that uses it.
 */
export type VariableChanges = {
  readonly name?: string;
  readonly type?: string;
  readonly default?: unknown;
  readonly description?: string | null;
};

export type ParameterChanges = Omit<VariableChanges, "type"> & {
  readonly type?: Parameter["type"];
};

const editableItemProperties = ["name", "type", "default", "description"] as const;

/** New values for some settings of one part; null takes an optional setting away. */
export type SettingChanges<Part> = {
  readonly [Key in keyof Part]?: undefined extends Part[Key]
    ? Exclude<Part[Key], undefined> | null
    : Part[Key];
};

/** The settings to change, by part. A part or a setting that is not named stays as it is. */
export type SettingsChanges = {
  readonly [Part in keyof Settings]?: SettingChanges<Settings[Part]>;
};

const settingsParts = [
  "browser",
  "screenshots",
  "artifacts",
  "measures",
] as const satisfies readonly (keyof Settings)[];

export type Command =
  | {
      /**
       * Adds a node of a node type to a graph. `created` is its id. The node is connected
       * to nothing: its edges are commands of their own.
       */
      readonly type: "add_node";
      readonly graph: GraphRef;
      /**
       * Without an id the node gets the first free one of its graph; a code node, the first
       * one that is free in the whole test case. The version is always the one of its node type.
       */
      readonly node: Pick<Node, "type"> & Partial<Omit<Node, "type" | "version">>;
      readonly position: Placement;
      /** The text of the code file of a new code node: a pasted code node takes its code along. */
      readonly code?: string;
    }
  | {
      /** Takes the nodes away with their edges, their places and their membership of groups. */
      readonly type: "remove_nodes";
      readonly graph: GraphRef;
      readonly nodes: readonly string[];
    }
  | {
      /** Puts nodes at new places on the canvas, by node id. Only layout.json changes. */
      readonly type: "move_nodes";
      readonly graph: GraphRef;
      readonly positions: Readonly<Record<string, Position>>;
    }
  | {
      /** Gives a node a size of its own, such as a comment box; `position` is its new corner. */
      readonly type: "resize_node";
      readonly graph: GraphRef;
      readonly node: string;
      readonly position: Position;
      readonly width: number;
      readonly height: number;
    }
  | {
      /** Turns nodes alone; null gives them the direction of their graph again. */
      readonly type: "orient_nodes";
      readonly graph: GraphRef;
      readonly nodes: readonly string[];
      readonly orientation: Orientation | null;
    }
  | {
      /**
       * Adds an edge from an output pin to an input pin: an execution edge between execution
       * pins, a data edge between data pins. Refused, with the reason, when the pins do not
       * fit (`checkConnection`).
       */
      readonly type: "connect";
      readonly graph: GraphRef;
      readonly from: PinRef;
      readonly to: PinRef;
    }
  | {
      /** Takes away the edge between an output pin and an input pin. */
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
      /** Changes properties of a node: its title, its config, its measure and the like. */
      readonly type: "update_node";
      readonly graph: GraphRef;
      readonly node: string;
      readonly changes: NodeChanges;
    }
  | {
      /**
       * Puts a box with a name around nodes and groups. With `group.parent` the box lies in
       * that group. It takes what lies in no group, in that group or in a group around it.
       */
      readonly type: "add_group";
      readonly graph: GraphRef;
      /** Without an id the group gets the first free one of its graph. */
      readonly group: Pick<Group, "name"> & Partial<Omit<Group, "name" | "nodes">>;
      readonly nodes: readonly string[];
      /** The groups that lie in the new group. */
      readonly groups?: readonly string[];
    }
  | {
      /** Takes the box away; its nodes and its groups stay, in the group that was around it. */
      readonly type: "remove_group";
      readonly graph: GraphRef;
      readonly group: string;
    }
  | {
      /** Changes the name, the place, the nodes or the measure of a group. */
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
      /**
       * Only the canvas gives it, with a group it collapses: how far the boxes on each side of
       * the group stayed behind when it closed. Without it the group keeps none.
       */
      readonly held?: Parts["group_place"]["held"];
      /** The same for each group around it, from the nearest one outwards. */
      readonly heldAround?: Parts["group_place"]["held_around"];
    }
  | {
      /** Adds a function: an entry node and a return node, connected. `created` is its id. */
      readonly type: "add_function";
      /** Without an id the function gets the first free one of the test case. */
      readonly function: { readonly id?: string; readonly name: string };
    }
  | {
      /** Takes a function away. Refused while a Call function node of the test case calls it. */
      readonly type: "remove_function";
      readonly function: string;
    }
  | {
      /** Changes the name, the description, the pins or the measure of a function. */
      readonly type: "update_function";
      readonly function: string;
      readonly changes: FunctionChanges;
    }
  | {
      /**
       * Gives an input or an output of a function another id. The edges and the values of the
       * pin follow it: on the entry node, on the return nodes and on every node that calls the
       * function.
       */
      readonly type: "rename_function_pin";
      readonly function: string;
      readonly side: "inputs" | "outputs";
      /** The id the pin has now. */
      readonly pin: string;
      readonly id: string;
    }
  | {
      /**
       * Moves nodes into a new function and puts a node that calls it in their place. The
       * edges that crossed the border of the nodes become the pins of the function. `created`
       * is the id of the function, then the id of the calling node.
       */
      readonly type: "function_from_nodes";
      readonly graph: GraphRef;
      readonly nodes: readonly string[];
      readonly function: { readonly id?: string; readonly name: string };
    }
  | {
      /** Puts a copy of the nodes of a function in the place of a node that calls it. */
      readonly type: "expand_function";
      readonly graph: GraphRef;
      readonly node: string;
    }
  | {
      /** Adds a variable to the test case, or to the function that `function` names. */
      readonly type: "add_variable";
      readonly function?: string;
      readonly variable: Variable;
    }
  | {
      /** Changes a variable of the test case, or of the function `function` names. */
      readonly type: "update_variable";
      readonly function?: string;
      /** The name of the variable. */
      readonly variable: string;
      readonly changes: VariableChanges;
    }
  | {
      /** Takes a variable away. Refused while a node uses it. */
      readonly type: "remove_variable";
      readonly function?: string;
      readonly variable: string;
    }
  | {
      /** Adds a parameter to the test case: a typed value that a run gets from outside. */
      readonly type: "add_parameter";
      readonly parameter: Parameter;
    }
  | {
      /** Changes a parameter of the test case. */
      readonly type: "update_parameter";
      /** The name of the parameter. */
      readonly parameter: string;
      readonly changes: ParameterChanges;
    }
  | {
      /** Takes a parameter away. Refused while a node or the settings use it. */
      readonly type: "remove_parameter";
      readonly parameter: string;
    }
  | {
      /**
       * Changes the settings of the test case: the browser of a run (engine, viewport, device
       * scale factor, locale, time zone, color scheme, certificate errors, user agent, HTTP
       * credentials, page messages in the log), the run screenshots, the recordings of a run
       * (video, network log, diagnostic trace: off, on_failure or always) and the defaults of the
       * measures. Only the named settings change. The password of the HTTP credentials is the
       * name of a secret parameter, never a value.
       */
      readonly type: "update_settings";
      readonly changes: SettingsChanges;
    }
  | {
      /** A definition screenshot that nodes can name with `screenshot_id`. */
      readonly type: "add_screenshot";
      readonly screenshot: DefinitionScreenshot;
    }
  | {
      /** Takes the screenshot away, and `screenshot_id` from every node that names it. */
      readonly type: "remove_screenshot";
      readonly screenshot: string;
    };

export type CommandRefusal =
  | "unknown_graph"
  | "unknown_node"
  | "unknown_type"
  | "unknown_input"
  | "unknown_edge"
  | "unknown_group"
  | "unknown_function"
  | "unknown_variable"
  | "unknown_parameter"
  | "unknown_screenshot"
  | "id_in_use"
  | "variable_in_use"
  | "parameter_in_use"
  | "name_conflict"
  | "no_nodes"
  | "node_in_group"
  | "group_in_itself"
  | "function_in_use"
  | "fixed_node"
  | "uses_function_variable"
  | "several_entries"
  | "several_exits"
  | "not_a_call"
  | "cannot_expand"
  | "connection_refused"
  | "invalid_document";

export type CommandOutcome =
  | {
      readonly ok: true;
      readonly model: TestcaseModel;
      /** The ids of the nodes, groups or functions the command added. */
      readonly created: readonly string[];
      /** The code that came along with copied code nodes, by the id of the new node. */
      readonly code?: Readonly<Record<string, string>>;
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
  /**
   * The text of the code file of a node, in an editor that keeps code files. A new node never
   * takes an id that still has a file, and the copy of a code node takes the text along.
   */
  readonly codeOf?: (node: string) => string | undefined;
}

type GraphCommand = Extract<Command, { graph: GraphRef }>;
type TestcaseCommand = Exclude<Command, GraphCommand>;
/** A command that changes its graph and nothing else. */
type OneGraphCommand = Exclude<GraphCommand, { type: "function_from_nodes" | "expand_function" }>;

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
    if (command.type === "function_from_nodes") {
      const moved = functionFromNodes(model, graph, command.nodes, command.function, options);
      return { ok: true, ...moved };
    }
    if (command.type === "expand_function") {
      return { ok: true, ...expandFunction(model, graph, command.node, options) };
    }
    const change = changeOf(model, graph, command, options);
    let next = withGraph(model, graph, change);
    if (change.repinned !== undefined) next = withoutLostPins(next, command.graph, change.repinned);
    return {
      ok: true,
      model: next,
      created: change.created ?? [],
      ...(change.code === undefined ? {} : { code: change.code }),
    };
  } catch (error) {
    if (error instanceof Refused)
      return { ok: false, reason: error.reason, message: error.message };
    throw error;
  }
}

function changeOf(
  model: TestcaseModel,
  graph: GraphView,
  command: OneGraphCommand,
  options: CommandOptions,
): GraphChange {
  switch (command.type) {
    case "add_node":
      return addNode(model, graph, command, options);
    case "remove_nodes":
      return removeNodes(graph, command.nodes);
    case "move_nodes":
      return moveNodes(graph, command.positions, options);
    case "resize_node":
      return resizeNode(graph, command, options);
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
      return collapseGroup(graph, command, options);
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
    case "rename_function_pin":
      return { model: renameFunctionPin(model, command) };
    case "add_variable":
    case "update_variable":
    case "remove_variable":
      return { model: changeVariable(model, command) };
    case "add_parameter":
    case "update_parameter":
    case "remove_parameter":
      return { model: changeParameter(model, command) };
    case "update_settings":
      return { model: updateSettings(model, command.changes) };
    case "add_screenshot":
      return { model: addScreenshot(model, command.screenshot) };
    case "remove_screenshot":
      return { model: removeScreenshot(model, command.screenshot) };
  }
}

function addNode(
  model: TestcaseModel,
  graph: GraphView,
  { node, position, code }: Extract<Command, { type: "add_node" }>,
  options: CommandOptions,
): GraphChange {
  const descriptor = graph.catalog.get(node.type);
  if (descriptor === undefined) {
    throw new Refused("unknown_type", `The editor does not know the node type ${node.type}.`);
  }
  if (!canBeAdded(node.type, graph.ref)) {
    throw new Refused(
      "fixed_node",
      isGraphEntry(node.type)
        ? `A graph has one ${descriptor.title} node, and it is already there.`
        : `A ${descriptor.title} node belongs in a function.`,
    );
  }
  const id = node.id ?? freeNodeId(model, graph, node.type, options);
  if (graph.node(id) !== undefined) {
    throw new Refused("id_in_use", `This graph already has a node with the id ${id}.`);
  }
  const config = node.config ?? startConfig(node.type, descriptor.config_schema);
  const added = checked("node", {
    ...node,
    id,
    ...(config === undefined ? {} : { config }),
    // A node without a version is of version 1.
    ...(descriptor.version === 1 ? {} : { version: descriptor.version }),
  });
  const place = checked("node_place", { ...position });
  const layout = layoutOf(graph, options);
  return {
    content: { ...graph.content, nodes: [...graph.nodes, added] },
    layout: { ...layout, nodes: { ...layout.nodes, [id]: place } },
    created: [id],
    ...(code !== undefined && graph.catalog.category(node.type) === "code"
      ? { code: { [id]: code } }
      : {}),
  };
}

function removeNodes(graph: GraphView, ids: readonly string[]): GraphChange {
  const removed = new Set(ids);
  for (const id of removed) {
    const { type } = existingNode(graph, id);
    if (isGraphEntry(type)) {
      const title = graph.catalog.get(type)?.title ?? type;
      throw new Refused("fixed_node", `A graph cannot be without its ${title} node.`);
    }
  }
  // A group is a box around what lies in it: with nothing in it there is no box to draw.
  const groups = withoutEmpty(
    graph.groups.map((group) => ({
      ...group,
      nodes: group.nodes.filter((id) => !removed.has(id)),
    })),
  );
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

function resizeNode(
  graph: GraphView,
  { node, position, width, height }: Extract<Command, { type: "resize_node" }>,
  options: CommandOptions,
): GraphChange {
  existingNode(graph, node);
  const layout = layoutOf(graph, options);
  const place = checked("node_place", {
    ...layout.nodes[node],
    x: position.x,
    y: position.y,
    width,
    height,
  });
  return { layout: { ...layout, nodes: { ...layout.nodes, [node]: place } } };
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
  const pin = graph.pin({ node: nodeId, pin: input, side: "input" });
  if (pin?.kind !== "data") {
    throw new Refused("unknown_input", `This node has no data input with the id ${input}.`);
  }
  const inputs =
    source === null
      ? without(node.inputs ?? {}, (id) => id === input)
      : { ...node.inputs, [input]: source };
  const updated = checked("node", { ...node, inputs });
  if (source !== null && "value" in source) {
    const pins = graph.pins(nodeId);
    const listed = pins.found
      ? pins.descriptor.data_inputs.find((listedPin) => listedPin.id === input)?.values
      : undefined;
    const problem = literalProblem(pin.type, source.value, listed);
    if (problem !== undefined) throw new Refused("invalid_document", literalRefusals[problem]);
  }
  return { content: withNode(graph, updated), repinned: nodeId };
}

const literalRefusals: Readonly<Record<LiteralProblem, string>> = {
  secret: "A secret is never written into the test case: it can only come from a parameter.",
  not_listed: "This input takes only the values its node type lists.",
  wrong_type: "The value does not have the type of this input.",
};

function updateNode(graph: GraphView, nodeId: string, changes: NodeChanges): GraphChange {
  const node = existingNode(graph, nodeId);
  const updated = checked("node", withChanges(node, editableNodeProperties, changes));
  const schema = graph.catalog.get(node.type)?.config_schema;
  if (
    changes.config !== undefined &&
    schema !== undefined &&
    !isStartConfig(node.type, schema, changes.config)
  ) {
    const issue = configIssues(schema, changes.config ?? {})[0];
    if (issue !== undefined) {
      throw new Refused(
        "invalid_document",
        `The settings do not fit the node type (${issue.path}: ${issue.message}).`,
      );
    }
  }
  return { content: withNode(graph, updated), repinned: nodeId };
}

function addGroup(
  graph: GraphView,
  { group, nodes, groups = [] }: Extract<Command, { type: "add_group" }>,
): GraphChange {
  const id =
    group.id ?? freeId("g", graph.groups.length, (taken) => graph.group(taken) !== undefined);
  if (graph.group(id) !== undefined) {
    throw new Refused("id_in_use", `This graph already has a group with the id ${id}.`);
  }
  const parent = group.parent === undefined ? undefined : existingGroup(graph, group.parent);
  const taken = members(graph, nodes, parent);
  const inside = new Set(groups);
  for (const other of inside) movable(graph, existingGroup(graph, other), parent);
  const added = checked("group", { ...group, id, nodes: taken });
  const moved = new Set(taken);
  const others = graph.groups.map((other) => ({
    ...other,
    ...(inside.has(other.id) ? { parent: id } : {}),
    nodes: other.nodes.filter((node) => !moved.has(node)),
  }));
  return {
    content: { ...graph.content, groups: filled(graph, [...others, added]) },
    created: [id],
  };
}

function removeGroup(graph: GraphView, id: string): GraphChange {
  const { parent, nodes } = existingGroup(graph, id);
  // What lay in the group lies in the group that was around it, or in no group.
  const groups = graph.groups.flatMap((group): Group[] => {
    if (group.id === id) return [];
    if (group.id === parent) return [{ ...group, nodes: [...group.nodes, ...nodes] }];
    if (group.parent !== id) return [group];
    return [checked("group", withChanges(group, ["parent"], { parent: parent ?? null }))];
  });
  const content = { ...graph.content, groups };
  if (graph.layout?.groups === undefined) return { content };
  const places = without(graph.layout.groups, (group) => group === id);
  return { content, layout: { ...graph.layout, groups: places } };
}

function updateGroup(graph: GraphView, id: string, changes: GroupChanges): GraphChange {
  const group = existingGroup(graph, id);
  const updated = checked("group", withChanges(group, editableGroupProperties, changes));
  const parent = updated.parent === undefined ? undefined : existingGroup(graph, updated.parent);
  if (updated.parent !== group.parent) movable(graph, group, parent, true);
  // A node it gets leaves the group it was in; a node it loses goes to the group around.
  const nodes =
    changes.nodes === undefined ? group.nodes : members(graph, changes.nodes, parent, id);
  const got = new Set(nodes.filter((node) => !group.nodes.includes(node)));
  const lost = group.nodes.filter((node) => !nodes.includes(node));
  const groups = graph.groups.map((other) => {
    if (other.id === id) return { ...updated, nodes };
    const kept = other.nodes.filter((node) => !got.has(node));
    return { ...other, nodes: other.id === updated.parent ? [...kept, ...lost] : kept };
  });
  return { content: { ...graph.content, groups: filled(graph, groups) } };
}

function collapseGroup(
  graph: GraphView,
  { group: id, collapsed, held, heldAround }: Extract<Command, { type: "collapse_group" }>,
  options: CommandOptions,
): GraphChange {
  existingGroup(graph, id);
  const layout = layoutOf(graph, options);
  // What the group held belongs to the time it was collapsed: every change of that writes it anew.
  const around = heldAround ?? [];
  const place = checked("group_place", {
    ...without(layout.groups?.[id] ?? {}, (key) => key === "held" || key === "held_around"),
    collapsed,
    ...(collapsed && held !== undefined && Object.keys(held).length > 0 ? { held } : {}),
    ...(collapsed && around.some((each) => Object.keys(each).length > 0)
      ? { held_around: around }
      : {}),
  });
  return { layout: { ...layout, groups: { ...layout.groups, [id]: place } } };
}

const EMPTY_GROUP = "A group needs at least one node or one group.";

/** The groups after a change, which may leave no group that had something with nothing in it. */
function filled(graph: GraphView, groups: Group[]): Group[] {
  const full = new Set(withoutEmpty(groups).map((group) => group.id));
  const emptied = groups.find(
    (group) =>
      !full.has(group.id) &&
      (graph.group(group.id) === undefined || graph.nodesIn(group.id).length > 0),
  );
  if (emptied !== undefined) throw new Refused("no_nodes", EMPTY_GROUP);
  return groups;
}

/** Whether what lies in `home` lies in `group` itself, in a group around it, or in no group. */
function within(graph: GraphView, home: string | undefined, group: Group | undefined): boolean {
  if (home === undefined) return true;
  if (group === undefined) return false;
  return home === group.id || graph.groupsAround(group.id).some((around) => around.id === home);
}

/**
 * The nodes a group may get: all of its graph, each in no group, in the group that the group
 * lies in (`parent`) or in a group around that one. `own`: the group itself, which has some of
 * them already.
 */
function members(
  graph: GraphView,
  ids: readonly string[],
  parent: Group | undefined,
  own?: string,
): string[] {
  const nodes = [...new Set(ids)];
  for (const id of nodes) {
    const node = existingNode(graph, id);
    const home = graph.groupOfNode(id);
    if (home === undefined || home.id === own || within(graph, home.id, parent)) continue;
    throw new Refused(
      "node_in_group",
      `The node “${nodeName(graph, node)}” is already in the group ${home.name}.`,
    );
  }
  return nodes;
}

/**
 * Refuses a group that cannot go into the group `parent`: one that lies somewhere else than in
 * no group, in `parent` or around it, and one that `parent` is or lies in. `anywhere`: the
 * group may come from any place, as when the user moves it.
 */
function movable(
  graph: GraphView,
  group: Group,
  parent: Group | undefined,
  anywhere = false,
): void {
  const inItself =
    parent !== undefined &&
    (parent.id === group.id || graph.groupsAround(parent.id).some(({ id }) => id === group.id));
  if (inItself) {
    throw new Refused(
      "group_in_itself",
      `The group ${group.name} cannot lie in itself or in a group inside it.`,
    );
  }
  if (anywhere || within(graph, group.parent, parent)) return;
  const home = graph.group(group.parent ?? "");
  throw new Refused(
    "node_in_group",
    `The group ${group.name} is already in the group ${home?.name ?? group.parent}.`,
  );
}

function addFunction(
  model: TestcaseModel,
  given: Extract<Command, { type: "add_function" }>["function"],
  options: CommandOptions,
): { model: TestcaseModel; created: readonly string[] } {
  const { testcase, layout } = model;
  const id = newFunctionId(model, given.id);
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

/**
 * A graph where a data pin of some nodes has another id: the edges at that pin name the new id,
 * and so does the value of an input.
 */
function withPinRenamed(
  content: GraphContent,
  nodes: ReadonlySet<string>,
  side: "input" | "output",
  pin: string,
  id: string,
): GraphContent {
  if (nodes.size === 0) return content;
  const renamed = ([node, at]: Edge["from"]): Edge["from"] =>
    nodes.has(node) && at === pin ? [node, id] : [node, at];
  return {
    ...content,
    nodes: content.nodes.map((node) => {
      const source = side === "input" && nodes.has(node.id) ? node.inputs?.[pin] : undefined;
      if (source === undefined) return node;
      return {
        ...node,
        inputs: { ...without(node.inputs ?? {}, (key) => key === pin), [id]: source },
      };
    }),
    edges: content.edges.map((edge) => {
      if (edge.kind !== "data") return edge;
      return side === "input"
        ? { ...edge, to: renamed(edge.to) }
        : { ...edge, from: renamed(edge.from) };
    }),
  };
}

function renameFunctionPin(
  model: TestcaseModel,
  { function: functionId, side, pin, id }: Extract<Command, { type: "rename_function_pin" }>,
): TestcaseModel {
  const definition = existingFunction(model, functionId);
  if (!definition[side].some((one) => one.id === pin)) {
    throw new Refused("unknown_input", `The function has no pin with the id ${pin}.`);
  }
  if (id === pin) return model;
  // An input of the function is an output of its entry node and an input of every call; an
  // output is an input of its return nodes and an output of every call.
  const inside = side === "inputs" ? FUNCTION_ENTRY : FUNCTION_RETURN;
  let next = model;
  for (const { ref } of model.graphs) {
    const graph = next.graph(ref);
    if (graph === undefined) continue;
    const ids = (keep: (node: Node) => boolean): Set<string> =>
      new Set(graph.nodes.filter(keep).map((node) => node.id));
    const own = ref.kind === "function" && ref.id === functionId;
    const ends = ids((node) => own && node.type === inside);
    const calls = ids((node) => callsFunction(node, functionId));
    let content = withPinRenamed(
      graph.content,
      ends,
      side === "inputs" ? "output" : "input",
      pin,
      id,
    );
    content = withPinRenamed(content, calls, side === "inputs" ? "input" : "output", pin, id);
    if (content !== graph.content) next = withGraph(next, graph, { content });
  }
  // The list of pins last: it checks the new id, and finds no edge left at the old one.
  const pins = next.function(functionId)?.[side] ?? definition[side];
  return updateFunction(next, functionId, {
    [side]: pins.map((one) => (one.id === pin ? { ...one, id } : one)),
  });
}

type VariableCommand = Extract<
  Command,
  { type: "add_variable" | "update_variable" | "remove_variable" }
>;
type ParameterCommand = Extract<
  Command,
  { type: "add_parameter" | "update_parameter" | "remove_parameter" }
>;

function changeVariable(model: TestcaseModel, command: VariableCommand): TestcaseModel {
  const scope = command.function;
  const definition = scope === undefined ? undefined : existingFunction(model, scope);
  const { items, names } = changedList(
    definition === undefined ? model.testcase.variables : (definition.variables ?? []),
    "variable",
    command.type === "add_variable"
      ? { kind: "add", item: command.variable }
      : command.type === "update_variable"
        ? { kind: "update", name: command.variable, changes: command.changes }
        : { kind: "remove", name: command.variable },
    (name) => variableTarget(scope, name),
  );
  const { testcase, layout } = model;
  const changed =
    scope === undefined || definition === undefined
      ? { ...testcase, variables: items }
      : {
          ...testcase,
          functions: { ...testcase.functions, [scope]: { ...definition, variables: items } },
        };
  return withNamesKept(model, model.changed(changed, layout), names);
}

function changeParameter(model: TestcaseModel, command: ParameterCommand): TestcaseModel {
  const { items, names } = changedList(
    model.testcase.parameters,
    "parameter",
    command.type === "add_parameter"
      ? { kind: "add", item: command.parameter }
      : command.type === "update_parameter"
        ? { kind: "update", name: command.parameter, changes: command.changes }
        : { kind: "remove", name: command.parameter },
    parameterTarget,
  );
  const { testcase, layout } = model;
  return withNamesKept(model, model.changed({ ...testcase, parameters: items }, layout), names);
}

type ListChange<Item> =
  | { readonly kind: "add"; readonly item: Item }
  | { readonly kind: "update"; readonly name: string; readonly changes: VariableChanges }
  | { readonly kind: "remove"; readonly name: string };

/** The variables or parameters of one list after a change, and what the change does to names. */
function changedList<What extends "variable" | "parameter">(
  list: readonly Parts[What][],
  what: What,
  change: ListChange<Parts[What]>,
  target: (name: string) => Target,
): { items: Parts[What][]; names: NameChange } {
  const index = change.kind === "add" ? -1 : list.findIndex((item) => item.name === change.name);
  const old = list[index];
  if (change.kind !== "add" && old === undefined) {
    throw new Refused(
      what === "variable" ? "unknown_variable" : "unknown_parameter",
      `There is no ${what} named ${change.name}.`,
    );
  }
  if (change.kind === "remove") {
    return {
      items: list.filter((_item, at) => at !== index),
      names: { kind: "remove", target: target(change.name), what, name: change.name },
    };
  }
  const item = checkedItem(
    what,
    change.kind === "add"
      ? { ...change.item }
      : withChanges(old ?? {}, editableItemProperties, change.changes),
  );
  if (list.some((other, at) => at !== index && other.name === item.name)) {
    throw new Refused("id_in_use", `There is already a ${what} named ${item.name}.`);
  }
  return {
    items: index === -1 ? [...list, item] : list.map((other, at) => (at === index ? item : other)),
    names:
      old === undefined || old.name === item.name
        ? { kind: "keep" }
        : { kind: "rename", from: target(old.name), to: target(item.name), name: item.name },
  };
}

/** A variable or a parameter whose default, if it has one, is a value of its type. */
function checkedItem<What extends "variable" | "parameter">(
  what: What,
  value: Readonly<Record<string, unknown>>,
): Parts[What] {
  const { default: given, ...rest } = value;
  const { type } = checked(what, rest);
  const problem = "default" in value ? literalProblem(type, given) : undefined;
  if (problem === "secret") {
    throw new Refused(
      "invalid_document",
      "A secret has no default value: its value is never written into the test case.",
    );
  }
  if (problem !== undefined) {
    throw new Refused("invalid_document", `The default value is not a value of the type ${type}.`);
  }
  return checked(what, value);
}

function updateSettings(model: TestcaseModel, changes: SettingsChanges): TestcaseModel {
  const problem = settingsProblem(changes);
  if (problem !== undefined) throw new Refused("invalid_document", problem);
  const { testcase, layout } = model;
  const parts: Record<string, unknown> = { ...testcase.settings };
  for (const part of settingsParts) {
    const given = changes[part];
    if (given !== undefined) {
      parts[part] = withChanges(testcase.settings[part], Object.keys(given), given);
    }
  }
  const settings = checked("settings", parts);
  const credentials = settings.browser.http_credentials;
  // Only new credentials are checked: another change is not refused for a parameter whose type
  // changed since, which the validation of the test case reports.
  if (credentials !== undefined && changes.browser?.http_credentials !== undefined) {
    const name = credentials.password_parameter;
    const parameter = testcase.parameters.find((one) => one.name === name);
    if (parameter === undefined) {
      throw new Refused(
        "unknown_parameter",
        `The password of the HTTP credentials names ${name}, which is not a parameter of the test case. Choose a secret parameter, or add one first.`,
      );
    }
    if (parameter.type !== "secret") {
      throw new Refused(
        "invalid_document",
        `The password of the HTTP credentials must be a secret parameter, and ${name} is of type ${parameter.type}. Choose a secret parameter, or add one first.`,
      );
    }
  }
  return model.changed({ ...testcase, settings }, layout);
}

/**
 * Why a changed setting of the browser is not valid, in words that say what is accepted. The
 * schema of the settings checks everything else.
 */
function settingsProblem({ browser }: SettingsChanges): string | undefined {
  if (browser === undefined) return undefined;
  const { viewport, device_scale_factor: scale, locale, timezone } = browser;
  if (
    viewport !== undefined &&
    ![viewport.width, viewport.height].every((side) => Number.isInteger(side) && side >= 1)
  ) {
    return "The width and the height of the viewport are whole numbers of pixels, 1 or more: for example 1280 and 720.";
  }
  if (scale !== undefined && !(scale > 0)) {
    return "The device scale factor must be a number above 0: 1 for a common screen, 2 for a high-density one.";
  }
  if (locale !== undefined && !accepted(() => Intl.getCanonicalLocales(locale))) {
    return "The locale is not a language tag: write one such as en-US or it-IT.";
  }
  if (
    typeof timezone === "string" &&
    !accepted(() => new Intl.DateTimeFormat("en", { timeZone: timezone }))
  ) {
    return "The time zone is not known: write a name such as Europe/Rome or America/New_York.";
  }
  const origin = browser.http_credentials?.origin;
  if (typeof origin === "string") {
    const written = URL.canParse(origin) ? new URL(origin).origin : "null";
    if (written !== origin) {
      return written === "null"
        ? "The origin of the HTTP credentials is a scheme, a host and a port when needed, for example https://intranet.example.com:8443."
        : `The origin of the HTTP credentials is only a scheme, a host and a port: write ${written}.`;
    }
  }
  return undefined;
}

/** False when the value is refused with a RangeError, as `Intl` does with a wrong tag or zone. */
function accepted(make: () => unknown): boolean {
  try {
    make();
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

function callsFunction(node: Node, id: string): boolean {
  return node.type === CALL_FUNCTION && node.config?.["function"] === id;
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
  return withGraph(model, graph, { content: { ...graph.content, edges } });
}

function existingGroup(graph: GraphView, id: string): Group {
  const group = graph.group(id);
  if (group === undefined) throw new Refused("unknown_group", `This graph has no group ${id}.`);
  return group;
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

function samePin(one: PinRef, other: PinRef): boolean {
  return one[0] === other[0] && one[1] === other[1];
}
