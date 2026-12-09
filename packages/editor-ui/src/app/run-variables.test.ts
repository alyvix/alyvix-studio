// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import { nextTick, shallowRef } from "vue";
import { expect, test } from "vitest";
import { HostError, type JsonObject, type RuntimeSession } from "../host/index.js";
import { newRun, runEvent, runStarted, type RunState } from "./run-record.js";
import { useRunVariables, variablesOf } from "./run-variables.js";

/** Lets the answers of the fake runtime come in. */
const flushPromises = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const fixtures = join(import.meta.dirname, "..", "..", "..", "..", "alyvix-alpha", "alyvix");
const fixture = (file: string): unknown =>
  JSON.parse(
    readFileSync(join(fixtures, "spec", "fixtures", "testcases", "portal_login", file), "utf8"),
  );

test("the variables of an answer are checked; an answer of another shape gives none", () => {
  expect(
    variablesOf([
      { name: "order_total", type: "float", value: 0 },
      { name: "count", type: "integer", value: 2, function: "f_login" },
      { name: "token", type: "secret", value: "***" },
    ]),
  ).toEqual([
    { name: "order_total", type: "float", value: 0, function: undefined },
    { name: "count", type: "integer", value: 2, function: "f_login" },
    { name: "token", type: "secret", value: "***", function: undefined },
  ]);
  expect(variablesOf({ name: "x" })).toBeUndefined();
  expect(variablesOf([{ name: "x", type: "integer" }])).toBeUndefined();
  expect(variablesOf([{ name: 1, type: "integer", value: 1 }])).toBeUndefined();
  expect(variablesOf([{ name: "x", type: "integer", value: 1, function: 3 }])).toBeUndefined();
});

/** A runtime that answers the questions about values as the run of portal_login would. */
function fakeSession() {
  const asked: [string, JsonObject][] = [];
  let total = 0;
  const session = {
    request: (method: string, params: JsonObject) => {
      asked.push([method, params]);
      switch (method) {
        case "get_variables":
          return Promise.resolve({
            variables: [{ name: "order_total", type: "float", value: total }],
          });
        case "set_variable":
          if (typeof params["value"] !== "number") {
            return Promise.reject(
              new HostError("protocol_error", "The variable order_total takes a float."),
            );
          }
          total = params["value"];
          return Promise.resolve({});
        case "evaluate_pin":
          return params["pin"] === "url"
            ? Promise.resolve({ type: "string", value: "http://127.0.0.1/login" })
            : Promise.reject(new HostError("not_found", "The output has no value yet."));
        default:
          return Promise.resolve({});
      }
    },
  } as unknown as RuntimeSession;
  return { session, asked };
}

const pausedAt = (reason: string, node: string): JsonObject => ({
  reason,
  graph: "main",
  node,
  call_stack: [],
});

test("a run that waits shows its variables and the pins of its node; a value is changed", async () => {
  const editor = shallowRef(
    new TestcaseEditor(TestcaseModel.load(fixture("testcase.json"), fixture("layout.json"))),
  );
  const run = shallowRef<RunState | undefined>(runStarted(newRun(), "r1"));
  const values = useRunVariables(editor, run);
  const { session, asked } = fakeSession();
  values.useSession(session);
  await flushPromises();
  // Nothing waits: nothing is asked.
  expect(asked).toEqual([]);

  run.value = runEvent(run.value ?? newRun(), {
    method: "paused",
    params: pausedAt("breakpoint", "n2"),
  });
  await nextTick();
  await flushPromises();
  expect(values.variables.value).toEqual([
    { name: "order_total", type: "float", value: 0, function: undefined },
  ]);
  // Go to has the input url, and the output final_url that it gives when it ran.
  expect(values.pins.value).toEqual(
    expect.arrayContaining([
      { pin: "url", direction: "input", type: "string", value: "http://127.0.0.1/login" },
      expect.objectContaining({ direction: "output", missing: "The output has no value yet." }),
    ]),
  );

  await values.change(values.variables.value[0] ?? { name: "", type: "", value: null }, 12.5);
  expect(asked).toContainEqual(["set_variable", { name: "order_total", value: 12.5 }]);
  expect(values.variables.value[0]?.value).toBe(12.5);
  expect(values.notice.value).toBe("");

  // A value of another type: the sentence of the runtime.
  await values.change(values.variables.value[0] ?? { name: "", type: "", value: null }, "a lot");
  expect(values.notice.value).toBe("The variable order_total takes a float.");

  // The run goes on: the values go away; a wait in the IDE asks nothing.
  run.value = runEvent(run.value, { method: "resumed", params: {} });
  await nextTick();
  expect(values.variables.value).toEqual([]);
  expect(values.notice.value).toBe("");
  const before = asked.length;
  run.value = runEvent(run.value, { method: "paused", params: pausedAt("code_breakpoint", "n3") });
  await nextTick();
  await flushPromises();
  expect(asked).toHaveLength(before);
  values.dispose();
});

test("a variable of a function is changed with its function", async () => {
  const editor = shallowRef(new TestcaseEditor(TestcaseModel.blank()));
  const run = shallowRef<RunState | undefined>(
    runEvent(runStarted(newRun(), "r1"), { method: "paused", params: pausedAt("step", "n1") }),
  );
  const values = useRunVariables(editor, run);
  const { session, asked } = fakeSession();
  values.useSession(session);
  await values.change({ name: "count", type: "integer", value: 1, function: "f_login" }, 2);
  expect(asked).toContainEqual(["set_variable", { name: "count", value: 2, function: "f_login" }]);
  values.dispose();
});
