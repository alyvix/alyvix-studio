// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, vi } from "vitest";
import type { JsonObject, SessionCloseReason } from "@alyvix/editor-ui/host";
import {
  bundledRuntime,
  runtimeCommand,
  runtimeInterpreter,
  RuntimeProcess,
  RUNTIME_PYTHON_VARIABLE,
  type RuntimeTimeouts,
} from "./process.js";

const fakeRuntime = fileURLToPath(new URL("./fake-runtime.ts", import.meta.url));
// Long enough for a slow start of the process, short where a test waits for the time limit.
const timeouts: RuntimeTimeouts = { commandMs: 30_000, shutdownMs: 500 };

interface Started {
  readonly runtime: RuntimeProcess;
  readonly events: JsonObject[];
  /** Resolves with the reason when the process has ended. */
  readonly closed: Promise<SessionCloseReason>;
}

async function start(...args: string[]): Promise<Started> {
  const events: JsonObject[] = [];
  let tellClosed: (reason: SessionCloseReason) => void = () => undefined;
  const closed = new Promise<SessionCloseReason>((resolve) => (tellClosed = resolve));
  const runtime = await RuntimeProcess.start(
    { file: process.execPath, args: ["--experimental-strip-types", fakeRuntime, ...args] },
    { event: (method, params) => events.push({ method, params }), closed: tellClosed },
    timeouts,
  );
  return { runtime, events, closed };
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntilGone(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 50 && isRunning(pid); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !isRunning(pid);
}

test("a command gets its answer, and the events that came before it", async () => {
  const { runtime, events } = await start();
  const answer = await runtime.request("echo", { text: "perché, 日本" });
  expect(answer).toEqual({ params: { text: "perché, 日本" } });
  expect(events).toEqual([{ method: "log", params: { text: "before the answer" } }]);
  await runtime.close();
});

test("the log gets each line of the runtime, its version and its end, with its process", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const { runtime, closed } = await start();
    await runtime.request("initialize", {});
    await runtime.request("say", {});
    await runtime.close();
    await closed;
    const lines = (): string[] => logged.mock.calls.map(([text]) => String(text));
    const first = lines().find((line) => line.endsWith("Alyvix runtime 9.8.7")) ?? "";
    const prefix = /^runtime \d+: /u.exec(first)?.[0] ?? "no line of the runtime";
    // The end of the process and its last lines come through two pipes, in any order.
    await expect
      .poll(() => lines().sort())
      .toEqual(
        [
          `${prefix}Alyvix runtime 9.8.7`,
          `${prefix}INFO:alyvix.web:a step in the browser failed`,
          `${prefix}Traceback (most recent call last):`,
          `${prefix}ended (exit code 0)`,
        ].sort(),
      );
  } finally {
    logged.mockRestore();
  }
});

test("a refused command rejects with the code and the message of the runtime", async () => {
  const { runtime } = await start();
  await expect(runtime.request("fail", {})).rejects.toMatchObject({
    name: "HostError",
    code: "wrong_state",
    message: "Not now.",
  });
  await runtime.close();
});

test("closing sends shutdown and tells that the host closed", async () => {
  const { runtime, closed } = await start();
  await runtime.close();
  expect(await closed).toBe("closed_by_host");
  await expect(runtime.request("echo", {})).rejects.toMatchObject({ code: "runtime_closed" });
  await runtime.close();
});

test("a process that ends by itself rejects what was waiting", async () => {
  const { runtime, closed } = await start();
  const waiting = runtime.request("hang", {});
  const dying = runtime.request("die", {});
  await expect(waiting).rejects.toMatchObject({ code: "runtime_closed" });
  await expect(dying).rejects.toMatchObject({ code: "runtime_closed" });
  expect(await closed).toBe("process_ended");
});

test("a command without an answer ends the process and everything it started", async () => {
  const { runtime, closed } = await start();
  const { pid } = await runtime.request("start_child", {});
  await expect(runtime.request("hang", {}, 300)).rejects.toMatchObject({
    code: "runtime_timeout",
  });
  expect(await closed).toBe("connection_lost");
  expect(await waitUntilGone(pid as number)).toBe(true);
});

test("bytes that are not of the protocol end the process", async () => {
  const { runtime, closed } = await start();
  await expect(runtime.request("garbage", {})).rejects.toMatchObject({ code: "runtime_closed" });
  expect(await closed).toBe("connection_lost");
});

test.each(["--stubborn", "--lingering"])(
  "a process that does not end after shutdown is killed with its children (%s)",
  async (behaviour) => {
    const { runtime, closed } = await start(behaviour);
    const { pid } = await runtime.request("start_child", {});
    await runtime.close();
    expect(await closed).toBe("closed_by_host");
    expect(await waitUntilGone(pid as number)).toBe(true);
  },
);

test("a program that does not exist is reported with a safe message", async () => {
  const missing = fileURLToPath(new URL("./no-such-program", import.meta.url));
  await expect(
    RuntimeProcess.start(
      { file: missing, args: [] },
      { event: () => undefined, closed: () => undefined },
    ),
  ).rejects.toMatchObject({ code: "runtime_not_started" });
});

test("the runtime is the alyvix package of the interpreter of the setting, else of the variable", () => {
  const args = ["-P", "-m", "alyvix", "session", "--stdio", "--verbose"];
  const other = join(dirname(process.execPath), "other-python");
  expect(runtimeCommand(process.execPath, { [RUNTIME_PYTHON_VARIABLE]: other }, undefined)).toEqual(
    {
      file: process.execPath,
      args,
    },
  );
  expect(runtimeCommand("", { [RUNTIME_PYTHON_VARIABLE]: process.execPath }, undefined)).toEqual({
    file: process.execPath,
    args,
  });
  for (const [setting, environment] of [
    ["", {}],
    ["", { [RUNTIME_PYTHON_VARIABLE]: "python" }],
    ["python", {}],
  ] as const) {
    expect(() => runtimeCommand(setting, environment, undefined)).toThrowError(
      expect.objectContaining({ code: "runtime_not_configured" }),
    );
  }
});

test("without a setting and a variable, the private Python of the installation is the runtime", () => {
  const bundled = { python: process.execPath, browsers: false };
  expect(runtimeInterpreter("", {}, bundled)).toEqual({
    source: "bundled",
    path: process.execPath,
  });
  expect(runtimeInterpreter("", {}, undefined)).toEqual({ source: "none", path: "" });
  expect(runtimeInterpreter("", { [RUNTIME_PYTHON_VARIABLE]: "x" }, bundled).source).toBe(
    "variable",
  );
  expect(runtimeInterpreter("y", { [RUNTIME_PYTHON_VARIABLE]: "x" }, bundled).source).toBe(
    "setting",
  );
  expect(runtimeCommand("", {}, bundled)).toEqual({
    file: process.execPath,
    args: ["-P", "-m", "alyvix", "session", "--stdio", "--verbose"],
  });
});

test("the bundled runtime is found next to the application", async () => {
  const resources = await mkdtemp(join(tmpdir(), "resources-"));
  try {
    expect(bundledRuntime(resources, "linux")).toBeUndefined();
    await mkdir(join(resources, "python"));
    await writeFile(join(resources, "python", "python3"), "");
    const python = join(resources, "python", "python3");
    expect(bundledRuntime(resources, "linux")).toEqual({ python, browsers: false });
    expect(bundledRuntime(resources, "win32")).toBeUndefined();
    // The offline installer: the browser is inside the Python.
    await mkdir(join(resources, "python", "browsers"));
    expect(bundledRuntime(resources, "linux")).toEqual({ python, browsers: true });
  } finally {
    await rm(resources, { recursive: true, force: true });
  }
});
