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

/** What the canvas keeps beside the assistant, so that the graph can still be worked on. */
const CANVAS_BESIDE_ASSISTANT = 480;

/** The width of the border of a panel, as `PanelBorder` draws it. */
const BORDER = 5;

/**
 * Whether a window of this width has room for the left panel. Without the assistant: once the
 * canvas and the Properties panel have their smallest sizes. Beside the assistant the canvas keeps
 * more room, and the panels count as wide as they start: the answer does not change while the user
 * drags a border.
 */
export function leftPanelFits(
  width: number,
  shown: { readonly right: boolean; readonly assistant: boolean },
): boolean {
  const sizes = shown.assistant ? DEFAULT_PANEL_SIZES : MIN_PANEL_SIZES;
  const others =
    BORDER +
    (shown.assistant ? CANVAS_BESIDE_ASSISTANT : CANVAS_ROOM) +
    BORDER +
    (shown.right ? sizes.right : 0) +
    (shown.assistant ? BORDER + sizes.assistant : 0);
  return width - others >= sizes.left;
}

/**
 * Whether a window of this width has room for the Properties panel: beside the assistant, only
 * when the canvas and the two panels have their smallest sizes.
 */
export function rightPanelFits(width: number, assistant: boolean): boolean {
  return (
    !assistant ||
    width >=
      BORDER + CANVAS_ROOM + BORDER + MIN_PANEL_SIZES.right + BORDER + MIN_PANEL_SIZES.assistant
  );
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
