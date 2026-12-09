// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { RECOVERY_FOLDER_NAME, RecoveryStore } from "./recovery.js";

let userData: string;
const folder = (): string => join(userData, RECOVERY_FOLDER_NAME);
const files = async (): Promise<string[]> => (await readdir(folder())).sort();

beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), "alyvix-recovery-"));
});
afterEach(() => rm(userData, { recursive: true, force: true }));

const copy = {
  name: "portal_login",
  path: "C:\\cases\\portal_login.alyvix",
  testcase: { format: 1 },
  layout: { format: 1 },
  code: { "code/n7.py": "print(1)\n" },
  requirements: "requests==2.32.3\n",
};

test("a window has one copy, written again on every change and removed when it is forgotten", async () => {
  const store = await RecoveryStore.open(userData);
  const window = {};
  await store.keep(window, copy);
  await store.keep(window, { ...copy, name: "second" });
  const [name] = await files();
  expect(await files()).toHaveLength(1);
  const stored: unknown = JSON.parse(await readFile(join(folder(), name ?? ""), "utf8"));
  expect(stored).toMatchObject({ format: 1, ...copy, name: "second" });
  // Written in the order asked, so a removal right after a write leaves nothing.
  const writing = store.keep(window, copy);
  const forgetting = store.forget(window);
  await Promise.all([writing, forgetting]);
  expect(await files()).toEqual([]);
});

test("the next start offers a copy left behind once, and discarding it deletes it", async () => {
  const before = await RecoveryStore.open(userData);
  await before.keep({}, copy);
  await writeFile(join(folder(), "broken.json"), "{ not json");
  await writeFile(join(folder(), "other.json"), JSON.stringify({ format: 1, name: "x" }));
  await writeFile(join(folder(), "a.json.1234.tmp"), "{ half");

  const store = await RecoveryStore.open(userData);
  const window = {};
  const found = await store.find(window);
  expect(found).toMatchObject({
    name: "portal_login",
    location: { kind: "file", path: copy.path },
    testcase: copy.testcase,
    code: copy.code,
    requirements: copy.requirements,
  });
  expect(Date.parse(found?.savedAt ?? "")).not.toBeNaN();
  // Another window is not offered the same copy; the files that are not copies stay, but a write
  // that never finished goes.
  expect(await store.find({})).toBeNull();
  await store.discard(window);
  expect(await files()).toEqual(["broken.json", "other.json"]);
  expect(await store.find(window)).toBeNull();
});
