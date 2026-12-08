// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel, type GraphRef } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import portalLayout from "../../../../alyvix-alpha/alyvix/spec/fixtures/testcases/portal_login/layout.json" with { type: "json" };
import portalTestcase from "../../../../alyvix-alpha/alyvix/spec/fixtures/testcases/portal_login/testcase.json" with { type: "json" };
import { dropCommands } from "../canvas/adapter.js";
import {
  codeFilesNaming,
  droppedNode,
  dropOf,
  freeName,
  isName,
  itemKey,
  outlineSections,
  typeChanges,
  variableTypes,
} from "./outline.js";

const main: GraphRef = { kind: "event", id: "main" };

/** The fixture portal_login with the function fn1, which has the variable tries. */
function editor(): TestcaseEditor {
  const result = new TestcaseEditor(TestcaseModel.load(portalTestcase, portalLayout));
  result.execute(
    { type: "add_function", function: { name: "Pay" } },
    { type: "add_variable", function: "fn1", variable: { name: "tries", type: "integer" } },
  );
  return result;
}

test("the outline lists graphs, functions, variables and parameters", () => {
  const model = editor().model;
  const keys = (graph: GraphRef) =>
    outlineSections(model, graph).map((section) => [section.id, section.items.map(itemKey)]);
  expect(keys(main)).toEqual([
    ["graphs", ["graph:main", "graph:fail", "graph:exit"]],
    ["functions", ["function:fn1"]],
    ["variables", ["variable::order_total"]],
    ["parameters", ["parameter:base_url", "parameter:password"]],
  ]);
  // The variables of a function are listed while its graph is shown.
  expect(keys({ kind: "function", id: "fn1" })).toContainEqual([
    "function_variables",
    ["variable:fn1:tries"],
  ]);
  expect(outlineSections(model, main)[3]?.items[1]).toEqual({
    kind: "parameter",
    name: "password",
    type: "secret",
  });
});

test("a variable is read or, with Alt, written; a parameter read; a function called", () => {
  const variable = dropOf({ kind: "variable", name: "order_total", type: "float" });
  const data = JSON.stringify(variable);
  expect(droppedNode(data, false)).toEqual({
    type: "data.get_variable",
    config: { variable: "order_total" },
  });
  expect(droppedNode(data, true)).toEqual({
    type: "data.set_variable",
    config: { variable: "order_total" },
  });
  const parameter = JSON.stringify(dropOf({ kind: "parameter", name: "base_url", type: "string" }));
  // Alt changes nothing where there is no other node.
  expect(droppedNode(parameter, true)).toEqual({
    type: "data.get_parameter",
    config: { parameter: "base_url" },
  });
  expect(dropOf({ kind: "function", id: "fn1", name: "Pay" })).toEqual({
    node: { type: "flow.call_function", config: { function: "fn1" } },
  });
  expect(dropOf({ kind: "graph", id: "main" })).toBeUndefined();

  // Each one is a node the model takes, with the pins of what it names.
  const target = editor();
  const commands = [
    ...dropCommands(target.model, main, droppedNode(data, true) ?? "", { x: 0, y: 0 }),
    ...dropCommands(target.model, main, droppedNode(parameter, false) ?? "", { x: 0, y: 0 }),
  ];
  expect(target.execute(...commands).ok).toBe(true);
  const graph = target.model.graph(main);
  expect(graph?.pin({ node: "n4", pin: "value", side: "input" })).toMatchObject({ type: "float" });
  expect(graph?.pin({ node: "n4", pin: "value", side: "output" })).toMatchObject({ type: "float" });
  expect(graph?.pin({ node: "n5", pin: "value", side: "output" })).toMatchObject({
    type: "string",
  });
});

test("data that is not from the outline adds nothing", () => {
  expect(droppedNode("", false)).toBeUndefined();
  expect(droppedNode("not json", false)).toBeUndefined();
  expect(droppedNode("[1]", false)).toBeUndefined();
  expect(droppedNode('{"node": {"config": {}}}', false)).toBeUndefined();
  expect(droppedNode('{"node": {"type": "web.click", "config": 3}}', false)).toBeUndefined();
  expect(droppedNode('{"node": {"type": "web.click"}}', false)).toEqual({ type: "web.click" });
});

test("another type keeps the default only when it is a value of that type", () => {
  expect(typeChanges("integer", 0)).toEqual({ type: "integer" });
  expect(typeChanges("string", 0)).toEqual({ type: "string", default: null });
  expect(typeChanges("secret", "x")).toEqual({ type: "secret", default: null });
  expect(typeChanges("boolean", undefined)).toEqual({ type: "boolean" });
});

test("the code files that name a variable are found by the whole word", () => {
  const code = {
    "code/n7.py": "total = ctx.variables['order_total']",
    "code/lib/prices.py": "def order_total_with_tax(): ...",
    "code/n9.py": "print(tries)  # tries, not retries",
  };
  expect(codeFilesNaming(code, "order_total")).toEqual(["code/n7.py"]);
  expect(codeFilesNaming(code, "tries")).toEqual(["code/n9.py"]);
  expect(codeFilesNaming(code, "user")).toEqual([]);
  // Not a name: nothing is searched with it.
  expect(codeFilesNaming(code, ".*")).toEqual([]);
});

test("names, free names and the types a variable can have", () => {
  expect(isName("order_total")).toBe(true);
  expect(isName("_x1")).toBe(true);
  expect(isName("1x")).toBe(false);
  expect(isName("a b")).toBe(false);
  expect(isName("a".repeat(65))).toBe(false);
  expect(freeName("variable", [])).toBe("variable1");
  expect(freeName("variable", ["variable2", "x"])).toBe("variable3");
  expect(freeName("variable", ["variable3", "x"])).toBe("variable4");
  expect(variableTypes).toHaveLength(39);
  expect(variableTypes).toContain("map<string,any>");
});
