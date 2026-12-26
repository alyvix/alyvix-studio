// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The IDE of the user, for the code of a test case: the folder where the code is written for the
// IDE (by the runtime at a debug run, by Studio for "Open in the IDE"), the command that opens a
// file of it on a line, and the attach configuration that Visual Studio Code, Cursor and PyCharm
// read from that folder.

import { mkdir, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { spawn } from "cross-spawn";
import { writeAtomically } from "./files.js";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The IDEs that Studio knows: for each one a command, a program to find and a setting of the user. */
export const KNOWN_IDES = ["vscode", "cursor", "pycharm"] as const;

/**
 * The commands of the IDEs that Studio knows; "other" has the command of the user. The first
 * word is the name of the program on the search path: the program that is started is the one
 * of the settings, or the one that `foundProgram` gives.
 */
const IDE_COMMANDS: Readonly<Record<string, string>> = {
  vscode: "code {workspace} --goto {file}:{line}",
  cursor: "cursor {workspace} --goto {file}:{line}",
  pycharm: "pycharm {workspace} --line {line} {file}",
};

/** The name of the attach configuration, as the IDE shows it. */
const ATTACH_NAME = "Alyvix: attach to the run";

/**
 * A place where an installer puts an IDE: the folders of `folder` whose names start with
 * `start`, and the launcher inside one of them.
 */
type Place = readonly [folder: string, start: string, launcher: string];

/** The places of the IDEs that Studio knows, on one operating system. */
function places(
  ide: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string,
): readonly Place[] {
  if (platform === "win32") {
    const local = env["LOCALAPPDATA"] ?? join(home, "AppData", "Local");
    const forAll = env["ProgramFiles"] ?? "C:\\Program Files";
    const forUser = join(local, "Programs");
    const known: Readonly<Record<string, readonly Place[]>> = {
      vscode: [
        [forUser, "Microsoft VS Code", join("bin", "code.cmd")],
        [forAll, "Microsoft VS Code", join("bin", "code.cmd")],
      ],
      cursor: [[forUser, "cursor", join("resources", "app", "bin", "cursor.cmd")]],
      pycharm: [
        [join(local, "JetBrains", "Toolbox"), "scripts", "pycharm.cmd"],
        [join(forAll, "JetBrains"), "PyCharm", join("bin", "pycharm64.exe")],
        [forUser, "PyCharm", join("bin", "pycharm64.exe")],
      ],
    };
    return known[ide] ?? [];
  }
  if (platform === "darwin") {
    const toolbox = join(home, "Library", "Application Support", "JetBrains", "Toolbox");
    const inside: Readonly<Record<string, readonly [start: string, launcher: string]>> = {
      vscode: ["Visual Studio Code", join("Contents", "Resources", "app", "bin", "code")],
      cursor: ["Cursor", join("Contents", "Resources", "app", "bin", "cursor")],
      pycharm: ["PyCharm", join("Contents", "MacOS", "pycharm")],
    };
    const application = inside[ide];
    if (application === undefined) return [];
    return [
      ...(ide === "pycharm" ? [[toolbox, "scripts", "pycharm"] as const] : []),
      ["/Applications", ...application],
      [join(home, "Applications"), ...application],
    ];
  }
  // On Linux a package puts its launcher on the search path; the Toolbox of JetBrains does not.
  return ide === "pycharm"
    ? [[join(home, ".local", "share", "JetBrains", "Toolbox"), "scripts", "pycharm"]]
    : [];
}

export async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    // Nothing there, or nothing that this user can read: no program for Studio.
    return false;
  }
}

/** The file that the search path has for a command; on Windows it ends like a program. */
async function onSearchPath(
  command: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  const windows = platform === "win32";
  // Windows names the variable `Path`: only the environment of a process ignores the case.
  const folders = (env["PATH"] ?? env["Path"] ?? "").split(windows ? ";" : ":");
  const endings = windows
    ? (env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD").toLowerCase().split(";")
    : [""];
  for (const folder of folders) {
    // A folder that is no whole path would be looked for in the working folder.
    if (!isAbsolute(folder)) continue;
    for (const ending of endings) {
      const path = join(folder, command + ending);
      if (await isFile(path)) return path;
    }
  }
  return undefined;
}

/**
 * The program of an IDE that Studio knows, as Studio finds it on this computer: the command on
 * the search path, or else the newest launcher where an installer put it. This is the program
 * that the settings show and that is started while the user chose no other. An empty text when
 * there is none, and for another IDE.
 */
export async function foundProgram(
  ide: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): Promise<string> {
  const command = IDE_COMMANDS[ide]?.split(" ", 1)[0];
  if (command === undefined) return "";
  const onPath = await onSearchPath(command, platform, env);
  return onPath ?? (await installedLaunchers(ide, platform, env, home))[0] ?? "";
}

/**
 * The launchers of an IDE that Studio knows, where its installers put them, the newest version
 * first. The command of the IDE is often not on the search path: the installer of PyCharm adds
 * it only when it is asked to, and on macOS a program that the Finder started does not have
 * the search path of the shell. Empty for another IDE.
 */
export async function installedLaunchers(
  ide: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): Promise<string[]> {
  const found: string[] = [];
  for (const [folder, start, launcher] of places(ide, platform, env, home)) {
    let names: string[];
    try {
      names = await readdir(folder);
    } catch {
      // A folder that is not there, or that cannot be read, has no IDE for Studio.
      continue;
    }
    const versions = names
      .filter((name) => name.toLowerCase().startsWith(start.toLowerCase()))
      .sort((one, other) => other.localeCompare(one, undefined, { numeric: true }));
    for (const version of versions) {
      const path = join(folder, version, launcher);
      if (await isFile(path)) found.push(path);
    }
  }
  return found;
}

/** How long a started command may take to fail; after that the IDE counts as started. */
const START_WAIT_MS = 2000;

/**
 * A line of a code file in the workspace, to show in the IDE: where the code of a debug run
 * stopped and waits for the IDE (an event `debug.attach`, with the port of its debug server), or
 * a file opened from the code view (no port).
 */
export interface CodeStop {
  readonly workspace: string;
  readonly file: string;
  readonly line: number;
  readonly port?: number | undefined;
}

/**
 * The folder of the code of one test case in `workspaces`, by its id: the same at every debug
 * run, so the IDE keeps what it knows about it. Null for an id that is not a UUID: it becomes a
 * part of a path.
 */
export function workspaceFolder(workspaces: string, testcaseId: string): string | null {
  return UUID.test(testcaseId) ? join(workspaces, testcaseId) : null;
}

/**
 * The program and the arguments that open the stop in an IDE, from the settings `debug.ide` and
 * `debug.ide_command`. Null when the user chose no IDE, or gave no command for another one.
 * A value is put into a word of the command as it is, so a path with spaces stays one argument;
 * `{port}` is empty when there is no port.
 */
export function ideCommand(ide: string, custom: string, stop: CodeStop): string[] | null {
  const template = ide === "other" ? custom : IDE_COMMANDS[ide];
  const words = (template ?? "").match(/"[^"]*"|\S+/g) ?? [];
  if (words.length === 0) return null;
  const values: Readonly<Record<string, string>> = {
    workspace: stop.workspace,
    file: stop.file,
    line: String(stop.line),
    port: stop.port === undefined ? "" : String(stop.port),
  };
  return words.map((word) =>
    word.replace(/^"|"$/g, "").replace(/\{(\w+)\}/g, (all, name: string) => values[name] ?? all),
  );
}

/** A text as the value of an attribute of an XML document. */
function attribute(text: string): string {
  return text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);
}

/**
 * Writes the attach configuration into the workspace: the port of the debug server is another
 * one in every runtime process. PyCharm reads a run configuration of the type "Attach to DAP"
 * from the folder `.run`; Visual Studio Code, Cursor and the editors made from them read
 * `.vscode/launch.json`.
 */
export async function writeAttachConfiguration(
  workspace: string,
  port: number,
  ide: string,
): Promise<void> {
  if (ide === "pycharm") {
    const folder = join(workspace, ".run");
    await mkdir(folder, { recursive: true });
    // The code runs on this computer, from these very files: a path is the same on both sides.
    const root = attribute(workspace.replaceAll("\\", "/"));
    const configuration = [
      '<component name="ProjectRunConfigurationManager">',
      `  <configuration default="false" name="${ATTACH_NAME}" type="PythonDapAttachConfiguration">`,
      `    <option name="remoteAddress" value="127.0.0.1:${port}" />`,
      "    <pathMappings>",
      `      <mapping local="${root}" remote="${root}" />`,
      "    </pathMappings>",
      '    <method v="2" />',
      "  </configuration>",
      "</component>",
      "",
    ].join("\n");
    await writeAtomically(join(folder, "Alyvix attach.run.xml"), configuration);
    return;
  }
  const folder = join(workspace, ".vscode");
  await mkdir(folder, { recursive: true });
  const launch = {
    version: "0.2.0",
    configurations: [
      {
        name: ATTACH_NAME,
        type: "debugpy",
        request: "attach",
        connect: { host: "127.0.0.1", port },
      },
    ],
  };
  await writeAtomically(join(folder, "launch.json"), `${JSON.stringify(launch, null, 2)}\n`);
}

/**
 * Starts a command of an IDE and leaves it alone. False when it could not be started, or ended
 * with an error at once: the command of the settings is wrong, or the IDE is not installed.
 */
export function startIde(command: readonly string[]): Promise<boolean> {
  const [program = "", ...args] = command;
  return new Promise((resolve) => {
    // The words of the command are arguments, never a command line: where Windows needs its
    // command interpreter to start a script (`code` is one), the library escapes each of them.
    // Windows looks for a program in the working folder first. Studio may have been started in
    // the folder of a test case somebody sent, so the search starts in the folder of Studio.
    const child = spawn(program, args, {
      cwd: dirname(process.execPath),
      detached: true,
      stdio: "ignore",
    });
    const finish = (started: boolean): void => {
      // The listeners stay: an error of the child that nobody hears would end Studio.
      clearTimeout(timer);
      child.unref();
      resolve(started);
    };
    // An IDE that is its own launcher stays open: after this time it counts as started.
    const timer = setTimeout(() => finish(true), START_WAIT_MS);
    child.on("error", () => finish(false));
    // A launcher that ends well has given the work to the IDE.
    child.once("exit", (code) => finish(code === 0));
  });
}
