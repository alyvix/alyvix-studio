// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { DEFAULT_RENDERING, type CanvasRendering } from "../canvas/view.js";
import type { JsonObject, SettingName } from "../host/index.js";

/**
 * The settings of the user for the canvas, as the canvas takes them. A host without settings gives
 * null: the canvas then uses the defaults.
 */
export function canvasRendering(settings: JsonObject | null): CanvasRendering {
  if (settings === null) return DEFAULT_RENDERING;
  const flag = (name: SettingName, otherwise: boolean): boolean => {
    const value = settings[name];
    return typeof value === "boolean" ? value : otherwise;
  };
  const number = (name: SettingName, otherwise: number): number => {
    const value = settings[name];
    return typeof value === "number" ? value : otherwise;
  };
  return {
    minimap: flag("editor.minimap", DEFAULT_RENDERING.minimap),
    farView: flag("advanced.far_view", DEFAULT_RENDERING.farView),
    farViewNodes: number("advanced.far_view_nodes", DEFAULT_RENDERING.farViewNodes),
    farViewZoom: number("advanced.far_view_zoom", DEFAULT_RENDERING.farViewZoom),
    onlyVisibleNodes: flag("advanced.only_visible_nodes", DEFAULT_RENDERING.onlyVisibleNodes),
    farViewKeepsAllNodes: flag(
      "advanced.far_view_keeps_all_nodes",
      DEFAULT_RENDERING.farViewKeepsAllNodes,
    ),
  };
}
