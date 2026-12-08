// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// A collapsed group is drawn as one node. It has no pins of its own in the test case: its pins
// are the places where an edge crosses its border.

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

export interface CollapsedGroup {
  readonly group: Group;
  /** Inputs before outputs, and on each side execution pins before data pins. */
  readonly pins: readonly GroupPin[];
}

/** The collapsed groups of a graph, each with the pins that the edges across its border give it. */
export function collapsedGroups(graph: GraphView): CollapsedGroup[] {
  const places = graph.layout?.groups ?? {};
  return graph.groups
    .filter((group) => places[group.id]?.collapsed === true)
    .map((group) => {
      const inside = new Set(group.nodes);
      const pins = new Map<string, GroupPin>();
      for (const member of group.nodes) {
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
      return { group, pins: [...pins.values()].sort((one, other) => rank(one) - rank(other)) };
    });
}
