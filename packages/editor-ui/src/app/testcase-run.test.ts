// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import { nextTick, shallowRef, type ShallowRef } from "vue";
import { expect, test } from "vitest";
import {
  HostError,
  type JsonObject,
  type RunSecret,
  type RuntimeSession,
  type SessionEvent,
} from "../host/index.js";
import { statusesOf } from "./run-record.js";
import { useTestcaseRun } from "./testcase-run.js";

const RUN_ID = "019ae5c9-11d0-7a44-8c3e-5b6c7d8e9f10";
const SECRET = "not-a-real-password";

interface Fake {
  readonly session: RuntimeSession;
  readonly started: {
    method: string;
    params: JsonObject;
    secrets: Readonly<Record<string, RunSecret>>;
  }[];
  readonly requests: string[];
  /** Sends an event of the runtime to the listeners. */
  emit(method: string, params: JsonObject): void;
  listeners(): number;
  refuse: Error | undefined;
  /** The error of the next requests, when they fail. */
  refuseRequest: Error | undefined;
}

function fake(): Fake {
  const listeners = new Set<(event: SessionEvent) => void>();
  const state: Fake = {
    started: [],
    requests: [],
    refuse: undefined,
    refuseRequest: undefined,
    emit: (method, params) => {
      for (const listener of listeners) listener({ method, params });
    },
    listeners: () => listeners.size,
    session: {
      request: (method: string) => {
        state.requests.push(method);
        return state.refuseRequest === undefined
          ? Promise.resolve({})
          : Promise.reject(state.refuseRequest);
      },
      start: (method: string, params: JsonObject, secrets: Readonly<Record<string, RunSecret>>) => {
        state.started.push({ method, params, secrets });
        return state.refuse === undefined
          ? Promise.resolve({ run_id: RUN_ID })
          : Promise.reject(state.refuse);
      },
      onEvent: (listener: (event: SessionEvent) => void) => {
        listeners.add(listener);
        return { dispose: () => listeners.delete(listener) };
      },
    } as unknown as RuntimeSession,
  };
  return state;
}

const request = {
  arguments: { base_url: "http://127.0.0.1:8080" },
  secrets: {},
  files: {},
  headed: false,
};
const nodeSpan = (status?: string): JsonObject => ({
  span_id: 2,
  parent_span_id: null,
  kind: "node",
  ref: { graph: "main", node: "n1" },
  name: "open",
  iteration: [],
  start_offset_us: 0,
  ...(status === undefined
    ? {}
    : { status, wall_us: 1, duration_us: 1, timing_source: "wall" as const }),
});

function setUp(): { runtime: Fake; editor: ShallowRef<TestcaseEditor> } {
  const runtime = fake();
  const editor = shallowRef(new TestcaseEditor(TestcaseModel.blank()));
  return { runtime, editor };
}

test("a run is started with the protocol's parameters; a secret goes only to start, and is kept nowhere", async () => {
  const { runtime, editor } = setUp();
  const run = useTestcaseRun(editor);
  run.useSession(runtime.session);
  await run.start("x".repeat(120), {
    ...request,
    secrets: { password: { value: SECRET }, pin: { scope: "parameter:t1", name: "pin" } },
  });
  expect(runtime.started).toEqual([
    {
      method: "run",
      params: {
        trigger: "editor",
        testcase_name: "x".repeat(100),
        arguments: request.arguments,
        headed: false,
      },
      // A secret the vault keeps goes as its key: the host adds the value.
      secrets: { password: { value: SECRET }, pin: { scope: "parameter:t1", name: "pin" } },
    },
  ]);
  expect(run.state.value).toMatchObject({ phase: "running", runId: RUN_ID });
  expect(run.active.value).toBe(true);
  expect(JSON.stringify(run.state.value)).not.toContain(SECRET);

  // One run at a time.
  await run.start("again", request);
  expect(runtime.started).toHaveLength(1);
});

test("a run for record from here waits after its node", async () => {
  const { runtime, editor } = setUp();
  const run = useTestcaseRun(editor);
  run.useSession(runtime.session);
  await run.start("login", { ...request, until: { graph: "main", node: "n2" } });
  expect(runtime.started[0]?.params["until"]).toEqual({ graph: "main", node: "n2" });
});

test("the events of the session build the run; Stop asks the runtime to end it", async () => {
  const { runtime, editor } = setUp();
  const run = useTestcaseRun(editor);
  run.useSession(runtime.session);
  await run.start("login", request);
  runtime.emit("span.started", nodeSpan());
  expect(statusesOf(run.state.value, "main").get("n1")).toBe("running");

  await run.stop();
  expect(runtime.requests).toEqual(["stop"]);
  expect(run.state.value?.phase).toBe("stopping");
  runtime.emit("span.finished", nodeSpan("failed"));
  runtime.emit("run.finished", {
    run_id: RUN_ID,
    exit: "failed",
    state: 3,
    duration_us: 5,
    error_code: "stop_requested",
  });
  expect(run.state.value).toMatchObject({ phase: "finished", end: { stopped: true } });
  expect(run.active.value).toBe(false);

  // Without a run there is nothing to stop.
  await run.stop();
  expect(runtime.requests).toEqual(["stop"]);
});

test("a run the runtime refuses says why; any other failure ends the start too", async () => {
  const { runtime, editor } = setUp();
  const run = useTestcaseRun(editor);
  run.useSession(runtime.session);
  runtime.refuse = new HostError("packages_missing", "No packages.");
  // The window learns the code: it offers to install the packages.
  expect(await run.start("login", request)).toBe("packages_missing");
  runtime.refuse = new HostError("not_found", "No test case is loaded.");
  expect(await run.start("login", request)).toBe("not_found");
  expect(run.state.value).toMatchObject({ phase: "refused", refusal: "No test case is loaded." });
  expect(run.active.value).toBe(false);

  // The user stopped getting the browser ready: the run did not start, and nothing failed.
  runtime.refuse = new HostError("browser_stopped", "Getting the browser ready was stopped.");
  expect(await run.start("login", request)).toBe("browser_stopped");
  expect(run.state.value).toMatchObject({
    phase: "refused",
    refusal: undefined,
    browserStopped: true,
  });

  // An error that is not a refusal goes on to the handler of the window, without its text.
  runtime.refuse = new Error("could not be cloned");
  await expect(run.start("login", request)).rejects.toThrow("could not be cloned");
  expect(run.state.value).toMatchObject({ phase: "refused", refusal: undefined });
  expect(run.active.value).toBe(false);
});

test("without a runtime nothing starts; a runtime that goes away ends the run", async () => {
  const { runtime, editor } = setUp();
  const run = useTestcaseRun(editor);
  await run.start("login", request);
  expect(run.state.value).toBeUndefined();

  run.useSession(runtime.session);
  await run.start("login", request);
  runtime.emit("span.started", nodeSpan());
  run.useSession(undefined);
  expect(run.state.value?.phase).toBe("lost");
  expect(statusesOf(run.state.value, "main").get("n1")).toBe("failed");
  expect(runtime.listeners()).toBe(0);
});

test("a change of the test case clears the nodes; another test case forgets the run", async () => {
  const { runtime, editor } = setUp();
  const run = useTestcaseRun(editor);
  run.useSession(runtime.session);
  await run.start("login", request);
  runtime.emit("span.finished", nodeSpan("ok"));
  runtime.emit("run.finished", { run_id: RUN_ID, exit: "ok", state: 0, duration_us: 5 });
  expect(statusesOf(run.state.value, "main").size).toBe(1);

  // Another place of a node changes nothing of what ran.
  const main = { kind: "event", id: "main" } as const;
  editor.value.execute({ type: "move_nodes", graph: main, positions: { n1: { x: 40, y: 0 } } });
  expect(statusesOf(run.state.value, "main").size).toBe(1);

  editor.value.execute({
    type: "update_node",
    graph: main,
    node: "n1",
    changes: { title: "Begin" },
  });
  expect(statusesOf(run.state.value, "main").size).toBe(0);
  expect(run.state.value?.spans).toHaveLength(1);

  editor.value = new TestcaseEditor(TestcaseModel.blank());
  await nextTick();
  expect(run.state.value).toBeUndefined();
  run.dispose();
  expect(runtime.listeners()).toBe(0);
});

const pausedAt = (reason: string, node = "n2"): JsonObject => ({
  reason,
  graph: "main",
  node,
  call_stack: [],
});

test("a debug run sends debug with the options of a run, and whether it waits before its first node", async () => {
  const { runtime, editor } = setUp();
  const run = useTestcaseRun(editor);
  run.useSession(runtime.session);
  await run.start("login", {
    ...request,
    secrets: { password: { value: SECRET } },
    files: { document: "file-id" },
    debug: { stopOnEntry: true },
  });
  expect(runtime.started).toEqual([
    {
      method: "debug",
      params: {
        options: {
          trigger: "editor",
          testcase_name: "login",
          arguments: request.arguments,
          headed: false,
        },
        stop_on_entry: true,
      },
      secrets: { password: { value: SECRET } },
    },
  ]);
  // The window keeps what it sent, but never the value of a secret.
  expect(run.parameters.value).toEqual({
    arguments: request.arguments,
    secrets: ["password"],
    files: ["document"],
  });
  expect(JSON.stringify(run.parameters.value)).not.toContain(SECRET);
});

test("Pause works while the run goes on; a step waits for resumed, and a refused one can be sent again", async () => {
  const { runtime, editor } = setUp();
  const run = useTestcaseRun(editor);
  run.useSession(runtime.session);
  await run.start("login", request);
  // Nothing waits yet: a step is not sent.
  await run.goOn("step_over");
  await run.pause();
  expect(runtime.requests).toEqual(["pause"]);

  runtime.emit("paused", pausedAt("pause"));
  expect(statusesOf(run.state.value, "main").get("n2")).toBe("next");
  // Pause is for a run that goes on.
  await run.pause();
  await run.goOn("step_over");
  expect(runtime.requests).toEqual(["pause", "step_over"]);
  expect(run.state.value?.resuming).toBe(true);
  // One command at a time, until the run went on.
  await run.goOn("resume");
  expect(runtime.requests).toEqual(["pause", "step_over"]);

  runtime.emit("resumed", {});
  runtime.emit("paused", pausedAt("step", "n3"));
  runtime.refuseRequest = new HostError("wrong_state", "The run does not wait now.");
  await run.goOn("step_into");
  expect(run.state.value?.resuming).toBe(false);
  runtime.refuseRequest = undefined;
  await run.goOn("resume");
  expect(runtime.requests).toEqual(["pause", "step_over", "step_into", "resume"]);
});

test("a run that waits in the IDE takes only Stop", async () => {
  const { runtime, editor } = setUp();
  const run = useTestcaseRun(editor);
  run.useSession(runtime.session);
  await run.start("login", { ...request, debug: { stopOnEntry: false } });
  runtime.emit("paused", pausedAt("code_breakpoint"));
  expect(statusesOf(run.state.value, "main").get("n2")).toBe("ide");
  await run.goOn("resume");
  await run.pause();
  await run.stop();
  expect(runtime.requests).toEqual(["stop"]);
});
