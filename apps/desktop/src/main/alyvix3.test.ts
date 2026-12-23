// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { isAlyvix3File, isAlyvix3Head } from "./alyvix3.js";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

test("an Alyvix 3 test case is told from its first bytes, as the runtime tells it", () => {
  expect(isAlyvix3Head(bytes('{"objects": {}}'))).toBe(true);
  expect(isAlyvix3Head(bytes(' \r\n\t{"objects": {}}'))).toBe(true);
  expect(isAlyvix3Head(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b]))).toBe(true);
  expect(isAlyvix3Head(bytes("PK\u0003\u0004"))).toBe(false);
  expect(isAlyvix3Head(bytes("[1]"))).toBe(false);
  expect(isAlyvix3Head(bytes("   "))).toBe(false);
  expect(isAlyvix3Head(new Uint8Array())).toBe(false);
});

test("a file that cannot be read is not called an Alyvix 3 test case", async () => {
  const folder = await mkdtemp(join(tmpdir(), "alyvix3-"));
  try {
    const old = join(folder, "old.alyvix");
    await writeFile(old, '\n{"objects": {}}');
    expect(await isAlyvix3File(old)).toBe(true);
    expect(await isAlyvix3File(join(folder, "missing.alyvix"))).toBe(false);
    expect(await isAlyvix3File(folder)).toBe(false);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
