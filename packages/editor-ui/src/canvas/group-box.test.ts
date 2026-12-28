// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import type { Box } from "./arrange.js";
import { FRAME_PADDING, FRAME_TITLE, frameAround, shifts } from "./group-box.js";

const box = (id: string, x: number, y: number, width = 100, height = 50): Box => ({
  id,
  x,
  y,
  width,
  height,
});

const moved = (...args: Parameters<typeof shifts>) => Object.fromEntries(shifts(...args));

test("the frame of a group has the same room on every side, and its name above", () => {
  expect(frameAround([])).toBeUndefined();
  expect(frameAround([box("a", 0, 0), box("b", 150, 100)])).toEqual({
    x: -FRAME_PADDING,
    y: -FRAME_PADDING - FRAME_TITLE,
    width: 250 + 2 * FRAME_PADDING,
    height: 150 + 2 * FRAME_PADDING + FRAME_TITLE,
  });
});

// A collapsed group of 100 by 50 at the origin, which opens to 300 by 400.
const closed = { x: 0, y: 0, width: 100, height: 50 };
const open = { x: 0, y: 0, width: 300, height: 400 };

const around = [
  box("left", -200, 0),
  box("above", 0, -100),
  // Above the open group, over its right half: never in the way.
  box("above right", 150, -100),
  box("right", 120, 0),
  box("behind right", 400, 20),
  box("below", 0, 70),
  box("corner", 120, 70),
  box("far", 1000, 2000),
];

const after = (boxes: readonly Box[], by: ReturnType<typeof shifts>): Box[] =>
  boxes.map((each) => {
    const shift = by.get(each.id) ?? { x: 0, y: 0 };
    return { ...each, x: each.x + shift.x, y: each.y + shift.y };
  });

test("an opening group pushes what is next to it and under it, and what is behind those", () => {
  // It grows more downwards: first what is under it goes down, then what is at its right, all
  // along its new height, goes right.
  expect(moved(closed, open, around)).toEqual({
    right: { x: 200, y: 0 },
    "behind right": { x: 200, y: 0 },
    below: { x: 0, y: 350 },
    corner: { x: 200, y: 0 },
  });
});

test("closing takes the boxes back to where they were before the group opened", () => {
  const opened = after(around, shifts(closed, open, around));
  expect(after(opened, shifts(open, closed, opened))).toEqual(around);
});

test("a group that keeps its size moves nothing", () => {
  expect(moved(open, open, around)).toEqual({});
});

test("boxes that come closer stop before a box that does not move", () => {
  // `next` is at the right of the open group, and `behind` is behind it. `wide` lies under the
  // group, before `next` by 40: the two come back by 40 and not by the 200 the group shrinks.
  const row = [box("wide", 250, 410, 150), box("next", 440, 390), box("behind", 600, 400)];
  expect(moved(open, { width: 100, height: 400 }, row)).toEqual({
    next: { x: -40, y: 0 },
    behind: { x: -40, y: 0 },
  });
});
