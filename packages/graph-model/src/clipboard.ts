// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Nodes on the clipboard: a copy keeps nodes of a graph, their places, the edges between them and
// the groups they fill, as text. Pasting turns that text into commands. The text can come from
// another window or from another program, so every part of it is checked against its part of the
// schema before it becomes a command.

import { FUNCTION_ENTRY, FUNCTION_RETURN, freeId } from "./command-support.js";
import type { Command, Position } from "./commands.js";
import { partIssues, type DocumentPart } from "./documents.js";
import type { BuiltinNodeType } from "./generated/spec-data.js";
import type { Edge, GraphLayout, Group, Node } from "./generated/spec-types.js";
import type { GraphRef, GraphView, TestcaseModel } from "./model.js";

/** The property that marks a text as nodes copied by Studio, with the version of the format. */
const CLIP_MARK = "alyvix_studio_nodes";
const CLIP_VERSION = 1;
/** Longer texts are not read: no graph that anyone copies comes near these limits. */
const MAX_CLIP_LENGTH = 20_000_000;
const MAX_CLIP_NODES = 10_000;

const START: BuiltinNodeType = "flow.start";
/** A graph has exactly one of each, so they are never copied and never pasted. */
const ONE_PER_GRAPH: ReadonlySet<string> = new Set([START, FUNCTION_ENTRY]);

type Place = GraphLayout["nodes"][string];

interface Clip {
  readonly nodes: readonly Node[];
  readonly places: Readonly<Record<string, Place>>;
  readonly edges: readonly Edge[];
  readonly groups: readonly Group[];
}

/**
 * The text for the clipboard with nodes of a graph, and the nodes it holds: Start and Function
 * entry are left out. A group comes along when all its nodes do. Undefined when nothing is left.
 */
export function copyNodes(
  graph: GraphView,
  ids: readonly string[],
): { readonly text: string; readonly nodes: readonly string[] } | undefined {
  const copied = new Set(
    ids.filter((id) => {
      const node = graph.node(id);
      return node !== undefined && !ONE_PER_GRAPH.has(node.type);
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
    groups: graph.groups.filter((group) => group.nodes.every((id) => copied.has(id))),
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
  const { nodes, places, edges, groups } = value;
  if (
    !Array.isArray(nodes) ||
    nodes.length > MAX_CLIP_NODES ||
    !Array.isArray(edges) ||
    !Array.isArray(groups) ||
    !isRecord(places) ||
    !follows("node", nodes) ||
    !follows("node_place", Object.values(places)) ||
    !follows("edge", edges) ||
    !follows("group", groups)
  ) {
    return undefined;
  }
  return { nodes, places, edges, groups } as Clip;
}

/**
 * The commands that paste a text of the clipboard into a graph, to run as one step: every node
 * gets a new id, and the top left corner of the nodes lands at `at`. Undefined when the text holds
 * no nodes that the graph can take.
 *
 * Start and Function entry are never pasted, and Return only into a function. An edge or a group
 * comes along with its nodes; a group gets a new id.
 */
export function pasteCommands(
  model: TestcaseModel,
  ref: GraphRef,
  text: string,
  at: Position,
): Command[] | undefined {
  const clip = clipOf(text);
  const graph = model.graph(ref);
  if (clip === undefined || graph === undefined) return undefined;
  const nodes = clip.nodes.filter(
    (node) =>
      !ONE_PER_GRAPH.has(node.type) && (node.type !== FUNCTION_RETURN || ref.kind === "function"),
  );
  const taken = new Set(graph.nodes.map((node) => node.id));
  const ids = new Map<string, string>();
  for (const node of nodes) {
    // Two nodes with one id cannot both be pasted with their edges.
    if (ids.has(node.id)) return undefined;
    const id = freeId("n", graph.nodes.length, (other) => taken.has(other));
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
    const place = places[index] ?? { x: 0, y: 0 };
    return {
      type: "add_node",
      graph: ref,
      node: pasted,
      position: { ...place, x: at.x + place.x - left, y: at.y + place.y - top },
    };
  });
  for (const { from, to } of clip.edges) {
    const source = ids.get(from[0]);
    const target = ids.get(to[0]);
    if (source === undefined || target === undefined) continue;
    commands.push({ type: "connect", graph: ref, from: [source, from[1]], to: [target, to[1]] });
  }
  for (const group of clip.groups) {
    const pasted = group.nodes.flatMap((member) => ids.get(member) ?? []);
    if (pasted.length === 0) continue;
    const copy: Partial<Group> & Pick<Group, "name"> = { ...group };
    // The group gets a new id, and its nodes are the pasted ones.
    delete copy.id;
    delete copy.nodes;
    commands.push({ type: "add_group", graph: ref, group: copy, nodes: pasted });
  }
  return commands;
}
