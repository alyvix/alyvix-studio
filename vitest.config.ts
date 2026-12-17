// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { configDefaults, defineConfig } from "vitest/config";

// The tests that start the built application have a configuration of their own.
export default defineConfig({
  test: {
    exclude: [
      ...configDefaults.exclude,
      "**/e2e/**",
      "alyvix-alpha/**",
      "apps/desktop/staging/**",
      "apps/desktop/release/**",
    ],
  },
});
