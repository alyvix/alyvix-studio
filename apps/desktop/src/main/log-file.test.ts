// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  copyConsoleTo,
  LOG_NAME,
  LOG_SETTLE_MS,
  LogFile,
  logRecord,
  OLD_LOG_NAME,
  settleThenExit,
  type LogLimits,
} from "./log-file.js";

const AT = new Date("2026-03-04T05:06:07.089Z");
// Every record looks at the size, so that a test needs only a few of them.
const SMALL: LogLimits = {
  fileBytes: 300,
  recordBytes: 120,
  checkEveryBytes: 0,
  staleLockMs: 30_000,
};

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "studio-log-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
});

const read = (name: string): Promise<string> => readFile(join(folder, name), "utf8");

test("every line of a record has the time and the process", () => {
  expect(logRecord("first\nsecond\r\nthird\n", AT, 42, 1000)).toBe(
    "2026-03-04T05:06:07.089Z [42] first\n" +
      "2026-03-04T05:06:07.089Z [42] second\n" +
      "2026-03-04T05:06:07.089Z [42] third\n",
  );
});

test("a long record is cut, without half a character", () => {
  const record = logRecord(`${"a".repeat(9)}é${"b".repeat(50)}`, AT, 1, 10);
  expect(record).toBe("2026-03-04T05:06:07.089Z [1] aaaaaaaaa [cut]\n");
  expect(logRecord("x".repeat(20_000), AT, 1, 8192).length).toBeLessThan(8192 + 50);
});

test("passwords, tokens and quoted JSON texts are left out", () => {
  const hidden = (text: string): string => logRecord(text, AT, 1, 8192).slice(29, -1);
  expect(hidden("proxy http://ann:s3cret@proxy.example:8080 refused")).toBe(
    "proxy http://***@proxy.example:8080 refused",
  );
  expect(hidden("Authorization: Bearer eyJhbGciOi.x-y_z")).toBe("Authorization: Bearer ***");
  expect(hidden('page /login?user=ann&password=hunter2&x=1 and {"token": "abc"}')).toBe(
    'page /login?user=ann&password=***&x=1 and {"token": "***"}',
  );
  let parsed = "";
  try {
    JSON.parse('{"runtime": {"python": C:/Users/ann/python.exe}}');
  } catch (error) {
    parsed = String(error);
  }
  expect(hidden(`The settings file is not valid JSON. ${parsed}`)).toBe(
    "The settings file is not valid JSON. SyntaxError: Unexpected token: the text is not valid JSON",
  );
});

test("a full file becomes the older file, in the place of the one before", async () => {
  const log = new LogFile(folder, SMALL);
  for (let index = 0; index < 20; index++) log.write(`record ${index} ${"x".repeat(40)}`);
  await log.settled(5000);
  const current = await read(LOG_NAME);
  const old = await read(OLD_LOG_NAME);
  expect((await stat(join(folder, LOG_NAME))).size).toBeLessThan(SMALL.fileBytes + 100);
  expect(old.length).toBeGreaterThanOrEqual(SMALL.fileBytes);
  expect(current).toContain("record 19");
  expect(old).not.toContain("record 0 ");
});

test("two processes that find the file full turn it once: the full file is not lost", async () => {
  await mkdir(folder, { recursive: true });
  const full = `${"f".repeat(SMALL.fileBytes)}\n`;
  await writeFile(join(folder, LOG_NAME), full);
  const window = new LogFile(folder, SMALL);
  const toolServer = new LogFile(folder, SMALL);
  window.write("from the window");
  toolServer.write("from the tool server");
  await Promise.all([window.settled(5000), toolServer.settled(5000)]);
  const both = (await read(LOG_NAME)) + (await read(OLD_LOG_NAME));
  expect((await read(OLD_LOG_NAME)).startsWith(full)).toBe(true);
  expect(both).toContain("from the window");
  expect(both).toContain("from the tool server");
});

test("a lock that a process left long ago does not stop the turn", async () => {
  await writeFile(join(folder, LOG_NAME), "f".repeat(SMALL.fileBytes));
  const lock = join(folder, "studio.log.turning");
  await mkdir(lock);
  const longAgo = new Date(Date.now() - 60_000);
  await utimes(lock, longAgo, longAgo);
  const log = new LogFile(folder, SMALL);
  log.write("after the lock");
  await log.settled(5000);
  expect(await read(OLD_LOG_NAME)).toBe("f".repeat(SMALL.fileBytes));
  expect(await read(LOG_NAME)).toContain("after the lock");
});

test("a log that cannot be written says so once, and never throws", async () => {
  // A file where the folder should be: neither the folder nor the log can be made.
  const blocked = join(folder, "blocked");
  await writeFile(blocked, "");
  const said = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  const log = new LogFile(blocked, SMALL);
  expect(() => {
    log.write("one");
    log.write("two");
  }).not.toThrow();
  await log.settled(5000);
  const about = said.mock.calls.filter(([text]) => String(text).startsWith("The log file"));
  expect(about).toHaveLength(1);
});

test("what the console prints goes to the log too", async () => {
  const error = console.error;
  const warn = console.warn;
  const printed = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    const log = new LogFile(folder, SMALL);
    copyConsoleTo(log);
    console.error("runtime %d: %s", 7, "started");
    console.warn(new Error("boom"));
    await log.settled(5000);
    expect(printed).toHaveBeenCalledWith("runtime %d: %s", 7, "started");
    const text = await read(LOG_NAME);
    expect(text).toContain("runtime 7: started");
    expect(text).toContain("Error: boom");
  } finally {
    console.error = error;
    console.warn = warn;
  }
});

/** The handler of `will-quit` with an event and an exit that count their calls. */
function quitWith(log: LogFile): {
  quit: () => { preventDefault: ReturnType<typeof vi.fn> };
  exit: ReturnType<typeof vi.fn>;
} {
  const exit = vi.fn();
  const handler = settleThenExit(log, exit);
  return {
    exit,
    quit: () => {
      const event = { preventDefault: vi.fn() };
      handler(event);
      return event;
    },
  };
}

test("a quit waits for the last records, then ends the process once", async () => {
  const log = new LogFile(folder, SMALL);
  log.write("runtime 7: ended (exit code 0)");
  const { quit, exit } = quitWith(log);
  expect(quit().preventDefault).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
  expect(await read(LOG_NAME)).toContain("runtime 7: ended (exit code 0)");
  // A second quit passes through, and nothing ends the process twice.
  expect(quit().preventDefault).not.toHaveBeenCalled();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(exit).toHaveBeenCalledTimes(1);
});

test("with nothing left to write, the end still comes after the event, not from its promises", async () => {
  const { quit, exit } = quitWith(new LogFile(folder, SMALL));
  quit();
  // Electron runs the promises of a handler before it reads that the quit was prevented.
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  expect(exit).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
});

test("a log that cannot be written does not keep a quit from ending", async () => {
  const blocked = join(folder, "blocked");
  await writeFile(blocked, "");
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  const log = new LogFile(blocked, SMALL);
  log.write("one");
  const { quit, exit } = quitWith(log);
  quit();
  await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1), { timeout: LOG_SETTLE_MS + 1000 });
});
