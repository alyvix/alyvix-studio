// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { arranged, type Arrangement, type Box } from "./arrange.js";

const boxes: Box[] = [
  { id: "a", x: 0, y: 0, width: 100, height: 40 },
  { id: "b", x: 50, y: 100, width: 200, height: 60 },
  { id: "c", x: 400, y: 30, width: 100, height: 20 },
];

const places = (how: Arrangement, input: Box[] = boxes) =>
  Object.fromEntries(arranged(input, how).map(({ id, position }) => [id, position]));

test("aligning lines the boxes up on one side or on the middle of the box around them", () => {
  expect(places("align_left")).toEqual({ b: { x: 0, y: 100 }, c: { x: 0, y: 30 } });
  expect(places("align_right")).toEqual({ a: { x: 400, y: 0 }, b: { x: 300, y: 100 } });
  expect(places("align_centers")).toEqual({
    a: { x: 200, y: 0 },
    b: { x: 150, y: 100 },
    c: { x: 200, y: 30 },
  });
  expect(places("align_top")).toEqual({ b: { x: 50, y: 0 }, c: { x: 400, y: 0 } });
  expect(places("align_bottom")).toEqual({
    a: { x: 0, y: 120 },
    c: { x: 400, y: 140 },
  });
  expect(places("align_middles")).toEqual({
    a: { x: 0, y: 60 },
    b: { x: 50, y: 50 },
    c: { x: 400, y: 70 },
  });
});

test("spreading keeps the first and the last box and makes the gaps equal", () => {
  // From 0 to 500 there is room for 400 of boxes: two gaps of 50.
  expect(places("distribute_horizontally")).toEqual({ b: { x: 150, y: 100 } });
  // Sorted by their top: a (0), c (30), b (100); from 0 to 160 with 120 of boxes.
  expect(places("distribute_vertically")).toEqual({ c: { x: 400, y: 60 } });
});

test("one box is never moved, and two are not spread", () => {
  const [first, second] = boxes;
  if (first === undefined || second === undefined) throw new Error("no boxes");
  expect(arranged([first], "align_left")).toEqual([]);
  expect(arranged([first, second], "distribute_horizontally")).toEqual([]);
});
