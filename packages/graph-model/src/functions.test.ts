// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import {
  checkConnection,
  TestcaseEditor,
  TestcaseModel,
  type Command,
  type GraphRef,
  type GraphView,
} from "./index.js";

const main: GraphRef = { kind: "event", id: "main" };
const fn1: GraphRef = { kind: "function", id: "fn1" };

function graphOf(editor: TestcaseEditor, ref: GraphRef = main): GraphView {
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

const edgesOf = (graph: GraphView): string[] =>
  graph.edges.map((edge) => `${edge.from.join(".")}>${edge.to.join(".")}`).sort();

/** The edges with the type of each node in the place of its id: the same after a copy. */
const shapeOf = (graph: GraphView): string[] =>
  graph.edges
    .map((edge) => {
      const end = ([node, pin]: readonly [string, string]): string =>
        `${graph.node(node)?.type ?? "?"}.${pin}`;
      return `${edge.kind}:${end(edge.from)}>${end(edge.to)}`;
    })
    .sort();

/** Every edge joins two pins that exist and fit, and the documents are valid as a whole. */
function expectSound(editor: TestcaseEditor): void {
  TestcaseModel.load(editor.model.testcase, editor.model.layout);
  for (const graph of editor.model.graphs) {
    for (const edge of graph.edges) {
      const check = checkConnection(
        graph,
        { node: edge.from[0], pin: edge.from[1], side: "output" },
        { node: edge.to[0], pin: edge.to[1], side: "input" },
        { replacing: true },
      );
      expect(check, `${graph.ref.id}: ${edge.from.join(".")}>${edge.to.join(".")}`).toMatchObject({
        allowed: true,
        kind: edge.kind,
      });
    }
  }
}

/**
 * Main: Start, then `read` (get text), `fill`, `open` (go to) in a row. The text of `read` goes
 * to `len`, its length to `show` and on to the address of `open`; `lit` gives `fill` its value.
 */
function steps(): TestcaseEditor {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const add = (id: string, type: string, y: number, config?: Record<string, unknown>): Command => ({
    type: "add_node",
    graph: main,
    node: { id, type, ...(config === undefined ? {} : { config }) },
    position: { x: 100, y },
  });
  const connect = (from: string, to: string): Command => {
    const [fromNode = "", fromPin = ""] = from.split(".");
    const [toNode = "", toPin = ""] = to.split(".");
    return { type: "connect", graph: main, from: [fromNode, fromPin], to: [toNode, toPin] };
  };
  const result = editor.execute(
    add("lit", "data.literal", 50, { type: "string", value: "secret" }),
    add("read", "web.get_text", 100),
    add("len", "string.length", 150),
    add("fill", "web.fill", 200),
    add("show", "convert.to_string", 250),
    add("open", "web.goto", 300),
    connect("n1.then", "read.in"),
    connect("read.then", "fill.in"),
    connect("fill.then", "open.in"),
    connect("read.text", "len.text"),
    connect("len.length", "show.value"),
    connect("show.text", "open.url"),
    connect("lit.value", "fill.value"),
  );
  expect(result).toMatchObject({ ok: true });
  return editor;
}

const toFunction = (nodes: string[], id?: string): Command => ({
  type: "function_from_nodes",
  graph: main,
  nodes,
  function: { name: "Read and fill", ...(id === undefined ? {} : { id }) },
});

test("nodes become a function: the edges that crossed their border become its pins", () => {
  const editor = steps();
  expect(editor.execute(toFunction(["read", "len", "fill"]))).toEqual({
    ok: true,
    created: ["fn1", "n8"],
  });

  expect(editor.model.function("fn1")).toMatchObject({
    name: "Read and fill",
    inputs: [{ id: "value", type: "string" }],
    outputs: [{ id: "length", type: "integer" }],
  });
  const inside = graphOf(editor, fn1);
  expect(inside.nodes.map((node) => node.id)).toEqual(["n4", "read", "len", "fill", "n5"]);
  expect(edgesOf(inside)).toEqual([
    "fill.then>n5.in",
    "len.length>n5.length",
    "n4.then>read.in",
    "n4.value>fill.value",
    "read.text>len.text",
    "read.then>fill.in",
  ]);
  const outside = graphOf(editor);
  expect(outside.nodes.map((node) => node.id)).toEqual(["n1", "lit", "show", "open", "n8"]);
  expect(outside.node("n8")).toEqual({
    id: "n8",
    type: "flow.call_function",
    config: { function: "fn1" },
  });
  expect(edgesOf(outside)).toEqual([
    "lit.value>n8.value",
    "n1.then>n8.in",
    "n8.length>show.value",
    "n8.then>open.in",
    "show.text>open.url",
  ]);
  // The nodes keep their places; the call takes the corner of their box.
  expect(outside.layout?.nodes["n8"]).toEqual({ x: 100, y: 100 });
  expect(outside.layout?.nodes["read"]).toBeUndefined();
  expect(inside.layout).toEqual({
    orientation: "vertical",
    nodes: {
      read: { x: 100, y: 100 },
      len: { x: 100, y: 150 },
      fill: { x: 100, y: 200 },
      n4: { x: 100, y: -60 },
      n5: { x: 100, y: 400 },
    },
  });
  expectSound(editor);

  expect(editor.undo()).toBe(true);
  expect(editor.model.function("fn1")).toBeUndefined();
  expect(graphOf(editor).node("read")).toBeDefined();
});

test("expanding the call gives the graph it was made from", () => {
  const editor = steps();
  const before = shapeOf(graphOf(editor));
  editor.execute(toFunction(["read", "len", "fill"]), {
    type: "move_nodes",
    graph: main,
    positions: { n8: { x: 500, y: 40 } },
  });
  const result = editor.execute({ type: "expand_function", graph: main, node: "n8" });
  expect(result).toEqual({ ok: true, created: ["n6", "n7", "n9"] });

  const graph = graphOf(editor);
  expect(shapeOf(graph)).toEqual(before);
  expect(graph.node("n8")).toBeUndefined();
  // The copies stand among themselves as in the function, from the place of the call on.
  expect(graph.layout?.nodes).toEqual({
    n1: { x: 0, y: 0 },
    lit: { x: 100, y: 50 },
    show: { x: 100, y: 250 },
    open: { x: 100, y: 300 },
    n6: { x: 500, y: 40 },
    n7: { x: 500, y: 90 },
    n9: { x: 500, y: 140 },
  });
  // The function stays, for its other calls.
  expect(editor.model.function("fn1")).toBeDefined();
  expectSound(editor);
});

test("a group that is moved whole goes into the function; another loses the moved nodes", () => {
  const editor = steps();
  editor.execute(
    { type: "add_group", graph: main, group: { id: "whole", name: "Whole" }, nodes: ["read"] },
    {
      type: "add_group",
      graph: main,
      group: { id: "part", name: "Part" },
      nodes: ["fill", "open"],
    },
    { type: "collapse_group", graph: main, group: "whole", collapsed: true },
    toFunction(["read", "len", "fill"]),
  );
  expect(graphOf(editor).groups).toEqual([{ id: "part", name: "Part", nodes: ["open"] }]);
  expect(graphOf(editor).layout?.groups).toEqual({});
  expect(graphOf(editor, fn1).groups).toEqual([{ id: "whole", name: "Whole", nodes: ["read"] }]);
  expect(graphOf(editor, fn1).layout?.groups).toEqual({ whole: { collapsed: true } });
  expectSound(editor);

  // Expanded where no group is around the call, the group of the function comes back.
  editor.execute({ type: "expand_function", graph: main, node: "n8" });
  expect(graphOf(editor).groups).toEqual([
    { id: "part", name: "Part", nodes: ["open"] },
    { id: "g2", name: "Whole", nodes: ["n6"] },
  ]);
  expect(graphOf(editor).layout?.groups).toEqual({ g2: { collapsed: true } });
  expectSound(editor);
});

test("nodes without execution pins become a function that only works out its outputs", () => {
  const editor = steps();
  editor.execute(toFunction(["len"]));
  expect(edgesOf(graphOf(editor, fn1))).toEqual([
    "len.length>n3.length",
    "n2.text>len.text",
    "n2.then>n3.in",
  ]);
  expect(edgesOf(graphOf(editor))).toContain("read.text>n8.text");
  expectSound(editor);
});

test("an output is not named as a pin that the calling node has of its own", () => {
  const editor = steps();
  editor.execute(
    {
      type: "add_node",
      graph: main,
      node: { id: "timing", type: "json.get" },
      position: { x: 300, y: 100 },
    },
    { type: "connect", graph: main, from: ["read", "measure"], to: ["timing", "value"] },
    toFunction(["read"]),
  );
  expect(editor.model.function("fn1")?.outputs).toEqual([
    { id: "text", type: "string" },
    { id: "measure_2", type: "measure" },
  ]);
  expect(edgesOf(graphOf(editor))).toContain("n9.measure_2>timing.value");
  expectSound(editor);
});

test("what cannot be one function is refused", () => {
  const editor = steps();
  expect(refused(editor, toFunction([]))).toBe("no_nodes");
  expect(refused(editor, toFunction(["n9"]))).toBe("unknown_node");
  expect(refused(editor, toFunction(["n1", "read"]))).toBe("fixed_node");
  expect(refused(editor, toFunction(["read"], "not an id"))).toBe("invalid_document");
  // The execution would enter at `read` and at `open`, and leave to `fill` and to nothing.
  expect(refused(editor, toFunction(["read", "open"]))).toBe("several_entries");

  // `read` fails over to `open`, and goes on to `fill`: two ways out.
  editor.execute({
    type: "connect",
    graph: main,
    from: ["read", "on_failure"],
    to: ["open", "in"],
  });
  expect(refused(editor, toFunction(["read"]))).toBe("several_exits");
});

test("a node that uses a variable of its function stays in that function", () => {
  const editor = steps();
  editor.execute(toFunction(["read", "len", "fill"]));
  const model = editor.model;
  const definition = model.function("fn1");
  if (definition === undefined) throw new Error("the function is missing");
  // The commands for variables are not built yet: the documents are changed directly.
  const withVariable = new TestcaseEditor(
    TestcaseModel.load(
      {
        ...model.testcase,
        functions: {
          fn1: {
            ...definition,
            variables: [{ name: "seen", type: "string" }],
            nodes: definition.nodes.map((node) =>
              node.id === "fill"
                ? { ...node, inputs: { ...node.inputs, locator: { var: "seen" } } }
                : node,
            ),
          },
        },
      },
      model.layout,
    ),
  );
  expect(
    refused(withVariable, {
      type: "function_from_nodes",
      graph: fn1,
      nodes: ["fill"],
      function: { name: "x" },
    }),
  ).toBe("uses_function_variable");
  expect(refused(withVariable, { type: "expand_function", graph: main, node: "n8" })).toBe(
    "uses_function_variable",
  );
});

test("a call is expanded only when the copy does what the call does", () => {
  const editor = steps();
  editor.execute(toFunction(["read", "len", "fill"]));
  const expand: Command = { type: "expand_function", graph: main, node: "n8" };
  expect(refused(editor, { ...expand, node: "open" })).toBe("not_a_call");
  expect(refused(editor, { ...expand, node: "n9" })).toBe("unknown_node");

  const sound = editor.model;
  editor.execute({ type: "connect", graph: main, from: ["n8", "on_failure"], to: ["open", "in"] });
  expect(refused(editor, expand)).toBe("cannot_expand");
  editor.undo();
  expect(editor.model).toBe(sound);

  // A second Return node: the output would come from two places.
  editor.execute({
    type: "add_node",
    graph: fn1,
    node: { type: "flow.return" },
    position: { x: 0, y: 0 },
  });
  expect(refused(editor, expand)).toBe("cannot_expand");
});

test("a measure or a time limit of the call lives on as a group around the copies", () => {
  const editor = steps();
  editor.execute(
    toFunction(["read", "len", "fill"]),
    {
      type: "update_node",
      graph: main,
      node: "n8",
      changes: { timeout_ms: 5000, measure: { enabled: true, name: "sign_in" } },
    },
    { type: "expand_function", graph: main, node: "n8" },
  );
  expect(graphOf(editor).groups).toEqual([
    {
      id: "g1",
      name: "Read and fill",
      nodes: ["n6", "n7", "n9"],
      measure: { enabled: true, name: "sign_in" },
      budget_ms: 5000,
    },
  ]);
  expectSound(editor);
});

test("a value written in the call, or in the Return node, goes to the node that used the pin", () => {
  const editor = steps();
  editor.execute(
    toFunction(["read", "len", "fill"]),
    // The call gets its input as a written value, and the function returns a written value.
    { type: "disconnect", graph: main, from: ["lit", "value"], to: ["n8", "value"] },
    { type: "set_input", graph: main, node: "n8", input: "value", source: { value: "typed" } },
    { type: "disconnect", graph: fn1, from: ["len", "length"], to: ["n5", "length"] },
    { type: "set_input", graph: fn1, node: "n5", input: "length", source: { value: 7 } },
    { type: "expand_function", graph: main, node: "n8" },
  );
  const graph = graphOf(editor);
  const fill = graph.nodes.find((node) => node.type === "web.fill");
  expect(fill?.inputs).toEqual({ value: { value: "typed" } });
  expect(graph.node("show")?.inputs).toEqual({ value: { value: 7 } });
  expect(graph.edgesOfNode("show").map((edge) => edge.to.join("."))).toEqual(["open.url"]);
  expectSound(editor);
});

test("the copy of a code node of an expanded function takes the code of the node along", () => {
  const editor = new TestcaseEditor(steps().model, {
    defaultOrientation: "vertical",
    codeOf: (node) => (node === "len" ? "print(1)\n" : undefined),
  });
  const came: Record<string, string>[] = [];
  editor.onChange((_model, _adjusted, copied) => came.push(copied));
  editor.execute(toFunction(["read", "len", "fill"]));
  expect(came.at(-1)).toEqual({});
  const result = editor.execute({ type: "expand_function", graph: main, node: "n8" });
  expect(result).toEqual({ ok: true, created: ["n6", "n7", "n9"] });
  // The copy of "len" is the second one.
  expect(came.at(-1)).toEqual({ n7: "print(1)\n" });
});
