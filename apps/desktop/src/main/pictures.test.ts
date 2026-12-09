// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MAX_PICTURE_BYTES, pictureAddress } from "./pictures.js";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "alyvix-pictures-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

test("a PNG file becomes a data address", async () => {
  const path = join(folder, "rec_1.png");
  await writeFile(path, png);
  expect(await pictureAddress(path)).toBe(`data:image/png;base64,${png.toString("base64")}`);
});

test("a file that is not a PNG, one that is too large and one that is gone are refused", async () => {
  const text = join(folder, "notes.png");
  await writeFile(text, "not a picture");
  await expect(pictureAddress(text)).rejects.toMatchObject({ code: "not_a_picture" });

  const large = join(folder, "large.png");
  await writeFile(large, png);
  await truncate(large, MAX_PICTURE_BYTES + 1);
  await expect(pictureAddress(large)).rejects.toMatchObject({ code: "too_large" });

  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await expect(pictureAddress(join(folder, "gone.png"))).rejects.toMatchObject({
    code: "not_found",
    message: "The picture is not there any more.",
  });
  vi.restoreAllMocks();
});
