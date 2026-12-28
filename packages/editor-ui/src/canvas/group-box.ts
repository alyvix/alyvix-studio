// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The box of a group on the canvas: the frame around its nodes while it is open, and what the
// boxes around it do when it opens or closes.

import type { XYPosition } from "@xyflow/vue";
import type { Box } from "./arrange.js";

export type Rect = Omit<Box, "id">;

/** The room between the nodes of an open group and its frame, on every side. */
export const FRAME_PADDING = 32;
/** The height of the name of an open group, above that room. */
export const FRAME_TITLE = 28;

/** How far the top left corner of a frame is from the top left corner of its nodes. */
export const FRAME_CORNER: XYPosition = { x: FRAME_PADDING, y: FRAME_PADDING + FRAME_TITLE };

/** The frame of an open group around the boxes of its nodes. Undefined without boxes. */
export function frameAround(boxes: readonly Rect[]): Rect | undefined {
  if (boxes.length === 0) return undefined;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return {
    x: left - FRAME_CORNER.x,
    y: top - FRAME_CORNER.y,
    width: right - left + 2 * FRAME_PADDING,
    height: bottom - top + 2 * FRAME_PADDING + FRAME_TITLE,
  };
}

type Axis = { readonly at: "x" | "y"; readonly size: "width" | "height" };
const HORIZONTAL: Axis = { at: "x", size: "width" };
const VERTICAL: Axis = { at: "y", size: "height" };

function across(axis: Axis): Axis {
  return axis === HORIZONTAL ? VERTICAL : HORIZONTAL;
}

/** Whether two boxes share a part of an axis: along the other axis, one is in the way of the other. */
function overlap(one: Rect, other: Rect, { at, size }: Axis): boolean {
  return one[at] < other[at] + other[size] && other[at] < one[at] + one[size];
}

/**
 * The boxes that go along when the far edge of a group moves on an axis: the ones that begin at
 * that edge or after it, next to the group, and the ones behind them.
 */
function takenAlong(group: Rect, boxes: readonly Box[], axis: Axis): Set<string> {
  const lane = across(axis);
  const edge = group[axis.at] + group[axis.size];
  const taken = boxes.filter((box) => box[axis.at] >= edge && overlap(box, group, lane));
  const ids = new Set(taken.map(({ id }) => id));
  // The list grows while it is read: a box that goes along takes the ones behind it too.
  for (const mover of taken) {
    for (const box of boxes) {
      if (ids.has(box.id) || box[axis.at] < mover[axis.at] || !overlap(box, mover, lane)) continue;
      ids.add(box.id);
      taken.push(box);
    }
  }
  return ids;
}

/**
 * How far the moving boxes can come back on an axis before one of them touches a box that stays
 * and lies before it.
 */
function roomBefore(boxes: readonly Box[], moving: ReadonlySet<string>, axis: Axis): number {
  const lane = across(axis);
  const staying = boxes.filter(({ id }) => !moving.has(id));
  let room = Infinity;
  for (const mover of boxes) {
    if (!moving.has(mover.id)) continue;
    for (const still of staying) {
      const gap = mover[axis.at] - (still[axis.at] + still[axis.size]);
      if (gap >= 0 && gap < room && overlap(mover, still, lane)) room = gap;
    }
  }
  return room;
}

/**
 * How far each box around a group moves when the group opens or closes: its box goes from
 * `before` to the size `after` and keeps its top left corner.
 *
 * The boxes next to the group on its right, and the ones behind them, move as far as its right
 * edge does; the boxes under the group, and the ones behind them, as far as its bottom edge. So
 * an open group lies on no neighbour, a closed one leaves no hole, and every neighbour keeps the
 * distance from the group that the user gave it. A box that is not in the way does not move.
 *
 * A group that grows does so first on the axis where it grows more, and one that shrinks does
 * the same steps backwards: closing a group takes the boxes back to where they were before it
 * opened. Coming closer, the boxes stop where one of them would lie on a box that does not move.
 */
export function shifts(
  before: Rect,
  after: Pick<Rect, "width" | "height">,
  others: readonly Box[],
): Map<string, XYPosition> {
  const changes = { x: after.width - before.width, y: after.height - before.height };
  const longer = Math.abs(changes.x) >= Math.abs(changes.y) ? HORIZONTAL : VERTICAL;
  const order = changes[longer.at] > 0 ? [longer, across(longer)] : [across(longer), longer];
  let group = before;
  let boxes = others;
  for (const axis of order) {
    const { at, size } = axis;
    const change = changes[at];
    if (change === 0) continue;
    const moving = takenAlong(group, boxes, axis);
    const travel = change > 0 ? change : -Math.min(-change, roomBefore(boxes, moving, axis));
    boxes = boxes.map((box) => (moving.has(box.id) ? { ...box, [at]: box[at] + travel } : box));
    group = { ...group, [size]: group[size] + change };
  }
  const moved = new Map<string, XYPosition>();
  boxes.forEach((box, index) => {
    const from = others[index];
    if (from !== undefined && (box.x !== from.x || box.y !== from.y)) {
      moved.set(box.id, { x: box.x - from.x, y: box.y - from.y });
    }
  });
  return moved;
}
