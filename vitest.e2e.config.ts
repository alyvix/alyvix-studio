// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { defineConfig } from "vitest/config";

// The tests that start the built desktop application, and the built test page of the canvas in
// the browser of Electron (`npm run test:e2e`).
export default defineConfig({
  test: {
    include: ["apps/desktop/e2e/**/*.test.ts", "packages/editor-ui/e2e/**/*.test.ts"],
    // One file at a time: the applications of two files would share the screen, the keyboard
    // focus, the clipboard of the system and the processor, and the tests measure frames.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
