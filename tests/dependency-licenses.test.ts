// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { repositoryRoot } from "./repository-files.js";

// Licenses that can be combined with GPL-3.0-or-later. A new one is added here only after
// checking it against the GNU license list.
const allowedLicenses = new Set([
  // The Zero-clause BSD license asks for nothing; the GNU list names it compatible as long as
  // the copyright and license notices of the package stay in it.
  "0BSD",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BlueOak-1.0.0",
  // The license of Studio itself. The layout engine elkjs is taken under it: its other license,
  // EPL-2.0, is not in this list.
  "GPL-3.0-or-later",
  "ISC",
  "MIT",
  // Compatible with the GPL through its "secondary licenses" clause.
  "MPL-2.0",
  // The license of Python since 2.1.1; the GNU list names it compatible.
  "PSF-2.0",
  "Python-2.0",
  // A public domain dedication; the GNU list names it compatible. Only fast-sha256 has it, which
  // the package of the Messages API brings with its webhook helpers.
  "Unlicense",
  // A lax permissive license; the GNU list names it compatible. Only a part of the tool that
  // makes the installers has it (truncate-utf8-bytes), nothing that the installers hold.
  "WTFPL",
]);

// The IBM Plex fonts of the window are under the SIL Open Font License, a free license for fonts
// (on the GNU list). The fonts are shipped next to the program as files of their own, never linked
// into it, so this license is allowed for these packages and for nothing else.
const fontPackages = /^node_modules\/@ibm\/plex-(sans|mono)$/;
const fontLicense = "OFL-1.1";

interface LockedPackage {
  license?: string;
  link?: boolean;
}

interface LockFile {
  packages: Record<string, LockedPackage>;
}

/** True when a license expression of the lock file is made only of allowed licenses. */
function isAllowed(expression: string): boolean {
  const alternatives = expression.replace(/[()]/g, "").split(/\s+OR\s+/);
  return alternatives.some((alternative) =>
    alternative.split(/\s+AND\s+/).every((license) => allowedLicenses.has(license.trim())),
  );
}

test("every installed dependency has an allowed license", () => {
  const lock = JSON.parse(
    readFileSync(join(repositoryRoot, "package-lock.json"), "utf8"),
  ) as LockFile;
  const dependencies = Object.entries(lock.packages).filter(
    ([path, entry]) => path.includes("node_modules/") && entry.link !== true,
  );
  expect(dependencies.length, "the lock file lists no dependency").toBeGreaterThan(0);

  const refused = dependencies
    .filter(([path, { license }]) => {
      if (license === undefined) return true;
      return !isAllowed(license) && !(fontPackages.test(path) && license === fontLicense);
    })
    .map(([path, entry]) => `${path}: ${entry.license ?? "no license field"}`);
  expect(refused, "dependencies with a license that is not allowed").toEqual([]);
});

test("license expressions are read correctly", () => {
  expect(isAllowed("MIT")).toBe(true);
  expect(isAllowed("(MIT OR GPL-2.0-only)")).toBe(true);
  expect(isAllowed("MIT AND Apache-2.0")).toBe(true);
  expect(isAllowed("MIT AND SSPL-1.0")).toBe(false);
  expect(isAllowed("UNLICENSED")).toBe(false);
});
