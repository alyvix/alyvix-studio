// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { defineConfig } from "vite";

// The main process: one module for the Node.js of Electron, with the workspace packages inside.
export default defineConfig({
  build: {
    ssr: "src/main/main.ts",
    outDir: "dist/main",
    target: "node22",
    rollupOptions: { output: { format: "es", entryFileNames: "main.js" } },
  },
  ssr: { noExternal: true, external: ["electron"] },
});
