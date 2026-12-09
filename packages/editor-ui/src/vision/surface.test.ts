// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import {
  cursorOf,
  defaultRegion,
  drawnRect,
  freshId,
  HANDLES,
  hitTest,
  moved,
  pointOf,
  regionRect,
  regionResized,
  resized,
  sizeRange,
  suggestionAt,
  withDefaultRegion,
  withDrawn,
  withPoint,
  without,
  withUnlimited,
  type Handle,
  type Rect,
  type Region,
  type SurfaceComponent,
} from "./surface.js";

const PICTURE = { width: 1280, height: 800 };

const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});

const limited = { left: false, up: false, right: false, down: false };

function create(id: string, at: Rect, region: Region | undefined): SurfaceComponent {
  return { id, type: "image", rect: at, ...(region !== undefined && { region }) };
}

/** A main at (100, 100) of 200 × 100 and a sub at (400, 300) of 100 × 40 with a region around it. */
function mainAndSub(): readonly SurfaceComponent[] {
  const main = withDrawn([], rect(100, 100, 200, 100), PICTURE, create);
  return withDrawn(main, rect(400, 300, 100, 40), PICTURE, create);
}

/** The sub of a list of two, with its region. */
function subOf(components: readonly SurfaceComponent[]): SurfaceComponent & { region: Region } {
  const sub = components[1];
  if (sub?.region === undefined) throw new Error("the second component has no region");
  return { ...sub, region: sub.region };
}

// Draw -----------------------------------------------------------------------------------------

test("a drag in any direction draws the same rectangle, cut at the picture", () => {
  const drawn = rect(10, 20, 30, 40);
  expect(drawnRect({ x: 10, y: 20 }, { x: 40, y: 60 }, PICTURE)).toEqual(drawn);
  expect(drawnRect({ x: 40, y: 60 }, { x: 10, y: 20 }, PICTURE)).toEqual(drawn);
  expect(drawnRect({ x: 40, y: 20 }, { x: 10, y: 60 }, PICTURE)).toEqual(drawn);
  expect(drawnRect({ x: 10.4, y: 19.6 }, { x: 40.4, y: 59.6 }, PICTURE)).toEqual(drawn);
  // The pointer left the picture.
  expect(drawnRect({ x: 1200, y: 700 }, { x: 1400, y: 900 }, PICTURE)).toEqual(
    rect(1200, 700, 80, 100),
  );
  expect(drawnRect({ x: 30, y: 30 }, { x: -50, y: -50 }, PICTURE)).toEqual(rect(0, 0, 30, 30));
});

test("a drag that is shorter than the smallest component on one axis draws nothing", () => {
  expect(drawnRect({ x: 10, y: 10 }, { x: 13, y: 200 }, PICTURE)).toBeNull();
  expect(drawnRect({ x: 10, y: 10 }, { x: 200, y: 12 }, PICTURE)).toBeNull();
  expect(drawnRect({ x: 10, y: 10 }, { x: 14, y: 14 }, PICTURE)).toEqual(rect(10, 10, 4, 4));
});

test("the first rectangle is the main, each next one a sub with its region and an id of its own", () => {
  const components = mainAndSub();
  expect(components.map((component) => component.id)).toEqual(["c1", "c2"]);
  expect(components[0]?.region).toBeUndefined();
  expect(subOf(components).region.unlimited).toEqual(limited);
  // An id that is free again is used again; one that is taken is not.
  expect(freshId(without(components, 1))).toBe("c2");
  expect(freshId([{ id: "c2", type: "image", rect: rect(0, 0, 4, 4) }])).toBe("c1");
});

test("the default region has a margin that grows with the picture and with the component", () => {
  // 1.25 % of 800 is 10, 20 % of 40 is 8: half of 18 on each side.
  expect(defaultRegion(rect(400, 300, 100, 40), PICTURE).rect).toEqual(rect(391, 291, 118, 58));
  // Each part is rounded up, and so is the half: 1.25 % of 90 is 2, 20 % of 7 is 2.
  expect(defaultRegion(rect(40, 40, 7, 30), { width: 90, height: 200 }).rect).toEqual(
    rect(38, 38, 11, 34),
  );
  // Near the edge the region is cut at the picture.
  expect(defaultRegion(rect(2, 795, 100, 5), PICTURE).rect).toEqual(rect(0, 789, 108, 11));
});

// What is under the pointer --------------------------------------------------------------------

test("inside a component wins over its borders, and a region is found by its borders only", () => {
  const components = mainAndSub();
  expect(hitTest(components, { x: 200, y: 150 }, 1, PICTURE)).toEqual({ kind: "inside", index: 0 });
  // Seven pixels inside the left border: past the inner margin of 6, so it is the inside.
  expect(hitTest(components, { x: 107, y: 150 }, 1, PICTURE)).toEqual({ kind: "inside", index: 0 });
  expect(hitTest(components, { x: 105, y: 150 }, 1, PICTURE)).toEqual({
    kind: "border",
    index: 0,
    handle: "left",
  });
  expect(hitTest(components, { x: 93, y: 150 }, 1, PICTURE)).toEqual({
    kind: "border",
    index: 0,
    handle: "left",
  });
  expect(hitTest(components, { x: 91, y: 150 }, 1, PICTURE)).toBeNull();
  // The region of the sub is 391..509 by 291..349: its left border, then the room inside it.
  expect(hitTest(components, { x: 390, y: 320 }, 1, PICTURE)).toEqual({
    kind: "region",
    index: 1,
    handle: "left",
  });
  expect(hitTest(components, { x: 450, y: 320 }, 1, PICTURE)).toEqual({ kind: "inside", index: 1 });
  expect(hitTest(components, { x: 700, y: 600 }, 1, PICTURE)).toBeNull();
});

test("each border and each corner is a handle", () => {
  const main = [create("c1", rect(100, 100, 200, 100), undefined)];
  const places: Record<Handle, [number, number]> = {
    left: [100, 150],
    up: [200, 100],
    right: [300, 150],
    down: [200, 200],
    "left-up": [100, 100],
    "right-up": [300, 100],
    "right-down": [300, 200],
    "left-down": [100, 200],
  };
  for (const [handle, [x, y]] of Object.entries(places)) {
    expect(hitTest(main, { x, y }, 1, PICTURE)).toEqual({ kind: "border", index: 0, handle });
  }
  expect(Object.keys(HANDLES)).toHaveLength(8);
});

test("the zones get smaller with the component, so a small one can still be moved and resized", () => {
  const sized = (size: number) => [create("c1", rect(100, 100, size, size), undefined)];
  // Over 16 pixels: a border zone of 8 and an inner margin of 6.
  expect(hitTest(sized(17), { x: 93, y: 108 }, 1, PICTURE)?.kind).toBe("border");
  expect(hitTest(sized(17), { x: 92, y: 108 }, 1, PICTURE)).toBeNull();
  expect(hitTest(sized(17), { x: 107, y: 108 }, 1, PICTURE)?.kind).toBe("inside");
  // Over 12: 6 and 4. Over 8: 4 and 2. Over 4: 2 and 1. Then 1 and 0.
  expect(hitTest(sized(13), { x: 95, y: 106 }, 1, PICTURE)?.kind).toBe("border");
  expect(hitTest(sized(13), { x: 94, y: 106 }, 1, PICTURE)).toBeNull();
  expect(hitTest(sized(13), { x: 105, y: 106 }, 1, PICTURE)?.kind).toBe("inside");
  expect(hitTest(sized(9), { x: 97, y: 104 }, 1, PICTURE)?.kind).toBe("border");
  expect(hitTest(sized(9), { x: 96, y: 104 }, 1, PICTURE)).toBeNull();
  expect(hitTest(sized(9), { x: 103, y: 104 }, 1, PICTURE)?.kind).toBe("inside");
  expect(hitTest(sized(5), { x: 99, y: 102 }, 1, PICTURE)?.kind).toBe("border");
  expect(hitTest(sized(5), { x: 98, y: 102 }, 1, PICTURE)).toBeNull();
  expect(hitTest(sized(5), { x: 102, y: 102 }, 1, PICTURE)?.kind).toBe("inside");
  expect(hitTest(sized(4), { x: 99.5, y: 102 }, 1, PICTURE)?.kind).toBe("border");
  expect(hitTest(sized(4), { x: 99, y: 102 }, 1, PICTURE)).toBeNull();
  expect(hitTest(sized(4), { x: 101, y: 101 }, 1, PICTURE)?.kind).toBe("inside");
});

test("the zones keep their size on the screen when the picture is zoomed", () => {
  const main = [create("c1", rect(100, 100, 200, 100), undefined)];
  // At four times the size 8 pixels of the screen are 2 of the picture.
  expect(hitTest(main, { x: 98.5, y: 150 }, 4, PICTURE)?.kind).toBe("border");
  expect(hitTest(main, { x: 97.5, y: 150 }, 4, PICTURE)).toBeNull();
  // At a quarter of the size they are 32, and a component of 10 pixels has the zones of a
  // small one: it is 2.5 pixels on the screen.
  expect(hitTest(main, { x: 70, y: 150 }, 0.25, PICTURE)?.kind).toBe("border");
  const small = [create("c1", rect(100, 100, 10, 10), undefined)];
  expect(hitTest(small, { x: 105, y: 105 }, 0.25, PICTURE)?.kind).toBe("inside");
  expect(hitTest(small, { x: 95, y: 105 }, 0.25, PICTURE)).toBeNull();
});

test("a border wins over the inside of another component, and the last component wins", () => {
  const under = create("c1", rect(100, 100, 200, 100), undefined);
  const over = create("c2", rect(150, 120, 60, 40), undefined);
  // On the left border of the small one, which lies inside the large one.
  expect(hitTest([under, over], { x: 150, y: 140 }, 1, PICTURE)).toEqual({
    kind: "border",
    index: 1,
    handle: "left",
  });
  expect(hitTest([over, under], { x: 150, y: 140 }, 1, PICTURE)).toEqual({
    kind: "border",
    index: 0,
    handle: "left",
  });
  // Inside both: the one that comes last.
  expect(hitTest([under, over], { x: 180, y: 140 }, 1, PICTURE)).toEqual({
    kind: "inside",
    index: 1,
  });
});

test("the pointer says what a press would do", () => {
  expect(cursorOf(null)).toBe("crosshair");
  expect(cursorOf({ kind: "inside", index: 0 })).toBe("move");
  const cursors: Record<Handle, string> = {
    left: "ew-resize",
    right: "ew-resize",
    up: "ns-resize",
    down: "ns-resize",
    "left-up": "nwse-resize",
    "right-down": "nwse-resize",
    "right-up": "nesw-resize",
    "left-down": "nesw-resize",
  };
  for (const [handle, cursor] of Object.entries(cursors)) {
    expect(cursorOf({ kind: "border", index: 0, handle: handle as Handle })).toBe(cursor);
    expect(cursorOf({ kind: "region", index: 1, handle: handle as Handle })).toBe(cursor);
  }
});

// Move -----------------------------------------------------------------------------------------

test("a component moves with its region and stays inside the picture", () => {
  const components = moved(mainAndSub(), 1, { x: 50, y: -20 }, PICTURE);
  expect(subOf(components).rect).toEqual(rect(450, 280, 100, 40));
  expect(subOf(components).region.rect).toEqual(rect(441, 271, 118, 58));
  // Far past the corner: the component stops at the edge, its region is cut there.
  const cornered = moved(mainAndSub(), 1, { x: 5000, y: 5000 }, PICTURE);
  expect(subOf(cornered).rect).toEqual(rect(1180, 760, 100, 40));
  expect(subOf(cornered).region.rect).toEqual(rect(1171, 751, 109, 49));
  const start = mainAndSub();
  const origin = moved(start, 0, { x: -5000, y: -5000 }, PICTURE);
  expect(origin[0]?.rect).toEqual(rect(0, 0, 200, 100));
  // The other component is the same object: nothing of it changed.
  expect(origin[1]).toBe(start[1]);
  expect(moved(start, 7, { x: 1, y: 1 }, PICTURE)).toBe(start);
});

// Resize ---------------------------------------------------------------------------------------

test("a border or a corner follows the pointer, down to the smallest size and not past the picture", () => {
  const main = [create("c1", rect(100, 100, 200, 100), undefined)];
  expect(resized(main, 0, "right", { x: 350, y: 0 }, PICTURE)[0]?.rect).toEqual(
    rect(100, 100, 250, 100),
  );
  expect(resized(main, 0, "left-up", { x: 80, y: 90 }, PICTURE)[0]?.rect).toEqual(
    rect(80, 90, 220, 110),
  );
  // Pushed past the other side: four pixels are left.
  expect(resized(main, 0, "left", { x: 900, y: 0 }, PICTURE)[0]?.rect).toEqual(
    rect(296, 100, 4, 100),
  );
  expect(resized(main, 0, "down", { x: 0, y: -50 }, PICTURE)[0]?.rect).toEqual(
    rect(100, 100, 200, 4),
  );
  // Pulled out of the picture: it ends at the edge.
  expect(resized(main, 0, "right-down", { x: 9000, y: 9000 }, PICTURE)[0]?.rect).toEqual(
    rect(100, 100, 1180, 700),
  );
  expect(resized(main, 0, "left-up", { x: -9, y: -9 }, PICTURE)[0]?.rect).toEqual(
    rect(0, 0, 300, 200),
  );
});

test("a component that is pulled past its region takes the region with it", () => {
  // The region is 391..509 by 291..349.
  const wider = resized(mainAndSub(), 1, "right", { x: 600, y: 0 }, PICTURE);
  expect(subOf(wider).rect).toEqual(rect(400, 300, 200, 40));
  expect(subOf(wider).region.rect).toEqual(rect(391, 291, 209, 58));
  const corner = resized(mainAndSub(), 1, "left-up", { x: 300, y: 200 }, PICTURE);
  expect(subOf(corner).rect).toEqual(rect(300, 200, 200, 140));
  expect(subOf(corner).region.rect).toEqual(rect(300, 200, 209, 149));
  // Inside the region nothing of the region moves.
  const inside = resized(mainAndSub(), 1, "right", { x: 505, y: 0 }, PICTURE);
  expect(subOf(inside).region.rect).toEqual(rect(391, 291, 118, 58));
});

test("a region that is pushed past its component makes the component smaller, then both stop", () => {
  const pushed = regionResized(mainAndSub(), 1, "left", { x: 450, y: 0 }, PICTURE);
  expect(subOf(pushed).region.rect).toEqual(rect(450, 291, 59, 58));
  expect(subOf(pushed).rect).toEqual(rect(450, 300, 50, 40));
  // Past the other side of the component: four pixels of the component are left.
  const stopped = regionResized(mainAndSub(), 1, "left", { x: 900, y: 0 }, PICTURE);
  expect(subOf(stopped).rect).toEqual(rect(496, 300, 4, 40));
  expect(subOf(stopped).region.rect).toEqual(rect(496, 291, 13, 58));
  const corner = regionResized(mainAndSub(), 1, "right-down", { x: 0, y: 0 }, PICTURE);
  expect(subOf(corner).rect).toEqual(rect(400, 300, 4, 4));
  expect(subOf(corner).region.rect).toEqual(rect(391, 291, 13, 13));
  // Away from the component only the region changes, and it ends at the picture.
  const larger = regionResized(mainAndSub(), 1, "left-up", { x: -40, y: 100 }, PICTURE);
  expect(subOf(larger).rect).toEqual(rect(400, 300, 100, 40));
  expect(subOf(larger).region.rect).toEqual(rect(0, 100, 509, 249));
  // The main has no region.
  const components = mainAndSub();
  expect(regionResized(components, 0, "left", { x: 0, y: 0 }, PICTURE)).toBe(components);
});

// The region: unlimited sides, reset -----------------------------------------------------------

test("an unlimited side reaches the edge of the picture and has no border to take", () => {
  const components = withUnlimited(mainAndSub(), 1, "right");
  const { region } = subOf(components);
  // It is a flag: the rectangle that was drawn is kept.
  expect(region.rect).toEqual(rect(391, 291, 118, 58));
  expect(region.unlimited).toEqual({ ...limited, right: true });
  expect(regionRect(region, PICTURE)).toEqual(rect(391, 291, 889, 58));
  expect(regionRect(region, { width: 2000, height: 800 })).toEqual(rect(391, 291, 1609, 58));
  // Nothing at the old border, nothing at the edge of the picture.
  expect(hitTest(components, { x: 509, y: 320 }, 1, PICTURE)).toBeNull();
  expect(hitTest(components, { x: 1279, y: 320 }, 1, PICTURE)).toBeNull();
  // The borders next to it go on to the edge.
  expect(hitTest(components, { x: 1000, y: 291 }, 1, PICTURE)).toEqual({
    kind: "region",
    index: 1,
    handle: "up",
  });
  // Dragging a corner moves only the side that is limited.
  const dragged = regionResized(components, 1, "right-down", { x: 700, y: 500 }, PICTURE);
  expect(subOf(dragged).region.rect).toEqual(rect(391, 291, 118, 209));
  // The same side again changes nothing; it can be limited again.
  expect(withUnlimited(components, 1, "right")).toBe(components);
  expect(subOf(withUnlimited(components, 1, "right", false)).region.unlimited).toEqual(limited);
  // The main has no region.
  expect(withUnlimited(components, 0, "up")).toBe(components);
});

test("a reset gives the default region again, with no side unlimited", () => {
  let components = withUnlimited(mainAndSub(), 1, "up");
  components = regionResized(components, 1, "left", { x: 200, y: 0 }, PICTURE);
  components = withDefaultRegion(components, 1, PICTURE);
  expect(subOf(components).region).toEqual({ rect: rect(391, 291, 118, 58), unlimited: limited });
  expect(withDefaultRegion(components, 0, PICTURE)).toBe(components);
});

// Delete ---------------------------------------------------------------------------------------

test("a sub can be deleted, the main only when it is alone", () => {
  const components = mainAndSub();
  expect(without(components, 0)).toBe(components);
  const alone = without(components, 1);
  expect(alone.map((component) => component.id)).toEqual(["c1"]);
  expect(without(alone, 0)).toEqual([]);
});

// Interaction point ----------------------------------------------------------------------------

test("the interaction point is at the center until it is set, and stays on its place of the picture", () => {
  const components = mainAndSub();
  expect(pointOf(subOf(components))).toEqual({ x: 450, y: 320 });
  const set = withPoint(components, 1, { x: 520.4, y: 310 });
  expect(subOf(set).point).toEqual({ dx: 120, dy: 10 });
  expect(pointOf(subOf(set))).toEqual({ x: 520, y: 310 });
  // The component moves or changes its left side: the point does not.
  expect(pointOf(subOf(moved(set, 1, { x: -30, y: 15 }, PICTURE)))).toEqual({ x: 520, y: 310 });
  expect(pointOf(subOf(resized(set, 1, "left-up", { x: 380, y: 295 }, PICTURE)))).toEqual({
    x: 520,
    y: 310,
  });
  // Back to the center: the component has no point of its own any more.
  const centered = withPoint(set, 1, null);
  expect("point" in subOf(centered)).toBe(false);
  expect(withPoint(centered, 1, null)).toBe(centered);
});

// Size range of a rectangle component ----------------------------------------------------------

test("the size range of a rectangle is two boxes around its center, the large one cut at its limit", () => {
  const sizes = { width: { min: 91, max: 400 }, height: { min: 31, max: 49 } };
  const [main, sub] = mainAndSub();
  if (main === undefined || sub === undefined) throw new Error("two components");
  // A sub: cut at its region, 391..509 by 291..349.
  expect(sizeRange({ ...sub, type: "rectangle", rectangle: sizes }, PICTURE)).toEqual({
    smallest: rect(405, 305, 91, 31),
    largest: rect(391, 296, 118, 49),
  });
  // The main: cut at the picture.
  const wide = { width: { min: 100, max: 4000 }, height: { min: 50, max: 150 } };
  expect(sizeRange({ ...main, type: "rectangle", rectangle: wide }, PICTURE)).toEqual({
    smallest: rect(150, 125, 100, 50),
    largest: rect(0, 75, 1280, 150),
  });
  // An unlimited side of the region lets the large box go on to the edge of the picture.
  const open = { ...sub.region, unlimited: { ...limited, right: true } } as Region;
  expect(
    sizeRange({ ...sub, type: "rectangle", rectangle: sizes, region: open }, PICTURE)?.largest,
  ).toEqual(rect(391, 296, 259, 49));
  expect(sizeRange(sub, PICTURE)).toBeNull();
});

// Suggestions ----------------------------------------------------------------------------------

test("the proposal under the pointer is the smallest box that holds it", () => {
  const boxes = [rect(0, 0, 500, 500), rect(100, 100, 50, 20), rect(90, 90, 200, 200)];
  expect(suggestionAt(boxes, { x: 120, y: 110 })).toEqual(rect(100, 100, 50, 20));
  expect(suggestionAt(boxes, { x: 200, y: 200 })).toEqual(rect(90, 90, 200, 200));
  expect(suggestionAt(boxes, { x: 600, y: 600 })).toBeNull();
});
