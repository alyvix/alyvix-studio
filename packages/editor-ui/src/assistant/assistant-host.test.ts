// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseModel } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { HostError, type JsonObject, type RuntimeSession } from "../host/index.js";
import { editorAssistantHost, type EditorWindow } from "./assistant-host.js";

/** A window with a runtime that answers as the test says, and notes what it was asked. */
function windowWith(
  answer: (method: string, params: JsonObject) => JsonObject,
  changes: Partial<EditorWindow> = {},
): { window: EditorWindow; asked: string[] } {
  const asked: string[] = [];
  const session = {
    request: (method: string, params: JsonObject) => {
      asked.push(method);
      try {
        return Promise.resolve(answer(method, params));
      } catch (error) {
        return Promise.reject(error);
      }
    },
  } as unknown as RuntimeSession;
  const window: EditorWindow = {
    model: () => TestcaseModel.blank(),
    code: () => ({}),
    writeCode: () => undefined,
    review: () => Promise.resolve(true),
    session: () => session,
    requirements: () => "",
    run: () => undefined,
    recording: () => false,
    pageOpen: () => false,
    askToRun: () => Promise.resolve(true),
    record: () => Promise.resolve(undefined),
    ...changes,
  };
  return { window, asked };
}

test("without a runtime every session tool says how to get one", async () => {
  const host = editorAssistantHost(windowWith(() => ({}), { session: () => undefined }).window);
  for (const name of ["run", "start_recording"] as const) {
    expect(await host.session(name, {})).toMatchObject({ ok: false, reason: "no_runtime" });
  }
  expect(await host.validate(TestcaseModel.blank(), {})).toMatchObject({ reason: "no_runtime" });
});

test("the page is read only while a browser is open, and a refusal of the runtime is a sentence", async () => {
  let open = false;
  const { window, asked } = windowWith(
    (method) => {
      if (method === "inspect.test_locator") {
        throw new HostError("invalid_locator", "The locator found no element.");
      }
      return { outline: "a page" };
    },
    { pageOpen: () => open },
  );
  const host = editorAssistantHost(window);
  expect(await host.session("inspect_page", {})).toMatchObject({ reason: "no_browser" });
  open = true;
  expect(await host.session("inspect_page", {})).toEqual({
    ok: true,
    content: { outline: "a page" },
  });
  expect(await host.session("test_locator", { locator: { role: "button" } })).toEqual({
    ok: false,
    reason: "invalid_locator",
    message: "The locator found no element.",
  });
  expect(asked).toEqual(["inspect.outline", "inspect.test_locator"]);
});

test("a run goes through the form of the run, and needs a saved test case", async () => {
  let saved = false;
  const host = editorAssistantHost(
    windowWith(() => ({}), { askToRun: () => Promise.resolve(saved) }).window,
  );
  expect(await host.session("run", {})).toMatchObject({ reason: "not_saved" });
  saved = true;
  expect(await host.session("run", {})).toMatchObject({ ok: true });
  expect(await host.session("get_run_result", {})).toMatchObject({ reason: "no_run" });
});

test("a recording needs a graph with a start, and says why it did not start", async () => {
  const host = editorAssistantHost(
    windowWith(() => ({}), { record: () => Promise.resolve("") }).window,
  );
  expect(
    await host.session("start_recording", { graph: { kind: "function", id: "none" } }),
  ).toMatchObject({ reason: "unknown_graph" });
  expect(await host.session("start_recording", { after: "nowhere" })).toMatchObject({
    reason: "unknown_node",
  });
  expect(await host.session("start_recording", {})).toMatchObject({
    reason: "not_started",
    message: expect.stringContaining("status bar"),
  });
});

test("validation reports the problems and never changes the pins by itself", async () => {
  const { window, asked } = windowWith(() => ({ problems: [] }));
  const host = editorAssistantHost(window);
  expect(await host.validate(TestcaseModel.blank(), {})).toEqual({
    ok: true,
    content: { problems: [] },
  });
  expect(asked).toEqual(["validate"]);
});
