// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The sizes of the panels around the canvas. The user drags the border of a panel to give the
// canvas more or less room; a panel made smaller than half its smallest size is hidden, and its
// border stays to bring it back.

import type { JsonValue } from "../host/index.js";
import { SETTINGS } from "../host/settings.js";

export type PanelName = "left" | "right" | "bottom" | "assistant";

/**
 * The size of each panel in CSS pixels: a width for left, right and the assistant, a height for
 * bottom. 0: hidden.
 */
export type PanelSizes = Readonly<Record<PanelName, number>>;

export const DEFAULT_PANEL_SIZES: PanelSizes = SETTINGS.editor.panels.default;

/** The smallest size a panel is still useful at. */
export const MIN_PANEL_SIZES: PanelSizes = { left: 176, right: 240, bottom: 96, assistant: 288 };

/** What a panel leaves to the canvas at least, in the direction the panel grows. */
const CANVAS_ROOM = 240;

/** The widths of the panels beside the canvas; 0 for one that is not shown. */
export type SideWidths = Readonly<Record<Exclude<PanelName, "bottom">, number>>;

/**
 * The part that each panel beside the canvas has of the room that the canvas leaves, in a window
 * too narrow for their smallest sizes: in proportion to those sizes, among the panels shown.
 */
export function panelParts(widths: SideWidths): SideWidths {
  const least = {
    left: Math.min(widths.left, MIN_PANEL_SIZES.left),
    right: Math.min(widths.right, MIN_PANEL_SIZES.right),
    assistant: Math.min(widths.assistant, MIN_PANEL_SIZES.assistant),
  };
  // No panel shown: the parts are not read, and must not be a division by zero.
  const all = least.left + least.right + least.assistant || 1;
  return { left: least.left / all, right: least.right / all, assistant: least.assistant / all };
}

/**
 * The height that the graphs keep above the bottom panel: their tabs, 120 pixels of canvas and
 * the border of the panel.
 */
const GRAPHS_ROOM = 157;

/**
 * The height the bottom panel is drawn with in a page that has `free` pixels for the graphs and
 * for the panel. It is the size of the panel while the graphs keep their room, and lower in a
 * lower page: down to the smallest size, and then half of the height. The window never hides it.
 */
export function drawnBottom(free: number, size: number): number {
  if (size === 0) return 0;
  const low = Math.max(free - GRAPHS_ROOM, Math.min(MIN_PANEL_SIZES.bottom, free / 2));
  return Math.max(0, Math.floor(Math.min(size, low)));
}

/** The largest size of a panel in a window of this width or height. */
export function largestPanel(panel: PanelName, room: number): number {
  return Math.max(MIN_PANEL_SIZES[panel], room - CANVAS_ROOM);
}

/**
 * The size of a panel after its border was dragged to `wanted` pixels: hidden below half the
 * smallest size, else between the smallest size and `largest`.
 */
export function panelSize(panel: PanelName, wanted: number, largest: number): number {
  const smallest = MIN_PANEL_SIZES[panel];
  if (wanted < smallest / 2) return 0;
  return Math.round(Math.min(Math.max(wanted, smallest), Math.max(smallest, largest)));
}

/** The sizes of the setting `editor.panels`; a size that is missing or not valid is the default. */
export function panelSizesOf(setting: JsonValue | undefined): PanelSizes {
  const given =
    typeof setting === "object" && setting !== null && !Array.isArray(setting) ? setting : {};
  const size = (panel: PanelName): number => {
    const value = given[panel];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      return DEFAULT_PANEL_SIZES[panel];
    }
    // A size written by hand below the smallest one would leave a panel nobody can read.
    return value === 0 ? 0 : Math.max(value, MIN_PANEL_SIZES[panel]);
  };
  return {
    left: size("left"),
    right: size("right"),
    bottom: size("bottom"),
    assistant: size("assistant"),
  };
}
