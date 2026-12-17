// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The log file of Studio: what the main process and the tool server write on their standard
// error, with the time, in a folder of the user that stays on this computer (docs/desktop.md).
// The window and a tool server may write to the same file at the same time: each record is one
// append, and only one of them turns a full file into the older one.

import { appendFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { arch, release } from "node:os";
import { join } from "node:path";
import { format } from "node:util";
import desktopPackage from "../../package.json" with { type: "json" };

export const LOG_NAME = "studio.log";
/** The file before: a full log becomes this file, in the place of the one before it. */
export const OLD_LOG_NAME = "studio.old.log";
/** A folder that only one process can make: the one that made it turns the file. */
const LOCK_NAME = "studio.log.turning";

export interface LogLimits {
  /** A file of this size becomes the older file at the next look. */
  readonly fileBytes: number;
  /** A longer record is cut: one traceback or the output of a test cannot fill the file. */
  readonly recordBytes: number;
  /** How much this process writes between two looks at the size of the file. */
  readonly checkEveryBytes: number;
  /** A lock this old was left by a process that ended while it turned the file. */
  readonly staleLockMs: number;
}

const LIMITS: LogLimits = {
  fileBytes: 5 * 1024 * 1024,
  recordBytes: 8 * 1024,
  checkEveryBytes: 64 * 1024,
  staleLockMs: 30_000,
};

/** What the log never keeps, whoever wrote it: the runtime, a library, an error of the system. */
const HIDDEN: readonly (readonly [RegExp, string])[] = [
  // The user name and password in an address: a proxy, a page that a test case visits.
  [/(\b[a-z][a-z\d+.-]*:\/\/)[^\s/?#@]+@/giu, "$1***@"],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]+/giu, "$1 ***"],
  [
    /\b((?:access_|refresh_|id_)?token|password|passwd|passphrase|secret|client_secret|api_?key)(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/giu,
    "$1$2***",
  ],
  // A JSON text that cannot be read is quoted in the error: a settings file, an answer of a server.
  [
    /Unexpected token '[\s\S]', [\s\S]*? is not valid JSON/gu,
    "Unexpected token: the text is not valid JSON",
  ],
];

const CUT_MARK = " [cut]";

/** How long a process that ends waits for its last records to reach the file. */
export const LOG_SETTLE_MS = 2000;

/** One record of the log: every line with the time and the process, ending with a new line. */
export function logRecord(text: string, at: Date, pid: number, maxBytes: number): string {
  let body = HIDDEN.reduce((hidden, [pattern, mask]) => hidden.replace(pattern, mask), text);
  body = body.replace(/\s+$/u, "");
  const bytes = Buffer.from(body, "utf8");
  if (bytes.length > maxBytes) {
    // A character cut in the middle goes with the rest.
    body = bytes.subarray(0, maxBytes).toString("utf8").replace(/�$/u, "") + CUT_MARK;
  }
  const head = `${at.toISOString()} [${pid}] `;
  return `${body
    .split(/\r\n|\r|\n/u)
    .map((line) => head + line)
    .join("\n")}\n`;
}

export class LogFile {
  readonly file: string;
  readonly #old: string;
  readonly #lock: string;
  #queue: Promise<void> = Promise.resolve();
  #sinceCheck: number;
  #failing = false;

  constructor(
    readonly folder: string,
    private readonly limits: LogLimits = LIMITS,
  ) {
    this.file = join(folder, LOG_NAME);
    this.#old = join(folder, OLD_LOG_NAME);
    this.#lock = join(folder, LOCK_NAME);
    // The first record looks at the size, and makes the folder.
    this.#sinceCheck = limits.checkEveryBytes;
  }

  /** Adds a record after the ones before it. It never throws, also when the file cannot be written. */
  write(text: string): void {
    const record = logRecord(text, new Date(), process.pid, this.limits.recordBytes);
    this.#queue = this.#queue.then(() => this.#append(record));
  }

  /** Resolves once the records written so far are in the file, or after `timeoutMs`. */
  settled(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      void this.#queue.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async #append(record: string): Promise<void> {
    if (this.#sinceCheck >= this.limits.checkEveryBytes) {
      this.#sinceCheck = 0;
      // A file that could not be turned still takes the record.
      await this.#turnWhenFull().catch((error: unknown) => this.#failed(error));
    }
    try {
      await appendFile(this.file, record, { mode: 0o600 });
      this.#sinceCheck += Buffer.byteLength(record);
      this.#failing = false;
    } catch (error) {
      this.#failed(error);
      // The next record looks again: the folder may have been deleted.
      this.#sinceCheck = this.limits.checkEveryBytes;
    }
  }

  /** Said once on the standard error, never through the console, which writes to this file. */
  #failed(error: unknown): void {
    if (!this.#failing) process.stderr.write(`The log file cannot be written: ${String(error)}\n`);
    this.#failing = true;
  }

  /** Turns a full file into the older one, unless another process does it now. */
  async #turnWhenFull(): Promise<void> {
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    if ((await sizeOf(this.file)) < this.limits.fileBytes) return;
    if (!(await this.#takeLock())) return;
    try {
      // Again under the lock: another process may have turned the file since the last look, and
      // a second turn would put the new small file in the place of the full one.
      if ((await sizeOf(this.file)) >= this.limits.fileBytes) await rename(this.file, this.#old);
    } finally {
      await rm(this.#lock, { recursive: true, force: true });
    }
  }

  /** True when this process made the lock folder; making a folder that exists fails everywhere. */
  async #takeLock(): Promise<boolean> {
    try {
      await mkdir(this.#lock);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const made = await stat(this.#lock).then(
      (found) => found.mtimeMs,
      () => Date.now(),
    );
    if (Date.now() - made < this.limits.staleLockMs) return false;
    // shortcut: two processes that find the same stale lock may both remove it and one may then
    // remove the fresh lock of the other; it needs a process that died while turning the file
    // and two looks in the same moment. Upgrade to a lock with the owner inside if it is seen.
    await rm(this.#lock, { recursive: true, force: true });
    return mkdir(this.#lock).then(
      () => true,
      () => false,
    );
  }
}

async function sizeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
}

/**
 * The handler of the event `will-quit` of the window process: the quit waits for the last records
 * (such as the end of each runtime), never longer than LOG_SETTLE_MS, then `exit` ends the process.
 * A second event passes through.
 *
 * `exit` is `app.exit(0)`, not a second `app.quit()`: Electron runs the promises of a handler
 * before it reads that the quit was prevented, so a quit asked for in between is dropped while the
 * first one is still going on, and the process would never end. `app.exit` fires neither
 * `before-quit` nor `will-quit` again, and it still fires `quit`.
 */
export function settleThenExit(
  log: LogFile,
  exit: () => void,
): (event: { preventDefault(): void }) => void {
  let settling = false;
  return (event) => {
    if (settling) return;
    settling = true;
    event.preventDefault();
    // After the handler and its promises: Electron then has finished with this event.
    void log.settled(LOG_SETTLE_MS).then(() => setImmediate(exit));
  };
}

/** Writes what `console.error` and `console.warn` print into the log too; they still print. */
export function copyConsoleTo(log: LogFile): void {
  for (const level of ["error", "warn"] as const) {
    const print = console[level].bind(console);
    console[level] = (...values: unknown[]): void => {
      print(...values);
      log.write(format(...values));
    };
  }
}

/**
 * Starts the log of this process: its first record says which Studio runs, and on which system;
 * nothing else about the computer or the user. From then on the console writes to it too.
 */
export function startLog(folder: string, role: "window" | "tool server"): LogFile {
  const log = new LogFile(folder);
  log.write(
    `Alyvix Studio ${desktopPackage.version} (${role}) on ${process.platform} ${release()} ${arch()}`,
  );
  copyConsoleTo(log);
  return log;
}
