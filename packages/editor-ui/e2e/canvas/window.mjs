// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The Electron program of the canvas tests: one window with a built test page. The tests start
// it; `CANVAS_TEST_PAGE` is the page (`index.html` without it, see main.ts; `surface.html`, see
// surface.ts; `vision.html`, see vision.ts) and `CANVAS_TEST_QUERY` its query.

import { join } from "node:path";
import process from "node:process";
import { app, BrowserWindow } from "electron";

const page = join(
  import.meta.dirname,
  "..",
  "..",
  "dist",
  "e2e-canvas",
  process.env.CANVAS_TEST_PAGE ?? "index.html",
);

app.on("window-all-closed", () => app.quit());

void app.whenReady().then(() => {
  // Wide enough for the palette, a canvas of about 1 000 pixels and the properties panel.
  const size = { width: 1632, height: 800 };
  const window = new BrowserWindow({ ...size, enableLargerThanScreen: true });
  // macOS cuts a new window to its screen, and lets it grow past the screen only afterwards.
  // The other systems need a screen that is wide enough.
  if (process.platform === "darwin") window.setSize(size.width, size.height);
  return window.loadFile(page, { search: process.env.CANVAS_TEST_QUERY ?? "" });
});
