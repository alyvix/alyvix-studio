// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { repositoryFiles, repositoryRoot } from "./repository-files.js";

const sourceExtensions = new Set([".ts", ".mts", ".js", ".mjs", ".vue", ".scss", ".yml", ".yaml"]);

test("every source file starts with the SPDX lines", () => {
  const files = repositoryFiles(sourceExtensions);
  expect(files.length, "no source file found: the search is broken").toBeGreaterThan(0);

  const missing = files.filter((file) => {
    const head = readFileSync(join(repositoryRoot, file), "utf8").split("\n", 5).join("\n");
    return (
      !head.includes("SPDX-License-Identifier: GPL-3.0-or-later") ||
      !head.includes("SPDX-FileCopyrightText: ")
    );
  });
  expect(missing, "files without SPDX header").toEqual([]);
});
