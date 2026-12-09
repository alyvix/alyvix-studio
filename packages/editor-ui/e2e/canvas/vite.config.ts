// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { join } from "node:path";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

// The test pages of the canvas and of the drawing surface, for the tests that look at them in
// the browser of Electron.
export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  plugins: [vue()],
  build: {
    outDir: "../../dist/e2e-canvas",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: join(import.meta.dirname, "index.html"),
        surface: join(import.meta.dirname, "surface.html"),
        vision: join(import.meta.dirname, "vision.html"),
      },
    },
  },
});
