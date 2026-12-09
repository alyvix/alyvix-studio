// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import { shallowRef } from "vue";
import { expect, test } from "vitest";
import {
  HostError,
  type JsonObject,
  type RuntimeSession,
  type SessionEvent,
} from "../host/index.js";
import { useTestcaseInspector } from "./testcase-inspector.js";
import { useTestcaseRecorder } from "./testcase-record.js";

interface Fake {
  readonly session: RuntimeSession;
  readonly requests: { method: string; params: JsonObject }[];
  emit(method: string, params: JsonObject): void;
  /** The answer of the next requests, or the error they fail with. */
  answer: JsonObject | Error;
}

function fake(): Fake {
  const listeners = new Set<(event: SessionEvent) => void>();
  const state: Fake = {
    requests: [],
    answer: {},
    emit: (method, params) => {
      for (const listener of listeners) listener({ method, params });
    },
    session: {
      request: (method: string, params: JsonObject) => {
        state.requests.push({ method, params });
        return state.answer instanceof Error
          ? Promise.reject(state.answer)
          : Promise.resolve(state.answer);
      },
      onEvent: (listener: (event: SessionEvent) => void) => {
        listeners.add(listener);
        return { dispose: () => listeners.delete(listener) };
      },
    } as unknown as RuntimeSession,
  };
  return state;
}

const BROWSER = { engine: "chromium", viewport: { width: 1280, height: 800 } };

function setUp() {
  const runtime = fake();
  const inspector = useTestcaseInspector(
    (key) => key,
    () => BROWSER,
  );
  inspector.useSession(runtime.session);
  return { runtime, inspector };
}

const candidate = {
  locator: { strategy: "role", role: "button", name: "Sign in" },
  count: 1,
  unique: true,
  score: 0.95,
  reason: "Role and name",
};

test("Inspect at URL opens a browser that records nothing into the test case", async () => {
  const { runtime, inspector } = setUp();
  const editor = shallowRef(new TestcaseEditor(TestcaseModel.blank()));
  const recorder = useTestcaseRecorder(editor, (key) => key);
  recorder.useSession(runtime.session);
  const before = editor.value.model;

  await inspector.open("http://127.0.0.1/login");
  expect(runtime.requests).toEqual([
    {
      method: "record.start",
      params: {
        url: "http://127.0.0.1/login",
        wait_for_user: true,
        screenshots: false,
        browser: BROWSER,
      },
    },
  ]);
  expect(inspector.browser.value).toBe(true);
  // The user pressed "Start recording" in the page: the actions are not nodes of the test case.
  runtime.emit("record.action", {
    node: { id: "rec_1", type: "web.goto", inputs: { url: { value: "http://127.0.0.1/" } } },
  });
  expect(editor.value.model).toBe(before);

  await inspector.close();
  expect(runtime.requests.at(-1)).toEqual({ method: "record.stop", params: {} });
  runtime.emit("record.finished", { reason: "stopped" });
  expect(inspector.browser.value).toBe(false);
  expect(recorder.notice.value).toBe("");
  expect(editor.value.model).toBe(before);
});

test("a browser that cannot start is closed again, with the sentence of the runtime", async () => {
  const { runtime, inspector } = setUp();
  runtime.answer = new HostError("wrong_state", "The command is not allowed now.");
  await inspector.open("");
  expect(runtime.requests[0]?.params).toMatchObject({ wait_for_user: true, screenshots: false });
  expect(inspector.browser.value).toBe(false);
  expect(inspector.message.value).toBe("inspector.wrong_state");

  runtime.answer = {};
  await inspector.open("");
  runtime.emit("record.finished", { reason: "failed", error_message: "No browser." });
  expect(inspector.browser.value).toBe(false);
  expect(inspector.message.value).toBe("No browser.");
});

test("picking fills the panel with each pick, until it stops or the page goes away", async () => {
  const { runtime, inspector } = setUp();
  await inspector.setPicking(true);
  expect(runtime.requests).toEqual([{ method: "inspect.start", params: {} }]);
  expect(inspector.picking.value).toBe(true);

  runtime.emit("inspect.candidates", {
    candidates: [candidate],
    properties: { tag: "button", classes: [] },
  });
  expect(inspector.inspected.value?.candidates).toEqual([candidate]);
  // An event of another shape is left out.
  runtime.emit("inspect.candidates", { candidates: [{ ...candidate, count: "one" }] });
  expect(inspector.inspected.value?.candidates).toEqual([candidate]);

  await inspector.setPicking(false);
  expect(runtime.requests.at(-1)).toEqual({ method: "inspect.stop", params: {} });
  expect(inspector.picking.value).toBe(false);

  await inspector.setPicking(true);
  runtime.emit("run.finished", { run_id: "r1", exit: "ok", state: 0, duration_us: 1 });
  expect(inspector.picking.value).toBe(false);
});

test("a row of the outline gives its candidates, and a locator its count", async () => {
  const { runtime, inspector } = setUp();
  runtime.answer = {
    rows: [{ depth: 0, role: "button", name: "Sign in", ref: "e4" }],
    truncated: true,
  };
  await inspector.readOutline();
  expect(inspector.outline.value?.truncated).toBe(true);

  runtime.answer = { candidates: [candidate] };
  const found = await inspector.pickRow("e4");
  expect(runtime.requests.at(-1)).toEqual({ method: "inspect.pick", params: { ref: "e4" } });
  expect(found?.candidates[0]).toEqual(candidate);
  expect(inspector.inspected.value).toBe(found);

  runtime.answer = { count: 3, rects: [] };
  expect(await inspector.test(candidate.locator)).toBe(3);
  expect(runtime.requests.at(-1)).toEqual({
    method: "inspect.test_locator",
    params: { locator: candidate.locator },
  });

  runtime.answer = { count: "many" };
  expect(await inspector.test(candidate.locator)).toBeUndefined();
  expect(inspector.message.value).toBe("inspector.unreadable");
});

test("wrong_state, browser_not_ready and locator_invalid are short messages, not failures", async () => {
  const { runtime, inspector } = setUp();
  for (const code of ["wrong_state", "browser_not_ready", "locator_invalid"]) {
    runtime.answer = new HostError(code, "Sentence of the runtime.");
    expect(await inspector.test(candidate.locator)).toBeUndefined();
    expect(inspector.message.value).toBe(`inspector.${code}`);
  }
  runtime.answer = new HostError("internal_error", "Something went wrong.");
  await inspector.readOutline();
  expect(inspector.message.value).toBe("Something went wrong.");
  // The next command that works clears the message.
  runtime.answer = { count: 0, rects: [] };
  await inspector.test(candidate.locator);
  expect(inspector.message.value).toBe("");
});
