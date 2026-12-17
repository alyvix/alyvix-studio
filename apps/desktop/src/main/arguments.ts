// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { resolve } from "node:path";

/**
 * The files that a start of Studio was given to open: a double click on a test case, "Open with",
 * `alyvix-studio FILE`. They are the arguments after the program that are not switches, as full
 * paths. A Studio that is not packaged is started with the folder of the application, which is
 * not a file to open.
 */
export function filesOfArguments(
  argv: readonly string[],
  workingDirectory: string,
  applicationFolder: string,
): string[] {
  return argv
    .slice(1)
    .filter((argument) => !argument.startsWith("-"))
    .map((argument) => resolve(workingDirectory, argument))
    .filter((path) => path !== resolve(applicationFolder));
}
