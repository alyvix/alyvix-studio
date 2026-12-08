// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { encodeFrame, FrameDecoder, FramingError, MAX_BODY_BYTES } from "./framing.js";

const first = '{"text":"perché, 日本"}';
const second = '{"n":2}';

test("the length of a frame counts bytes, not characters", () => {
  expect(encodeFrame("è").toString("latin1")).toBe("Content-Length: 2\r\n\r\n\xc3\xa8");
});

test("messages come out whole, wherever the stream is cut", () => {
  const stream = Buffer.concat([encodeFrame(first), encodeFrame(second)]);
  for (let cut = 0; cut <= stream.length; cut++) {
    const decoder = new FrameDecoder();
    const bodies = [
      ...decoder.push(stream.subarray(0, cut)),
      ...decoder.push(stream.subarray(cut)),
    ];
    expect(bodies, `cut at byte ${cut}`).toEqual([first, second]);
  }
});

test("a message that arrives byte by byte is read once", () => {
  const decoder = new FrameDecoder();
  const bodies = [...encodeFrame(first)].flatMap((byte) => decoder.push(Buffer.from([byte])));
  expect(bodies).toEqual([first]);
});

test.each([
  ["another header", "Content-Type: text/plain\r\n\r\n{}"],
  ["a length that is not a number", "Content-Length: many\r\n\r\n{}"],
  ["a header that never ends", "x".repeat(100)],
  ["a body that is too long", `Content-Length: ${MAX_BODY_BYTES + 1}\r\n\r\n`],
])("%s is refused", (_name, bytes) => {
  expect(() => new FrameDecoder().push(Buffer.from(bytes, "ascii"))).toThrow(FramingError);
});
