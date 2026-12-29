// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// A collapsed group is drawn as one node. It has no pins of its own in the test case: its pins
// are the places where an edge crosses its border. A group can lie in a group: inside a collapsed
// group nothing is drawn, whatever the groups inside it are.

import type { Group } from "./generated/spec-types.js";
import type { GraphView, PinSide } from "./model.js";

/** A pin of a collapsed group: the pin of a node inside it that an edge from outside ends at. */
export interface GroupPin {
  readonly kind: "exec" | "data";
  readonly side: PinSide;
  /** The node of the group, and its pin, that the pin stands for. */
  readonly node: string;
  readonly pin: string;
  /** The name of the pin it stands for. */
  readonly title: string;
  /** The type of a data pin. */
  readonly type?: string;
}

/** A group that is drawn as one node, with every node inside it, at any depth. */
export interface ClosedGroup {
  readonly group: Group;
  readonly nodes: readonly string[];
}

export interface CollapsedGroup extends ClosedGroup {
  /** Inputs before outputs, and on each side execution pins before data pins. */
  readonly pins: readonly GroupPin[];
}

/** Whether a group is collapsed itself, whatever the groups around it are. */
export function isCollapsed(graph: GraphView, group: string): boolean {
  return graph.layout?.groups?.[group]?.collapsed === true;
}

/** Whether a group lies in a collapsed group, so that nothing of it is drawn. */
export function isHidden(graph: GraphView, group: string): boolean {
  return graph.groupsAround(group).some((around) => isCollapsed(graph, around.id));
}

/** The groups that are drawn as one node: the collapsed ones that lie in no collapsed group. */
export function closedGroups(graph: GraphView): ClosedGroup[] {
  return graph.groups
    .filter(({ id }) => isCollapsed(graph, id) && !isHidden(graph, id))
    .map((group) => ({ group, nodes: graph.nodesIn(group.id) }));
}

/**
 * The groups that are drawn as a frame: the open ones that lie in no collapsed group. A group
 * comes before the groups inside it.
 */
export function openGroups(graph: GraphView): Group[] {
  return graph.groups
    .filter(({ id }) => !isCollapsed(graph, id) && !isHidden(graph, id))
    .map((group) => ({ group, depth: graph.groupsAround(group.id).length }))
    .sort((one, other) => one.depth - other.depth)
    .map(({ group }) => group);
}

/** The groups drawn as one node, each with the pins that the edges across its border give it. */
export function collapsedGroups(graph: GraphView): CollapsedGroup[] {
  return closedGroups(graph).map(({ group, nodes }) => {
    const inside = new Set(nodes);
    const pins = new Map<string, GroupPin>();
    for (const member of nodes) {
      for (const edge of graph.edgesOfNode(member)) {
        const from = inside.has(edge.from[0]);
        const to = inside.has(edge.to[0]);
        if (from && to) continue;
        const side: PinSide = to ? "input" : "output";
        const [node, pin] = to ? edge.to : edge.from;
        const key = `${side}:${node}.${pin}`;
        if (pins.has(key)) continue;
        // A node of a type the editor does not know has no pins, but its edges still cross.
        const known = graph.pin({ node, pin, side });
        const title = known?.title ?? pin;
        pins.set(
          key,
          edge.kind === "exec"
            ? { kind: "exec", side, node, pin, title }
            : {
                kind: "data",
                side,
                node,
                pin,
                title,
                type: known?.kind === "data" ? known.type : "any",
              },
        );
      }
    }
    const rank = (pin: GroupPin): number =>
      (pin.side === "input" ? 0 : 2) + (pin.kind === "exec" ? 0 : 1);
    return {
      group,
      nodes,
      pins: [...pins.values()].sort((one, other) => rank(one) - rank(other)),
    };
  });
}
