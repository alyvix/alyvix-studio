// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TestcaseEditor, TestcaseModel, type Command, type GraphRef } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import {
  addConnectedCommands,
  canConnect,
  canvasEdges,
  canvasNodes,
  connectCommands,
  dragStart,
  dropCommands,
  handleId,
  moveCommand,
  removeCommands,
  turnCommand,
} from "./adapter.js";

const fixtures = join(
  import.meta.dirname,
  ...["..", "..", "..", "..", "alyvix-alpha", "alyvix", "spec", "fixtures", "testcases"],
);
const fixture = (file: string): unknown =>
  JSON.parse(readFileSync(join(fixtures, "portal_login", file), "utf8"));

const main: GraphRef = { kind: "event", id: "main" };

/** Start (n1), Go to (n2), Fill (n3, horizontal), in a vertical graph. */
function portalLogin(): TestcaseEditor {
  return new TestcaseEditor(TestcaseModel.load(fixture("testcase.json"), fixture("layout.json")));
}

function mainOf(editor: TestcaseEditor) {
  const graph = editor.model.graph(main);
  if (graph === undefined) throw new Error("the graph is missing");
  return graph;
}

function add(editor: TestcaseEditor, id: string, type: string): void {
  const node: Command = {
    type: "add_node",
    graph: main,
    node: { type, id },
    position: { x: 0, y: 0 },
  };
  expect(editor.execute(node).ok).toBe(true);
}

const link = (from: string, to: string) => {
  const [source = "", output = ""] = from.split(".");
  const [target = "", input = ""] = to.split(".");
  return {
    source,
    sourceHandle: handleId("output", output),
    target,
    targetHandle: handleId("input", input),
  };
};

test("a graph becomes the nodes of the canvas, with their place, title, pins and direction", () => {
  const nodes = canvasNodes(mainOf(portalLogin()));
  expect(nodes.map(({ id, type, position }) => ({ id, type, position }))).toEqual([
    { id: "n1", type: "testcase-node", position: { x: 0, y: 0 } },
    { id: "n2", type: "testcase-node", position: { x: 0, y: 120 } },
    { id: "n3", type: "testcase-node", position: { x: 0, y: 280 } },
  ]);
  expect(nodes.map((node) => node.data.orientation)).toEqual([
    "vertical",
    "vertical",
    "horizontal",
  ]);
  expect(nodes[1]?.data).toMatchObject({ title: "Go to", category: "web" });
  expect(nodes[1]?.data.node.type).toBe("web.goto");
  expect(nodes[1]?.data).not.toHaveProperty("problem");

  // The category comes from the catalog: the first part of a type id is not always its category.
  const editor = portalLogin();
  add(editor, "count", "string.length");
  expect(canvasNodes(mainOf(editor)).at(-1)?.data.category).toBe("data");
});

test("a pin says how it is drawn: label, color, shape, and whether it has an edge", () => {
  const editor = portalLogin();
  add(editor, "append", "list.append");
  const pinsOf = (id: string) =>
    canvasNodes(mainOf(editor)).find((node) => node.id === id)?.data.pins;
  const goTo = pinsOf("n2");
  expect(goTo).toContainEqual({
    kind: "exec",
    side: "input",
    id: "in",
    label: "in",
    collection: false,
    connected: true,
  });
  expect(goTo).toContainEqual({
    kind: "exec",
    side: "output",
    id: "on_failure",
    label: "on failure",
    collection: false,
    connected: false,
  });
  expect(goTo).toContainEqual({
    kind: "data",
    side: "input",
    id: "url",
    label: "url",
    element: "string",
    collection: false,
    connected: false,
  });
  // The type of list.append is free until an edge decides it; its list is drawn as a square.
  expect(pinsOf("append")).toContainEqual({
    kind: "data",
    side: "input",
    id: "list",
    label: "list",
    element: "variable",
    collection: true,
    connected: false,
  });
});

test("a node of a type the editor does not know is drawn without pins, with the reason", () => {
  const testcase = fixture("testcase.json") as { graphs: { main: { nodes: { type: string }[] } } };
  const second = testcase.graphs.main.nodes[1];
  if (second !== undefined) second.type = "web.teleport";
  const model = TestcaseModel.load(testcase, fixture("layout.json"));
  const node = canvasNodes(model.graph(main) ?? mainOf(portalLogin()))[1];
  expect(node?.data).toMatchObject({ title: "web.teleport", pins: [], problem: "unknown_type" });
});

test("an edge of the graph names the handles of its two pins and says how it is drawn", () => {
  const editor = portalLogin();
  expect(canvasEdges(mainOf(editor))).toEqual([
    {
      id: "n1.then>n2.in",
      source: "n1",
      sourceHandle: "output:then",
      target: "n2",
      targetHandle: "input:in",
      class: "edge-exec",
      markerEnd: "arrowclosed",
      data: { kind: "exec" },
    },
    {
      id: "n2.then>n3.in",
      source: "n2",
      sourceHandle: "output:then",
      target: "n3",
      targetHandle: "input:in",
      class: "edge-exec",
      markerEnd: "arrowclosed",
      data: { kind: "exec" },
    },
  ]);

  add(editor, "text", "web.get_text");
  add(editor, "log", "util.log");
  expect(
    editor.execute(...connectCommands(mainOf(editor), link("text.text", "log.message"))).ok,
  ).toBe(true);
  // A data edge has the color of its type and no arrow head.
  expect(canvasEdges(mainOf(editor))[2]).toEqual({
    id: "text.text>log.message",
    source: "text",
    sourceHandle: "output:text",
    target: "log",
    targetHandle: "input:message",
    class: "edge-data type-string",
    data: { kind: "data" },
  });
});

test("what did not change stays the same object, and what changed keeps what the canvas knows", () => {
  const editor = portalLogin();
  const nodes = canvasNodes(mainOf(editor)).map((node) => ({ ...node, selected: true, width: 80 }));
  const edges = canvasEdges(mainOf(editor)).map((edge) => ({ ...edge, selected: true }));

  expect(editor.execute(moveCommand(main, [{ id: "n1", position: { x: 9, y: 9 } }])).ok).toBe(true);
  const moved = canvasNodes(mainOf(editor), nodes);
  expect(moved[0]).not.toBe(nodes[0]);
  expect(moved[0]).toMatchObject({ position: { x: 9, y: 9 }, selected: true, width: 80 });
  expect(moved[1]).toBe(nodes[1]);
  expect(moved[2]).toBe(nodes[2]);
  expect(canvasEdges(mainOf(editor), edges)).toEqual(edges);
  expect(canvasEdges(mainOf(editor), edges)[0]).toBe(edges[0]);

  // Without its edge, the pins of n2 and n3 are drawn in another way; n1 is as before.
  const cut: Command = { type: "disconnect", graph: main, from: ["n2", "then"], to: ["n3", "in"] };
  expect(editor.execute(cut).ok).toBe(true);
  const after = canvasNodes(mainOf(editor), moved);
  expect(after[0]).toBe(moved[0]);
  expect(after[1]).not.toBe(moved[1]);
  expect(after[2]).not.toBe(moved[2]);
  expect(canvasEdges(mainOf(editor), edges)).toEqual([edges[0]]);
});

test("an edge drawn on the canvas becomes a connect command, which the model checks", () => {
  const editor = portalLogin();
  // Start has no execution input.
  expect(canConnect(mainOf(editor), link("n3.then", "n1.in"))).toBe(false);

  add(editor, "click", "web.click");
  const good = link("n3.then", "click.in");
  expect(canConnect(mainOf(editor), good)).toBe(true);
  const commands = connectCommands(mainOf(editor), good);
  expect(commands).toEqual([
    { type: "connect", graph: main, from: ["n3", "then"], to: ["click", "in"] },
  ]);
  expect(editor.execute(...commands).ok).toBe(true);
  // The same edge again is nothing to do.
  expect(connectCommands(mainOf(editor), good)).toEqual([]);
});

test("an edge drawn to a full pin takes the place of the edge that is there, in one step", () => {
  const editor = portalLogin();
  add(editor, "click", "web.click");
  // An execution output has one edge: n2.then goes to n3 now.
  const exec = link("n2.then", "click.in");
  expect(canConnect(mainOf(editor), exec)).toBe(true);
  const commands = connectCommands(mainOf(editor), exec);
  expect(commands).toEqual([
    { type: "disconnect", graph: main, from: ["n2", "then"], to: ["n3", "in"] },
    { type: "connect", graph: main, from: ["n2", "then"], to: ["click", "in"] },
  ]);
  expect(editor.execute(...commands).ok).toBe(true);
  expect(mainOf(editor).edges.map((edge) => edge.to[0])).toEqual(["n2", "click"]);
  expect(editor.undo()).toBe(true);
  expect(mainOf(editor).edges.map((edge) => edge.to[0])).toEqual(["n2", "n3"]);

  // A data input has one source.
  add(editor, "text", "web.get_text");
  add(editor, "other", "web.get_text");
  add(editor, "log", "util.log");
  expect(
    editor.execute(...connectCommands(mainOf(editor), link("text.text", "log.message"))).ok,
  ).toBe(true);
  const data = connectCommands(mainOf(editor), link("other.text", "log.message"));
  expect(data.map((command) => command.type)).toEqual(["disconnect", "connect"]);
  expect(editor.execute(...data).ok).toBe(true);
  expect(mainOf(editor).edgesOf({ node: "log", pin: "message", side: "input" })).toEqual([
    { kind: "data", from: ["other", "text"], to: ["log", "message"] },
  ]);
});

test("a connection that names no pins, or pins of the wrong side, becomes nothing", () => {
  const graph = mainOf(portalLogin());
  const none = { source: "n3", sourceHandle: null, target: "n1", targetHandle: null };
  const backwards = {
    source: "n3",
    sourceHandle: handleId("input", "in"),
    target: "n2",
    targetHandle: handleId("output", "then"),
  };
  for (const connection of [none, backwards]) {
    expect(canConnect(graph, connection)).toBe(false);
    expect(connectCommands(graph, connection)).toEqual([]);
  }
});

test("dragged nodes become one move command", () => {
  const editor = portalLogin();
  const command = moveCommand(main, [
    { id: "n1", position: { x: 15, y: -4 } },
    { id: "n3", position: { x: 220, y: 300 } },
  ]);
  expect(editor.execute(command).ok).toBe(true);
  expect(canvasNodes(mainOf(editor)).map((node) => node.position)).toEqual([
    { x: 15, y: -4 },
    { x: 0, y: 120 },
    { x: 220, y: 300 },
  ]);
});

test("the selected nodes turn together, and follow their graph again when they agree with it", () => {
  const editor = portalLogin();
  const directions = () => canvasNodes(mainOf(editor)).map((node) => node.data.orientation);
  const turn = (...ids: string[]): Command | undefined =>
    turnCommand(
      mainOf(editor),
      canvasNodes(mainOf(editor)).filter((node) => ids.includes(node.id)),
    );
  expect(turn()).toBeUndefined();

  // n2 is vertical, so both become horizontal: n3 already is.
  const first = turn("n2", "n3");
  expect(first).toMatchObject({ nodes: ["n2", "n3"], orientation: "horizontal" });
  expect(first !== undefined && editor.execute(first).ok).toBe(true);
  expect(directions()).toEqual(["vertical", "horizontal", "horizontal"]);

  // Back to the direction of the graph: the node keeps no direction of its own.
  const back = turn("n3");
  expect(back).toMatchObject({ nodes: ["n3"], orientation: null });
  expect(back !== undefined && editor.execute(back).ok).toBe(true);
  expect(directions()).toEqual(["vertical", "horizontal", "vertical"]);
  expect(mainOf(editor).layout?.nodes.n3).toEqual({ x: 0, y: 280 });
});

test("deleted nodes and edges become commands that run as one step", () => {
  const editor = portalLogin();
  const edges = canvasEdges(mainOf(editor));
  // n3 goes with its edge n2 > n3; the edge n1 > n2 was selected by itself.
  const commands = removeCommands(main, ["n3"], edges);
  expect(commands).toEqual([
    { type: "disconnect", graph: main, from: ["n1", "then"], to: ["n2", "in"] },
    { type: "remove_nodes", graph: main, nodes: ["n3"] },
  ]);
  expect(editor.execute(...commands).ok).toBe(true);
  expect(canvasEdges(mainOf(editor))).toEqual([]);
  expect(editor.undo()).toBe(true);
  expect(canvasEdges(mainOf(editor))).toHaveLength(2);
  expect(removeCommands(main, [], [])).toEqual([]);
});

const edgesOf = (editor: TestcaseEditor): string[] =>
  mainOf(editor).edges.map(({ from, to }) => `${from[0]}.${from[1]}>${to[0]}.${to[1]}`);

test("a node type dropped on an execution edge goes between its two ends, in one step", () => {
  const editor = portalLogin();
  const edge = canvasEdges(mainOf(editor))[1];
  const commands = dropCommands(editor.model, main, "web.click", { x: 10, y: 200 }, edge);
  expect(commands).toEqual([
    {
      type: "add_node",
      graph: main,
      node: { type: "web.click", id: "n4" },
      position: { x: 10, y: 200 },
    },
    { type: "disconnect", graph: main, from: ["n2", "then"], to: ["n3", "in"] },
    { type: "connect", graph: main, from: ["n2", "then"], to: ["n4", "in"] },
    { type: "connect", graph: main, from: ["n4", "then"], to: ["n3", "in"] },
  ]);
  expect(editor.execute(...commands).ok).toBe(true);
  expect(edgesOf(editor)).toEqual(["n1.then>n2.in", "n2.then>n4.in", "n4.then>n3.in"]);
  expect(mainOf(editor).layout?.nodes.n4).toEqual({ x: 10, y: 200 });

  expect(editor.undo()).toBe(true);
  expect(edgesOf(editor)).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);
  expect(mainOf(editor).node("n4")).toBeUndefined();
});

test("a node type dropped elsewhere, or without an execution input and output, is only added", () => {
  const editor = portalLogin();
  const edge = canvasEdges(mainOf(editor))[0];
  const added = (type: string): Command => ({
    type: "add_node",
    graph: main,
    node: { type },
    position: { x: 5, y: 6 },
  });
  expect(dropCommands(editor.model, main, "web.click", { x: 5, y: 6 })).toEqual([
    added("web.click"),
  ]);
  // A pure node has no execution pins; the Fail node has no execution output.
  expect(dropCommands(editor.model, main, "math.add", { x: 5, y: 6 }, edge)).toEqual([
    added("math.add"),
  ]);
  expect(dropCommands(editor.model, main, "flow.fail", { x: 5, y: 6 }, edge)).toEqual([
    added("flow.fail"),
  ]);
  // A type the editor does not know is refused by the model.
  expect(
    editor.execute(...dropCommands(editor.model, main, "web.teleport", { x: 0, y: 0 })).ok,
  ).toBe(false);
});

test("an edge dropped on the canvas adds a node and connects it to the first pin that takes it", () => {
  const editor = portalLogin();
  const at = { x: 0, y: 400 };
  // From a free execution output.
  const free = addConnectedCommands(editor.model, main, "web.click", at, {
    node: "n3",
    pin: "then",
    side: "output",
  });
  expect(free).toEqual([
    { type: "add_node", graph: main, node: { type: "web.click", id: "n4" }, position: at },
    { type: "connect", graph: main, from: ["n3", "then"], to: ["n4", "in"] },
  ]);

  // From a full execution output: the new edge takes the place of the old one.
  const full = addConnectedCommands(editor.model, main, "web.click", at, {
    node: "n1",
    pin: "then",
    side: "output",
  });
  expect(full?.map((command) => command.type)).toEqual(["add_node", "disconnect", "connect"]);
  expect(editor.execute(...(full ?? [])).ok).toBe(true);
  expect(edgesOf(editor)).toEqual(["n2.then>n3.in", "n1.then>n4.in"]);
  expect(editor.undo()).toBe(true);

  // Backwards, from an execution input: the new node runs before it.
  expect(
    addConnectedCommands(editor.model, main, "web.click", at, {
      node: "n2",
      pin: "in",
      side: "input",
    })?.[1],
  ).toEqual({ type: "connect", graph: main, from: ["n4", "then"], to: ["n2", "in"] });
});

test("an edge of data finds the input of its type, and a node without one is left out", () => {
  const editor = portalLogin();
  add(editor, "text", "web.get_text");
  const text = { node: "text", pin: "text", side: "output" } as const;
  const log = addConnectedCommands(editor.model, main, "util.log", { x: 0, y: 0 }, text);
  expect(log?.[1]).toEqual({
    type: "connect",
    graph: main,
    from: ["text", "text"],
    to: ["n5", "message"],
  });
  expect(editor.execute(...(log ?? [])).ok).toBe(true);
  // Add takes numbers and durations, not text; Start has no input at all.
  expect(
    addConnectedCommands(editor.model, main, "math.add", { x: 0, y: 0 }, text),
  ).toBeUndefined();
  expect(
    addConnectedCommands(editor.model, main, "flow.start", { x: 0, y: 0 }, text),
  ).toBeUndefined();
});

test("the start of a dragged edge names its pin, or nothing", () => {
  expect(dragStart({ nodeId: "n2", handleId: "output:then", handleType: "source" })).toEqual({
    node: "n2",
    pin: "then",
    side: "output",
  });
  expect(dragStart({ nodeId: "n2", handleId: "input:in", handleType: "target" })).toEqual({
    node: "n2",
    pin: "in",
    side: "input",
  });
  expect(dragStart({ nodeId: null, handleId: "input:in", handleType: "target" })).toBeUndefined();
  expect(dragStart({ nodeId: "n2", handleId: null, handleType: "source" })).toBeUndefined();
});
