// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

// The page of the window: the editor with the desktop implementation of its host.
export default defineConfig({
  root: "src/renderer",
  base: "./",
  plugins: [vue()],
  build: { outDir: "../../dist/renderer", emptyOutDir: true },
});
