// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Test cases of Alyvix 4. They are one JSON document; the runtime refuses them as archives that
// are not valid, so Studio tells them apart itself, to say what the user can do with them.

import { open } from "node:fs/promises";

/** The bytes that the runtime looks at to tell what a file is. */
const HEAD_BYTES = 100;

const BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf];
const WHITESPACE: ReadonlySet<number> = new Set([0x20, 0x09, 0x0a, 0x0c, 0x0d]);

/**
 * Whether the first bytes of a file are those of an Alyvix 4 test case: after an optional byte
 * order mark and whitespace, a `{`. The same rule as `detect` of the runtime (alyvix-format).
 */
export function isAlyvix4Head(head: Uint8Array): boolean {
  const start = BYTE_ORDER_MARK.every((byte, index) => head[index] === byte) ? 3 : 0;
  const first = head.subarray(start).find((byte) => !WHITESPACE.has(byte));
  return first === 0x7b;
}

/** Whether a file is an Alyvix 4 test case; false when it cannot be read. */
export async function isAlyvix4File(path: string): Promise<boolean> {
  try {
    const handle = await open(path, "r");
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
      return isAlyvix4Head(buffer.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    // The refusal of the runtime stands as it is.
    return false;
  }
}
