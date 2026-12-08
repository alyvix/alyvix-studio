// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { defineConfig } from "vite";

// The preload script: a sandboxed window loads it as one CommonJS file.
export default defineConfig({
  build: {
    ssr: "src/preload/preload.ts",
    outDir: "dist/preload",
    target: "node22",
    rollupOptions: { output: { format: "cjs", entryFileNames: "preload.cjs" } },
  },
  ssr: { noExternal: true, external: ["electron"] },
});
