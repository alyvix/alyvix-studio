// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/node_modules/", "**/dist/", "alyvix-alpha/"] },
  js.configs.recommended,
  tseslint.configs.strict,
  {
    rules: {
      eqeqeq: ["error", "always"],
    },
  },
);
