// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Nodes on the clipboard: a copy keeps nodes of a graph, their places, the edges between them,
// the groups they fill and the code of the code nodes, as text. Pasting turns that text into commands. The text can come from
// another window or from another program, so every part of it is checked against its part of the
// schema before it becomes a command.

import { canBeAdded, freeId, freeNodeId, isGraphEntry } from "./command-support.js";
import type { Command, CommandOptions, Position } from "./commands.js";
import { partIssues, type DocumentPart } from "./documents.js";
import type { Edge, GraphLayout, Group, Node } from "./generated/spec-types.js";
import type { GraphRef, GraphView, TestcaseModel } from "./model.js";

/** The property that marks a text as nodes copied by Studio, with the version of the format. */
const CLIP_MARK = "alyvix_studio_nodes";
const CLIP_VERSION = 1;
/** Longer texts are not read: no graph that anyone copies comes near these limits. */
const MAX_CLIP_LENGTH = 20_000_000;
const MAX_CLIP_NODES = 10_000;

type Place = GraphLayout["nodes"][string];

interface Clip {
  readonly nodes: readonly Node[];
  readonly places: Readonly<Record<string, Place>>;
  readonly edges: readonly Edge[];
  readonly groups: readonly Group[];
  /** The code of the copied code nodes, by the id of the node. */
  readonly code: Readonly<Record<string, string>>;
}

/**
 * The text for the clipboard with nodes of a graph, and the nodes it holds: Start and Function
 * entry are left out. A group comes along when all its nodes do, and the code of a node when
 * `codeOf` has it. Undefined when nothing is left.
 */
export function copyNodes(
  graph: GraphView,
  ids: readonly string[],
  codeOf?: (node: string) => string | undefined,
): { readonly text: string; readonly nodes: readonly string[] } | undefined {
  const copied = new Set(
    ids.filter((id) => {
      const node = graph.node(id);
      return node !== undefined && !isGraphEntry(node.type);
    }),
  );
  if (copied.size === 0) return undefined;
  const places = graph.layout?.nodes ?? {};
  const clip = {
    [CLIP_MARK]: CLIP_VERSION,
    nodes: graph.nodes.filter((node) => copied.has(node.id)),
    places: Object.fromEntries(
      [...copied].flatMap((id) => (Object.hasOwn(places, id) ? [[id, places[id]]] : [])),
    ),
    edges: graph.edges.filter((edge) => copied.has(edge.from[0]) && copied.has(edge.to[0])),
    groups: copiedGroups(graph, copied),
    code: Object.fromEntries(
      [...copied].flatMap((id) => {
        const text = codeOf?.(id);
        return text === undefined ? [] : [[id, text]];
      }),
    ),
  };
  return { text: JSON.stringify(clip), nodes: [...copied] };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function follows(part: DocumentPart, items: readonly unknown[]): boolean {
  return items.every((item) => partIssues(part, item).length === 0);
}

/** The nodes of a text of the clipboard, when it holds nodes that follow the schema. */
function clipOf(text: string): Clip | undefined {
  if (text.length > MAX_CLIP_LENGTH) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value[CLIP_MARK] !== CLIP_VERSION) return undefined;
  // A text copied by an earlier version has no code.
  const { nodes, places, edges, groups, code = {} } = value;
  if (
    !Array.isArray(nodes) ||
    nodes.length > MAX_CLIP_NODES ||
    !Array.isArray(edges) ||
    !Array.isArray(groups) ||
    !isRecord(places) ||
    !isRecord(code) ||
    !Object.values(code).every((text) => typeof text === "string") ||
    !follows("node", nodes) ||
    !follows("node_place", Object.values(places)) ||
    !follows("edge", edges) ||
    !follows("group", groups)
  ) {
    return undefined;
  }
  return { nodes, places, edges, groups, code } as Clip;
}

/**
 * The commands that paste a text of the clipboard into a graph, to run as one step: every node
 * gets a new id, and the top left corner of the nodes lands at `at`. Undefined when the text holds
 * no nodes that the graph can take. A code node takes its code along.
 *
 * Start and Function entry are never pasted, and Return only into a function. An edge or a group
 * comes along with its nodes; a group gets a new id.
 */
export function pasteCommands(
  model: TestcaseModel,
  ref: GraphRef,
  text: string,
  at: Position,
  options: CommandOptions,
): Command[] | undefined {
  const clip = clipOf(text);
  const graph = model.graph(ref);
  if (clip === undefined || graph === undefined) return undefined;
  const nodes = clip.nodes.filter((node) => canBeAdded(node.type, ref));
  const taken = new Set<string>();
  const ids = new Map<string, string>();
  for (const node of nodes) {
    // Two nodes with one id cannot both be pasted with their edges.
    if (ids.has(node.id)) return undefined;
    const id = freeNodeId(model, graph, node.type, options, (other) => taken.has(other));
    taken.add(id);
    ids.set(node.id, id);
  }
  if (ids.size === 0) return undefined;

  const places = nodes.map((node) =>
    Object.hasOwn(clip.places, node.id) ? (clip.places[node.id] ?? { x: 0, y: 0 }) : { x: 0, y: 0 },
  );
  const left = Math.min(...places.map((place) => place.x));
  const top = Math.min(...places.map((place) => place.y));
  const commands: Command[] = nodes.map((node, index): Command => {
    const pasted: Node = { ...node, id: ids.get(node.id) ?? node.id };
    // The version is the one of the node type in this editor.
    delete pasted.version;
    // A node names only a picture of this test case: one copied from another file loses it.
    if (!model.screenshots.some(({ id }) => id === node.screenshot_id)) {
      delete pasted.screenshot_id;
    }
    const place = places[index] ?? { x: 0, y: 0 };
    const code = Object.hasOwn(clip.code, node.id) ? clip.code[node.id] : undefined;
    return {
      type: "add_node",
      graph: ref,
      node: pasted,
      position: { ...place, x: at.x + place.x - left, y: at.y + place.y - top },
      ...(code === undefined ? {} : { code }),
    };
  });
  for (const { from, to } of clip.edges) {
    const source = ids.get(from[0]);
    const target = ids.get(to[0]);
    if (source === undefined || target === undefined) continue;
    commands.push({ type: "connect", graph: ref, from: [source, from[1]], to: [target, to[1]] });
  }
  // A group gets a new id, and its nodes are the pasted ones. A group is made after the groups
  // inside it, which it takes in.
  const takenGroups = new Set(graph.groups.map((group) => group.id));
  const groupIds = new Map<string, string>();
  for (const group of innermostFirst(clip.groups)) {
    const pasted = group.nodes.flatMap((member) => ids.get(member) ?? []);
    const inside = clip.groups.flatMap((other) =>
      other.parent === group.id ? (groupIds.get(other.id) ?? []) : [],
    );
    if (pasted.length + inside.length === 0) continue;
    const id = freeId("g", takenGroups.size, (other) => takenGroups.has(other));
    takenGroups.add(id);
    groupIds.set(group.id, id);
    const copy: Partial<Group> & Pick<Group, "name"> = { ...group, id };
    delete copy.nodes;
    delete copy.parent;
    commands.push({ type: "add_group", graph: ref, group: copy, nodes: pasted, groups: inside });
  }
  return commands;
}

/** The groups that come along with copied nodes: the ones with everything inside them copied. */
function copiedGroups(graph: GraphView, copied: ReadonlySet<string>): Group[] {
  const whole = graph.groups.filter(({ id }) =>
    graph.nodesIn(id).every((node) => copied.has(node)),
  );
  return whole.map((group) => {
    if (group.parent === undefined || whole.some(({ id }) => id === group.parent)) return group;
    // The group around it stays behind.
    const top = { ...group };
    delete top.parent;
    return top;
  });
}

/** Groups in an order where each one comes after the groups inside it. */
function innermostFirst(groups: readonly Group[]): Group[] {
  const depthOf = (group: Group): number => {
    const seen = new Set<string>();
    // A text from somewhere else can name groups in a circle: the count stops there.
    for (let at: Group | undefined = group; at !== undefined && !seen.has(at.id);) {
      seen.add(at.id);
      const parent: string | undefined = at.parent;
      at = groups.find(({ id }) => id === parent);
    }
    return seen.size;
  };
  return [...groups].sort((one, other) => depthOf(other) - depthOf(one));
}
