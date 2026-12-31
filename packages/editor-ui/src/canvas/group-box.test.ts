// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import type { Box } from "./arrange.js";
import {
  boxAround,
  centred,
  FRAME_PADDING,
  FRAME_TITLE,
  frameAround,
  roomFor,
  shifts,
  wayOut,
} from "./group-box.js";

const box = (id: string, x: number, y: number, width = 100, height = 50): Box => ({
  id,
  x,
  y,
  width,
  height,
});

const moved = (...args: Parameters<typeof shifts>) => Object.fromEntries(shifts(...args).by);

test("the frame of a group has the same room on every side, and its name above", () => {
  expect(frameAround([])).toBeUndefined();
  expect(frameAround([box("a", 0, 0), box("b", 150, 100)])).toEqual({
    x: -FRAME_PADDING,
    y: -FRAME_PADDING - FRAME_TITLE,
    width: 250 + 2 * FRAME_PADDING,
    height: 150 + 2 * FRAME_PADDING + FRAME_TITLE,
  });
});

// A closed group of 100 by 50, which opens to 300 by 400 around its middle.
const closed = { x: 100, y: 175, width: 100, height: 50 };
const open = { x: 0, y: 0, width: 300, height: 400 };

test("a group closes and opens around its middle, and comes back to the same box", () => {
  expect(centred(closed, open)).toEqual(open);
  expect(centred(open, closed)).toEqual(closed);
  // Sizes that leave half a pixel, as the library measures them, and a place that is not whole.
  const frame = { x: 10.25, y: -3.5, width: 301.4, height: 255 };
  const node = { width: 146.5, height: 60 };
  const shut = centred(frame, node);
  expect([shut.x - frame.x, shut.y - frame.y]).toEqual([78, 98]);
  const again = centred({ ...shut, ...node }, frame);
  expect([again.x, again.y]).toEqual([frame.x, frame.y]);
});

const around = [
  box("left", -50, 175),
  box("above", 100, 100),
  box("far above", 100, -200),
  // Not next to the closed group, but where the open one will be.
  box("above right", 220, 100),
  box("right", 220, 175),
  box("behind right", 400, 180),
  box("below", 100, 245),
  box("corner", 220, 245),
  box("far", 1000, 2000),
];

const after = (boxes: readonly Box[], by: ReturnType<typeof shifts>["by"]): Box[] =>
  boxes.map((each) => {
    const shift = by.get(each.id) ?? { x: 0, y: 0 };
    return { ...each, x: each.x + shift.x, y: each.y + shift.y };
  });

test("an opening group pushes away what is next to it on every side, and what is behind those", () => {
  // It grows more in height: first what is above it and under it goes away, then what is at its
  // sides, all along its new height.
  expect(moved(closed, open, around)).toEqual({
    left: { x: -100, y: 0 },
    above: { x: 0, y: -175 },
    "far above": { x: 0, y: -175 },
    "above right": { x: 100, y: 0 },
    right: { x: 100, y: 0 },
    "behind right": { x: 100, y: 0 },
    below: { x: 0, y: 175 },
    corner: { x: 100, y: 0 },
  });
});

test("closing takes the boxes back to where they were before the group opened", () => {
  const opened = after(around, shifts(closed, open, around).by);
  const closing = shifts(open, closed, opened);
  expect(after(opened, closing.by)).toEqual(around);
  expect(closing.held).toEqual({});
});

test("a group that keeps its box moves nothing", () => {
  expect(moved(open, open, around)).toEqual({});
});

test("boxes that come closer stop before a box that does not move, and opening takes that back", () => {
  // `next` is at the right of the open group, and `behind` is behind it. `wide` lies under the
  // group, 40 before `next`: the two come 24 closer, which leaves them 16 from it, and not the
  // 100 that the right edge of the group comes back.
  const row = [box("wide", 150, 410, 150), box("next", 340, 380), box("behind", 500, 390)];
  const closing = shifts(open, closed, row);
  expect(Object.fromEntries(closing.by)).toEqual({
    wide: { x: 0, y: -175 },
    next: { x: -24, y: 0 },
    behind: { x: -24, y: 0 },
  });
  expect(closing.held).toEqual({ right: 76 });

  const shut = after(row, closing.by);
  // The group remembers how far they stayed behind: opening puts them where they were.
  expect(after(shut, shifts(closed, open, shut, closing.held).by)).toEqual(row);
  // Without that they would keep their new distance from the group.
  expect(moved(closed, open, shut)).toMatchObject({ next: { x: 100, y: 0 } });
  // A box that the user moved nearer than that is pushed as far as the edge goes.
  const nearer = [box("next", 250, 380)];
  expect(moved(closed, open, nearer, closing.held)).toEqual({ next: { x: 100, y: 0 } });
});

test("a new frame makes room only where its border lies on a box", () => {
  // Three boxes in a column that touch each other; the frame is around the middle one.
  const column = [box("above", 0, 0, 100, 100), box("below", 0, 200, 100, 100)];
  const frame = frameAround([{ x: 0, y: 100, width: 100, height: 100 }]);
  if (frame === undefined) throw new Error("no frame");
  expect(Object.fromEntries(roomFor(frame, [column]))).toEqual({
    above: { x: 0, y: -(FRAME_PADDING + FRAME_TITLE) },
    below: { x: 0, y: FRAME_PADDING },
  });
  // A box with room for the frame stays, and so does one that reaches under the nodes.
  expect(roomFor(frame, [[box("far", 0, 300), box("under", 50, 150)]]).size).toBe(0);

  // In a group: the box next to the new group in it moves, and the group around is larger by
  // that and by the new frame, so the box above that group moves away from its border too.
  // `above` ends where the new frame begins.
  const levels = [[box("below", 0, 200, 100, 100)], [box("above", 0, frame.y - 100, 100, 100)]];
  expect(Object.fromEntries(roomFor(frame, levels))).toEqual({
    below: { x: 0, y: FRAME_PADDING },
    above: { x: 0, y: -(FRAME_PADDING + FRAME_TITLE) },
  });
});

test("what leaves a group goes to the nearest free place outside its frame", () => {
  const frame = { x: 0, y: 0, width: 400, height: 200 };
  expect(boxAround([])).toBeUndefined();
  expect(boxAround([box("a", 10, 20), box("b", 150, 100)])).toEqual({
    x: 10,
    y: 20,
    width: 240,
    height: 130,
  });

  // Outside the frame with room between them already: it stays.
  expect(wayOut(box("far", 416, 0), frame, [])).toEqual({ x: 0, y: 0 });
  // Too near the frame: it goes as far as the room between boxes.
  expect(wayOut(box("near", 410, 0), frame, [])).toEqual({ x: 6, y: 0 });
  // In the frame: out by the side that is nearest. Here the bottom, 16 under the frame.
  expect(wayOut(box("low", 150, 120), frame, [])).toEqual({ x: 0, y: 96 });
  expect(wayOut(box("left", 20, 75), frame, [])).toEqual({ x: -136, y: 0 });

  // A box in the way under the frame: past it is further than out by the top.
  const under = box("under", 150, 220, 100, 100);
  expect(wayOut(box("low", 150, 120), frame, [under])).toEqual({ x: 0, y: -186 });
  // Boxes in the way on every side: it goes past the one that leaves the shortest way.
  const above = box("above", 150, -80, 100, 60);
  const sides = [box("west", -200, 120, 180), box("east", 420, 120, 180)];
  expect(wayOut(box("low", 150, 120), frame, [under, above, ...sides])).toEqual({ x: 0, y: 216 });
});
