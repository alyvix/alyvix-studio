// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The automatic layout: the layout engine ELK puts boxes in layers along the direction of the
// graph, so that an edge goes from one layer to the next. The canvas uses it for "Tidy up" and for
// the nodes of a file that says nothing about where they are.

import type { ELK } from "elkjs/lib/elk-api.js";
import type { Box } from "./arrange.js";

/** An edge between two boxes, by their ids, from where the flow comes to where it goes. */
export interface TidyEdge {
  readonly from: string;
  readonly to: string;
}

/** The gap between two boxes of one layer, and between two layers, in pixels of the graph. */
const GAP_IN_LAYER = 40;
const GAP_BETWEEN_LAYERS = 80;

// The engine is large, so it is loaded when the first layout is asked for, and once.
// shortcut: the layout runs in the page, which waits meanwhile (about a second for 2 000 nodes);
// move it to a worker when users notice the wait.
let engine: Promise<ELK> | undefined;
function loadEngine(): Promise<ELK> {
  // A CommonJS module: what it exports is the engine, and so is its `default`.
  engine ??= import("elkjs/lib/elk.bundled.js").then(({ default: bundle }) => new bundle.default());
  return engine;
}

/**
 * Where the boxes go, in the order they were given. The box around all of them keeps its top
 * left corner, so tidied nodes stay where the user had them. Edges to boxes that are not given
 * are ignored.
 */
export async function tidied(
  boxes: readonly Box[],
  edges: readonly TidyEdge[],
  direction: "vertical" | "horizontal",
): Promise<{ readonly id: string; readonly position: { x: number; y: number } }[]> {
  if (boxes.length === 0) return [];
  const known = new Set(boxes.map((box) => box.id));
  const elk = await loadEngine();
  const laidOut = await elk.layout({
    id: "graph",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction === "vertical" ? "DOWN" : "RIGHT",
      "elk.spacing.nodeNode": String(GAP_IN_LAYER),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(GAP_BETWEEN_LAYERS),
      // Boxes without edges between them keep the order the user gave them.
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    },
    children: boxes.map(({ id, width, height }) => ({
      id,
      width,
      height,
      // The boxes of a layer start on one line, whatever their sizes.
      layoutOptions: { "elk.alignment": direction === "vertical" ? "TOP" : "LEFT" },
    })),
    edges: edges
      .filter(({ from, to }) => known.has(from) && known.has(to) && from !== to)
      .map(({ from, to }, index) => ({ id: `e${index}`, sources: [from], targets: [to] })),
  });
  const placed = new Map((laidOut.children ?? []).map((child) => [child.id, child]));
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const places = boxes.map((box) => ({
    id: box.id,
    x: placed.get(box.id)?.x ?? 0,
    y: placed.get(box.id)?.y ?? 0,
  }));
  const offsetX = left - Math.min(...places.map((place) => place.x));
  const offsetY = top - Math.min(...places.map((place) => place.y));
  return places.map(({ id, x, y }) => ({
    id,
    position: { x: Math.round(x + offsetX), y: Math.round(y + offsetY) },
  }));
}
