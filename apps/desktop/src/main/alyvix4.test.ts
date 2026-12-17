// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { isAlyvix4File, isAlyvix4Head } from "./alyvix4.js";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

test("an Alyvix 4 test case is told from its first bytes, as the runtime tells it", () => {
  expect(isAlyvix4Head(bytes('{"objects": {}}'))).toBe(true);
  expect(isAlyvix4Head(bytes(' \r\n\t{"objects": {}}'))).toBe(true);
  expect(isAlyvix4Head(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b]))).toBe(true);
  expect(isAlyvix4Head(bytes("PK\u0003\u0004"))).toBe(false);
  expect(isAlyvix4Head(bytes("[1]"))).toBe(false);
  expect(isAlyvix4Head(bytes("   "))).toBe(false);
  expect(isAlyvix4Head(new Uint8Array())).toBe(false);
});

test("a file that cannot be read is not called an Alyvix 4 test case", async () => {
  const folder = await mkdtemp(join(tmpdir(), "alyvix4-"));
  try {
    const old = join(folder, "old.alyvix");
    await writeFile(old, '\n{"objects": {}}');
    expect(await isAlyvix4File(old)).toBe(true);
    expect(await isAlyvix4File(join(folder, "missing.alyvix"))).toBe(false);
    expect(await isAlyvix4File(folder)).toBe(false);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
