// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { NONCE_PLACEHOLDER } from "./src/main/pages.js";

// The page of the window: the editor with the desktop implementation of its host.
export default defineConfig({
  root: "src/renderer",
  base: "./",
  plugins: [vue()],
  // The page names its nonce in `<meta property="csp-nonce">`; the main process fills it in.
  html: { cspNonce: NONCE_PLACEHOLDER },
  css: {
    preprocessorOptions: {
      scss: {
        // Carbon 10 is written in an older Sass, and the themes must use it the old way (`@import`,
        // global functions): the warnings only say that a later Sass will need Carbon 11.
        quietDeps: true,
        silenceDeprecations: ["import", "global-builtin", "color-functions"],
      },
    },
  },
  build: { outDir: "../../dist/renderer", emptyOutDir: true },
});
