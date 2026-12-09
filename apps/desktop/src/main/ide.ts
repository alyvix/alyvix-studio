// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The IDE of the user, for a breakpoint in the code of a test case: the folder where the runtime
// writes the code of a debug run, the command that opens a file of it on a line, and the attach
// configuration that Visual Studio Code and Cursor read from that folder.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "cross-spawn";
import { writeAtomically } from "./files.js";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The commands of the IDEs that Studio knows; "other" has the command of the user. */
const IDE_COMMANDS: Readonly<Record<string, string>> = {
  vscode: "code {workspace} --goto {file}:{line}",
  cursor: "cursor {workspace} --goto {file}:{line}",
  pycharm: "pycharm {workspace} --line {line} {file}",
};

/** How long a started command may take to fail; after that the IDE counts as started. */
const START_WAIT_MS = 2000;

/** Where the code of a run stopped and waits for the IDE: an event `debug.attach`. */
export interface CodeStop {
  readonly workspace: string;
  readonly file: string;
  readonly line: number;
  readonly port: number;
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
 * A value is put into a word of the command as it is, so a path with spaces stays one argument.
 */
export function ideCommand(ide: string, custom: string, stop: CodeStop): string[] | null {
  const template = ide === "other" ? custom : IDE_COMMANDS[ide];
  const words = (template ?? "").match(/"[^"]*"|\S+/g) ?? [];
  if (words.length === 0) return null;
  const values: Readonly<Record<string, string>> = {
    workspace: stop.workspace,
    file: stop.file,
    line: String(stop.line),
    port: String(stop.port),
  };
  return words.map((word) =>
    word.replace(/^"|"$/g, "").replace(/\{(\w+)\}/g, (all, name: string) => values[name] ?? all),
  );
}

/**
 * Writes the attach configuration of Visual Studio Code and Cursor into the workspace: the port
 * of the debug server is another one in every runtime process.
 */
export async function writeAttachConfiguration(workspace: string, port: number): Promise<void> {
  const folder = join(workspace, ".vscode");
  await mkdir(folder, { recursive: true });
  const launch = {
    version: "0.2.0",
    configurations: [
      {
        name: "Alyvix: attach to the run",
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
    const child = spawn(program, args, { detached: true, stdio: "ignore" });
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
