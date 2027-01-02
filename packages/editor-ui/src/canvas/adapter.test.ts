// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  calledFunction,
  TestcaseEditor,
  TestcaseModel,
  type Command,
  type GraphRef,
} from "@alyvix/graph-model";
import { expect, test } from "vitest";
import {
  actionsOf,
  addConnectedCommands,
  canConnect,
  canvasEdges,
  canvasNodes,
  connectCommands,
  dragStart,
  dropCommands,
  groupOf,
  handleId,
  moveCommand,
  nodesBehind,
  removeCommands,
  rerouteCommands,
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
  expect(nodes[1]?.data).toMatchObject({ title: "Go to 2", typeLine: "Go to", category: "web" });
  // A screen reader gets the name and the type.
  expect(nodes[1]?.ariaLabel).toBe("Go to 2, Go to");
  expect(nodes[1]?.data).toHaveProperty("node.type", "web.goto");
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
    type: "string",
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
    type: "list<T>",
    collection: true,
    connected: false,
  });
});

test("a vision node shows the pins of a sub when the sub says so, or when they have an edge", () => {
  const editor = portalLogin();
  const box = (x: number) => ({ x, y: 10, width: 20, height: 20 });
  const unlimited = { left: false, up: false, right: false, down: false };
  const region = { rect: { x: 0, y: 0, width: 400, height: 100 }, unlimited };
  const components = [
    { id: "main", type: "rectangle", rect: box(10) },
    { id: "a", type: "rectangle", rect: box(50), region },
    { id: "b", type: "rectangle", rect: box(90), region, expose_pins: true },
  ].map((component) => ({
    ...component,
    rectangle: { width: { min: 10, max: 30 }, height: { min: 10, max: 30 } },
  }));
  const shownPins = () =>
    canvasNodes(mainOf(editor))
      .find((node) => node.id === "v")
      ?.data.pins.filter((pin) => pin.side === "output" && pin.kind === "data")
      .map((pin) => pin.id);
  const vision: Command = {
    type: "add_node",
    graph: main,
    node: { id: "v", type: "vision.object", config: { components } },
    position: { x: 0, y: 0 },
  };
  expect(editor.execute(vision).ok).toBe(true);
  const fixed = ["found", "main_area", "main_point", "sub_areas", "sub_points", "sub_scraped"];
  expect(shownPins()).toEqual([...fixed, "measure", "b_area", "b_point"]);

  add(editor, "click", "vision.click_at");
  const wire = connectCommands(mainOf(editor), link("v.a_point", "click.point"));
  expect(editor.execute(...wire).ok).toBe(true);
  // The pins keep the order of the descriptor: the areas, then the points. A rectangle has
  // no text, so no pin of a text.
  expect(shownPins()).toEqual([...fixed, "measure", "b_area", "a_point", "b_point"]);
});

test("a data input without an edge carries the small editor of its literal", () => {
  const editor = portalLogin();
  const literalOf = (pin: string) =>
    canvasNodes(mainOf(editor))
      .find((node) => node.id === "n2")
      ?.data.pins.find((found) => found.side === "input" && found.id === pin)?.literal;
  expect(literalOf("wait_until")).toEqual({
    kind: "enum",
    value: "domcontentloaded",
    values: ["domcontentloaded", "load", "networkidle"],
  });
  // A template is not a literal.
  expect(literalOf("url")).toBeUndefined();

  add(editor, "text", "string.concat");
  expect(
    editor.execute({ type: "connect", graph: main, from: ["text", "text"], to: ["n2", "url"] }).ok,
  ).toBe(true);
  expect(
    editor.execute({
      type: "set_input",
      graph: main,
      node: "n2",
      input: "wait_until",
      source: { value: "load" },
    }).ok,
  ).toBe(true);
  expect(literalOf("wait_until")).toMatchObject({ value: "load" });
  expect(
    editor.execute({
      type: "set_input",
      graph: main,
      node: "n2",
      input: "url",
      source: { value: "https://example.com" },
    }).ok,
  ).toBe(true);
  // An input with an edge takes its value from the edge.
  expect(literalOf("url")).toBeUndefined();
});

test("a node of a type the editor does not know is drawn without pins, with the reason", () => {
  const testcase = fixture("testcase.json") as { graphs: { main: { nodes: { type: string }[] } } };
  const second = testcase.graphs.main.nodes[1];
  if (second !== undefined) second.type = "web.teleport";
  const model = TestcaseModel.load(testcase, fixture("layout.json"));
  const node = canvasNodes(model.graph(main) ?? mainOf(portalLogin()))[1];
  expect(node?.data).toMatchObject({
    title: "web.teleport 2",
    typeLine: "web.teleport",
    pins: [],
    problem: "unknown_type",
  });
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
      ariaLabel: "Start → Go to 2",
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
      ariaLabel: "Go to 2 → Fill 3",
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
    ariaLabel: "Get text text → Log log",
    data: { kind: "data" },
  });
});

test("what did not change stays the same object, and what changed keeps what the canvas knows", () => {
  const editor = portalLogin();
  const nodes = canvasNodes(mainOf(editor)).map((node) => ({ ...node, selected: true, width: 80 }));
  const edges = canvasEdges(mainOf(editor)).map((edge) => ({ ...edge, selected: true }));

  const first = moveCommand(mainOf(editor), [{ id: "n1", position: { x: 9, y: 9 } }]);
  expect(editor.execute(first).ok).toBe(true);
  const moved = canvasNodes(mainOf(editor), nodes);
  expect(moved[0]).not.toBe(nodes[0]);
  expect(moved[0]).toMatchObject({ position: { x: 9, y: 9 }, selected: true, width: 80 });
  // A moved node shows the same: its pins are where they were in it.
  expect(moved[0]?.data).toBe(nodes[0]?.data);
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
  expect(after[1]?.data).not.toBe(moved[1]?.data);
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
  const command = moveCommand(mainOf(editor), [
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
  const commands = removeCommands(mainOf(editor), ["n3"], edges);
  expect(commands).toEqual([
    { type: "disconnect", graph: main, from: ["n1", "then"], to: ["n2", "in"] },
    { type: "remove_nodes", graph: main, nodes: ["n3"] },
  ]);
  expect(editor.execute(...commands).ok).toBe(true);
  expect(canvasEdges(mainOf(editor))).toEqual([]);
  expect(editor.undo()).toBe(true);
  expect(canvasEdges(mainOf(editor))).toHaveLength(2);
  expect(removeCommands(mainOf(editor), [], [])).toEqual([]);
});

test("a delete leaves the Start node where it is, and says why when it is the only one", () => {
  const editor = portalLogin();
  // Everything selected: the Start node (n1) stays, the others go.
  const commands = removeCommands(mainOf(editor), ["n1", "n2", "n3"], []);
  expect(commands).toEqual([{ type: "remove_nodes", graph: main, nodes: ["n2", "n3"] }]);
  expect(editor.execute(...commands).ok).toBe(true);
  const alone = editor.execute(...removeCommands(mainOf(editor), ["n1"], []));
  expect(alone).toMatchObject({ ok: false, reason: "fixed_node" });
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

/** The login fixture with its group Login (g1: n2 and n3) collapsed. */
function collapsedLogin(): TestcaseEditor {
  const editor = portalLogin();
  const collapse: Command = { type: "collapse_group", graph: main, group: "g1", collapsed: true };
  expect(editor.execute(collapse).ok).toBe(true);
  return editor;
}

test("a collapsed group is one node, with a pin where an edge crosses its border", () => {
  const editor = collapsedLogin();
  const nodes = canvasNodes(mainOf(editor));
  expect(nodes.map(({ id, type, position }) => ({ id, type, position }))).toEqual([
    { id: "n1", type: "testcase-node", position: { x: 0, y: 0 } },
    // Where its nodes have their corner: the first of them is at (0, 120).
    { id: "group:g1", type: "testcase-group", position: { x: 0, y: 120 } },
  ]);
  expect(nodes[1]?.data).toMatchObject({
    title: "Login",
    category: "group",
    orientation: "vertical",
    pins: [{ kind: "exec", side: "input", id: "n2.in", label: "in", connected: true }],
  });
  expect(groupOf("group:g1")).toBe("g1");
  expect(groupOf("n1")).toBeUndefined();

  // The edge from outside ends at the group; the edge between its nodes is not drawn.
  expect(canvasEdges(mainOf(editor))).toMatchObject([
    {
      id: "n1.then>n2.in",
      source: "n1",
      sourceHandle: "output:then",
      target: "group:g1",
      targetHandle: "input:n2.in",
    },
  ]);

  // Opened again, the edge goes back to the node: it is not the edge the canvas had.
  const before = canvasEdges(mainOf(editor));
  expect(editor.undo()).toBe(true);
  const after = canvasEdges(mainOf(editor), before);
  expect(after).toHaveLength(2);
  expect(after[0]).toMatchObject({ target: "n2", targetHandle: "input:in" });
});

test("a handle of a collapsed group stands for the pin of the node inside", () => {
  const editor = collapsedLogin();
  const graph = mainOf(editor);
  const toGroup = {
    source: "n1",
    sourceHandle: "output:then",
    target: "group:g1",
    targetHandle: "input:n2.in",
  };
  expect(canConnect(graph, toGroup)).toBe(true);
  // The edge is already there.
  expect(connectCommands(graph, toGroup)).toEqual([]);
  expect(canConnect(graph, { ...toGroup, targetHandle: "input:in" })).toBe(false);
  expect(dragStart({ nodeId: "group:g1", handleId: "input:n2.in", handleType: "target" })).toEqual({
    node: "n2",
    pin: "in",
    side: "input",
  });
});

test("a collapsed group moves and goes away with its nodes, and does not turn", () => {
  const editor = collapsedLogin();
  const graph = mainOf(editor);
  const boxes = canvasNodes(graph);
  expect(turnCommand(graph, boxes)).toMatchObject({ nodes: ["n1"] });
  expect(turnCommand(graph, boxes.slice(1))).toBeUndefined();

  // Each node goes as far as the group did: 50 to the right and 30 down.
  const from = boxes[1]?.position ?? { x: 0, y: 0 };
  const move = moveCommand(graph, [
    { id: "group:g1", position: { x: from.x + 50, y: from.y + 30 } },
  ]);
  expect(move).toMatchObject({
    positions: { n2: { x: 50, y: 150 }, n3: { x: 50, y: 310 } },
  });
  expect(editor.execute(move).ok).toBe(true);
  expect(canvasNodes(mainOf(editor))[1]?.position).toEqual({ x: from.x + 50, y: from.y + 30 });

  expect(nodesBehind(graph, ["n1", "group:g1"])).toEqual(["n1", "n2", "n3"]);
  expect(removeCommands(mainOf(editor), ["group:g1"], canvasEdges(mainOf(editor)))).toEqual([
    { type: "remove_nodes", graph: main, nodes: ["n2", "n3"] },
  ]);
});

test("the context menu offers what can be done with a node or a group", () => {
  const editor = portalLogin();
  expect(actionsOf(mainOf(editor), "n1", ["n1"])).toEqual(["turn", "group", "create_function"]);
  // n2 is in a group already: the group takes n1, or gets a group inside it for n1.
  expect(actionsOf(mainOf(editor), "n1", ["n1", "n2"])).toEqual([
    "turn",
    "join_group",
    "subgroup",
    "create_function",
  ]);
  // One node of a group can be a group inside it, or leave the group; all its nodes are the
  // group itself, which lies in no group that it could leave.
  expect(actionsOf(mainOf(editor), "n2", ["n2"])).toEqual([
    "turn",
    "nest_group",
    "leave_group",
    "create_function",
  ]);
  expect(actionsOf(mainOf(editor), "n2", ["n2", "n3"])).toEqual([
    "turn",
    "wrap_groups",
    "create_function",
  ]);
  expect(actionsOf(mainOf(editor), "group:g1", [])).toEqual(["collapse", "ungroup"]);
  expect(actionsOf(mainOf(editor), "group:g1", ["n2", "n3", "n1"])).toEqual([
    "collapse",
    "ungroup",
    "join_group",
    "subgroup",
    "wrap_groups",
  ]);
  // A group with a group inside it closes alone, or with that group.
  const inner: Command = {
    type: "add_group",
    graph: main,
    group: { id: "inner", name: "Inner", parent: "g1" },
    nodes: ["n3"],
  };
  const nested = portalLogin();
  expect(nested.execute(inner).ok).toBe(true);
  expect(actionsOf(mainOf(nested), "group:g1", [])).toEqual([
    "collapse",
    "collapse_all",
    "ungroup",
  ]);
  // The group inside can leave the group around it.
  expect(actionsOf(mainOf(nested), "group:inner", ["n3"])).toEqual([
    "collapse",
    "ungroup",
    "nest_group",
    "leave_group",
  ]);
  nested.execute({ type: "collapse_group", graph: main, group: "g1", collapsed: true });
  expect(actionsOf(mainOf(nested), "group:g1", [])).toEqual(["expand", "expand_all", "ungroup"]);
  expect(actionsOf(mainOf(editor), "group:none", [])).toEqual([]);
  expect(actionsOf(mainOf(editor), "none", [])).toEqual([]);
  expect(actionsOf(mainOf(collapsedLogin()), "group:g1", [])).toEqual(["expand", "ungroup"]);

  const toFunction: Command = {
    type: "function_from_nodes",
    graph: main,
    nodes: ["n2", "n3"],
    function: { id: "login", name: "Login" },
  };
  const made = editor.execute(toFunction);
  const call = made.ok ? (made.created[1] ?? "") : "";
  expect(actionsOf(mainOf(editor), call, [call])).toEqual([
    "turn",
    "group",
    "create_function",
    "open_function",
    "expand_function",
  ]);
  const node = mainOf(editor).node(call);
  expect(node !== undefined && calledFunction(node)).toBe("login");
  // The node has the name of its function, until the user gives it a title of its own.
  const drawn = () => canvasNodes(mainOf(editor)).at(-1)?.data;
  expect(drawn()).toMatchObject({ title: "Login 4", typeLine: "Call function: Login" });
  const rename: Command = {
    type: "update_function",
    function: "login",
    changes: { name: "Sign in" },
  };
  expect(editor.execute(rename).ok).toBe(true);
  expect(drawn()).toMatchObject({ title: "Sign in 4", typeLine: "Call function: Sign in" });
  const title: Command = {
    type: "update_node",
    graph: main,
    node: call,
    changes: { title: "Enter the shop" },
  };
  expect(editor.execute(title).ok).toBe(true);
  expect(drawn()).toMatchObject({ title: "Enter the shop", typeLine: "Call function: Sign in" });
  const start = mainOf(editor).node("n1");
  expect(start !== undefined && calledFunction(start)).toBeUndefined();
});

test("a reroute point on an edge takes the edge through it, as one step, for both kinds", () => {
  const editor = portalLogin();
  add(editor, "read", "web.get_attribute");
  add(editor, "use", "web.get_attribute");
  const text: Command = {
    type: "connect",
    graph: main,
    from: ["read", "value"],
    to: ["use", "name"],
  };
  expect(editor.execute(text).ok).toBe(true);
  const edges = canvasEdges(mainOf(editor));
  const edgeWithId = (id: string) => {
    const found = edges.find((edge) => edge.id === id);
    if (found === undefined) throw new Error(`no edge ${id}`);
    return found;
  };

  const data = rerouteCommands(editor.model, main, edgeWithId("read.value>use.name"), {
    x: 5,
    y: 6,
  });
  // Five nodes are there: the point gets the next free id.
  expect(editor.execute(...data)).toEqual({ ok: true, created: ["n6"] });
  expect(mainOf(editor).node("n6")?.type).toBe("flow.reroute");
  expect(mainOf(editor).layout?.nodes["n6"]).toEqual({ x: 5, y: 6 });
  const wires = mainOf(editor).edges.map(({ from, to }) => `${from.join(".")}>${to.join(".")}`);
  expect(wires).toContain("read.value>n6.value");
  expect(wires).toContain("n6.value>use.name");
  expect(wires).not.toContain("read.value>use.name");

  const exec = rerouteCommands(editor.model, main, edgeWithId("n2.then>n3.in"), { x: 0, y: 0 });
  expect(editor.execute(...exec).ok).toBe(true);
  expect(mainOf(editor).node("n7")?.type).toBe("flow.reroute_exec");
  expect(mainOf(editor).edgesOf({ node: "n7", pin: "then", side: "output" })).toEqual([
    { kind: "exec", from: ["n7", "then"], to: ["n3", "in"] },
  ]);
});

test("a comment box has the size the user gave it, or a size of its own", () => {
  const editor = portalLogin();
  add(editor, "note", "flow.comment");
  expect(canvasNodes(mainOf(editor)).find((box) => box.id === "note")).toMatchObject({
    width: 240,
    height: 120,
  });
  const resize: Command = {
    type: "resize_node",
    graph: main,
    node: "note",
    position: { x: 0, y: 0 },
    width: 300,
    height: 90,
  };
  expect(editor.execute(resize).ok).toBe(true);
  const nodes = canvasNodes(mainOf(editor));
  expect(nodes.find((box) => box.id === "note")).toMatchObject({ width: 300, height: 90 });
  // Other nodes are as large as their content.
  expect(nodes.find((box) => box.id === "n2")).not.toHaveProperty("width");
});

test("a new node has the settings its type needs, and its type line shows what they name", () => {
  const editor = portalLogin();
  const add = (type: string, config?: Record<string, unknown>) => {
    const result = editor.execute({
      type: "add_node",
      graph: main,
      node: config === undefined ? { type } : { type, config },
      position: { x: 0, y: 400 },
    });
    if (!result.ok) throw new Error(result.message);
    return result.created[0] ?? "";
  };
  const literal = add("data.literal");
  const code = add("code.python");
  const set = add("data.set_variable", { variable: "retries" });
  const unnamed = add("data.get_variable");

  const graph = mainOf(editor);
  expect(graph.node(literal)?.config).toEqual({ type: "string", value: "" });
  expect(graph.node(code)?.config).toEqual({ inputs: [], outputs: [] });
  const types = new Map(canvasNodes(graph, []).map((box) => [box.id, box.data.typeLine]));
  expect(types.get(set)).toBe("Set variable: retries");
  expect(types.get(unnamed)).toBe("Get variable");
  expect(types.get(literal)).toBe("Literal");

  editor.execute({
    type: "update_node",
    graph: main,
    node: literal,
    changes: { config: { type: "integer", value: 42 } },
  });
  const changed = canvasNodes(mainOf(editor), []).find((box) => box.id === literal);
  expect(changed?.data.typeLine).toBe("Literal: 42");
});

test("a call without a function offers the functions by name, until it has one", () => {
  const editor = portalLogin();
  add(editor, "call", "flow.call_function");
  const drawn = () => canvasNodes(mainOf(editor)).find(({ id }) => id === "call")?.data;
  // No function yet: the node has an empty list, and says how to make one.
  expect(drawn()).toMatchObject({ typeLine: "Call function", functions: [] });

  const made = editor.execute({ type: "add_function", function: { id: "login", name: "Log in" } });
  expect(made.ok).toBe(true);
  expect(drawn()).toHaveProperty("functions", [{ id: "login", name: "Log in" }]);
  // The node on the canvas is drawn again when the list changes, and only then.
  const before = canvasNodes(mainOf(editor));
  expect(canvasNodes(mainOf(editor), before)).toEqual(before);
  editor.execute({ type: "update_function", function: "login", changes: { name: "Sign in" } });
  const after = canvasNodes(mainOf(editor), before);
  expect(after.find(({ id }) => id === "call")).not.toBe(before.find(({ id }) => id === "call"));
  expect(after.find(({ id }) => id === "n2")).toBe(before.find(({ id }) => id === "n2"));

  const chosen: Command = {
    type: "update_node",
    graph: main,
    node: "call",
    changes: { config: { function: "login" } },
  };
  expect(editor.execute(chosen).ok).toBe(true);
  expect(drawn()).toMatchObject({ title: "Sign in call", typeLine: "Call function: Sign in" });
  expect(drawn()).not.toHaveProperty("functions");
  // Any other node never has the list.
  expect(canvasNodes(mainOf(editor))[1]?.data).not.toHaveProperty("functions");
});
