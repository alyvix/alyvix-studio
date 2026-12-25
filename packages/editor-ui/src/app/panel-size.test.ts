// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import {
  DEFAULT_PANEL_SIZES,
  drawnBottom,
  largestPanel,
  MIN_PANEL_SIZES,
  panelParts,
  panelSize,
  panelSizesOf,
} from "./panel-size.js";

test("in a narrow window the panels that are shown share the room in proportion to their smallest sizes", () => {
  expect(panelParts({ left: 256, right: 352, assistant: 384 })).toEqual({
    left: 176 / 704,
    right: 240 / 704,
    assistant: 288 / 704,
  });
  // A hidden panel leaves its part to the others.
  expect(panelParts({ left: 0, right: 352, assistant: 384 })).toEqual({
    left: 0,
    right: 240 / 528,
    assistant: 288 / 528,
  });
  expect(panelParts({ left: 0, right: 0, assistant: 0 })).toEqual({
    left: 0,
    right: 0,
    assistant: 0,
  });
});

test("in a low page the bottom panel is drawn lower, and is never hidden", () => {
  // Before the first measure, and in a page with room: the size of the panel.
  expect(drawnBottom(Number.POSITIVE_INFINITY, 192)).toBe(192);
  expect(drawnBottom(617, 192)).toBe(192);
  // The graphs keep their tabs and 120 pixels of canvas.
  expect(drawnBottom(333, 192)).toBe(176);
  expect(drawnBottom(333, 120)).toBe(120);
  // Not below the smallest size, until that is more than half of the height.
  expect(drawnBottom(200, 192)).toBe(MIN_PANEL_SIZES.bottom);
  expect(drawnBottom(169, 192)).toBe(84);
  expect(drawnBottom(-20, 192)).toBe(0);
  // A panel that the user hid stays hidden.
  expect(drawnBottom(617, 0)).toBe(0);
});

test("a dragged border gives a size between the smallest and the largest, or hides the panel", () => {
  expect(panelSize("left", 300, 900)).toBe(300);
  expect(panelSize("left", 300.4, 900)).toBe(300);
  expect(panelSize("left", 120, 900)).toBe(MIN_PANEL_SIZES.left);
  expect(panelSize("left", 2000, 900)).toBe(900);
  // Below half the smallest size the panel is hidden.
  expect(panelSize("left", MIN_PANEL_SIZES.left / 2 - 1, 900)).toBe(0);
  expect(panelSize("bottom", -40, 500)).toBe(0);
  // A window too small for the largest size still gives the smallest one.
  expect(panelSize("right", 400, 100)).toBe(MIN_PANEL_SIZES.right);
});

test("a panel leaves room for the canvas", () => {
  expect(largestPanel("left", 1280)).toBe(1040);
  expect(largestPanel("bottom", 300)).toBe(MIN_PANEL_SIZES.bottom);
});

test("the sizes of the setting are read; what is missing or wrong is the default", () => {
  expect(panelSizesOf(undefined)).toEqual(DEFAULT_PANEL_SIZES);
  expect(panelSizesOf("wide")).toEqual(DEFAULT_PANEL_SIZES);
  expect(panelSizesOf({ left: 300, right: 0, bottom: "tall", assistant: 500 })).toEqual({
    left: 300,
    right: 0,
    bottom: DEFAULT_PANEL_SIZES.bottom,
    assistant: 500,
  });
  // Written by hand below the smallest size: the smallest size.
  expect(panelSizesOf({ left: 10, right: -5 })).toEqual({
    left: MIN_PANEL_SIZES.left,
    right: DEFAULT_PANEL_SIZES.right,
    bottom: DEFAULT_PANEL_SIZES.bottom,
    assistant: DEFAULT_PANEL_SIZES.assistant,
  });
});
