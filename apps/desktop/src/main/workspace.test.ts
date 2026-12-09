// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdir, mkdtemp, readdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { MAX_CODE_FILE_BYTES } from "../shared/ipc.js";
import { checkOut, CodeWatcher } from "./workspace.js";

let folder: string;
let watcher: CodeWatcher | undefined;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "alyvix-workspace-"));
});
afterEach(async () => {
  watcher?.close();
  watcher = undefined;
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
});

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test("the code is written with the rule of the runtime", async () => {
  await mkdir(join(folder, "code", "lib"), { recursive: true });
  await mkdir(join(folder, ".vscode"));
  await writeFile(join(folder, "code", "n1.py"), "same\n");
  await writeFile(join(folder, "code", "old.py"), "gone\n");
  await writeFile(join(folder, "code", "lib", "old.py"), "gone\n");
  await writeFile(join(folder, "code", "notes.txt"), "mine\n");
  await writeFile(join(folder, ".vscode", "launch.json"), "{}");
  const untouched = (await stat(join(folder, "code", "n1.py"))).mtimeMs;
  await wait(20);

  await checkOut(folder, {
    "code/n1.py": "same\n",
    "code/n2.py": "print('ü')\n",
    "code/lib/helpers.py": "def help(): ...\n",
    // Not a code file: the runtime does not write it either.
    "code/../escape.py": "no",
  });

  expect((await stat(join(folder, "code", "n1.py"))).mtimeMs).toBe(untouched);
  expect(await readFile(join(folder, "code", "n2.py"), "utf8")).toBe("print('ü')\n");
  expect(await readFile(join(folder, "code", "lib", "helpers.py"), "utf8")).toBe(
    "def help(): ...\n",
  );
  expect((await readdir(join(folder, "code"))).sort()).toEqual([
    "lib",
    "n1.py",
    "n2.py",
    "notes.txt",
  ]);
  expect(await readdir(join(folder, "code", "lib"))).toEqual(["helpers.py"]);
  expect(await readdir(folder)).not.toContain("escape.py");
  expect(await readFile(join(folder, ".vscode", "launch.json"), "utf8")).toBe("{}");
});

test("a changed file comes back once, in the form of the editor; written texts and others do not", async () => {
  const heard: [string, string][] = [];
  watcher = await CodeWatcher.start(folder, (file, text) => heard.push([file, text]));
  await mkdir(join(folder, "code", "lib"));
  const code = { "code/n2.py": "a = 1\n" };
  watcher.expect(code);
  await checkOut(folder, code);

  // The IDE saves with Windows line ends and a byte order mark.
  await writeFile(join(folder, "code", "n2.py"), "﻿a = 2\r\nb = 3\r\n");
  await writeFile(join(folder, "code", "lib", "tools.py"), "x = 1\n");
  // Not code files, too large, not UTF-8: none of them comes back.
  await writeFile(join(folder, "code", "n2.py.tmp"), "draft");
  await writeFile(join(folder, "code", "big.py"), "#".repeat(MAX_CODE_FILE_BYTES + 1));
  await writeFile(join(folder, "code", "latin.py"), Buffer.from([0x23, 0xe9, 0x0a]));
  await expect
    .poll(() => heard, { timeout: 5000 })
    .toEqual(
      expect.arrayContaining([
        ["code/n2.py", "a = 2\nb = 3\n"],
        ["code/lib/tools.py", "x = 1\n"],
      ]),
    );
  await wait(400);
  expect(heard).toHaveLength(2);

  // The same text again, or a file deleted, is no change.
  await writeFile(join(folder, "code", "n2.py"), "a = 2\nb = 3\n");
  await unlink(join(folder, "code", "lib", "tools.py"));
  await wait(400);
  expect(heard).toHaveLength(2);

  watcher.close();
  await writeFile(join(folder, "code", "n2.py"), "after = True\n");
  await wait(400);
  expect(heard).toHaveLength(2);
});
