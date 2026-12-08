// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { XYPosition } from "@xyflow/vue";

/** How the selected nodes are lined up, or spread with equal gaps between them. */
export type Arrangement =
  | "align_left"
  | "align_right"
  | "align_top"
  | "align_bottom"
  | "align_centers"
  | "align_middles"
  | "distribute_horizontally"
  | "distribute_vertically";

/** A node of the canvas with its place and size. */
export interface Box {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

type Axis = { readonly at: "x" | "y"; readonly size: "width" | "height" };
const HORIZONTAL: Axis = { at: "x", size: "width" };
const VERTICAL: Axis = { at: "y", size: "height" };

/**
 * Where a box goes on one axis. Aligning uses the box around all of them: its start, its end or
 * its middle. Spreading keeps the first and the last box and makes the gaps between boxes equal.
 */
function placesOn(
  boxes: readonly Box[],
  { at, size }: Axis,
  how: "start" | "end" | "middle" | "spread",
): Map<string, number> {
  const start = Math.min(...boxes.map((box) => box[at]));
  const end = Math.max(...boxes.map((box) => box[at] + box[size]));
  if (how !== "spread") {
    return new Map(
      boxes.map((box) => [
        box.id,
        how === "start" ? start : how === "end" ? end - box[size] : (start + end - box[size]) / 2,
      ]),
    );
  }
  const sorted = [...boxes].sort((one, other) => one[at] - other[at]);
  const first = sorted[0];
  const last = sorted.at(-1);
  if (sorted.length < 3 || first === undefined || last === undefined) return new Map();
  const used = sorted.reduce((sum, box) => sum + box[size], 0);
  const gap = (last[at] + last[size] - first[at] - used) / (sorted.length - 1);
  const places = new Map<string, number>();
  let next = first[at];
  for (const box of sorted) {
    places.set(box.id, next);
    next += box[size] + gap;
  }
  return places;
}

const RULES: Record<Arrangement, readonly [Axis, "start" | "end" | "middle" | "spread"]> = {
  align_left: [HORIZONTAL, "start"],
  align_right: [HORIZONTAL, "end"],
  align_centers: [HORIZONTAL, "middle"],
  align_top: [VERTICAL, "start"],
  align_bottom: [VERTICAL, "end"],
  align_middles: [VERTICAL, "middle"],
  distribute_horizontally: [HORIZONTAL, "spread"],
  distribute_vertically: [VERTICAL, "spread"],
};

/** The new places of the boxes that an arrangement moves; the others are left out. */
export function arranged(
  boxes: readonly Box[],
  how: Arrangement,
): { readonly id: string; readonly position: XYPosition }[] {
  if (boxes.length < 2) return [];
  const [axis, rule] = RULES[how];
  const places = placesOn(boxes, axis, rule);
  return boxes.flatMap((box) => {
    const place = places.get(box.id);
    if (place === undefined || place === box[axis.at]) return [];
    const position = { x: box.x, y: box.y, [axis.at]: place };
    return [{ id: box.id, position }];
  });
}
