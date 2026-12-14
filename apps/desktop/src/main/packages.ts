// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The Python packages that the code of a test case asks for in its `requirements.txt`. The
// runtime installs them with a command of its own, which this process starts after the user said
// yes in a question of this process: the window never gives the command or the list.

import { spawn, type ChildProcess } from "node:child_process";
import type { MessageBoxOptions } from "electron";
import { HostError } from "@alyvix/editor-ui/host";
import { endProcessTree, SAFE_PATH, type RuntimeCommand } from "./runtime/process.js";

/** The most lines, and characters, of what the installer wrote that the window gets. */
const OUTPUT_LINES = 40;
const OUTPUT_CHARACTERS = 8 * 1024;

/** The most lines of a list that the question shows: a longer one would not fit a screen. */
const QUESTION_LINES = 30;

/** The lines of a list that name a package: no empty line, no comment. */
export function listedPackages(requirements: string): string[] {
  return requirements
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/** The command that installs the packages of a test case file, with the Python of the runtime. */
export function installCommand(python: string, file: string): RuntimeCommand {
  return { file: python, args: [SAFE_PATH, "-m", "alyvix", "packages", "install", file] };
}

/**
 * The question before an install. Cancel is the answer that Enter and Escape give. Of a long
 * list it shows the first lines and says how many more there are.
 */
export function installQuestion(listed: readonly string[]): MessageBoxOptions {
  const shown = listed.slice(0, QUESTION_LINES);
  const more = listed.length - shown.length;
  if (more > 0) shown.push(`… and ${more} more: the whole list is in the editor.`);
  return {
    type: "question",
    message: "Install the Python packages of this test case?",
    detail: `${shown.join("\n")}\n\nThese packages are downloaded from the internet, and their code runs with the test case. Install only packages that you trust.`,
    buttons: ["Install", "Cancel"],
    defaultId: 1,
    cancelId: 1,
  };
}

/** How an install ended. */
export interface InstallEnd {
  /** The exit code of the command; null when it could not start or was ended. */
  readonly code: number | null;
  /** The user cancelled it, or its session ended. */
  readonly cancelled: boolean;
  /** The last lines that the installer wrote. */
  readonly output: string;
}

/** One run of the install command, from its start to its end. */
export class PackagesInstall {
  #cancelled = false;
  #output = "";
  readonly #child: ChildProcess;
  /** Resolves once the process has ended, whatever the reason. */
  readonly ended: Promise<InstallEnd>;

  private constructor(child: ChildProcess) {
    this.#child = child;
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8");
      stream?.on("data", (text: string) => {
        this.#output = (this.#output + text).slice(-OUTPUT_CHARACTERS);
      });
    }
    this.ended = new Promise((resolve) => {
      child.once("error", (cause) => {
        console.error("The install command of the packages could not be started.", cause);
        resolve(this.#end(null));
      });
      child.once("close", (code) => resolve(this.#end(code)));
    });
  }

  /** Starts the command; it ends by itself, or with `cancel`. */
  static start(command: RuntimeCommand): PackagesInstall {
    const child = spawn(command.file, command.args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      // Elsewhere than on Windows the process leads a group of its own, so that the installer it
      // starts can be ended with it.
      detached: process.platform !== "win32",
      // The installer writes names and paths that are not all ASCII.
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    });
    return new PackagesInstall(child);
  }

  /** Ends the command and the installer it started. */
  cancel(): void {
    if (this.#child.exitCode !== null || this.#child.signalCode !== null) return;
    this.#cancelled = true;
    endProcessTree(this.#child);
  }

  #end(code: number | null): InstallEnd {
    const lines = this.#output.trimEnd().split(/\r?\n/).slice(-OUTPUT_LINES);
    return { code, cancelled: this.#cancelled, output: lines.join("\n") };
  }
}

/**
 * Nothing when the packages are installed; otherwise the HostError for the window. Exit code 2:
 * the file or its list cannot be used. Any other: the installer failed, and the window gets its
 * last lines as `data.output`.
 */
export function checkInstall(end: InstallEnd): void {
  if (end.cancelled) throw new HostError("cancelled", "The packages were not installed.");
  if (end.code === 0) return;
  console.error(`The install command of the packages ended with the exit code ${end.code}.`);
  if (end.code === 2) {
    throw new HostError(
      "requirements_invalid",
      "The list of Python packages of the test case cannot be used. Correct it, then try again.",
    );
  }
  throw new HostError("packages_not_installed", "The packages could not be installed.", {
    output: end.output,
  });
}
