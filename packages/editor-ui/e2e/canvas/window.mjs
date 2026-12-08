// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The Electron program of the canvas tests: one window with the built test page. The tests start
// it; `CANVAS_TEST_QUERY` is the query of the page (see main.ts).

import { join } from "node:path";
import process from "node:process";
import { app, BrowserWindow } from "electron";

const page = join(import.meta.dirname, "..", "..", "dist", "e2e-canvas", "index.html");

app.on("window-all-closed", () => app.quit());

void app.whenReady().then(() => {
  // Wide enough for the palette, a canvas of about 1 000 pixels and the properties panel.
  const window = new BrowserWindow({ width: 1632, height: 800 });
  return window.loadFile(page, { search: process.env.CANVAS_TEST_QUERY ?? "" });
});
