// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { forgetMedia, isMediaAddress, rangeOf, serveMedia, shareMedia } from "./media.js";
import { APP_ORIGIN } from "./pages.js";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "alyvix-media-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

test.each([
  ["no header: the whole file", null, undefined],
  ["a range from the start", "bytes=0-9", { start: 0, end: 9 }],
  ["a range to the end", "bytes=90-", { start: 90, end: 99 }],
  ["the last bytes", "bytes=-10", { start: 90, end: 99 }],
  ["an end after the file", "bytes=95-200", { start: 95, end: 99 }],
  ["a start after the file", "bytes=100-", null],
  ["an end before the start", "bytes=9-0", null],
  ["two ranges", "bytes=0-1,5-6", null],
  ["another unit", "items=0-1", null],
  ["no number", "bytes=-", null],
])("%s", (_name, header, expected) => {
  expect(rangeOf(header, 100)).toEqual(expected);
});

test("a shared video is served whole and in parts, and not once forgotten", async () => {
  const path = join(folder, "1234-video.webm");
  const bytes = Buffer.from(Array.from({ length: 100 }, (_each, index) => index));
  await writeFile(path, bytes);
  const address = shareMedia(path);
  expect(address).toMatch(new RegExp(`^${APP_ORIGIN}/media/[0-9a-f-]{36}\\.webm$`));
  expect(address).not.toContain("1234");
  expect(isMediaAddress(address)).toBe(true);
  expect(isMediaAddress(`${APP_ORIGIN}/index.html`)).toBe(false);

  const whole = await serveMedia(new Request(address));
  expect(whole.status).toBe(200);
  expect(whole.headers.get("Content-Type")).toBe("video/webm");
  expect(whole.headers.get("Accept-Ranges")).toBe("bytes");
  expect(Buffer.from(await whole.arrayBuffer())).toEqual(bytes);

  const part = await serveMedia(new Request(address, { headers: { Range: "bytes=10-19" } }));
  expect(part.status).toBe(206);
  expect(part.headers.get("Content-Range")).toBe("bytes 10-19/100");
  expect(part.headers.get("Content-Length")).toBe("10");
  expect(Buffer.from(await part.arrayBuffer())).toEqual(bytes.subarray(10, 20));

  const outside = await serveMedia(new Request(address, { headers: { Range: "bytes=200-" } }));
  expect(outside.status).toBe(416);
  expect(outside.headers.get("Content-Range")).toBe("bytes */100");

  const written = new Request(address, { method: "POST", body: "x" });
  expect((await serveMedia(written)).status).toBe(404);
  forgetMedia([address]);
  expect((await serveMedia(new Request(address))).status).toBe(404);
});

test("an address that was never shared, and a file that is gone, are not found", async () => {
  expect((await serveMedia(new Request(`${APP_ORIGIN}/media/unknown.webm`))).status).toBe(404);
  const address = shareMedia(join(folder, "gone.webm"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  expect((await serveMedia(new Request(address))).status).toBe(404);
  vi.restoreAllMocks();
  forgetMedia([address]);
});
