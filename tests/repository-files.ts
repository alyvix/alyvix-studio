// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readdirSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

// alyvix-alpha is the runtime repository, a submodule that checks its own files. staging,
// release and target hold what a build of the installers makes.
const skippedFolders = new Set([
  ".git",
  "node_modules",
  "dist",
  "out",
  "coverage",
  "alyvix-alpha",
  "staging",
  "release",
  "target",
]);

/** Paths, relative to the repository root, of every file with one of the given extensions. */
export function repositoryFiles(extensions: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const visit = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!skippedFolders.has(entry.name)) visit(path);
      } else if (extensions.has(extname(entry.name))) {
        found.push(relative(repositoryRoot, path));
      }
    }
  };
  visit(repositoryRoot);
  return found;
}
