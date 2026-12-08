// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TestcaseEditor, TestcaseModel, type GraphRef } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import {
  canConnect,
  canvasEdges,
  canvasNodes,
  connectCommand,
  handleId,
  moveCommand,
  removeCommands,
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
  expect(nodes[1]?.data.title).toBe("Go to");
  expect(nodes[1]?.data.node.type).toBe("web.goto");
  expect(nodes[1]?.data.pins).toContainEqual({
    kind: "data",
    side: "input",
    id: "url",
    type: "string",
  });
  expect(nodes[1]?.data).not.toHaveProperty("problem");
});

test("a node of a type the editor does not know is drawn without pins, with the reason", () => {
  const testcase = fixture("testcase.json") as { graphs: { main: { nodes: { type: string }[] } } };
  const second = testcase.graphs.main.nodes[1];
  if (second !== undefined) second.type = "web.teleport";
  const model = TestcaseModel.load(testcase, fixture("layout.json"));
  const node = canvasNodes(model.graph(main) ?? mainOf(portalLogin()))[1];
  expect(node?.data).toMatchObject({ title: "web.teleport", pins: [], problem: "unknown_type" });
});

test("an edge of the graph names the handles of its two pins", () => {
  expect(canvasEdges(mainOf(portalLogin()))).toEqual([
    {
      id: "n1.then>n2.in",
      source: "n1",
      sourceHandle: "output:then",
      target: "n2",
      targetHandle: "input:in",
      data: { kind: "exec" },
    },
    {
      id: "n2.then>n3.in",
      source: "n2",
      sourceHandle: "output:then",
      target: "n3",
      targetHandle: "input:in",
      data: { kind: "exec" },
    },
  ]);
});

test("an edge drawn on the canvas becomes a connect command, which the model checks", () => {
  const editor = portalLogin();
  const drawn = {
    source: "n3",
    sourceHandle: handleId("output", "then"),
    target: "n1",
    targetHandle: handleId("input", "in"),
  };
  // Start has no execution input.
  expect(canConnect(mainOf(editor), drawn)).toBe(false);

  editor.execute({
    type: "add_node",
    graph: main,
    node: { type: "web.click", id: "click" },
    position: { x: 0, y: 0 },
  });
  const good = { ...drawn, target: "click" };
  expect(canConnect(mainOf(editor), good)).toBe(true);
  const command = connectCommand(main, good);
  expect(command).toEqual({
    type: "connect",
    graph: main,
    from: ["n3", "then"],
    to: ["click", "in"],
  });
  expect(command !== undefined && editor.execute(command).ok).toBe(true);
  expect(canConnect(mainOf(editor), good)).toBe(false);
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
    expect(connectCommand(main, connection)).toBeUndefined();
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
