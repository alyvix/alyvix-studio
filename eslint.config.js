// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import js from "@eslint/js";
import vue from "eslint-plugin-vue";
import tseslint from "typescript-eslint";

export default tseslint.config(
  // staging, release and target hold what a build of the installers makes.
  {
    ignores: [
      "**/node_modules/",
      "**/dist/",
      "alyvix-alpha/",
      "apps/desktop/staging/",
      "apps/desktop/release/",
      "apps/desktop/launcher/target/",
    ],
  },
  js.configs.recommended,
  tseslint.configs.strict,
  // Only the rules of Vue that find errors: the layout of a template is the job of Prettier.
  vue.configs["flat/essential"],
  {
    files: ["**/*.vue"],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
    // The type checker finds undefined names, and knows the names of the browser.
    rules: { "no-undef": "off" },
  },
  {
    rules: {
      eqeqeq: ["error", "always"],
    },
  },
);
