// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// macOS: the menu command "Install the Command Line Tool", which links the launcher
// `alyvix-studio` of the application (Contents/Resources/bin) as /usr/local/bin/alyvix-studio.
// On Windows the installer puts the launcher on the path, on Linux the packages do.

import { execFile } from "node:child_process";
import { lstat, symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { dialog, Menu } from "electron";
import { administratorScript, shellQuoted } from "./command-line-script.js";

const LINK = "/usr/local/bin/alyvix-studio";

/** How long the question of macOS for the password of an administrator may stay open. */
const ADMINISTRATOR_TIMEOUT_MS = 5 * 60_000;

/** The menu of the application on macOS: the one of Electron, with the command in the first menu. */
export function showMacMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: "appMenu",
        submenu: [
          { role: "about" },
          { type: "separator" },
          { label: "Install the Command Line Tool…", click: () => void installCommandLineTool() },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "fileMenu" },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]),
  );
}

async function installCommandLineTool(): Promise<void> {
  const launcher = join(process.resourcesPath, "bin", "alyvix-studio");
  try {
    await linkAsUser(launcher);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EACCES" && code !== "EPERM" && code !== "ENOENT") {
      return failed(launcher, error);
    }
    // /usr/local/bin belongs to an administrator: macOS asks for the password.
    try {
      await linkAsAdministrator(launcher);
    } catch (refused) {
      // -128: the user cancelled the question of macOS.
      if (String((refused as { stderr?: unknown }).stderr).includes("-128")) return;
      return failed(launcher, refused);
    }
  }
  await dialog.showMessageBox({
    type: "info",
    message: "The command alyvix-studio is installed.",
    detail: `It is ${LINK}. Open a new terminal to use it; "alyvix-studio --mcp" starts the tool server.`,
  });
}

/** Replaces a link of an earlier installation; anything else in its place stays. */
async function linkAsUser(launcher: string): Promise<void> {
  const existing = await lstat(LINK).catch(() => undefined);
  if (existing?.isSymbolicLink() === true) await unlink(LINK);
  await symlink(launcher, LINK);
}

function linkAsAdministrator(launcher: string): Promise<unknown> {
  // The system program that asks for the password of an administrator: Electron has none.
  return promisify(execFile)("/usr/bin/osascript", ["-e", administratorScript(launcher, LINK)], {
    timeout: ADMINISTRATOR_TIMEOUT_MS,
  });
}

async function failed(launcher: string, error: unknown): Promise<void> {
  console.error("The command line tool could not be installed.", error);
  const existing = await lstat(LINK).catch(() => undefined);
  const inTheWay = existing !== undefined && !existing.isSymbolicLink();
  await dialog.showMessageBox({
    type: "warning",
    message: "The command alyvix-studio could not be installed.",
    detail: inTheWay
      ? `${LINK} is already there and is not a link, so Studio leaves it as it is. Move it away, or delete it if you do not need it, then choose Install the Command Line Tool again.`
      : `Run this command in a terminal to install it:\nsudo ln -sfn ${shellQuoted(launcher)} ${LINK}`,
  });
}
