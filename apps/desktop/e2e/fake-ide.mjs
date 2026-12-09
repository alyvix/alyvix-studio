// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Stands in for the IDE of the user in the end-to-end tests. Studio starts it as the command of
// the settings when the code of a debug run stops on a line:
//
//     node fake-ide.mjs <file> <line> <port> <report file>
//
// It attaches to the debug server of the runtime with the Debug Adapter Protocol, writes into
// the report file where it was sent and where the code stands, and lets the code go on. A file
// opened from the code view comes without a port: then it only writes where it was sent.

import { Buffer } from "node:buffer";
import { writeFile } from "node:fs/promises";
import { connect } from "node:net";
import process from "node:process";
import { setTimeout } from "node:timers";

const [file, line, port, report] = process.argv.slice(2);
// A test that goes wrong must not leave this process behind.
setTimeout(() => process.exit(1), 60_000).unref();

if (port === "") {
  await writeFile(report, JSON.stringify({ sent: { file, line: Number(line) } }));
  process.exit(0);
}

const socket = connect(Number(port), "127.0.0.1");
let received = Buffer.alloc(0);
let sequence = 0;
/** Messages that nobody asked for yet, and the ones that are waited for. */
const kept = [];
const wanted = [];

socket.on("data", (chunk) => {
  received = Buffer.concat([received, chunk]);
  for (;;) {
    const end = received.indexOf("\r\n\r\n");
    if (end < 0) return;
    const header = received.subarray(0, end).toString();
    const length = Number(/content-length: *(\d+)/i.exec(header)?.[1]);
    const start = end + 4;
    if (received.length < start + length) return;
    const message = JSON.parse(received.subarray(start, start + length).toString());
    received = received.subarray(start + length);
    const index = wanted.findIndex(({ match }) => match(message));
    if (index < 0) kept.push(message);
    else wanted.splice(index, 1)[0].resolve(message);
  }
});

/** The first message that matches, also one that came before it was asked for. */
function next(match) {
  const index = kept.findIndex(match);
  if (index >= 0) return Promise.resolve(kept.splice(index, 1)[0]);
  return new Promise((resolve) => wanted.push({ match, resolve }));
}

/** Sends a request and gives its answer. */
function send(command, args) {
  const seq = ++sequence;
  const body = JSON.stringify({ seq, type: "request", command, arguments: args });
  socket.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  return next((message) => message.type === "response" && message.request_seq === seq);
}

const event = (name) => next((message) => message.type === "event" && message.event === name);

await send("initialize", { adapterID: "alyvix-test", pathFormat: "path" });
const attached = send("attach", { justMyCode: true });
await event("initialized");
await send("configurationDone");
await attached;
const { threadId } = (await event("stopped")).body;
const [frame] = (await send("stackTrace", { threadId })).body.stackFrames;
await writeFile(
  report,
  JSON.stringify({
    sent: { file, line: Number(line) },
    stopped: { file: frame.source.path, line: frame.line },
  }),
);
await send("continue", { threadId });
socket.end();
