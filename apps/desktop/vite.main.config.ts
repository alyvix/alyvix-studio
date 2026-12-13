// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { defineConfig } from "vite";

// The main process and the tool server: two modules for the Node.js of Electron, with the
// workspace packages inside. What they share is written beside them, not in a folder below: the
// code finds the other built files from the folder of its own module.
export default defineConfig({
  build: {
    ssr: true,
    outDir: "dist/main",
    target: "node22",
    rollupOptions: {
      input: { main: "src/main/main.ts", "tool-server": "src/main/tool-server-main.ts" },
      output: { format: "es", entryFileNames: "[name].js", chunkFileNames: "[name]-[hash].js" },
    },
  },
  ssr: { noExternal: true, external: ["electron"] },
});
