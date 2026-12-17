// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { spawnSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { administratorScript, linkCommand, shellQuoted } from "./command-line-script.js";

const HARD_PATH = `/Applications/It's "Alyvix" $HOME \`id\` \\ Studio.app/Contents/Resources/bin/alyvix-studio`;

/** The text of an AppleScript string literal, as AppleScript reads it. */
function appleScriptText(script: string): string {
  const match = /^do shell script "((?:[^"\\]|\\.)*)" with administrator privileges$/u.exec(script);
  if (match === null) throw new Error(`Not a do shell script: ${script}`);
  return (match[1] ?? "").replaceAll(/\\(.)/gu, "$1");
}

function runShell(command: string): number | null {
  return spawnSync("/bin/sh", ["-c", command], { timeout: 10_000 }).status;
}

describe("the command line tool of macOS", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  it("quotes a path as one word of the shell", () => {
    expect(shellQuoted("/a b/c")).toBe("'/a b/c'");
    expect(shellQuoted("it's")).toBe("'it'\\''s'");
  });

  it("gives the shell command to AppleScript unchanged", () => {
    const script = administratorScript(HARD_PATH, "/usr/local/bin/alyvix-studio");
    expect(appleScriptText(script)).toBe(linkCommand(HARD_PATH, "/usr/local/bin/alyvix-studio"));
  });

  it.skipIf(process.platform === "win32")(
    "links a path with quotes and replaces only a link",
    () => {
      const folder = mkdtempSync(join(tmpdir(), "alyvix-link-"));
      folders.push(folder);
      const launcher = join(folder, `It's "Alyvix" $HOME \`id\` \\ Studio`);
      writeFileSync(launcher, "");
      const link = join(folder, "bin", "alyvix-studio");

      expect(runShell(linkCommand(launcher, link))).toBe(0);
      expect(readlinkSync(link)).toBe(launcher);

      // A link of an earlier installation is replaced.
      expect(runShell(linkCommand(`${launcher}-new`, link))).toBe(0);
      expect(readlinkSync(link)).toBe(`${launcher}-new`);

      // A file or a folder in its place stays.
      const file = join(folder, "file", "alyvix-studio");
      mkdirSync(join(folder, "file"));
      writeFileSync(file, "mine");
      expect(runShell(linkCommand(launcher, file))).not.toBe(0);
      expect(lstatSync(file).isSymbolicLink()).toBe(false);

      const directory = join(folder, "directory", "alyvix-studio");
      mkdirSync(directory, { recursive: true });
      expect(runShell(linkCommand(launcher, directory))).not.toBe(0);
      expect(lstatSync(directory).isDirectory()).toBe(true);

      // A link to a folder is replaced, not followed.
      const toFolder = join(folder, "to-folder", "alyvix-studio");
      mkdirSync(join(folder, "to-folder"));
      symlinkSync(directory, toFolder);
      expect(runShell(linkCommand(launcher, toFolder))).toBe(0);
      expect(readlinkSync(toFolder)).toBe(launcher);
    },
  );
});
