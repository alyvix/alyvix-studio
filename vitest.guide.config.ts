// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { defineConfig } from "vitest/config";

// The pictures of the user guide (`npm run guide:pictures`): a script that drives the built
// application as a user does and saves pictures of its window into docs/guide/images. It is not
// a test, so neither `npm test` nor `npm run test:e2e` runs it.
export default defineConfig({
  test: {
    include: ["apps/desktop/e2e/guide/pictures.ts"],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 120_000,
  },
});
