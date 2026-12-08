// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import type { Box } from "./arrange.js";
import { tidied } from "./tidy.js";

/** Four boxes thrown on one heap: a start, two steps after it, and one that both lead to. */
const boxes: Box[] = [
  { id: "end", x: 130, y: 90, width: 200, height: 80 },
  { id: "left", x: 110, y: 70, width: 200, height: 120 },
  { id: "start", x: 100, y: 50, width: 200, height: 60 },
  { id: "right", x: 120, y: 60, width: 200, height: 80 },
];
const edges = [
  { from: "start", to: "left" },
  { from: "start", to: "right" },
  { from: "left", to: "end" },
  { from: "right", to: "end" },
  // An edge to a box that is not tidied, and one from a box to itself, are not used.
  { from: "end", to: "elsewhere" },
  { from: "end", to: "end" },
];

function overlap(one: Box, other: Box): boolean {
  return (
    one.x < other.x + other.width &&
    other.x < one.x + one.width &&
    one.y < other.y + other.height &&
    other.y < one.y + one.height
  );
}

test.each(["vertical", "horizontal"] as const)(
  "a %s graph is laid out in layers along its direction, where it was",
  async (direction) => {
    const places = await tidied(boxes, edges, direction);
    expect(places.map((place) => place.id)).toEqual(boxes.map((box) => box.id));
    const placed = new Map(
      places.map(({ id, position }) => {
        const box = boxes.find((each) => each.id === id);
        if (box === undefined) throw new Error("a box that was not given");
        return [id, { ...box, ...position }];
      }),
    );
    const at = (id: string): Box => {
      const box = placed.get(id);
      if (box === undefined) throw new Error(`${id} has no place`);
      return box;
    };
    const along = direction === "vertical" ? "y" : "x";
    const size = direction === "vertical" ? "height" : "width";
    // Each layer starts after the end of the layer before.
    expect(at("left")[along]).toBeGreaterThanOrEqual(at("start")[along] + at("start")[size]);
    expect(at("right")[along]).toBe(at("left")[along]);
    expect(at("end")[along]).toBeGreaterThanOrEqual(at("left")[along] + at("left")[size]);
    const all = [...placed.values()];
    for (const one of all) {
      for (const other of all) {
        if (one !== other) expect(overlap(one, other), `${one.id} lies on ${other.id}`).toBe(false);
      }
    }
    // The box around the nodes keeps its corner.
    expect(Math.min(...all.map((box) => box.x))).toBe(100);
    expect(Math.min(...all.map((box) => box.y))).toBe(50);
  },
);

test("nothing to tidy gives nothing", async () => {
  expect(await tidied([], edges, "vertical")).toEqual([]);
});
