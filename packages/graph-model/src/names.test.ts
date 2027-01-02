// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { TestcaseModel } from "./model.js";
import { callableFunctions, nodeName } from "./names.js";
import type { Node } from "./generated/spec-types.js";
import { blankLayout, blankTestcase } from "./generated/spec-data.js";

const graph = TestcaseModel.load(
  {
    ...blankTestcase,
    functions: {
      fn1: {
        name: "Log in",
        inputs: [],
        outputs: [],
        nodes: [{ id: "n1", type: "flow.function_entry" }],
        edges: [],
      },
    },
  },
  blankLayout,
).graphs[0];

test.each<[string, Node]>([
  ["Open the shop", { id: "n7", type: "web.click", title: "Open the shop" }],
  // An empty title is no title.
  ["Click 7", { id: "n7", type: "web.click", title: "" }],
  ["Click 7", { id: "n7", type: "web.click" }],
  ["Click submit", { id: "submit", type: "web.click" }],
  // Only `n` and digits is a number of the editor.
  ["Click n7b", { id: "n7b", type: "web.click" }],
  ["Log in 4", { id: "n4", type: "flow.call_function", config: { function: "fn1" } }],
  ["Call function 4", { id: "n4", type: "flow.call_function", config: { function: "gone" } }],
  ["web.teleport 9", { id: "n9", type: "web.teleport" }],
  ["Start", { id: "n1", type: "flow.start" }],
  ["Function entry", { id: "n1", type: "flow.function_entry" }],
  ["Comment", { id: "n2", type: "flow.comment" }],
  ["Reroute", { id: "n3", type: "flow.reroute" }],
  ["Reroute (execution)", { id: "n5", type: "flow.reroute_exec" }],
])("the name of a node is %s", (name, node) => {
  expect(graph === undefined ? undefined : nodeName(graph, node)).toBe(name);
});

test("a graph is offered the functions it can call without a function calling itself", () => {
  const empty = { inputs: [], outputs: [], edges: [] };
  const call = (id: string): Node => ({
    id: "n1",
    type: "flow.call_function",
    config: { function: id },
  });
  const model = TestcaseModel.load(
    {
      ...blankTestcase,
      functions: {
        outer: { ...empty, name: "Outer", nodes: [call("middle")] },
        middle: { ...empty, name: "Middle", nodes: [call("inner")] },
        inner: { ...empty, name: "Inner", nodes: [] },
        other: { ...empty, name: "Other", nodes: [call("gone")] },
      },
    },
    blankLayout,
  );
  const offered = (ref: Parameters<typeof model.graph>[0]): string[] => {
    const view = model.graph(ref);
    return view === undefined ? [] : callableFunctions(view).map(({ name }) => name);
  };
  expect(offered({ kind: "event", id: "main" })).toEqual(["Outer", "Middle", "Inner", "Other"]);
  expect(offered({ kind: "function", id: "outer" })).toEqual(["Middle", "Inner", "Other"]);
  // Outer and Middle lead to Inner, so Inner may call neither of them.
  expect(offered({ kind: "function", id: "inner" })).toEqual(["Other"]);
});
