// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The commands for variables and parameters, and what a new name or a removal does to the nodes
// that use them.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  TestcaseEditor,
  TestcaseModel,
  type Command,
  type GraphRef,
  type Parameter,
} from "./index.js";

const fixtures = join(
  import.meta.dirname,
  ...["..", "..", "..", "alyvix-alpha", "alyvix", "spec", "fixtures", "testcases"],
);
const fixture = (file: string): unknown =>
  JSON.parse(readFileSync(join(fixtures, "portal_login", file), "utf8"));

const main: GraphRef = { kind: "event", id: "main" };
const fn1: GraphRef = { kind: "function", id: "fn1" };

/**
 * The fixture portal_login (parameters base_url and password, variable order_total; Go to (n2)
 * has the template `${base_url}/login`, Fill (n3) the parameter password), with Get variable
 * (get), Set variable (set) and Log (log) reading order_total in main, and the function fn1.
 */
function editor(): TestcaseEditor {
  const result = new TestcaseEditor(
    TestcaseModel.load(fixture("testcase.json"), fixture("layout.json")),
  );
  const add = (id: string, type: string, extra: object): Command => ({
    type: "add_node",
    graph: main,
    node: { id, type, ...extra },
    position: { x: 0, y: 0 },
  });
  const outcome = result.execute(
    add("get", "data.get_variable", { config: { variable: "order_total" } }),
    add("set", "data.set_variable", { config: { variable: "order_total" } }),
    add("log", "util.log", { inputs: { message: { expr: "Total ${order_total}" } } }),
    { type: "add_function", function: { name: "Pay" } },
  );
  expect(outcome).toMatchObject({ ok: true });
  return result;
}

function refused(target: TestcaseEditor, ...commands: Command[]): string {
  const before = target.model;
  const result = target.execute(...commands);
  expect(target.model, "a refused command changed the model").toBe(before);
  if (result.ok) throw new Error("the command was accepted");
  return result.reason;
}

const node = (target: TestcaseEditor, id: string, graph: GraphRef = main) =>
  target.model.graph(graph)?.node(id);

/** The documents of the editor are valid as a whole. */
const valid = (target: TestcaseEditor) =>
  TestcaseModel.load(target.model.testcase, target.model.layout);

test("variables of the test case and of a function, and parameters, are added", () => {
  const target = editor();
  expect(
    target.execute(
      { type: "add_variable", variable: { name: "count", type: "integer", default: 0 } },
      { type: "add_variable", function: "fn1", variable: { name: "tries", type: "list<string>" } },
      { type: "add_parameter", parameter: { name: "user", type: "string", description: "Login" } },
    ),
  ).toEqual({ ok: true, created: [] });
  expect(target.model.testcase.variables).toEqual([
    { name: "order_total", type: "float", default: 0 },
    { name: "count", type: "integer", default: 0 },
  ]);
  expect(target.model.function("fn1")?.variables).toEqual([
    { name: "tries", type: "list<string>" },
  ]);
  expect(target.model.testcase.parameters.at(-1)).toEqual({
    name: "user",
    type: "string",
    description: "Login",
  });
  // A variable of a function may have the name of one of the test case: it hides it there.
  expect(
    target.execute({
      type: "add_variable",
      function: "fn1",
      variable: { name: "count", type: "string" },
    }).ok,
  ).toBe(true);
  valid(target);
  expect(target.undo()).toBe(true);
  expect(target.undo()).toBe(true);
  expect(target.model.testcase.variables).toHaveLength(1);
});

test("a variable or a parameter with a taken name, a bad name, type or default is refused", () => {
  const target = editor();
  const variable = (value: object, scope?: string): Command => ({
    type: "add_variable",
    ...(scope === undefined ? {} : { function: scope }),
    variable: { name: "x", type: "string", ...value },
  });
  expect(refused(target, variable({ name: "order_total" }))).toBe("id_in_use");
  expect(refused(target, variable({ name: "not a name" }))).toBe("invalid_document");
  expect(refused(target, variable({ type: "text" }))).toBe("invalid_document");
  expect(refused(target, variable({ default: 3 }))).toBe("invalid_document");
  expect(refused(target, variable({ type: "list<integer>", default: [1, "2"] }))).toBe(
    "invalid_document",
  );
  expect(refused(target, variable({ type: "secret", default: "hidden" }))).toBe("invalid_document");
  expect(refused(target, variable({}, "fn9"))).toBe("unknown_function");
  const parameter = (value: Partial<Parameter>): Command => ({
    type: "add_parameter",
    parameter: { name: "y", type: "string", ...value },
  });
  expect(refused(target, parameter({ name: "base_url" }))).toBe("id_in_use");
  expect(refused(target, parameter({ type: "secret", default: "hidden" }))).toBe(
    "invalid_document",
  );
  const changes: object = { type: "list<string>" };
  expect(refused(target, { type: "update_parameter", parameter: "base_url", changes })).toBe(
    "invalid_document",
  );
  const result = target.execute(parameter({ type: "integer", default: 1.5 }));
  expect(result).toEqual({
    ok: false,
    reason: "invalid_document",
    message: "The default value is not a value of the type integer.",
  });
});

test("a new name of a variable follows into every node that uses it, in one step", () => {
  const target = editor();
  target.execute({
    type: "set_input",
    graph: main,
    node: "n2",
    input: "url",
    source: { var: "order_total" },
  });
  expect(
    target.execute({
      type: "update_variable",
      variable: "order_total",
      changes: { name: "sum", description: "The sum of the order" },
    }).ok,
  ).toBe(true);
  expect(target.model.testcase.variables).toEqual([
    { name: "sum", type: "float", default: 0, description: "The sum of the order" },
  ]);
  expect(node(target, "get")?.config).toEqual({ variable: "sum" });
  expect(node(target, "set")?.config).toEqual({ variable: "sum" });
  expect(node(target, "log")?.inputs).toEqual({ message: { expr: "Total ${sum}" } });
  expect(node(target, "n2")?.inputs?.["url"]).toEqual({ var: "sum" });
  // The pins still have the type of the variable.
  expect(
    target.model.graph(main)?.pin({ node: "get", pin: "value", side: "output" }),
  ).toMatchObject({ type: "float" });
  // A node that does not use the variable stays the same object.
  const before = editor();
  expect(node(target, "n3")).toEqual(node(before, "n3"));
  valid(target);

  expect(target.undo()).toBe(true);
  expect(node(target, "get")?.config).toEqual({ variable: "order_total" });
  expect(node(target, "log")?.inputs).toEqual({ message: { expr: "Total ${order_total}" } });
});

test("a new name of a parameter follows into nodes, templates and the settings", () => {
  const model = editor().model;
  const { testcase } = model;
  const target = new TestcaseEditor(
    model.changed(
      {
        ...testcase,
        settings: {
          ...testcase.settings,
          browser: {
            ...testcase.settings.browser,
            http_credentials: { username: "admin", password_parameter: "password" },
          },
        },
      },
      model.layout,
    ),
  );
  target.execute({
    type: "add_node",
    graph: main,
    node: { id: "read", type: "data.get_parameter", config: { parameter: "base_url" } },
    position: { x: 0, y: 0 },
  });
  expect(
    target.execute(
      { type: "update_parameter", parameter: "base_url", changes: { name: "site" } },
      { type: "update_parameter", parameter: "password", changes: { name: "secret_word" } },
    ).ok,
  ).toBe(true);
  expect(node(target, "n2")?.inputs?.["url"]).toEqual({ expr: "${site}/login" });
  expect(node(target, "n3")?.inputs?.["value"]).toEqual({ param: "secret_word" });
  expect(node(target, "read")?.config).toEqual({ parameter: "site" });
  expect(target.model.testcase.settings.browser.http_credentials?.password_parameter).toBe(
    "secret_word",
  );
  valid(target);

  // Used by the settings only: still used.
  target.execute({ type: "remove_nodes", graph: main, nodes: ["n3"] });
  expect(refused(target, { type: "remove_parameter", parameter: "secret_word" })).toBe(
    "parameter_in_use",
  );
});

test("a name that a node uses for something else is refused, also when it is hidden", () => {
  const target = editor();
  // A template of n2 reads the parameter base_url: a variable with that name would hide it.
  expect(
    refused(target, { type: "add_variable", variable: { name: "base_url", type: "string" } }),
  ).toBe("name_conflict");
  expect(
    refused(target, {
      type: "update_variable",
      variable: "order_total",
      changes: { name: "base_url" },
    }),
  ).toBe("name_conflict");
  // A node of the function reads order_total of the test case.
  target.execute({
    type: "add_node",
    graph: fn1,
    node: { id: "read", type: "data.get_variable", config: { variable: "order_total" } },
    position: { x: 0, y: 0 },
  });
  expect(
    refused(target, {
      type: "add_variable",
      function: "fn1",
      variable: { name: "order_total", type: "string" },
    }),
  ).toBe("name_conflict");
  // A variable of the function named total: order_total renamed to total would be hidden there.
  target.execute({
    type: "add_variable",
    function: "fn1",
    variable: { name: "total", type: "integer" },
  });
  const result = target.execute({
    type: "update_variable",
    variable: "order_total",
    changes: { name: "total" },
  });
  expect(result).toEqual({
    ok: false,
    reason: "name_conflict",
    message:
      "After this change, the node “Get variable read” of Pay would read another variable or parameter named total.",
  });
});

test("a variable or a parameter that is used cannot be removed; an unused one can", () => {
  const target = editor();
  const result = target.execute({ type: "remove_variable", variable: "order_total" });
  expect(result).toEqual({
    ok: false,
    reason: "variable_in_use",
    message:
      "The variable order_total is still used by the node “Get variable get” of Main. Remove that use first.",
  });
  expect(refused(target, { type: "remove_parameter", parameter: "password" })).toBe(
    "parameter_in_use",
  );
  expect(refused(target, { type: "remove_parameter", parameter: "base_url" })).toBe(
    "parameter_in_use",
  );
  expect(refused(target, { type: "remove_variable", variable: "nothing" })).toBe(
    "unknown_variable",
  );
  expect(refused(target, { type: "remove_parameter", parameter: "nothing" })).toBe(
    "unknown_parameter",
  );
  expect(
    refused(target, { type: "update_variable", function: "fn1", variable: "x", changes: {} }),
  ).toBe("unknown_variable");

  expect(
    target.execute(
      { type: "remove_nodes", graph: main, nodes: ["get", "set", "log"] },
      { type: "remove_variable", variable: "order_total" },
    ).ok,
  ).toBe(true);
  expect(target.model.testcase.variables).toEqual([]);
  valid(target);
});

test("a variable of a function is used only in its function", () => {
  const target = editor();
  target.execute(
    { type: "add_variable", function: "fn1", variable: { name: "order_total", type: "string" } },
    {
      type: "add_node",
      graph: fn1,
      node: { id: "read", type: "data.get_variable", config: { variable: "order_total" } },
      position: { x: 0, y: 0 },
    },
  );
  // The variable of the function is the one its node reads; the one of main is still used.
  expect(
    refused(target, { type: "remove_variable", function: "fn1", variable: "order_total" }),
  ).toBe("variable_in_use");
  expect(
    target.execute({
      type: "update_variable",
      function: "fn1",
      variable: "order_total",
      changes: { name: "note" },
    }).ok,
  ).toBe(true);
  expect(node(target, "read", fn1)?.config).toEqual({ variable: "note" });
  expect(node(target, "get")?.config).toEqual({ variable: "order_total" });
  expect(
    target.model.graph(fn1)?.pin({ node: "read", pin: "value", side: "output" }),
  ).toMatchObject({ type: "string" });
  target.execute(
    { type: "remove_nodes", graph: fn1, nodes: ["read"] },
    { type: "remove_variable", function: "fn1", variable: "note" },
  );
  expect(target.model.function("fn1")?.variables).toEqual([]);
  valid(target);
});

test("the type and the default of a variable or a parameter change together", () => {
  const target = editor();
  const update = (changes: object): Command => ({
    type: "update_variable",
    variable: "order_total",
    changes,
  });
  // The default 0 is not a text.
  expect(refused(target, update({ type: "string" }))).toBe("invalid_document");
  expect(target.execute(update({ type: "string", default: "none" })).ok).toBe(true);
  expect(target.model.testcase.variables[0]).toEqual({
    name: "order_total",
    type: "string",
    default: "none",
  });
  expect(target.execute(update({ default: null, description: null })).ok).toBe(true);
  expect(target.model.testcase.variables[0]).toEqual({ name: "order_total", type: "string" });

  const parameter = (changes: object): Command => ({
    type: "update_parameter",
    parameter: "base_url",
    changes,
  });
  // A secret has no default.
  expect(refused(target, parameter({ type: "secret" }))).toBe("invalid_document");
  expect(target.execute(parameter({ type: "secret", default: null })).ok).toBe(true);
  expect(target.model.testcase.parameters[0]).toEqual({ name: "base_url", type: "secret" });
  expect(refused(target, parameter({ default: "x" }))).toBe("invalid_document");
  valid(target);
});
