// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The code of a test case in its workspace folder, where the IDE of the user opens it: written
// there with the rule of the runtime, and watched, so that what the IDE saves comes back to the
// window.

import { watch, type Dirent, type FSWatcher } from "node:fs";
import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CODE_FILE_PATTERN, MAX_CODE_FILE_BYTES } from "../shared/ipc.js";

const CODE_FILE = new RegExp(CODE_FILE_PATTERN);
const PYTEST_SETTINGS = "code/pytest.ini";

/** How long a file must stay quiet before it is read: an IDE may write it in steps. */
const QUIET_MS = 100;

/** The text as the editor keeps it: lines that end with LF. */
function editorText(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** Whether the file holds these bytes; false when there is no such file. */
async function holds(path: string, data: Buffer): Promise<boolean> {
  try {
    return (await readFile(path)).equals(data);
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

/**
 * Writes the code files into the workspace with the rule of the runtime (`_check_out` in
 * `alyvix/session/runner.py`): a file is written only when it differs, a Python file of `code`
 * or `code/lib` and a `code/pytest.ini` that the test case does not have are removed, and
 * nothing else is touched.
 */
export async function checkOut(
  folder: string,
  code: Readonly<Record<string, string>>,
): Promise<void> {
  const wanted = new Map(
    Object.entries(code)
      .filter(([entry]) => CODE_FILE.test(entry))
      .map(([entry, text]) => [entry, Buffer.from(text, "utf8")]),
  );
  for (const [entry, data] of wanted) {
    const path = join(folder, entry);
    await mkdir(dirname(path), { recursive: true });
    if (!(await holds(path, data))) await writeFile(path, data);
  }
  // The runtime finds them with patterns that ignore case on Windows only.
  const ignoreCase = process.platform === "win32";
  const python = ignoreCase ? /\.py$/i : /\.py$/;
  const settings = ignoreCase ? /^pytest\.ini$/i : /^pytest\.ini$/;
  for (const part of ["code", "code/lib"]) {
    let items: Dirent[];
    try {
      items = await readdir(join(folder, part), { withFileTypes: true });
    } catch (error) {
      if (isMissing(error)) continue;
      throw error;
    }
    for (const item of items) {
      if (!item.isFile()) continue;
      // The settings are one file with one name: on Windows, `PyTest.ini` is that file too.
      const unwanted = python.test(item.name)
        ? !wanted.has(`${part}/${item.name}`)
        : part === "code" && settings.test(item.name) && !wanted.has(PYTEST_SETTINGS);
      if (unwanted) await unlink(join(folder, part, item.name));
    }
  }
}

/**
 * Watches the `code` folder of a workspace. A code file that changed, follows the name rule, is
 * at most `MAX_CODE_FILE_BYTES` and is valid UTF-8 goes to `changed`, with LF line ends and
 * without a byte order mark, when its text differs from what this process wrote or sent last
 * for that file. A file that was deleted is left alone.
 */
export class CodeWatcher {
  readonly folder: string;
  readonly #changed: (file: string, text: string) => void;
  /** The text of each file as this process wrote it or sent it last. */
  readonly #known = new Map<string, string>();
  readonly #timers = new Map<string, NodeJS.Timeout>();
  readonly #watcher: FSWatcher;

  private constructor(folder: string, changed: (file: string, text: string) => void) {
    this.folder = folder;
    this.#changed = changed;
    this.#watcher = watch(join(folder, "code"), { recursive: true }, (_event, name) => {
      if (name === null) return;
      const entry = `code/${name.replaceAll("\\", "/")}`;
      if (!CODE_FILE.test(entry)) return;
      clearTimeout(this.#timers.get(entry));
      this.#timers.set(
        entry,
        setTimeout(() => void this.#read(entry), QUIET_MS),
      );
    });
    this.#watcher.on("error", (error) =>
      console.error("Changes of the code in the workspace are not seen any more.", error),
    );
  }

  static async start(
    folder: string,
    changed: (file: string, text: string) => void,
  ): Promise<CodeWatcher> {
    await mkdir(join(folder, "code"), { recursive: true });
    return new CodeWatcher(folder, changed);
  }

  /** The texts that are written into the folder now: when they are read back, they are no change. */
  expect(code: Readonly<Record<string, string>>): void {
    for (const [entry, text] of Object.entries(code)) {
      if (CODE_FILE.test(entry)) this.#known.set(entry, editorText(text));
    }
  }

  close(): void {
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#watcher.close();
  }

  async #read(entry: string): Promise<void> {
    this.#timers.delete(entry);
    const path = join(this.folder, entry);
    let data: Buffer;
    try {
      if ((await stat(path)).size > MAX_CODE_FILE_BYTES) return;
      data = await readFile(path);
    } catch (error) {
      if (!isMissing(error))
        console.error("A code file of the workspace could not be read.", error);
      return;
    }
    let text: string;
    try {
      // The decoder drops a byte order mark, and refuses bytes that are not UTF-8.
      text = editorText(new TextDecoder("utf-8", { fatal: true }).decode(data));
    } catch {
      return;
    }
    if (data.length > MAX_CODE_FILE_BYTES || this.#known.get(entry) === text) return;
    this.#known.set(entry, text);
    this.#changed(entry, text);
  }
}
