// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Files of the user data folder that must never be left half written: the settings, the server
// profiles, the vault and the recovery copies of test cases.

import { randomUUID } from "node:crypto";
import { open, rename, rm } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";

/**
 * A name as the name of a file: what a file name cannot hold, or what would name a folder, becomes
 * an underscore. A name that comes from a server is shown in a save dialog only like this.
 */
export function fileNameOf(name: string): string {
  return name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_");
}

/**
 * Writes the whole file or nothing: a crash leaves the old file or the new one, never half. `mode`
 * is the permission of a new file on Linux and macOS (0o600: only the user).
 */
export async function writeAtomically(file: string, text: string, mode?: number): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx", mode);
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await replace(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** How often a file is tried again, and the first pause in milliseconds; each pause is longer. */
const REPLACE_TRIES = 10;
const REPLACE_PAUSE_MS = 20;

/**
 * Puts one file in the place of another. Windows refuses this while another program has the old
 * file open (a virus scanner, an editor, Studio itself reading it after a change), so it is tried
 * again for about a second.
 */
async function replace(source: string, target: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(source, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const inUse = code === "EPERM" || code === "EACCES" || code === "EBUSY";
      if (!inUse || attempt === REPLACE_TRIES) throw error;
      await pause(attempt * REPLACE_PAUSE_MS);
    }
  }
}
