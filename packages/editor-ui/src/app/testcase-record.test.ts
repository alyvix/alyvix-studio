// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel, type GraphRef } from "@alyvix/graph-model";
import { shallowRef } from "vue";
import { expect, test, vi } from "vitest";
import {
  HostError,
  type JsonObject,
  type RuntimeSession,
  type SessionEvent,
} from "../host/index.js";
import { useTestcaseRecorder, type MeasuredSize, type RecordRequest } from "./testcase-record.js";

const main: GraphRef = { kind: "event", id: "main" };
const request: RecordRequest = { graph: main, groupByPage: false, screenshots: true };

interface Fake {
  readonly session: RuntimeSession;
  readonly requests: { method: string; params: JsonObject }[];
  emit(method: string, params: JsonObject): void;
  /** The error of the next requests. */
  refuse: Error | undefined;
}

function fake(): Fake {
  const listeners = new Set<(event: SessionEvent) => void>();
  const state: Fake = {
    requests: [],
    refuse: undefined,
    emit: (method, params) => {
      for (const listener of listeners) listener({ method, params });
    },
    session: {
      request: (method: string, params: JsonObject) => {
        state.requests.push({ method, params });
        return state.refuse === undefined ? Promise.resolve({}) : Promise.reject(state.refuse);
      },
      onEvent: (listener: (event: SessionEvent) => void) => {
        listeners.add(listener);
        return { dispose: () => listeners.delete(listener) };
      },
    } as unknown as RuntimeSession,
  };
  return state;
}

function setUp(measured?: MeasuredSize) {
  const runtime = fake();
  const editor = shallowRef(new TestcaseEditor(TestcaseModel.blank()));
  const recorder = useTestcaseRecorder(editor, (key) => key, measured);
  recorder.useSession(runtime.session);
  const nodes = (): number => editor.value.model.graph(main)?.nodes.length ?? 0;
  return { runtime, editor, recorder, nodes };
}

const action = (id: string, text: string): JsonObject => ({
  node: {
    id,
    type: "web.click",
    inputs: { locator: { value: { strategy: "text", text } } },
  },
});

test("a new recording adds the nodes as they come, takes changes of the user, and is one undo step", async () => {
  const { runtime, editor, recorder, nodes } = setUp();
  await recorder.start(request, "http://127.0.0.1/login", false);
  expect(runtime.requests).toEqual([
    {
      method: "record.start",
      // The browser of the test case in the editor, which the runtime may not have loaded.
      params: {
        url: "http://127.0.0.1/login",
        screenshots: true,
        browser: editor.value.model.testcase.settings.browser,
      },
    },
  ]);
  expect(recorder.phase.value).toBe("recording");
  expect(recorder.live.value).toBe(true);

  runtime.emit("record.action", action("rec_1", "A"));
  runtime.emit("record.action", action("rec_2", "B"));
  // The user moves a node while recording; more actions follow.
  editor.value.execute({ type: "move_nodes", graph: main, positions: { n2: { x: 40, y: 200 } } });
  runtime.emit("record.action", action("rec_3", "C"));
  runtime.emit("record.action", action("rec_4", "D"));
  expect(nodes()).toBe(5);
  expect(recorder.added.value).toEqual({ graph: main, node: "n5" });

  await recorder.stop();
  expect(runtime.requests.at(-1)?.method).toBe("record.stop");
  expect(recorder.phase.value).toBe("stopping");
  runtime.emit("record.finished", { reason: "stopped" });
  expect(recorder.phase.value).toBeUndefined();
  expect(nodes()).toBe(5);

  expect(editor.value.undo()).toBe(true);
  expect(nodes()).toBe(1);
  expect(editor.value.canUndo).toBe(false);
  // Events after the end are left out.
  runtime.emit("record.action", action("rec_5", "E"));
  expect(nodes()).toBe(1);
});

test("a vision step goes after the last recorded node with its picture, as a step of undo of its own", async () => {
  const { runtime, editor, recorder, nodes } = setUp();
  const picture = {
    path: "C:/session/captured/capture-1.png",
    width: 1280,
    height: 800,
    context: {
      viewport: { width: 1280, height: 800 },
      device_scale_factor: 1,
      browser_engine: "chromium",
      color_scheme: "light",
      locale: "en-US",
      operating_system: "windows",
      font_rendering: "directwrite",
    },
  } as const;
  // Only while the browser records.
  expect(recorder.addVisionStep(picture)).toBeUndefined();

  await recorder.start(request, "", false);
  runtime.emit("record.action", action("rec_1", "A"));
  expect(recorder.addVisionStep(picture)).toEqual({ graph: main, node: "n3" });
  expect(recorder.added.value).toEqual({ graph: main, node: "n3" });
  runtime.emit("record.action", action("rec_2", "B"));

  const model = (): TestcaseModel => editor.value.model;
  const vision = model().graph(main)?.node("n3");
  expect(vision?.type).toBe("vision.object");
  expect(model().screenshots.find(({ id }) => id === vision?.screenshot_id)).toMatchObject(picture);
  const edges = (): string[] =>
    model()
      .graph(main)
      ?.edges.map(({ from, to }) => `${from[0]}>${to[0]}`) ?? [];
  expect(edges()).toEqual(["n1>n2", "n2>n3", "n3>n4"]);

  // The action after it is a step, and the vision step with its picture another one.
  expect(editor.value.undo()).toBe(true);
  expect(nodes()).toBe(3);
  expect(editor.value.undo()).toBe(true);
  expect(nodes()).toBe(2);
  expect(model().screenshots).toEqual([]);
});

test("record at URL waits for the user in the page and puts the nodes after the chosen node", async () => {
  const { runtime, editor, recorder } = setUp();
  editor.value.execute({
    type: "add_node",
    graph: main,
    node: { type: "web.reload" },
    position: { x: 300, y: 0 },
  });
  await recorder.start({ ...request, anchor: "n2" }, "", true);
  expect(runtime.requests[0]?.params).toMatchObject({ wait_for_user: true, screenshots: true });
  runtime.emit("record.action", action("rec_1", "A"));
  const edges = editor.value.model.graph(main)?.edges.map(({ from, to }) => `${from[0]}>${to[0]}`);
  expect(edges).toEqual(["n2>n3"]);
});

test("record from here starts at the pause of the run and stops the run when it ends", async () => {
  const { runtime, recorder, nodes } = setUp();
  recorder.awaitRun({ ...request, anchor: "n1", screenshots: false });
  expect(recorder.phase.value).toBe("waiting");
  expect(recorder.live.value).toBe(false);
  // Actions before the recording starts are not recorded ones.
  runtime.emit("record.action", action("rec_1", "A"));
  expect(nodes()).toBe(1);

  runtime.emit("paused", { reason: "until", graph: "main", node: "n1", call_stack: [] });
  await Promise.resolve();
  expect(runtime.requests).toEqual([{ method: "record.start", params: { screenshots: false } }]);
  expect(recorder.phase.value).toBe("recording");
  runtime.emit("record.action", action("rec_1", "A"));
  expect(nodes()).toBe(2);

  runtime.emit("record.finished", { reason: "left" });
  await Promise.resolve();
  expect(runtime.requests.at(-1)).toEqual({ method: "stop", params: {} });
  expect(recorder.phase.value).toBeUndefined();
  expect(recorder.notice.value).toBe("");
});

test("a run that does not reach the node says so, unless the user stopped it", () => {
  const { runtime, recorder } = setUp();
  recorder.awaitRun({ ...request, anchor: "n1" });
  runtime.emit("run.finished", { run_id: "x", exit: "failed", state: 2, duration_us: 1 });
  expect(recorder.phase.value).toBeUndefined();
  expect(recorder.notice.value).toBe("record.not_reached");

  recorder.awaitRun({ ...request, anchor: "n1" });
  expect(recorder.notice.value).toBe("");
  runtime.emit("run.finished", {
    run_id: "x",
    exit: "failed",
    state: 3,
    duration_us: 1,
    error_code: "stop_requested",
  });
  expect(recorder.phase.value).toBeUndefined();
  expect(recorder.notice.value).toBe("");

  recorder.awaitRun({ ...request, anchor: "n1" });
  recorder.cancel();
  expect(recorder.phase.value).toBeUndefined();
});

test("a refused start, a failed recording and a lost runtime end the recording with the reason", async () => {
  const { runtime, recorder } = setUp();
  runtime.refuse = new HostError("wrong_state", "A run is going on.");
  await recorder.start(request, "", false);
  expect(recorder.phase.value).toBeUndefined();
  expect(recorder.notice.value).toBe("A run is going on.");

  runtime.refuse = undefined;
  await recorder.start(request, "", false);
  runtime.emit("record.finished", {
    reason: "failed",
    error_message: "The browser did not start.",
  });
  expect(recorder.phase.value).toBeUndefined();
  expect(recorder.notice.value).toBe("The browser did not start.");

  // The user stopped the download of the browser: said, but not as a failure.
  runtime.refuse = new HostError("browser_stopped", "Getting the browser ready was stopped.");
  await recorder.start(request, "", false);
  expect(recorder.phase.value).toBeUndefined();
  expect(recorder.notice.value).toBe("");
  expect(recorder.note.value).toBe("browser.stopped.record");
  runtime.refuse = undefined;
  await recorder.start(request, "", false);
  expect(recorder.note.value).toBe("");

  recorder.useSession(undefined);
  expect(recorder.phase.value).toBeUndefined();
  await recorder.start(request, "", false);
  expect(recorder.phase.value).toBeUndefined();
});

test("a node waits for the canvas to measure the node before it, and the order is kept", async () => {
  vi.useFakeTimers();
  try {
    const sizes = new Map<string, { width: number; height: number }>();
    const { runtime, editor, recorder, nodes } = setUp(({ node }) => sizes.get(node) ?? "pending");
    await recorder.start(request, "", false);
    const y = (id: string): number | undefined =>
      editor.value.model.graph(main)?.layout?.nodes[id]?.y;

    // The first node goes after Start, which no recording added: nothing to wait for.
    runtime.emit("record.action", action("rec_1", "A"));
    expect(nodes()).toBe(2);
    // The next two come before the canvas measured the first one.
    runtime.emit("record.action", action("rec_2", "B"));
    runtime.emit("record.action", action("rec_3", "C"));
    runtime.emit("record.finished", { reason: "stopped" });
    expect(nodes()).toBe(2);
    expect(recorder.phase.value).toBe("recording");

    sizes.set("n2", { width: 240, height: 300 });
    await vi.advanceTimersByTimeAsync(20);
    expect(nodes()).toBe(3);
    expect(y("n3")).toBe((y("n2") ?? 0) + 380);

    // A canvas that never measures a node holds the recording back only for a moment.
    await vi.advanceTimersByTimeAsync(500);
    expect(nodes()).toBe(4);
    // The end of the recording waits its turn too: the rest makes room for the last node.
    expect(recorder.phase.value).toBe("recording");
    await vi.advanceTimersByTimeAsync(500);
    expect(recorder.phase.value).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
