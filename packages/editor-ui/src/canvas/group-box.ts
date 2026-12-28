// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The box of a group on the canvas: the frame around its nodes while it is open, where the box of
// the closed group lies in that frame, and what the boxes around it do when it opens or closes.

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

/**
 * A whole number of pixels, rounded the same way for a number and for its opposite: what one
 * change adds, the opposite change takes away exactly.
 */
function whole(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value));
}

/**
 * The box that a group takes when it closes or opens: as large as `size`, with its middle where
 * the middle of `box` is. Both are in whole pixels from `box`, so the box of the open group gives
 * the box of the closed one, and that one gives the first back.
 */
export function centred(box: Rect, size: Pick<Rect, "width" | "height">): Rect {
  const wider = whole(size.width - box.width);
  const taller = whole(size.height - box.height);
  return {
    x: box.x - whole(wider / 2),
    y: box.y - whole(taller / 2),
    width: box.width + wider,
    height: box.height + taller,
  };
}

type Axis = { readonly at: "x" | "y"; readonly size: "width" | "height" };
const HORIZONTAL: Axis = { at: "x", size: "width" };
const VERTICAL: Axis = { at: "y", size: "height" };

function across(axis: Axis): Axis {
  return axis === HORIZONTAL ? VERTICAL : HORIZONTAL;
}

export type Side = "left" | "top" | "right" | "bottom";

/**
 * How far the boxes on each side of a group stayed behind its edge when it closed, because a
 * box that does not move was in their way. The group keeps it while it is closed.
 */
export type Held = Partial<Record<Side, number>>;

/** One side of a group: an axis, and the end of the group on it. */
interface Way {
  readonly axis: Axis;
  readonly side: Side;
  /** The right or the bottom side: away from the group is the way the axis counts. */
  readonly far: boolean;
}

const WAYS: readonly Way[] = [
  { axis: HORIZONTAL, side: "right", far: true },
  { axis: HORIZONTAL, side: "left", far: false },
  { axis: VERTICAL, side: "bottom", far: true },
  { axis: VERTICAL, side: "top", far: false },
];

/** The room that stays between boxes that come closer and a box that does not move. */
const CLEARANCE = 16;

/** Where a box begins and ends on the axis of a side, counted away from the group. */
function span(box: Rect, { axis: { at, size }, far }: Way): { from: number; to: number } {
  return far
    ? { from: box[at], to: box[at] + box[size] }
    : { from: -(box[at] + box[size]), to: -box[at] };
}

/** Whether two boxes share a part of an axis: along the other axis, one is in the way of the other. */
function overlap(one: Rect, other: Rect, { at, size }: Axis): boolean {
  return one[at] < other[at] + other[size] && other[at] < one[at] + one[size];
}

/**
 * The boxes that go along when an edge of a group moves: the ones that begin at that edge or
 * after it, next to the group, and the ones behind them.
 */
function takenAlong(group: Rect, boxes: readonly Box[], way: Way): Box[] {
  const lane = across(way.axis);
  const edge = span(group, way).to;
  const taken = boxes.filter((box) => span(box, way).from >= edge && overlap(box, group, lane));
  const ids = new Set(taken.map(({ id }) => id));
  // The list grows while it is read: a box that goes along takes the ones behind it too.
  for (const mover of taken) {
    const from = span(mover, way).from;
    for (const box of boxes) {
      if (ids.has(box.id) || span(box, way).from < from || !overlap(box, mover, lane)) continue;
      ids.add(box.id);
      taken.push(box);
    }
  }
  return taken;
}

/**
 * How far the moving boxes can come back towards the group before one of them is too near a box
 * that stays and lies before it.
 */
function roomBefore(boxes: readonly Box[], moving: readonly Box[], way: Way): number {
  const lane = across(way.axis);
  const staying = boxes.filter((box) => !moving.includes(box));
  let room = Infinity;
  for (const mover of moving) {
    for (const still of staying) {
      const gap = span(mover, way).from - span(still, way).to;
      if (gap >= 0 && gap < room && overlap(mover, still, lane)) room = gap;
    }
  }
  return Math.max(0, Math.floor(room - CLEARANCE));
}

/**
 * How far each box around a group moves when the box of the group goes from `before` to `after`,
 * as when the group opens or closes.
 *
 * The boxes next to the group on a side, and the ones behind them, move as far as the edge of
 * that side does. So an open group lies on no neighbour, a closed one leaves no hole, and every
 * neighbour keeps the distance from the group that the user gave it. A box that is not in the
 * way does not move.
 *
 * A group that grows does so first on the axis where it grows more, and one that shrinks does
 * the same steps backwards: closing a group takes the boxes back to where they were before it
 * opened, and opening it takes back what closing did. Coming closer, the boxes of a side stop
 * before one of them would lie on a box that does not move; `held` in the answer says how far
 * they stayed behind. Given back when the group grows again, they go that much less far, and so
 * end where they began. They do so only while they are still at least that far from the group.
 */
export function shifts(
  before: Rect,
  after: Rect,
  others: readonly Box[],
  held: Held = {},
): { by: Map<string, XYPosition>; held: Held } {
  const longer =
    Math.abs(after.width - before.width) >= Math.abs(after.height - before.height)
      ? HORIZONTAL
      : VERTICAL;
  const order =
    after[longer.size] > before[longer.size] ? [longer, across(longer)] : [across(longer), longer];
  let group = before;
  let boxes = others;
  const kept: Held = {};
  for (const axis of order) {
    const { at, size } = axis;
    for (const way of WAYS.filter((each) => each.axis === axis)) {
      // How far this edge goes away from the group; negative when it comes back.
      const out = whole(span(after, way).to - span(group, way).to);
      const moving = takenAlong(group, boxes, way);
      if (out === 0 || moving.length === 0) continue;
      let travel = out;
      if (out < 0) {
        travel = -Math.min(-out, roomBefore(boxes, moving, way));
        if (travel > out) kept[way.side] = travel - out;
      } else {
        const back = held[way.side] ?? 0;
        const nearest = Math.min(...moving.map((box) => span(box, way).from));
        if (back <= nearest - span(group, way).to) travel = Math.max(0, out - back);
      }
      const step = way.far ? travel : -travel;
      boxes = boxes.map((box) => (moving.includes(box) ? { ...box, [at]: box[at] + step } : box));
    }
    group = { ...group, [at]: after[at], [size]: after[size] };
  }
  const by = new Map<string, XYPosition>();
  boxes.forEach((box, index) => {
    const from = others[index];
    if (from !== undefined && (box.x !== from.x || box.y !== from.y)) {
      by.set(box.id, { x: box.x - from.x, y: box.y - from.y });
    }
  });
  return { by, held: kept };
}
