// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The messages of the session protocol on a byte stream: a `Content-Length` header, an empty
// line, then the body (`spec/session-protocol.md` of the runtime repository, "Transport").

const HEADER_END = Buffer.from("\r\n\r\n", "ascii");
const MAX_HEADER_BYTES = 64;

/** A loaded test case with its code is far below this: more means a broken stream. */
export const MAX_BODY_BYTES = 64 * 1024 * 1024;

/** The stream does not carry messages of the session protocol. */
export class FramingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FramingError";
  }
}

export function encodeFrame(body: string): Buffer {
  const bytes = Buffer.from(body, "utf8");
  return Buffer.concat([Buffer.from(`Content-Length: ${bytes.length}\r\n\r\n`, "ascii"), bytes]);
}

/** Collects the bytes of a stream and gives back the bodies that are complete. */
export class FrameDecoder {
  private chunks: Buffer[] = [];
  private size = 0;
  // Nothing can be read before this many bytes have arrived, so the chunks of a long body are
  // joined once and not at every chunk.
  private needed = 0;

  push(chunk: Buffer): string[] {
    this.chunks.push(chunk);
    this.size += chunk.length;
    if (this.size < this.needed) return [];

    let pending = this.chunks.length === 1 ? chunk : Buffer.concat(this.chunks);
    const bodies: string[] = [];
    for (;;) {
      const bodyStart = bodyStartOf(pending);
      if (bodyStart === null) {
        this.needed = 0;
        break;
      }
      const end = bodyStart + bodyLengthOf(pending, bodyStart);
      if (pending.length < end) {
        this.needed = end;
        break;
      }
      bodies.push(pending.toString("utf8", bodyStart, end));
      pending = pending.subarray(end);
    }
    this.chunks = [pending];
    this.size = pending.length;
    return bodies;
  }
}

/** Where the body starts, or null when the header is not complete yet. */
function bodyStartOf(pending: Buffer): number | null {
  const headerEnd = pending.indexOf(HEADER_END);
  if (headerEnd === -1 ? pending.length > MAX_HEADER_BYTES : headerEnd > MAX_HEADER_BYTES) {
    throw new FramingError("the header of a message is too long");
  }
  return headerEnd === -1 ? null : headerEnd + HEADER_END.length;
}

function bodyLengthOf(pending: Buffer, bodyStart: number): number {
  const header = pending.toString("ascii", 0, bodyStart - HEADER_END.length);
  const match = /^content-length: *(\d{1,9})$/i.exec(header);
  if (match === null) throw new FramingError("a message has no Content-Length header");
  const length = Number(match[1]);
  if (length > MAX_BODY_BYTES) throw new FramingError("a message is too long");
  return length;
}
