// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

// The test page of the canvas, for the tests that look at it in the browser of Electron.
export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  plugins: [vue()],
  build: { outDir: "../../dist/e2e-canvas", emptyOutDir: true },
});
