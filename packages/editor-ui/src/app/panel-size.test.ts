// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import {
  DEFAULT_PANEL_SIZES,
  largestPanel,
  leftPanelFits,
  MIN_PANEL_SIZES,
  panelSize,
  panelSizesOf,
  rightPanelFits,
} from "./panel-size.js";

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

test("without the assistant, the left panel has room when no panel gets narrower than its smallest size", () => {
  const { left, right } = MIN_PANEL_SIZES;
  // The canvas and the borders beside it.
  const canvas = 5 + 240 + 5;
  expect(leftPanelFits(left + canvas + right, { right: true, assistant: false })).toBe(true);
  expect(leftPanelFits(left + canvas + right - 1, { right: true, assistant: false })).toBe(false);
  expect(leftPanelFits(left + canvas, { right: false, assistant: false })).toBe(true);
  // The narrowest window has room for it.
  expect(leftPanelFits(784, { right: true, assistant: false })).toBe(true);
});

test("beside the assistant, the left panel is shown only when the canvas keeps room to work in", () => {
  const { left, right, assistant } = DEFAULT_PANEL_SIZES;
  const canvas = 5 + 480 + 5;
  const all = left + canvas + right + 5 + assistant;
  expect(all).toBe(1487);
  expect(leftPanelFits(all, { right: true, assistant: true })).toBe(true);
  expect(leftPanelFits(all - 1, { right: true, assistant: true })).toBe(false);
  // The window of a new start: the left panel comes back once the Properties panel is hidden.
  expect(leftPanelFits(1280, { right: true, assistant: true })).toBe(false);
  expect(leftPanelFits(1280, { right: false, assistant: true })).toBe(true);
  expect(leftPanelFits(all - right - 1, { right: false, assistant: true })).toBe(false);
});

test("the Properties panel has room beside the assistant when both and the canvas have their smallest sizes", () => {
  const all = 5 + 240 + 5 + MIN_PANEL_SIZES.right + 5 + MIN_PANEL_SIZES.assistant;
  expect(rightPanelFits(all, true)).toBe(true);
  expect(rightPanelFits(all - 1, true)).toBe(false);
  expect(rightPanelFits(all - 1, false)).toBe(true);
  // The narrowest window has room for both.
  expect(rightPanelFits(784, true)).toBe(true);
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
