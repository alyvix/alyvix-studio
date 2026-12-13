// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Puts the nodes of a recording into a graph: each `record.action` event of the session protocol
// becomes commands of the editor. A new node goes on the execution edge that leaves the last
// recorded node (at first the anchor), as a node dropped on that edge: what followed the anchor
// stays connected after the new nodes. The commands check the node, its inputs and a new
// parameter as they check any other change, so an event of another shape changes nothing.

import {
  freeId,
  isGraphEntry,
  newScreenshotId,
  type Command,
  type DefinitionScreenshot,
  type GraphRef,
  type GraphView,
  type InputSource,
  type Node,
  type Parameter,
  type PinRef,
  type Position,
  type TestcaseModel,
} from "@alyvix/graph-model";
import type { JsonObject, JsonValue } from "../host/index.js";

/** Where the nodes of one recording go, and what the recording has put there so far. */
export interface RecordingPlace {
  readonly graph: GraphRef;
  /** The node the first recorded node goes after. */
  readonly anchor: string;
  /** "Replace the rest": the nodes that followed the anchor are left unplugged. */
  readonly replaceRest: boolean;
  /** A group for each page of the site. */
  readonly groupByPage: boolean;
  /** The id in the model of each recorded node, by its id in the recording, in their order. */
  readonly ids: ReadonlyMap<string, string>;
  /** With `groupByPage`, the group of the page that is recorded now. */
  readonly group?: string | undefined;
  /** The type of the last recorded node. */
  readonly lastType?: string | undefined;
}

/** How large a node is on the canvas. */
export interface NodeSize {
  readonly width: number;
  readonly height: number;
}

/** The size of a node of the graph of a recording, when the canvas has measured it. */
export type SizeOf = (node: string) => NodeSize | undefined;

const GOTO = "web.goto";
const EXPECT_URL = "web.expect_url";
/** The room between a recorded node and the next one, as "Tidy up" leaves it between layers. */
const GAP = 80;
/** The size taken for a node that the canvas has not measured. */
const UNMEASURED: NodeSize = { width: 240, height: 160 };

/** How far the node after `node` starts from it, along the direction of the graph. */
function stepAfter(
  node: string | undefined,
  vertical: boolean,
  sizeOf: SizeOf | undefined,
): number {
  const size = (node === undefined ? undefined : sizeOf?.(node)) ?? UNMEASURED;
  return (vertical ? size.height : size.width) + GAP;
}
const MAX_GROUP_NAME = 200;

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The node a recording starts after: `node` when the graph has it, or else the last node of the
 * chain of first execution outputs that begins at the start of the graph.
 */
export function anchorOf(graph: GraphView, node?: string): string | undefined {
  if (node !== undefined && graph.node(node) !== undefined) return node;
  let current = graph.nodes.find(({ type }) => isGraphEntry(type))?.id;
  const seen = new Set<string>();
  while (current !== undefined) {
    seen.add(current);
    const next = following(graph, current)?.[0];
    if (next === undefined || seen.has(next)) return current;
    current = next;
  }
  return undefined;
}

/**
 * The browser settings of the test case in the editor, for a recording in a new browser. The
 * runtime may hold another test case, or none: with these settings a picture of the recording has
 * the size that a run of this test case gives.
 */
export function browserSettings(model: TestcaseModel): JsonObject {
  // The settings follow the schema of the test case, so they are JSON.
  return model.testcase.settings.browser as unknown as JsonObject;
}

/** The address a new recording proposes: the one of the first Go to node, when it is written in. */
export function startAddress(graph: GraphView | undefined): string {
  const url = graph?.nodes.find(({ type }) => type === GOTO)?.inputs?.["url"];
  return url !== undefined && "value" in url && typeof url.value === "string" ? url.value : "";
}

/** The first execution output of a node, as an edge names it. */
function execOutput(graph: GraphView, node: string): PinRef | undefined {
  const type = graph.node(node)?.type;
  const pin = type === undefined ? undefined : graph.catalog.get(type)?.exec?.outputs[0];
  return pin === undefined ? undefined : [node, pin];
}

/** The input pin at the end of the edge that leaves the first execution output of a node. */
function following(graph: GraphView, node: string): PinRef | undefined {
  const from = execOutput(graph, node);
  if (from === undefined) return undefined;
  return graph.edgesOf({ node, pin: from[1], side: "output" })[0]?.to;
}

/**
 * The commands of one `record.action` event and the place after them, as one step. Undefined
 * when the event is left out: it has another shape, or it changes a node the user deleted.
 * With `sizeOf`, the new node starts below the whole node before it, whatever its height.
 */
export function recordedAction(
  model: TestcaseModel,
  place: RecordingPlace,
  params: JsonObject,
  sizeOf?: SizeOf,
): { commands: Command[]; place: RecordingPlace } | undefined {
  const graph = model.graph(place.graph);
  const node = params["node"];
  if (graph === undefined || !isObject(node)) return undefined;
  const recordedId = node["id"];
  const type = node["type"];
  const inputs = isObject(node["inputs"]) ? node["inputs"] : {};
  if (typeof recordedId !== "string" || typeof type !== "string") return undefined;

  const commands: Command[] = [];
  const parameter = params["parameter"];
  if (
    isObject(parameter) &&
    !model.testcase.parameters.some(({ name }) => name === parameter["name"])
  ) {
    // `add_parameter` checks it against the schema of a parameter.
    commands.push({ type: "add_parameter", parameter: parameter as unknown as Parameter });
  }

  const replaces = params["replaces"];
  if (typeof replaces === "string") {
    const id = place.ids.get(replaces);
    if (id === undefined || graph.node(id) === undefined) return undefined;
    for (const [input, source] of Object.entries(inputs)) {
      // `set_input` checks the source against the input of the node type.
      commands.push({
        type: "set_input",
        graph: place.graph,
        node: id,
        input,
        source: source as unknown as InputSource,
      });
    }
    return { commands, place };
  }

  const exists = (id: string): boolean => graph.node(id) !== undefined;
  // The last recorded node that is still there; the user may delete nodes while recording.
  const tail =
    [...place.ids.values()].reverse().find(exists) ??
    (exists(place.anchor) ? place.anchor : undefined);
  const id = freeId("n", graph.nodes.length, exists);
  const vertical = (graph.layout?.orientation ?? "vertical") === "vertical";
  const corner = tail === undefined ? undefined : placeOf(graph, tail);
  const step = stepAfter(tail, vertical, sizeOf);
  const at: Position =
    corner === undefined
      ? { x: 0, y: 0 }
      : vertical
        ? { x: corner.x, y: corner.y + step }
        : { x: corner.x + step, y: corner.y };
  const added = Object.fromEntries(
    Object.entries(node).filter(([key]) => key !== "id" && key !== "version"),
  );
  // The picture of the page before the action. A later event that `replaces` the node keeps the
  // first one: the runtime writes a new picture of the same node into the same file.
  const shot = params["screenshot"];
  const screenshot = isObject(shot) ? newScreenshotId(model) : undefined;
  if (screenshot !== undefined) {
    // `add_screenshot` checks it against the schema of an entry of the index.
    commands.push({
      type: "add_screenshot",
      screenshot: { ...(shot as unknown as DefinitionScreenshot), id: screenshot },
    });
  }
  // `add_node` checks the node against the schema of a node.
  commands.push({
    type: "add_node",
    graph: place.graph,
    node: {
      ...(added as unknown as Pick<Node, "type">),
      id,
      ...(screenshot === undefined ? {} : { screenshot_id: screenshot }),
    },
    position: at,
  });

  const exec = graph.catalog.get(type)?.exec;
  const input = exec?.inputs[0];
  const output = exec?.outputs[0];
  const from = tail === undefined ? undefined : execOutput(graph, tail);
  if (tail !== undefined && from !== undefined && input !== undefined) {
    const next = following(graph, tail);
    if (next !== undefined)
      commands.push({ type: "disconnect", graph: place.graph, from, to: next });
    commands.push({ type: "connect", graph: place.graph, from, to: [id, input] });
    const carried = place.replaceRest && tail === place.anchor ? undefined : next;
    if (carried !== undefined && output !== undefined) {
      commands.push({ type: "connect", graph: place.graph, from: [id, output], to: carried });
      // The new node is not on the canvas yet: `restMoved` gives the rest its last place.
      const fixed = new Set([place.anchor, ...place.ids.values()]);
      const edge = (vertical ? at.y : at.x) + stepAfter(undefined, vertical, sizeOf);
      const moved = movedAway(graph, carried[0], edge, fixed);
      if (moved !== undefined) commands.push(moved);
    }
  }

  let group = place.group;
  if (place.groupByPage) {
    const current = group === undefined ? undefined : graph.group(group);
    if (type === GOTO || (type === EXPECT_URL && place.lastType !== GOTO)) {
      group = freeId("g", graph.groups.length, (taken) => graph.group(taken) !== undefined);
      const url = inputs["url"];
      const address = isObject(url) && typeof url["value"] === "string" ? url["value"] : "";
      const name = address.slice(0, MAX_GROUP_NAME) || type;
      commands.push({
        type: "add_group",
        graph: place.graph,
        group: { id: group, name },
        nodes: [id],
      });
    } else if (current !== undefined) {
      commands.push({
        type: "update_group",
        graph: place.graph,
        group: current.id,
        changes: { nodes: [...current.nodes, id] },
      });
    }
  }

  return {
    commands,
    place: { ...place, ids: new Map(place.ids).set(recordedId, id), group, lastType: type },
  };
}

/**
 * At the end of a recording: moves the nodes that follow the last recorded node away from it,
 * when it turned out to be larger than the room they left for it. A node that the user put
 * beside the last recorded node, or before it, is not under it and stays where it is.
 */
export function restMoved(
  model: TestcaseModel,
  place: RecordingPlace,
  sizeOf: SizeOf,
): Command | undefined {
  const graph = model.graph(place.graph);
  const last = [...place.ids.values()].reverse().find((id) => graph?.node(id) !== undefined);
  const corner = graph === undefined || last === undefined ? undefined : placeOf(graph, last);
  if (graph === undefined || last === undefined || corner === undefined) return undefined;
  const next = following(graph, last);
  const first = next === undefined ? undefined : placeOf(graph, next[0]);
  if (next === undefined || first === undefined) return undefined;
  const vertical = (graph.layout?.orientation ?? "vertical") === "vertical";
  const size = sizeOf(last) ?? UNMEASURED;
  const other = sizeOf(next[0]) ?? UNMEASURED;
  const beside = vertical
    ? first.x >= corner.x + size.width || first.x + other.width <= corner.x
    : first.y >= corner.y + size.height || first.y + other.height <= corner.y;
  const before = vertical ? first.y < corner.y : first.x < corner.x;
  if (beside || before) return undefined;
  const edge = (vertical ? corner.y : corner.x) + stepAfter(last, vertical, sizeOf);
  return movedAway(graph, next[0], edge, new Set([place.anchor, ...place.ids.values()]));
}

/**
 * Moves the node that followed, and the nodes after it, along the direction of the graph when
 * it starts before `edge`. `fixed`: the nodes that stay, even when the flow loops back.
 */
function movedAway(
  graph: GraphView,
  start: string,
  edge: number,
  fixed: ReadonlySet<string>,
): Command | undefined {
  const first = placeOf(graph, start);
  if (first === undefined || fixed.has(start)) return undefined;
  const vertical = (graph.layout?.orientation ?? "vertical") === "vertical";
  const by = edge - (vertical ? first.y : first.x);
  if (by <= 0) return undefined;
  const positions = new Map<string, Position>();
  const waiting = [start];
  for (let node = waiting.pop(); node !== undefined; node = waiting.pop()) {
    const place = placeOf(graph, node);
    if (fixed.has(node) || positions.has(node) || place === undefined) continue;
    positions.set(
      node,
      vertical ? { x: place.x, y: place.y + by } : { x: place.x + by, y: place.y },
    );
    for (const edge of graph.edgesOfNode(node)) {
      if (edge.kind === "exec" && edge.from[0] === node) waiting.push(edge.to[0]);
    }
  }
  return { type: "move_nodes", graph: graph.ref, positions: Object.fromEntries(positions) };
}

/** Where a node of the graph stands, when the layout says it. */
function placeOf(graph: GraphView, node: string): Position | undefined {
  const places = graph.layout?.nodes ?? {};
  return Object.hasOwn(places, node) ? places[node] : undefined;
}
