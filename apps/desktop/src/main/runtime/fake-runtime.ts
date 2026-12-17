// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// A program that speaks just enough of the session protocol for the tests of RuntimeProcess.
// Node.js runs this file as it is, so it imports nothing of the repository. Started with
// `--stubborn` it does not obey `shutdown`; with `--lingering` it answers `shutdown` and stays.

import { spawn } from "node:child_process";

const stubborn = process.argv.includes("--stubborn");
const lingering = process.argv.includes("--lingering");

function send(message: object): void {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8");
  process.stdout.write(
    Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]),
  );
}

function answer(id: number, method: string, params: Record<string, unknown>): void {
  switch (method) {
    case "echo":
      send({ method: "log", params: { text: "before the answer" } });
      send({ id, result: { params } });
      break;
    case "initialize":
      send({ id, result: { runtime_version: "9.8.7" } });
      break;
    case "say":
      process.stderr.write(
        "INFO:alyvix.web:a step in the browser failed\nTraceback (most recent call last):\n",
      );
      send({ id, result: {} });
      break;
    case "fail":
      send({ id, error: { code: -32000, message: "Not now.", data: { code: "wrong_state" } } });
      break;
    case "start_child": {
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        stdio: "ignore",
      });
      send({ id, result: { pid: child.pid } });
      break;
    }
    case "garbage":
      process.stdout.write("this is not a message\r\n\r\n");
      break;
    case "die":
      process.exit(3);
      break;
    case "shutdown":
      if (!stubborn) send({ id, result: {} });
      if (!stubborn && !lingering) process.exit(0);
      break;
    default:
    // No answer: the command hangs.
  }
}

let pending = Buffer.alloc(0);
process.stdin.on("data", (chunk: Buffer) => {
  pending = Buffer.concat([pending, chunk]);
  for (;;) {
    const headerEnd = pending.indexOf("\r\n\r\n");
    if (headerEnd === -1) return;
    const length = Number(pending.toString("ascii", 0, headerEnd).split(":")[1]);
    const end = headerEnd + 4 + length;
    if (pending.length < end) return;
    const { id, method, params } = JSON.parse(pending.toString("utf8", headerEnd + 4, end));
    pending = pending.subarray(end);
    answer(id, method, params);
  }
});
