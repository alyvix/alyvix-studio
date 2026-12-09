// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { ideCommand, startIde, workspaceFolder, writeAttachConfiguration } from "./ide.js";

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "alyvix-ide-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const stop = {
  workspace: "C:\\Users\\A tester\\workspaces\\w",
  file: "C:\\Users\\A tester\\workspaces\\w\\code\\n7.py",
  line: 12,
  port: 50712,
};

test("the workspace of a test case is a folder named by its id, and only by a real id", () => {
  const id = "019ae5c2-7b1e-7c3a-9f0e-2a4b6c8d0e1f";
  expect(workspaceFolder(folder, id)).toBe(join(folder, id));
  expect(workspaceFolder(folder, "..\\..\\somewhere")).toBeNull();
  expect(workspaceFolder(folder, "")).toBeNull();
});

test("the command of a known IDE opens the workspace and the file on the line", () => {
  expect(ideCommand("vscode", "", stop)).toEqual([
    "code",
    stop.workspace,
    "--goto",
    `${stop.file}:12`,
  ]);
  expect(ideCommand("pycharm", "", stop)).toEqual([
    "pycharm",
    stop.workspace,
    "--line",
    "12",
    stop.file,
  ]);
});

test("the command of the user keeps a quoted program as one word and a path as one argument", () => {
  expect(
    ideCommand("other", '"C:\\Program Files\\Editor\\editor.exe" -l {line} {file} {unknown}', stop),
  ).toEqual(["C:\\Program Files\\Editor\\editor.exe", "-l", "12", stop.file, "{unknown}"]);
});

test("a file opened from the code view has no port", () => {
  const { port, ...opened } = stop;
  expect(ideCommand("other", "editor {file} {port}", opened)).toEqual(["editor", stop.file, ""]);
  expect(ideCommand("other", "editor {file} {port}", stop)).toEqual([
    "editor",
    stop.file,
    String(port),
  ]);
});

test("no IDE, or no command for another one: there is nothing to start", () => {
  expect(ideCommand("folder", "code {file}", stop)).toBeNull();
  expect(ideCommand("other", "  ", stop)).toBeNull();
});

test("the attach configuration of the workspace has the port of the debug server", async () => {
  await writeAttachConfiguration(folder, 50712);
  await writeAttachConfiguration(folder, 50999);
  const launch: unknown = JSON.parse(
    await readFile(join(folder, ".vscode", "launch.json"), "utf8"),
  );
  expect(launch).toMatchObject({
    configurations: [
      { type: "debugpy", request: "attach", connect: { host: "127.0.0.1", port: 50999 } },
    ],
  });
});

test("a command that cannot start, or that fails at once, is told apart from one that starts", async () => {
  expect(await startIde([join(folder, "no-such-program")])).toBe(false);
  expect(await startIde([process.execPath, "-e", "process.exit(3)"])).toBe(false);
  expect(await startIde([process.execPath, "-e", ""])).toBe(true);
});

test.runIf(process.platform === "win32")(
  "a command script of Windows, named without its extension, gets each argument whole",
  async () => {
    // The launcher of Visual Studio Code is such a script: `code` is `code.cmd`.
    await writeFile(join(folder, "my ide.cmd"), '@echo off\r\n>"%~dp0seen.txt" echo "%~1"\r\n');
    const place = "C:\\a folder\\this & that.py:12";
    expect(await startIde([join(folder, "my ide"), place])).toBe(true);
    expect((await readFile(join(folder, "seen.txt"), "utf8")).trim()).toBe(`"${place}"`);
  },
);
