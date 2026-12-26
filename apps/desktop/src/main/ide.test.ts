// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  foundProgram,
  ideCommand,
  installedLaunchers,
  startIde,
  workspaceFolder,
  writeAttachConfiguration,
} from "./ide.js";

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

/** An empty file at a path under the test folder, with the folders that lead to it. */
async function launcher(...parts: string[]): Promise<string> {
  const path = join(folder, ...parts);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, "");
  return path;
}

test("an IDE that is not on the search path is found where its installer puts it", async () => {
  const env = { LOCALAPPDATA: join(folder, "local"), ProgramFiles: join(folder, "programs") };
  // The installer of PyCharm names the folder after the version: the newest one comes first.
  const older = await launcher("programs", "JetBrains", "PyCharm 2025.3", "bin", "pycharm64.exe");
  const newer = await launcher("programs", "JetBrains", "PyCharm 2026.1.2", "bin", "pycharm64.exe");
  await launcher("programs", "JetBrains", "IntelliJ IDEA 2026.1", "bin", "idea64.exe");
  const code = await launcher("local", "Programs", "Microsoft VS Code", "bin", "code.cmd");
  expect(await installedLaunchers("pycharm", "win32", env, folder)).toEqual([newer, older]);
  expect(await installedLaunchers("vscode", "win32", env, folder)).toEqual([code]);
  expect(await installedLaunchers("cursor", "win32", env, folder)).toEqual([]);
  // The command of the user is used as it is: Studio looks nowhere for it.
  expect(await installedLaunchers("other", "win32", env, folder)).toEqual([]);

  // On macOS the applications of the user are looked into, and the scripts of the Toolbox.
  const ofUser = await launcher("Applications", "PyCharm CE.app", "Contents", "MacOS", "pycharm");
  const toolbox = join("Library", "Application Support", "JetBrains", "Toolbox", "scripts");
  const script = await launcher(toolbox, "pycharm");
  expect(await installedLaunchers("pycharm", "darwin", {}, folder)).toEqual([script, ofUser]);
});

test("the program of an IDE is its command on the search path, or else its newest launcher", async () => {
  const windows = process.platform === "win32";
  const onPath = await launcher("bin", windows ? "pycharm.cmd" : "pycharm");
  const installed = await launcher(
    "programs",
    "JetBrains",
    "PyCharm 2026.1",
    "bin",
    "pycharm64.exe",
  );
  const env = {
    // A folder that is no whole path is never looked into.
    PATH: ["bin", join(folder, "bin")].join(windows ? ";" : ":"),
    PATHEXT: ".EXE;.CMD",
    LOCALAPPDATA: join(folder, "local"),
    ProgramFiles: join(folder, "programs"),
  };
  expect(await foundProgram("pycharm", process.platform, env, folder)).toBe(onPath);
  expect(await foundProgram("pycharm", "win32", { ...env, PATH: "" }, folder)).toBe(installed);
  expect(await foundProgram("cursor", "win32", { ...env, PATH: "" }, folder)).toBe("");
  expect(await foundProgram("other", "win32", env, folder)).toBe("");
});

test("the attach configuration of the workspace has the port of the debug server", async () => {
  await writeAttachConfiguration(folder, 50712, "vscode");
  await writeAttachConfiguration(folder, 50999, "cursor");
  const launch: unknown = JSON.parse(
    await readFile(join(folder, ".vscode", "launch.json"), "utf8"),
  );
  expect(launch).toMatchObject({
    configurations: [
      { type: "debugpy", request: "attach", connect: { host: "127.0.0.1", port: 50999 } },
    ],
  });
});

test("PyCharm gets a run configuration that attaches to the port, with the paths as they are", async () => {
  const workspace = join(folder, "this & that");
  await mkdir(workspace);
  await writeAttachConfiguration(workspace, 50712, "pycharm");
  await writeAttachConfiguration(workspace, 50999, "pycharm");
  const written = await readFile(join(workspace, ".run", "Alyvix attach.run.xml"), "utf8");
  expect(written).toContain('name="Alyvix: attach to the run" type="PythonDapAttachConfiguration"');
  expect(written).toContain('<option name="remoteAddress" value="127.0.0.1:50999" />');
  const root = `${folder.replaceAll("\\", "/")}/this &#38; that`;
  expect(written).toContain(`<mapping local="${root}" remote="${root}" />`);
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
