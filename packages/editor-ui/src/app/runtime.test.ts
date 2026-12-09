// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import type { HostBridge, JsonObject, RuntimeSession } from "../host/index.js";
import { openRuntime, PROTOCOL_VERSION } from "./runtime.js";

/** A host whose runtime answers `initialize` with the given object. */
function hostAnswering(answer: JsonObject): {
  host: HostBridge;
  sent: JsonObject[];
  closed: number[];
} {
  const sent: JsonObject[] = [];
  const closed: number[] = [];
  const session = {
    request: (method: string, params: JsonObject) => {
      sent.push({ method, params });
      return Promise.resolve(answer);
    },
    close: () => {
      closed.push(1);
      return Promise.resolve();
    },
  } as unknown as RuntimeSession;
  const host = {
    runtime: { startSession: () => Promise.resolve(session) },
  } as unknown as HostBridge;
  return { host, sent, closed };
}

test("the first command agrees on the protocol and gives the version of the runtime", async () => {
  const { host, sent, closed } = hostAnswering({
    protocol_version: PROTOCOL_VERSION,
    runtime_version: "0.4.0",
    platform: "linux",
    capabilities: [],
  });
  const runtime = await openRuntime(host);
  expect(runtime.runtimeVersion).toBe("0.4.0");
  expect(runtime.platform).toBe("linux");
  expect(sent).toEqual([
    {
      method: "initialize",
      params: {
        protocol_version: PROTOCOL_VERSION,
        host: { name: "Alyvix Studio", version: expect.stringMatching(/^\d+\.\d+\.\d+/) },
      },
    },
  ]);
  expect(closed).toEqual([]);
});

test("a platform that Studio does not know is no operating system", async () => {
  const { host } = hostAnswering({
    protocol_version: PROTOCOL_VERSION,
    runtime_version: "0.4.0",
    platform: "plan9",
  });
  expect((await openRuntime(host)).platform).toBeUndefined();
});

test("a runtime that speaks another protocol is closed", async () => {
  const { host, closed } = hostAnswering({ protocol_version: 2, runtime_version: "9.0.0" });
  await expect(openRuntime(host)).rejects.toMatchObject({
    code: "protocol_version_not_supported",
  });
  expect(closed).toEqual([1]);
});
