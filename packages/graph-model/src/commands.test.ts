// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { TestcaseEditor, TestcaseModel, type Command, type GraphRef } from "./index.js";

const fixtures = join(
  import.meta.dirname,
  ...["..", "..", "..", "alyvix-alpha", "alyvix", "spec", "fixtures", "testcases"],
);
const fixture = (name: string, file: string): unknown =>
  JSON.parse(readFileSync(join(fixtures, name, file), "utf8"));

const main: GraphRef = { kind: "event", id: "main" };
const fail: GraphRef = { kind: "event", id: "fail" };

/** An editor on the fixture portal_login: Start (n1), Go to (n2), Fill (n3); n2 and n3 in g1. */
function portalLogin(): TestcaseEditor {
  return new TestcaseEditor(
    TestcaseModel.load(
      fixture("portal_login", "testcase.json"),
      fixture("portal_login", "layout.json"),
    ),
  );
}

function graphOf(editor: TestcaseEditor, ref: GraphRef = main) {
  const graph = editor.model.graph(ref);
  if (graph === undefined) throw new Error("the graph is missing");
  return graph;
}

function refused(editor: TestcaseEditor, ...commands: Command[]): string {
  const before = editor.model;
  const result = editor.execute(...commands);
  expect(editor.model, "a refused command changed the model").toBe(before);
  if (result.ok) throw new Error("the command was accepted");
  return result.reason;
}

test("a node is added with the first free id, at its place", () => {
  const editor = portalLogin();
  const result = editor.execute({
    type: "add_node",
    graph: main,
    node: { type: "web.click", inputs: { locator: { value: { strategy: "text", text: "OK" } } } },
    position: { x: 40, y: 400 },
  });
  expect(result).toEqual({ ok: true, created: ["n4"] });
  const graph = graphOf(editor);
  expect(graph.node("n4")).toEqual({
    id: "n4",
    type: "web.click",
    inputs: { locator: { value: { strategy: "text", text: "OK" } } },
  });
  expect(graph.layout?.nodes["n4"]).toEqual({ x: 40, y: 400 });
  expect(graph.pins("n4").found).toBe(true);
});

test("a node of an unknown type, or with an id that is taken or not an id, is refused", () => {
  const editor = portalLogin();
  const add = (node: { type: string; id?: string }): Extract<Command, { type: "add_node" }> => ({
    type: "add_node",
    graph: main,
    node,
    position: { x: 0, y: 0 },
  });
  expect(refused(editor, add({ type: "web.fly" }))).toBe("unknown_type");
  expect(refused(editor, add({ type: "web.click", id: "n2" }))).toBe("id_in_use");
  expect(refused(editor, add({ type: "web.click", id: "not an id" }))).toBe("invalid_document");
  expect(
    refused(editor, { ...add({ type: "web.click" }), graph: { kind: "function", id: "x" } }),
  ).toBe("unknown_graph");
});

test("an edge is added only between pins that may be connected", () => {
  const editor = portalLogin();
  editor.execute({
    type: "add_node",
    graph: main,
    node: { type: "web.click", id: "click" },
    position: { x: 0, y: 400 },
  });
  expect(
    editor.execute({ type: "connect", graph: main, from: ["n3", "then"], to: ["click", "in"] }).ok,
  ).toBe(true);
  expect(graphOf(editor).edges.at(-1)).toEqual({
    kind: "exec",
    from: ["n3", "then"],
    to: ["click", "in"],
  });

  // n2.then already has its one edge; an execution output does not go into a data input.
  expect(
    refused(editor, { type: "connect", graph: main, from: ["n2", "then"], to: ["click", "in"] }),
  ).toBe("connection_refused");
  expect(
    refused(editor, { type: "connect", graph: main, from: ["click", "then"], to: ["n2", "url"] }),
  ).toBe("connection_refused");
  expect(
    refused(editor, { type: "connect", graph: main, from: ["ghost", "then"], to: ["n2", "in"] }),
  ).toBe("connection_refused");
});

test("an edge is taken away, and one that does not exist is refused", () => {
  const editor = portalLogin();
  const edge = { graph: main, from: ["n2", "then"], to: ["n3", "in"] } as const;
  expect(editor.execute({ type: "disconnect", ...edge }).ok).toBe(true);
  expect(graphOf(editor).edges).toEqual([{ kind: "exec", from: ["n1", "then"], to: ["n2", "in"] }]);
  expect(refused(editor, { type: "disconnect", ...edge })).toBe("unknown_edge");
});

test("removing nodes takes their edges, their places and their group with them", () => {
  const editor = portalLogin();
  expect(editor.execute({ type: "remove_nodes", graph: main, nodes: ["n3"] }).ok).toBe(true);
  let graph = graphOf(editor);
  expect(graph.nodes.map((node) => node.id)).toEqual(["n1", "n2"]);
  expect(graph.edges).toEqual([{ kind: "exec", from: ["n1", "then"], to: ["n2", "in"] }]);
  expect(graph.group("g1")?.nodes).toEqual(["n2"]);
  expect(Object.keys(graph.layout?.nodes ?? {})).toEqual(["n1", "n2"]);

  // The last node of a group takes the group away, in the layout too.
  expect(editor.execute({ type: "remove_nodes", graph: main, nodes: ["n2"] }).ok).toBe(true);
  graph = graphOf(editor);
  expect(graph.groups).toEqual([]);
  expect(graph.layout?.groups).toEqual({});
  expect(graph.edges).toEqual([]);

  expect(refused(editor, { type: "remove_nodes", graph: main, nodes: ["n9"] })).toBe(
    "unknown_node",
  );
});

test("a graph keeps its Start node, and gets no second one; Return belongs in a function", () => {
  const editor = portalLogin();
  expect(graphOf(editor).node("n1")?.type).toBe("flow.start");
  expect(refused(editor, { type: "remove_nodes", graph: main, nodes: ["n2", "n1"] })).toBe(
    "fixed_node",
  );
  const add = (type: string, graph: GraphRef): Command => ({
    type: "add_node",
    graph,
    node: { type },
    position: { x: 0, y: 0 },
  });
  expect(refused(editor, add("flow.start", main))).toBe("fixed_node");
  expect(refused(editor, add("flow.return", main))).toBe("fixed_node");

  const made = editor.execute({ type: "add_function", function: { name: "Sign in" } });
  if (!made.ok) throw new Error(made.message);
  const inside: GraphRef = { kind: "function", id: made.created[0] ?? "" };
  expect(refused(editor, add("flow.function_entry", inside))).toBe("fixed_node");
  expect(editor.execute(add("flow.return", inside)).ok).toBe(true);
  const entry = graphOf(editor, inside).nodes.find((node) => node.type === "flow.function_entry");
  expect(refused(editor, { type: "remove_nodes", graph: inside, nodes: [entry?.id ?? ""] })).toBe(
    "fixed_node",
  );
});

test("moving nodes changes only where they are", () => {
  const editor = portalLogin();
  const testcase = editor.model.testcase;
  const result = editor.execute({
    type: "move_nodes",
    graph: main,
    positions: { n3: { x: 300, y: 10 }, n1: { x: -20, y: 5.5 } },
  });
  expect(result.ok).toBe(true);
  expect(editor.model.testcase).toBe(testcase);
  expect(graphOf(editor).layout?.nodes).toEqual({
    n1: { x: -20, y: 5.5 },
    n2: { x: 0, y: 120 },
    n3: { x: 300, y: 10, orientation: "horizontal" },
  });
  expect(
    refused(editor, { type: "move_nodes", graph: main, positions: { n9: { x: 0, y: 0 } } }),
  ).toBe("unknown_node");
  // A command can come as JSON from a tool: a place that is not two numbers is refused.
  const nowhere = { n1: { x: "left", y: 0 } } as never;
  expect(refused(editor, { type: "move_nodes", graph: main, positions: nowhere })).toBe(
    "invalid_document",
  );
});

test("turning nodes changes only their own direction", () => {
  const editor = portalLogin();
  const testcase = editor.model.testcase;
  const turn = (nodes: string[], orientation: "vertical" | "horizontal" | null): Command => ({
    type: "orient_nodes",
    graph: main,
    nodes,
    orientation,
  });
  expect(editor.execute(turn(["n1", "n3"], "vertical")).ok).toBe(true);
  expect(editor.model.testcase).toBe(testcase);
  expect(graphOf(editor).layout?.nodes).toEqual({
    n1: { x: 0, y: 0, orientation: "vertical" },
    n2: { x: 0, y: 120 },
    n3: { x: 0, y: 280, orientation: "vertical" },
  });
  // Null gives the node the direction of its graph again.
  expect(editor.execute(turn(["n3"], null)).ok).toBe(true);
  expect(graphOf(editor).layout?.nodes.n3).toEqual({ x: 0, y: 280 });
  expect(refused(editor, turn(["n9"], "vertical"))).toBe("unknown_node");
  expect(refused(editor, turn(["n1"], "diagonal" as never))).toBe("invalid_document");
});

test("an input gets its source, loses it, and must be an input of the node", () => {
  const editor = portalLogin();
  const set = (source: Command & { type: "set_input" }): Command => source;
  expect(
    editor.execute(
      set({
        type: "set_input",
        graph: main,
        node: "n2",
        input: "url",
        source: { value: "https://a.example" },
      }),
    ).ok,
  ).toBe(true);
  expect(graphOf(editor).node("n2")?.inputs).toEqual({ url: { value: "https://a.example" } });

  expect(
    editor.execute(set({ type: "set_input", graph: main, node: "n2", input: "url", source: null }))
      .ok,
  ).toBe(true);
  expect(graphOf(editor).node("n2")?.inputs).toEqual({});

  const wrong = { type: "set_input", graph: main, source: { value: 1 } } as const;
  expect(refused(editor, { ...wrong, node: "n2", input: "no_such_input" })).toBe("unknown_input");
  expect(refused(editor, { ...wrong, node: "n2", input: "in" })).toBe("unknown_input");
  expect(refused(editor, { ...wrong, node: "n9", input: "url" })).toBe("unknown_node");
  // Two sources at once are not a source.
  expect(
    refused(editor, {
      type: "set_input",
      graph: main,
      node: "n2",
      input: "url",
      source: { value: "a", param: "base_url" } as never,
    }),
  ).toBe("invalid_document");
});

test("a literal that does not fit its input is refused, and a secret is never a literal", () => {
  const editor = portalLogin();
  const set = (node: string, input: string, value: unknown): Command => ({
    type: "set_input",
    graph: main,
    node,
    input,
    source: { value },
  });
  expect(editor.execute(set("n2", "wait_until", "load")).ok).toBe(true);
  expect(editor.execute(set("n3", "locator", { strategy: "css", value: "#password" })).ok).toBe(
    true,
  );
  expect(refused(editor, set("n2", "wait_until", "soon"))).toBe("invalid_document");
  expect(refused(editor, set("n2", "url", 42))).toBe("invalid_document");
  expect(refused(editor, set("n3", "locator", { strategy: "role" }))).toBe("invalid_document");
  editor.execute({
    type: "add_node",
    graph: main,
    node: { type: "web.totp", id: "code" },
    position: { x: 0, y: 400 },
  });
  expect(refused(editor, set("code", "secret", "JBSWY3DPEHPK3PXP"))).toBe("invalid_document");
  // A parameter may give a secret.
  expect(
    editor.execute({
      type: "set_input",
      graph: main,
      node: "code",
      input: "secret",
      source: { param: "password" },
    }).ok,
  ).toBe(true);
});

test("a config that does not follow the config schema of the node type is refused", () => {
  const editor = portalLogin();
  const add: Command = {
    type: "add_node",
    graph: fail,
    node: { type: "string.concat", id: "join", config: { count: 2 } },
    position: { x: 0, y: 100 },
  };
  expect(editor.execute(add).ok).toBe(true);
  const config = (value: unknown): Command => ({
    type: "update_node",
    graph: fail,
    node: "join",
    changes: { config: value as Record<string, unknown> },
  });
  expect(editor.execute(config({ count: 3 })).ok).toBe(true);
  expect(refused(editor, config({ count: 1 }))).toBe("invalid_document");
  expect(refused(editor, config({ count: "3" }))).toBe("invalid_document");
  expect(refused(editor, config({ count: 3, other: true }))).toBe("invalid_document");
  // Other changes do not check a config that is already there.
  expect(
    editor.execute({ type: "update_node", graph: fail, node: "join", changes: { title: "Join" } })
      .ok,
  ).toBe(true);
});

test("a node gets new properties, loses some, and keeps its id and its type", () => {
  const editor = portalLogin();
  expect(
    editor.execute({
      type: "update_node",
      graph: main,
      node: "n2",
      changes: { title: "Open the portal", timeout_ms: 5000 },
    }).ok,
  ).toBe(true);
  expect(graphOf(editor).node("n2")).toMatchObject({ title: "Open the portal", timeout_ms: 5000 });

  const sneaky = { title: null, id: "other", type: "web.click" } as never;
  expect(editor.execute({ type: "update_node", graph: main, node: "n2", changes: sneaky }).ok).toBe(
    true,
  );
  const node = graphOf(editor).node("n2");
  expect(node).toMatchObject({ id: "n2", type: "web.goto", timeout_ms: 5000 });
  expect(node).not.toHaveProperty("title");

  expect(
    refused(editor, { type: "update_node", graph: main, node: "n2", changes: { timeout_ms: -1 } }),
  ).toBe("invalid_document");
});

test("a pin that a change takes away takes its edges with it", () => {
  const editor = portalLogin();
  const built = editor.execute(
    {
      type: "add_node",
      graph: fail,
      node: { type: "flow.switch", id: "switch", config: { cases: ["a", "b"] } },
      position: { x: 0, y: 100 },
    },
    {
      type: "add_node",
      graph: fail,
      node: { type: "web.click", id: "on_a" },
      position: { x: 0, y: 200 },
    },
    {
      type: "add_node",
      graph: fail,
      node: { type: "web.click", id: "on_b" },
      position: { x: 200, y: 200 },
    },
    { type: "connect", graph: fail, from: ["switch", "case_0"], to: ["on_a", "in"] },
    { type: "connect", graph: fail, from: ["switch", "case_1"], to: ["on_b", "in"] },
  );
  expect(built).toEqual({ ok: true, created: ["switch", "on_a", "on_b"] });

  const result = editor.execute({
    type: "update_node",
    graph: fail,
    node: "switch",
    changes: { config: { cases: ["a"] } },
  });
  expect(result.ok).toBe(true);
  expect(graphOf(editor, fail).edges).toEqual([
    { kind: "exec", from: ["switch", "case_0"], to: ["on_a", "in"] },
  ]);
});

test("several commands are one step, or nothing when one of them is refused", () => {
  const editor = portalLogin();
  const add: Command = {
    type: "add_node",
    graph: main,
    node: { type: "web.click", id: "click" },
    position: { x: 0, y: 400 },
  };
  expect(
    refused(editor, add, {
      type: "connect",
      graph: main,
      from: ["n2", "then"],
      to: ["click", "in"],
    }),
  ).toBe("connection_refused");
  expect(graphOf(editor).node("click")).toBeUndefined();
  expect(editor.canUndo).toBe(false);

  expect(
    editor.execute(add, { type: "connect", graph: main, from: ["n3", "then"], to: ["click", "in"] })
      .ok,
  ).toBe(true);
  expect(editor.undo()).toBe(true);
  expect(graphOf(editor).node("click")).toBeUndefined();
  expect(graphOf(editor).edges).toHaveLength(2);
});

test("undo and redo walk the steps, and a new step empties what was undone", () => {
  const editor = portalLogin();
  const opened = editor.model;
  const move = (x: number): Command => ({
    type: "move_nodes",
    graph: main,
    positions: { n1: { x, y: 0 } },
  });
  const seen: number[] = [];
  const stop = editor.onChange((model) => {
    seen.push(model.graph(main)?.layout?.nodes["n1"]?.x ?? NaN);
  });

  editor.execute(move(10));
  editor.execute(move(20));
  expect(editor.undo()).toBe(true);
  expect(editor.undo()).toBe(true);
  expect(editor.model).toBe(opened);
  expect(editor.undo()).toBe(false);
  expect(editor.redo()).toBe(true);
  expect(editor.canRedo).toBe(true);
  editor.execute(move(30));
  expect(editor.canRedo).toBe(false);
  expect(editor.redo()).toBe(false);
  expect(seen).toEqual([10, 20, 10, 0, 10, 30]);

  stop();
  editor.undo();
  expect(seen).toHaveLength(6);
});

test("the steps after a model become one step, while that model is in the undo list", () => {
  const editor = portalLogin();
  const move = (x: number): Command => ({
    type: "move_nodes",
    graph: main,
    positions: { n1: { x, y: 0 } },
  });
  editor.execute(move(10));
  const since = editor.model;
  editor.joinSince(since);
  expect(editor.canUndo).toBe(true);
  editor.execute(move(20));
  editor.execute(move(30));
  editor.joinSince(since);
  expect(editor.undo()).toBe(true);
  expect(editor.model).toBe(since);
  expect(editor.redo()).toBe(true);
  expect(graphOf(editor).layout?.nodes["n1"]?.x).toBe(30);

  // A model that was undone is not in the list any more: nothing is joined.
  editor.undo();
  editor.undo();
  editor.execute(move(40));
  editor.execute(move(50));
  editor.joinSince(since);
  expect(editor.undo()).toBe(true);
  expect(graphOf(editor).layout?.nodes["n1"]?.x).toBe(40);
});

test("the editor knows whether the test case differs from the saved one", () => {
  const editor = portalLogin();
  expect(editor.isModified).toBe(false);
  editor.execute({ type: "move_nodes", graph: main, positions: { n1: { x: 1, y: 1 } } });
  expect(editor.isModified).toBe(true);
  editor.markSaved();
  expect(editor.isModified).toBe(false);
  editor.undo();
  expect(editor.isModified).toBe(true);
  editor.redo();
  expect(editor.isModified).toBe(false);
  // Changes brought back after a crash count as changed at every step, until they are saved.
  editor.markUnsaved();
  expect(editor.isModified).toBe(true);
  editor.undo();
  expect(editor.isModified).toBe(true);
});

test("a graph without a layout gets one in the default direction with its first node", () => {
  const testcase = fixture("minimal", "testcase.json");
  const editor = new TestcaseEditor(
    TestcaseModel.load(testcase, { format: 1, graphs: {}, functions: {} }),
    {
      defaultOrientation: "horizontal",
    },
  );
  expect(
    editor.execute({
      type: "add_node",
      graph: main,
      node: { type: "web.click" },
      position: { x: 5, y: 6 },
    }).ok,
  ).toBe(true);
  const created = graphOf(editor).nodes.at(-1)?.id ?? "";
  expect(graphOf(editor).layout).toEqual({
    orientation: "horizontal",
    nodes: { [created]: { x: 5, y: 6 } },
  });
});

test("a command leaves the documents it started from untouched", () => {
  const editor = portalLogin();
  const before = JSON.stringify([editor.model.testcase, editor.model.layout]);
  const opened = editor.model;
  editor.execute(
    { type: "remove_nodes", graph: main, nodes: ["n3"] },
    { type: "update_node", graph: main, node: "n2", changes: { title: "x" } },
    { type: "move_nodes", graph: main, positions: { n1: { x: 9, y: 9 } } },
  );
  expect(JSON.stringify([opened.testcase, opened.layout])).toBe(before);
});

test("what the commands leave is a test case that can be opened again", () => {
  const editor = portalLogin();
  const result = editor.execute(
    {
      type: "add_node",
      graph: main,
      node: { type: "flow.switch", id: "switch", config: { cases: ["a", "b"] } },
      position: { x: 10, y: 400 },
    },
    { type: "connect", graph: main, from: ["n3", "then"], to: ["switch", "in"] },
    {
      type: "set_input",
      graph: main,
      node: "switch",
      input: "value",
      source: { param: "base_url" },
    },
    { type: "update_node", graph: main, node: "switch", changes: { title: "Which site" } },
    { type: "move_nodes", graph: main, positions: { switch: { x: 50, y: 420 } } },
    { type: "disconnect", graph: main, from: ["n1", "then"], to: ["n2", "in"] },
    { type: "remove_nodes", graph: main, nodes: ["n2"] },
  );
  expect(result.ok).toBe(true);
  // The commands check only the parts they change; a full load checks the whole documents.
  const reopened = TestcaseModel.load(editor.model.testcase, editor.model.layout);
  expect(reopened.graph(main)?.nodes.map((node) => node.id)).toEqual(["n1", "n3", "switch"]);
});

test("a group is put around nodes, renamed, collapsed and taken away again", () => {
  const editor = portalLogin();
  expect(
    editor.execute({ type: "add_group", graph: main, group: { name: "Begin" }, nodes: ["n1"] }),
  ).toEqual({ ok: true, created: ["g2"] });
  expect(graphOf(editor).group("g2")).toEqual({ id: "g2", name: "Begin", nodes: ["n1"] });

  editor.execute(
    { type: "update_group", graph: main, group: "g2", changes: { name: "First", budget_ms: 500 } },
    { type: "collapse_group", graph: main, group: "g2", collapsed: true },
  );
  expect(graphOf(editor).group("g2")).toEqual({
    id: "g2",
    name: "First",
    nodes: ["n1"],
    budget_ms: 500,
  });
  expect(graphOf(editor).layout?.groups?.["g2"]).toEqual({ collapsed: true });

  // A collapsed group keeps how far its neighbours stayed behind, until its box changes again.
  const collapse = { type: "collapse_group", graph: main, group: "g2" } as const;
  editor.execute({ ...collapse, collapsed: true, held: { right: 40 } });
  expect(graphOf(editor).layout?.groups?.["g2"]).toEqual({ collapsed: true, held: { right: 40 } });
  expect(editor.execute({ ...collapse, collapsed: true, held: { right: 0 } }).ok).toBe(false);
  editor.execute({ ...collapse, collapsed: true, held: {} });
  expect(graphOf(editor).layout?.groups?.["g2"]).toEqual({ collapsed: true });
  editor.execute({ ...collapse, collapsed: false, held: { right: 40 } });
  expect(graphOf(editor).layout?.groups?.["g2"]).toEqual({ collapsed: false });
  editor.execute({ ...collapse, collapsed: true });

  editor.execute({ type: "update_group", graph: main, group: "g2", changes: { budget_ms: null } });
  expect(graphOf(editor).group("g2")).toEqual({ id: "g2", name: "First", nodes: ["n1"] });

  editor.execute({ type: "remove_group", graph: main, group: "g2" });
  expect(graphOf(editor).group("g2")).toBeUndefined();
  expect(graphOf(editor).layout?.groups?.["g2"]).toBeUndefined();
  expect(graphOf(editor).node("n1")).toBeDefined();
  // The documents are still valid as a whole.
  TestcaseModel.load(editor.model.testcase, editor.model.layout);
});

test("a group needs nodes of its graph that are in no other group", () => {
  const editor = portalLogin();
  const add = (nodes: string[], id?: string): Command => ({
    type: "add_group",
    graph: main,
    group: { name: "Box", ...(id === undefined ? {} : { id }) },
    nodes,
  });
  expect(refused(editor, add([]))).toBe("no_nodes");
  expect(refused(editor, add(["n9"]))).toBe("unknown_node");
  expect(refused(editor, add(["n1", "n2"]))).toBe("node_in_group");
  expect(refused(editor, add(["n1"], "g1"))).toBe("id_in_use");
  expect(refused(editor, add(["n1"], "not an id"))).toBe("invalid_document");
  const update = (changes: object): Extract<Command, { type: "update_group" }> => ({
    type: "update_group",
    graph: main,
    group: "g1",
    changes,
  });
  expect(refused(editor, update({ nodes: [] }))).toBe("no_nodes");
  expect(refused(editor, update({ name: "" }))).toBe("invalid_document");
  expect(refused(editor, { ...update({}), group: "g9" })).toBe("unknown_group");
  // A group may keep its own nodes and take a free one.
  expect(editor.execute(update({ nodes: ["n3", "n1"] })).ok).toBe(true);
  expect(graphOf(editor).group("g1")?.nodes).toEqual(["n3", "n1"]);
});

/** An editor on a test case with the function `fn1` (one input, one output) called by main. */
function withFunction(): TestcaseEditor {
  const editor = portalLogin();
  const result = editor.execute(
    { type: "add_function", function: { name: "Sign in" } },
    {
      type: "update_function",
      function: "fn1",
      changes: {
        inputs: [{ id: "user", type: "string" }],
        outputs: [{ id: "ok", type: "boolean" }],
      },
    },
    {
      type: "add_node",
      graph: main,
      node: { type: "flow.call_function", id: "call", config: { function: "fn1" } },
      position: { x: 0, y: 500 },
    },
    {
      type: "add_node",
      graph: main,
      node: { type: "data.literal", id: "text", config: { type: "string" } },
      position: { x: -200, y: 500 },
    },
    { type: "connect", graph: main, from: ["text", "value"], to: ["call", "user"] },
  );
  expect(result).toMatchObject({ ok: true });
  return editor;
}

test("a new function has an entry and a return node, connected, with a place each", () => {
  const editor = portalLogin();
  expect(editor.execute({ type: "add_function", function: { name: "Sign in" } })).toEqual({
    ok: true,
    created: ["fn1"],
  });
  const graph = graphOf(editor, { kind: "function", id: "fn1" });
  expect(graph.nodes.map((node) => node.type)).toEqual(["flow.function_entry", "flow.return"]);
  expect(graph.edges).toEqual([{ kind: "exec", from: ["n1", "then"], to: ["n2", "in"] }]);
  expect(graph.layout).toEqual({
    orientation: "vertical",
    nodes: { n1: { x: 0, y: 0 }, n2: { x: 0, y: 200 } },
  });
  TestcaseModel.load(editor.model.testcase, editor.model.layout);

  expect(refused(editor, { type: "add_function", function: { name: "x", id: "fn1" } })).toBe(
    "id_in_use",
  );
  expect(refused(editor, { type: "add_function", function: { name: "x", id: "a b" } })).toBe(
    "invalid_document",
  );
  expect(refused(editor, { type: "add_function", function: { name: "" } })).toBe(
    "invalid_document",
  );
});

test("the inputs and outputs of a function are the pins of its nodes and of its calls", () => {
  const editor = withFunction();
  const inside = graphOf(editor, { kind: "function", id: "fn1" });
  expect(inside.pin({ node: "n1", pin: "user", side: "output" })).toMatchObject({ type: "string" });
  expect(inside.pin({ node: "n2", pin: "ok", side: "input" })).toMatchObject({ type: "boolean" });
  expect(graphOf(editor).pin({ node: "call", pin: "user", side: "input" })).toBeDefined();
  expect(graphOf(editor).edgesOfNode("call")).toHaveLength(1);

  // An input that is taken away takes the edges of its pin with it, in every graph.
  editor.execute({
    type: "update_function",
    function: "fn1",
    changes: { name: "Log in", description: "Opens the portal.", inputs: [] },
  });
  expect(editor.model.function("fn1")).toMatchObject({
    name: "Log in",
    description: "Opens the portal.",
    inputs: [],
    outputs: [{ id: "ok", type: "boolean" }],
  });
  expect(graphOf(editor).edgesOfNode("call")).toEqual([]);
  expect(graphOf(editor, { kind: "function", id: "fn1" }).nodes).toHaveLength(2);
  TestcaseModel.load(editor.model.testcase, editor.model.layout);
  expect(editor.undo()).toBe(true);
  expect(graphOf(editor).edgesOfNode("call")).toHaveLength(1);
});

test("a pin of a function gets another id, and its edges and values follow it", () => {
  const editor = withFunction();
  const inside: GraphRef = { kind: "function", id: "fn1" };
  // Inside the function the input goes to a node, and the output has a value.
  expect(
    editor.execute(
      {
        type: "add_node",
        graph: inside,
        node: { type: "web.goto", id: "go" },
        position: { x: 0, y: 90 },
      },
      { type: "connect", graph: inside, from: ["n1", "user"], to: ["go", "url"] },
      { type: "set_input", graph: inside, node: "n2", input: "ok", source: { value: true } },
    ),
  ).toMatchObject({ ok: true });

  const rename = (side: "inputs" | "outputs", pin: string, id: string): Command => ({
    type: "rename_function_pin",
    function: "fn1",
    side,
    pin,
    id,
  });
  expect(
    editor.execute(rename("inputs", "user", "account"), rename("outputs", "ok", "done")),
  ).toEqual({ ok: true, created: [] });
  expect(editor.model.function("fn1")).toMatchObject({
    inputs: [{ id: "account", type: "string" }],
    outputs: [{ id: "done", type: "boolean" }],
  });
  expect(graphOf(editor).edgesOfNode("call")).toEqual([
    { kind: "data", from: ["text", "value"], to: ["call", "account"] },
  ]);
  const body = graphOf(editor, inside);
  expect(body.edges).toContainEqual({ kind: "data", from: ["n1", "account"], to: ["go", "url"] });
  expect(body.node("n2")?.inputs).toEqual({ done: { value: true } });
  TestcaseModel.load(editor.model.testcase, editor.model.layout);

  expect(refused(editor, rename("inputs", "user", "x"))).toBe("unknown_input");
  expect(refused(editor, rename("inputs", "account", "not an id"))).toBe("invalid_document");
  expect(refused(editor, rename("outputs", "done", "measure"))).toBe("id_in_use");
  expect(editor.undo()).toBe(true);
  expect(graphOf(editor).edgesOfNode("call")).toEqual([
    { kind: "data", from: ["text", "value"], to: ["call", "user"] },
  ]);
});

test("a function refuses two pins with one id, and an output named as a pin of the call", () => {
  const editor = withFunction();
  const update = (changes: object): Extract<Command, { type: "update_function" }> => ({
    type: "update_function",
    function: "fn1",
    changes,
  });
  const text = { id: "a", type: "string" };
  expect(refused(editor, update({ inputs: [text, text] }))).toBe("id_in_use");
  expect(refused(editor, update({ outputs: [{ id: "measure", type: "measure" }] }))).toBe(
    "id_in_use",
  );
  expect(refused(editor, update({ inputs: [{ id: "a", type: "no type" }] }))).toBe(
    "invalid_document",
  );
  expect(refused(editor, { ...update({}), function: "fn9" })).toBe("unknown_function");
});

test("a function that is called cannot be removed; without calls it goes with its layout", () => {
  const editor = withFunction();
  expect(refused(editor, { type: "remove_function", function: "fn1" })).toBe("function_in_use");
  expect(refused(editor, { type: "remove_function", function: "fn9" })).toBe("unknown_function");
  editor.execute(
    { type: "remove_nodes", graph: main, nodes: ["call"] },
    { type: "remove_function", function: "fn1" },
  );
  expect(editor.model.function("fn1")).toBeUndefined();
  expect(editor.model.layout.functions).toEqual({});
  TestcaseModel.load(editor.model.testcase, editor.model.layout);
});

test("a node is added with everything a copy keeps: settings, measure, direction and size", () => {
  const editor = portalLogin();
  const result = editor.execute({
    type: "add_node",
    graph: main,
    node: { type: "flow.comment", config: { text: "Log in" }, title: "Note", timeout_ms: 5 },
    position: { x: 10, y: 20, orientation: "horizontal", width: 300, height: 120 },
  });
  expect(result).toEqual({ ok: true, created: ["n4"] });
  const graph = graphOf(editor);
  expect(graph.node("n4")).toEqual({
    id: "n4",
    type: "flow.comment",
    config: { text: "Log in" },
    title: "Note",
    timeout_ms: 5,
  });
  expect(graph.layout?.nodes["n4"]).toEqual({
    x: 10,
    y: 20,
    orientation: "horizontal",
    width: 300,
    height: 120,
  });
  expect(
    refused(editor, {
      type: "add_node",
      graph: main,
      node: { type: "flow.comment", config: { text: "" } },
      position: { x: 0, y: 0, width: 0 },
    }),
  ).toBe("invalid_document");
});

test("a group is added with its measure and its time budget", () => {
  const editor = portalLogin();
  const result = editor.execute({
    type: "add_group",
    graph: main,
    group: { name: "Box", budget_ms: 3000, measure: { enabled: true } },
    nodes: ["n1"],
  });
  expect(result).toEqual({ ok: true, created: ["g2"] });
  expect(graphOf(editor).group("g2")).toEqual({
    id: "g2",
    name: "Box",
    budget_ms: 3000,
    measure: { enabled: true },
    nodes: ["n1"],
  });
});

test("a node is resized and moved in one step; its direction stays", () => {
  const editor = portalLogin();
  const resize = (width: number, node = "n3"): Command => ({
    type: "resize_node",
    graph: main,
    node,
    position: { x: -20, y: 260 },
    width,
    height: 90,
  });
  expect(editor.execute(resize(250)).ok).toBe(true);
  expect(graphOf(editor).layout?.nodes["n3"]).toEqual({
    x: -20,
    y: 260,
    orientation: "horizontal",
    width: 250,
    height: 90,
  });
  expect(refused(editor, resize(0))).toBe("invalid_document");
  expect(refused(editor, resize(10, "n9"))).toBe("unknown_node");
  editor.undo();
  expect(graphOf(editor).layout?.nodes["n3"]).toEqual({ x: 0, y: 280, orientation: "horizontal" });
});

test("an adjustment is no undo step, and a saved test case stays saved", () => {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const start = editor.model.graph(main)?.nodes[0]?.id ?? "";
  const moved = {
    type: "move_nodes",
    graph: main,
    positions: { [start]: { x: 40, y: 60 } },
  } as const;

  // Who listens can tell it from a change of the user.
  const adjusted: boolean[] = [];
  editor.onChange((_, byItself) => adjusted.push(byItself));

  expect(editor.adjust(moved)).toEqual({ ok: true, created: [] });
  expect(editor.model.graph(main)?.layout?.nodes[start]).toMatchObject({ x: 40, y: 60 });
  expect(editor.canUndo).toBe(false);
  expect(editor.isModified).toBe(false);

  // After a change of the user the test case is not saved, and an adjustment leaves it so.
  editor.execute({ type: "add_variable", variable: { name: "count", type: "integer" } });
  editor.adjust({ ...moved, positions: { [start]: { x: 0, y: 0 } } });
  expect(editor.isModified).toBe(true);
  expect(adjusted).toEqual([true, false, true]);
  expect(editor.adjust({ ...moved, positions: { missing: { x: 0, y: 0 } } })).toMatchObject({
    ok: false,
  });
});
