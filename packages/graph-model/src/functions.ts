// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The two commands that move nodes between a graph and a function: "create function from
// selection" and "expand function here". The edges that cross the border of the moved nodes
// become the pins of the function, and the other way round.

import {
  CALL_FUNCTION,
  checked,
  existingNode,
  freeId,
  freeNodeId,
  FUNCTION_ENTRY,
  FUNCTION_RETURN,
  GRAPH_START,
  newFunctionId,
  Refused,
  withGraph,
  without,
  withoutEmpty,
  type GraphContent,
} from "./command-support.js";
import type { CommandOptions } from "./commands.js";
import { dataTypeOfPin } from "./compatibility.js";
import { isTypeVariable, parseDataType } from "./data-types.js";
import type {
  Edge,
  GraphLayout,
  InputSource,
  Node,
  PinDefinition,
  TestcaseFunction,
} from "./generated/spec-types.js";
import type { GraphView, TestcaseModel } from "./model.js";
import { nodeName } from "./names.js";

type Pin = readonly [node: string, pin: string];
type Place = GraphLayout["nodes"][string];

// The execution pins of the function nodes, as their descriptors name them.
const ENTRY_THEN = "then";
const RETURN_IN = "in";
const CALL_IN = "in";
const CALL_THEN = "then";
const CALL_ON_FAILURE = "on_failure";

const FIXED_NODES: ReadonlySet<string> = new Set([GRAPH_START, FUNCTION_ENTRY, FUNCTION_RETURN]);

function edge(kind: Edge["kind"], from: Pin, to: Pin): Edge {
  return { kind, from: [from[0], from[1]], to: [to[0], to[1]] };
}

// A node id has no dot, so the two parts cannot be confused.
const keyOf = ([node, pin]: Pin): string => `${node}.${pin}`;

function execPins(graph: GraphView, node: string, side: "input" | "output"): string[] {
  const pins = graph.pins(node);
  if (!pins.found) return [];
  return pins.pins.filter((pin) => pin.kind === "exec" && pin.side === side).map((pin) => pin.id);
}

/**
 * A node that uses a variable of the function it is in cannot leave that function: outside,
 * the name would mean another variable or none. Expressions are not read: the validation of
 * the runtime reports a name they use that does not exist.
 */
function refuseFunctionVariables(graph: GraphView, node: Node): void {
  const variables = new Set((graph.definition?.variables ?? []).map((variable) => variable.name));
  if (variables.size === 0) return;
  const named = [
    ...Object.values(node.inputs ?? {}).map((source) => ("var" in source ? source.var : undefined)),
    ...Object.values(graph.catalog.get(node.type)?.type_bindings ?? {}).map((binding) =>
      binding.from === "variable" ? node.config?.[binding.config] : undefined,
    ),
  ];
  const used = named.find((name) => typeof name === "string" && variables.has(name));
  if (used !== undefined) {
    throw new Refused(
      "uses_function_variable",
      `The node “${nodeName(graph, node)}” uses the variable ${String(used)} of this function.`,
    );
  }
}

/** The type a function pin takes from the edge it replaces: a concrete one when an end has it. */
function typeOfCrossing(graph: GraphView, crossing: Edge): string {
  const ends = [
    { node: crossing.from[0], pin: crossing.from[1], side: "output" },
    { node: crossing.to[0], pin: crossing.to[1], side: "input" },
  ] as const;
  for (const end of ends) {
    const type = dataTypeOfPin(graph, end);
    if (type !== undefined && !isTypeVariable(parseDataType(type).element)) return type;
  }
  return "any";
}

interface Crossing {
  readonly pin: PinDefinition;
  /** The edges the pin replaces: all of them start at the same output pin. */
  readonly edges: readonly [Edge, ...Edge[]];
}

/** One function pin for each output pin that the crossing data edges start from. */
function crossings(
  graph: GraphView,
  edges: readonly Edge[],
  nameOf: (first: Edge) => string,
  reserved: readonly string[],
): Crossing[] {
  const bySource = new Map<string, [Edge, ...Edge[]]>();
  for (const crossing of edges) {
    const known = bySource.get(keyOf(crossing.from));
    if (known === undefined) bySource.set(keyOf(crossing.from), [crossing]);
    else known.push(crossing);
  }
  const taken = new Set(reserved);
  return [...bySource.values()].map((group) => {
    const name = nameOf(group[0]);
    let id = name;
    for (let number = 2; taken.has(id); number++) id = `${name}_${number}`;
    taken.add(id);
    return { pin: { id, type: typeOfCrossing(graph, group[0]) }, edges: group };
  });
}

/** The smallest box around the places, or a point at the origin when there is none. */
function boxOf(places: readonly Place[]): {
  left: number;
  top: number;
  right: number;
  bottom: number;
} {
  if (places.length === 0) return { left: 0, top: 0, right: 0, bottom: 0 };
  return {
    left: Math.min(...places.map((place) => place.x)),
    top: Math.min(...places.map((place) => place.y)),
    right: Math.max(...places.map((place) => place.x)),
    bottom: Math.max(...places.map((place) => place.y)),
  };
}

/**
 * Moves nodes into a new function and puts a Call function node in their place. A data edge
 * that crossed the border of the nodes becomes an input or an output of the function, named
 * after the pin of the moved node.
 */
export function functionFromNodes(
  model: TestcaseModel,
  graph: GraphView,
  ids: readonly string[],
  given: { readonly id?: string; readonly name: string },
  options: CommandOptions,
): { model: TestcaseModel; created: readonly string[] } {
  const moved = new Set(ids);
  if (moved.size === 0) throw new Refused("no_nodes", "A function needs at least one node.");
  for (const id of moved) {
    const node = existingNode(graph, id);
    if (FIXED_NODES.has(node.type)) {
      throw new Refused(
        "fixed_node",
        "A Start, Function entry or Return node cannot be moved into a function.",
      );
    }
    refuseFunctionVariables(graph, node);
  }
  const functionId = newFunctionId(model, given.id);

  const inside: Edge[] = [];
  const entering: Edge[] = [];
  const leaving: Edge[] = [];
  const kept: Edge[] = [];
  for (const one of graph.edges) {
    const from = moved.has(one.from[0]);
    const to = moved.has(one.to[0]);
    (from && to ? inside : to ? entering : from ? leaving : kept).push(one);
  }
  const execIn = entering.filter((one) => one.kind === "exec");
  const execOut = leaving.filter((one) => one.kind === "exec");
  if (new Set(execIn.map((one) => keyOf(one.to))).size > 1) {
    throw new Refused(
      "several_entries",
      "The execution enters these nodes at more than one pin, and a function has one entry.",
    );
  }
  if (new Set(execOut.map((one) => keyOf(one.to))).size > 1) {
    throw new Refused(
      "several_exits",
      "The execution leaves these nodes towards more than one pin, and a call goes on at one.",
    );
  }

  const entryId = freeId("n", moved.size, (id) => moved.has(id));
  const returnId = freeId("n", moved.size, (id) => moved.has(id) || id === entryId);
  const callId = freeId("n", graph.nodes.length, (id) => graph.node(id) !== undefined);
  const reserved = model.catalog.get(CALL_FUNCTION)?.data_outputs.map((pin) => pin.id) ?? [];
  const inputs = crossings(
    graph,
    entering.filter((one) => one.kind === "data"),
    (first) => first.to[1],
    [],
  );
  const outputs = crossings(
    graph,
    leaving.filter((one) => one.kind === "data"),
    (first) => first.from[1],
    reserved,
  );

  // Where the function starts: where the execution entered, or the one node that nothing leads to.
  const withoutLead = [...moved].filter(
    (id) =>
      execPins(graph, id, "input").length > 0 &&
      !inside.some((one) => one.kind === "exec" && one.to[0] === id),
  );
  const loneStart = withoutLead.length === 1 ? withoutLead[0] : undefined;
  const loneStartPin = loneStart === undefined ? undefined : execPins(graph, loneStart, "input")[0];
  const start: Pin | undefined =
    execIn[0]?.to ??
    (loneStart === undefined || loneStartPin === undefined ? undefined : [loneStart, loneStartPin]);
  // Where it returns: where the execution left, or the one node whose first output leads nowhere.
  const openEnds = [...moved].flatMap((id): Pin[] => {
    const first = execPins(graph, id, "output")[0];
    const open =
      first !== undefined && graph.edgesOf({ node: id, pin: first, side: "output" }).length === 0;
    return open ? [[id, first]] : [];
  });
  const ends: readonly Pin[] =
    execOut.length > 0 ? execOut.map((one) => one.from) : openEnds.length === 1 ? openEnds : [];

  const withExecution = [...moved].some(
    (id) => execPins(graph, id, "input").length + execPins(graph, id, "output").length > 0,
  );

  const definition = checked("function", {
    name: given.name,
    inputs: inputs.map((input) => input.pin),
    outputs: outputs.map((output) => output.pin),
    nodes: [],
    edges: [],
  });
  // A group goes along when everything inside it does. It leaves a group around it that stays.
  const going = new Set(
    graph.groups.flatMap(({ id }) =>
      graph.nodesIn(id).every((node) => moved.has(node)) ? [id] : [],
    ),
  );
  const movedGroups = graph.groups
    .filter(({ id }) => going.has(id))
    .map((group) => {
      if (group.parent === undefined || going.has(group.parent)) return group;
      const top = { ...group };
      delete top.parent;
      return top;
    });
  // The call lies where the nodes lay: in the innermost group that all of them were in.
  const home = graph.groups
    .filter(
      ({ id }) => !going.has(id) && [...moved].every((node) => graph.nodesIn(id).includes(node)),
    )
    .sort((one, other) => graph.groupsAround(other.id).length - graph.groupsAround(one.id).length)
    .at(0);
  const added: TestcaseFunction = {
    ...definition,
    nodes: [
      { id: entryId, type: FUNCTION_ENTRY },
      ...graph.nodes.filter((node) => moved.has(node.id)),
      { id: returnId, type: FUNCTION_RETURN },
    ],
    edges: [
      ...inside,
      ...(start === undefined ? [] : [edge("exec", [entryId, ENTRY_THEN], start)]),
      ...ends.map((end) => edge("exec", end, [returnId, RETURN_IN])),
      // Nodes without execution pins: the function only works out its outputs.
      ...(withExecution ? [] : [edge("exec", [entryId, ENTRY_THEN], [returnId, RETURN_IN])]),
      ...inputs.flatMap(({ pin, edges }) =>
        edges.map((one) => edge("data", [entryId, pin.id], one.to)),
      ),
      ...outputs.map(({ pin, edges }) => edge("data", edges[0].from, [returnId, pin.id])),
    ],
    ...(movedGroups.length === 0 ? {} : { groups: movedGroups }),
  };

  const call = checked("node", {
    id: callId,
    type: CALL_FUNCTION,
    config: { function: functionId },
  });
  const firstExit = execOut[0];
  const content: GraphContent = {
    ...graph.content,
    nodes: [...graph.nodes.filter((node) => !moved.has(node.id)), call],
    edges: [
      ...kept,
      ...execIn.map((one) => edge("exec", one.from, [callId, CALL_IN])),
      ...(firstExit === undefined ? [] : [edge("exec", [callId, CALL_THEN], firstExit.to)]),
      ...inputs.map(({ pin, edges }) => edge("data", edges[0].from, [callId, pin.id])),
      ...outputs.flatMap(({ pin, edges }) =>
        edges.map((one) => edge("data", [callId, pin.id], one.to)),
      ),
    ],
    ...(graph.content.groups === undefined
      ? {}
      : {
          groups: graph.groups
            .filter(({ id }) => !going.has(id))
            .map((group) => ({
              ...group,
              nodes: [
                ...group.nodes.filter((id) => !moved.has(id)),
                ...(group === home ? [callId] : []),
              ],
            })),
        }),
  };

  // The nodes keep their places in the function; the call takes the corner of their box.
  const orientation = graph.layout?.orientation ?? options.defaultOrientation;
  const places = graph.layout?.nodes ?? {};
  const movedPlaces = without(places, (id) => !moved.has(id));
  const box = boxOf(Object.values(movedPlaces));
  const vertical = orientation === "vertical";
  const groupPlaces = graph.layout?.groups ?? {};
  const isMovedGroup = (id: string): boolean => going.has(id);
  const movedGroupPlaces = without(groupPlaces, (id) => !isMovedGroup(id));
  const drawing: GraphLayout = {
    orientation,
    nodes: {
      ...movedPlaces,
      [entryId]: vertical ? { x: box.left, y: box.top - 160 } : { x: box.left - 320, y: box.top },
      [returnId]: vertical
        ? { x: box.left, y: box.bottom + 200 }
        : { x: box.right + 320, y: box.top },
    },
    ...(Object.keys(movedGroupPlaces).length === 0 ? {} : { groups: movedGroupPlaces }),
  };
  const layout: GraphLayout = {
    ...graph.layout,
    orientation,
    nodes: { ...without(places, (id) => moved.has(id)), [callId]: { x: box.left, y: box.top } },
    ...(graph.layout?.groups === undefined ? {} : { groups: without(groupPlaces, isMovedGroup) }),
  };

  const next = withGraph(model, graph, { content, layout });
  return {
    model: next.changed(
      { ...next.testcase, functions: { ...next.testcase.functions, [functionId]: added } },
      { ...next.layout, functions: { ...next.layout.functions, [functionId]: drawing } },
    ),
    created: [functionId, callId],
  };
}

/** What feeds a data input: an output pin, a source written in the node, or nothing. */
type Feed = { readonly from: Pin } | { readonly source: InputSource } | undefined;

/**
 * Puts a copy of the nodes of a function in the place of a node that calls it. The function
 * stays. Refused when the copy would not do what the call does. `code` is the code of the
 * copied code nodes, by the id of the copy.
 */
export function expandFunction(
  model: TestcaseModel,
  graph: GraphView,
  callId: string,
  options: CommandOptions,
): { model: TestcaseModel; created: readonly string[]; code: Readonly<Record<string, string>> } {
  const call = existingNode(graph, callId);
  const functionId = call.type === CALL_FUNCTION ? call.config?.["function"] : undefined;
  const source =
    typeof functionId === "string" ? model.graph({ kind: "function", id: functionId }) : undefined;
  if (source?.definition === undefined) {
    throw new Refused("not_a_call", "Only a node that calls a function can be expanded.");
  }
  const cannot = (why: string): Refused => new Refused("cannot_expand", why);

  const entries = source.nodes.filter((node) => node.type === FUNCTION_ENTRY);
  const returns = source.nodes.filter((node) => node.type === FUNCTION_RETURN);
  const entry = entries[0];
  if (entry === undefined || entries.length > 1) {
    throw cannot("The function must have one Function entry node.");
  }
  const callEdges = graph.edgesOfNode(callId);
  if (callEdges.some((one) => one.from[0] === one.to[0])) {
    throw cannot("The call is connected to itself.");
  }
  const into = (pin: string): Edge[] =>
    callEdges.filter((one) => one.to[0] === callId && one.to[1] === pin);
  const outOf = (pin: string): Edge[] =>
    callEdges.filter((one) => one.from[0] === callId && one.from[1] === pin);
  if (outOf(CALL_ON_FAILURE).length > 0) {
    throw cannot(
      "The failure output of the call is connected: the nodes of the function have no single failure output.",
    );
  }
  const ownOutputs = model.catalog.get(CALL_FUNCTION)?.data_outputs.map((pin) => pin.id) ?? [];
  if (ownOutputs.some((pin) => outOf(pin).length > 0)) {
    throw cannot("Another node uses the measure of the call.");
  }
  const outputs = source.definition.outputs.map((pin) => pin.id);
  if (returns.length > 1 && outputs.some((pin) => outOf(pin).length > 0)) {
    throw cannot(
      "The function has more than one Return node, and an input takes its value from one place.",
    );
  }
  // A measure and a time budget of the whole call can live on only as those of a group.
  const callGroup = graph.groupOfNode(callId);
  const budgeted = call.measure !== undefined || call.timeout_ms !== undefined;

  const copied = source.nodes.filter(
    (node) => node.type !== FUNCTION_ENTRY && node.type !== FUNCTION_RETURN,
  );
  const taken = new Set<string>();
  const ids = new Map<string, string>();
  const code: Record<string, string> = {};
  for (const node of copied) {
    refuseFunctionVariables(source, node);
    const id = freeNodeId(model, graph, node.type, options, (other) => taken.has(other));
    taken.add(id);
    ids.set(node.id, id);
    const text = options.codeOf?.(node.id);
    if (text !== undefined) code[id] = text;
  }
  const isReturn = (id: string): boolean => returns.some((node) => node.id === id);
  const copyOf = ([node, pin]: Pin): Pin | undefined => {
    const id = ids.get(node);
    return id === undefined ? undefined : [id, pin];
  };

  // What feeds each input of the call from outside, and each output of the function from inside.
  const feedOfInput = (pin: string): Feed => {
    const outer = into(pin)[0];
    if (outer !== undefined) return { from: outer.from };
    const written = call.inputs?.[pin];
    return written === undefined ? undefined : { source: written };
  };
  const feedOfOutput = (pin: string): Feed => {
    const last = returns[0];
    if (last === undefined) return undefined;
    const inner = source.edgesOf({ node: last.id, pin, side: "input" })[0];
    if (inner === undefined) {
      const written = last.inputs?.[pin];
      return written === undefined ? undefined : { source: written };
    }
    if (inner.from[0] === entry.id) return feedOfInput(inner.from[1]);
    const from = copyOf(inner.from);
    return from === undefined ? undefined : { from };
  };

  const edges: Edge[] = graph.edges.filter((one) => one.from[0] !== callId && one.to[0] !== callId);
  // Sources written into nodes, by node id and input pin.
  const written = new Map<string, Record<string, InputSource>>();
  const feed = (kind: Edge["kind"], what: Feed, to: Pin): void => {
    if (what === undefined) return;
    if ("from" in what) edges.push(edge(kind, what.from, to));
    else written.set(to[0], { ...written.get(to[0]), [to[1]]: what.source });
  };

  const next = outOf(CALL_THEN)[0]?.to;
  for (const one of source.edges) {
    const fromEntry = one.from[0] === entry.id;
    const toReturn = isReturn(one.to[0]);
    const from = copyOf(one.from);
    const to = copyOf(one.to);
    if (one.kind === "exec") {
      const target = toReturn ? next : to;
      if (target === undefined) continue;
      if (fromEntry) {
        for (const outer of into(CALL_IN)) edges.push(edge("exec", outer.from, target));
      } else if (from !== undefined) {
        edges.push(edge("exec", from, target));
      }
    } else if (!toReturn && to !== undefined) {
      const inner: Feed = from === undefined ? undefined : { from };
      feed("data", fromEntry ? feedOfInput(one.from[1]) : inner, to);
    }
  }
  for (const pin of outputs) {
    for (const outer of outOf(pin)) feed("data", feedOfOutput(pin), outer.to);
  }

  const withWritten = (node: Node): Node => {
    const sources = written.get(node.id);
    return sources === undefined ? node : { ...node, inputs: { ...node.inputs, ...sources } };
  };
  const copies = copied.map((node) =>
    withWritten(checked("node", { ...node, id: ids.get(node.id) })),
  );
  const created = copies.map((node) => node.id);

  // The copies lie where the call lay. The ones in a group of the function lie in a copy of it.
  const takenGroups = new Set(graph.groups.map((group) => group.id));
  const freeGroupId = (): string => {
    const id = freeId("g", takenGroups.size, (other) => takenGroups.has(other));
    takenGroups.add(id);
    return id;
  };
  const whole =
    budgeted && created.length > 0
      ? checked("group", {
          id: freeGroupId(),
          name: source.definition.name,
          ...(callGroup === undefined ? {} : { parent: callGroup.id }),
          nodes: [],
          ...(call.measure === undefined ? {} : { measure: call.measure }),
          ...(call.timeout_ms === undefined ? {} : { budget_ms: call.timeout_ms }),
        })
      : undefined;
  const around = whole ?? callGroup;
  const loose = copied.flatMap((node) =>
    source.groupOfNode(node.id) === undefined ? (ids.get(node.id) ?? []) : [],
  );
  const groupIds = new Map(source.groups.map((group) => [group.id, freeGroupId()]));
  const groups = withoutEmpty([
    ...graph.groups.map((group) => {
      const nodes = group.nodes.filter((id) => id !== callId);
      return { ...group, nodes: group === around ? [...nodes, ...loose] : nodes };
    }),
    ...(whole === undefined ? [] : [{ ...whole, nodes: loose }]),
    ...source.groups.map((group) => {
      const parent = groupIds.get(group.parent ?? "") ?? around?.id;
      return checked("group", {
        ...group,
        id: groupIds.get(group.id),
        nodes: group.nodes.flatMap((node) => ids.get(node) ?? []),
        ...(parent === undefined ? {} : { parent }),
      });
    }),
  ]);

  const content: GraphContent = {
    ...graph.content,
    nodes: [...graph.nodes.filter((node) => node.id !== callId).map(withWritten), ...copies],
    edges,
    ...(graph.content.groups === undefined && groups.length === 0 ? {} : { groups }),
  };
  if (graph.layout === undefined) {
    return { model: withGraph(model, graph, { content }), created, code };
  }

  // The copies keep their places among themselves; the corner of their box goes where the call was.
  const innerPlaces = source.layout?.nodes ?? {};
  const copiedPlaces = copied.flatMap((node): [string, Place][] => {
    const place = innerPlaces[node.id];
    const id = ids.get(node.id);
    return place === undefined || id === undefined ? [] : [[id, place]];
  });
  const box = boxOf(copiedPlaces.map(([, place]) => place));
  const corner = graph.layout.nodes[callId] ?? { x: 0, y: 0 };
  const keptGroups = new Set(groups.map((group) => group.id));
  const groupPlaces = {
    ...without(graph.layout.groups ?? {}, (id) => !keptGroups.has(id)),
    ...Object.fromEntries(
      Object.entries(source.layout?.groups ?? {}).flatMap(([id, place]) => {
        const copy = groupIds.get(id);
        return copy === undefined || !keptGroups.has(copy) ? [] : [[copy, place]];
      }),
    ),
  };
  const layout: GraphLayout = {
    ...graph.layout,
    nodes: {
      ...without(graph.layout.nodes, (id) => id === callId),
      ...Object.fromEntries(
        copiedPlaces.map(([id, place]) => [
          id,
          { ...place, x: place.x - box.left + corner.x, y: place.y - box.top + corner.y },
        ]),
      ),
    },
    ...(graph.layout.groups === undefined && Object.keys(groupPlaces).length === 0
      ? {}
      : { groups: groupPlaces }),
  };
  return { model: withGraph(model, graph, { content, layout }), created, code };
}
