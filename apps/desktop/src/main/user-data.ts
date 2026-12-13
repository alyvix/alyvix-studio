// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Where the user data folder of Studio is, for a program that runs without Electron. Electron
// gives the same folder to the window (`app.getPath("userData")`); an end-to-end test compares
// the two.

import { homedir } from "node:os";
import { join } from "node:path";

/** The name of the application, as Electron reads it from `productName`. */
const APPLICATION_NAME = "Alyvix Studio";

/** The argument that names another user data folder; Electron knows it too. */
export const USER_DATA_SWITCH = "--user-data-dir=";

/** The user data folder: the one of the arguments, else the one of the system for this user. */
export function userDataFolder(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const given = argv.find((argument) => argument.startsWith(USER_DATA_SWITCH));
  if (given !== undefined) return given.slice(USER_DATA_SWITCH.length);
  if (platform === "win32") {
    return join(env["APPDATA"] ?? join(home, "AppData", "Roaming"), APPLICATION_NAME);
  }
  if (platform === "darwin") {
    return join(home, "Library", "Application Support", APPLICATION_NAME);
  }
  // An empty variable counts as not set, as the XDG specification says.
  return join(env["XDG_CONFIG_HOME"] || join(home, ".config"), APPLICATION_NAME);
}
