// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The videos of a report, played by the window from an address of the application. The runtime
// writes a video into its session folder; this process gives the window an address with a random
// name for it, and answers that address with the bytes of the file, also in parts, so that the
// page can jump in the video. The window never learns where the file is.

import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { APP_ORIGIN } from "./pages.js";

/** A larger video is not shared: a report file, which holds the video, is never larger. */
export const MAX_VIDEO_BYTES = 256 * 1024 * 1024;

const MEDIA_PATH = "/media/";

/** The files that an address names, by the random name in the address. */
const shared = new Map<string, string>();

/** An address of the application for a video file. `forgetMedia` takes it back. */
export function shareMedia(path: string): string {
  const name = randomUUID();
  shared.set(name, path);
  return `${APP_ORIGIN}${MEDIA_PATH}${name}.webm`;
}

/** The addresses stop working: their session is over. */
export function forgetMedia(addresses: Iterable<string>): void {
  for (const address of addresses) {
    const name = nameOf(address);
    if (name !== null) shared.delete(name);
  }
}

/** Whether an address of the application names a video rather than a file of the editor. */
export function isMediaAddress(address: string): boolean {
  return nameOf(address) !== null;
}

function nameOf(address: string): string | null {
  try {
    const url = new URL(address);
    if (`${url.protocol}//${url.host}` !== APP_ORIGIN || !url.pathname.startsWith(MEDIA_PATH)) {
      return null;
    }
    const name = url.pathname.slice(MEDIA_PATH.length);
    return name.endsWith(".webm") ? name.slice(0, -".webm".length) : null;
  } catch {
    return null;
  }
}

/**
 * The bytes that a `Range` header asks for, from the first to the last one, of a file of `size`
 * bytes. Undefined without a header (the whole file); null for a range that the file does not
 * have or that is not one simple range.
 */
export function rangeOf(
  header: string | null,
  size: number,
): { start: number; end: number } | null | undefined {
  if (header === null) return undefined;
  const found = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (found === null) return null;
  const [, first = "", last = ""] = found;
  if (first === "" && last === "") return null;
  // `bytes=-500`: the last 500 bytes.
  const start = first === "" ? Math.max(0, size - Number(last)) : Number(first);
  const end = first === "" || last === "" ? size - 1 : Math.min(Number(last), size - 1);
  return start <= end && start < size ? { start, end } : null;
}

/** Answers a request for a video that `shareMedia` named; 404 for any other. */
export async function serveMedia(request: Request): Promise<Response> {
  const name = nameOf(request.url);
  const file = name === null ? undefined : shared.get(name);
  if (request.method !== "GET" || file === undefined) return new Response(null, { status: 404 });
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch (error) {
    // The session folder is gone with its runtime.
    console.error("A video of a report could not be read.", error);
    return new Response(null, { status: 404 });
  }
  const headers = new Headers({
    "Content-Type": "video/webm",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
  });
  const range = rangeOf(request.headers.get("Range"), size);
  if (range === null) {
    headers.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  headers.set("Content-Length", String(end - start + 1));
  if (range !== undefined) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  // An empty file has no byte to read.
  const body =
    size === 0 ? null : (Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream);
  return new Response(body, { status: range === undefined ? 200 : 206, headers });
}
