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

/** The width of the border of a panel, as `PanelBorder` draws it. */
const BORDER = 5;

/**
 * Whether a window of this width has room for the left panel, once the canvas and the panels that
 * are shown at its right have their smallest sizes.
 */
export function leftPanelFits(
  width: number,
  shown: { readonly right: boolean; readonly assistant: boolean },
): boolean {
  const others =
    BORDER +
    CANVAS_ROOM +
    BORDER +
    (shown.right ? MIN_PANEL_SIZES.right : 0) +
    (shown.assistant ? BORDER + MIN_PANEL_SIZES.assistant : 0);
  return width - others >= MIN_PANEL_SIZES.left;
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
