// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { DEFAULT_RENDERING } from "../canvas/view.js";
import { canvasRendering } from "./rendering.js";

test("the canvas takes the settings of the user, and the default for a missing or wrong value", () => {
  expect(canvasRendering(null)).toEqual(DEFAULT_RENDERING);
  expect(canvasRendering({})).toEqual(DEFAULT_RENDERING);
  expect(DEFAULT_RENDERING).toMatchObject({ farView: true, farViewNodes: 200, farViewZoom: 0.35 });
  expect(
    canvasRendering({
      "editor.minimap": false,
      "advanced.far_view": false,
      "advanced.far_view_nodes": 0,
      "advanced.far_view_zoom": 0.5,
      "advanced.only_visible_nodes": false,
      "advanced.far_view_keeps_all_nodes": false,
    }),
  ).toEqual({
    minimap: false,
    farView: false,
    farViewNodes: 0,
    farViewZoom: 0.5,
    onlyVisibleNodes: false,
    farViewKeepsAllNodes: false,
  });
  expect(canvasRendering({ "advanced.far_view_nodes": "0", "advanced.far_view": "no" })).toEqual(
    DEFAULT_RENDERING,
  );
});
