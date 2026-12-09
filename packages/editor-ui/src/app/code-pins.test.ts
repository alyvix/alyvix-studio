// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel, type GraphRef, type Node } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { changedPins, codePinsOf, updatePins, type CodePins } from "./code-pins.js";

const main: GraphRef = { kind: "event", id: "main" };

/** A test case with the code nodes n2 and n3: the output `total` of n2 can feed `count` of n3. */
function withCodeNode(): TestcaseEditor {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const steps = [
    editor.execute({
      type: "add_node",
      graph: main,
      node: {
        id: "n2",
        type: "code.python",
        config: {
          inputs: [{ id: "count", type: "integer", description: "How many" }],
          outputs: [{ id: "total", type: "integer" }],
        },
      },
      position: { x: 0, y: 200 },
    }),
    editor.execute({
      type: "add_node",
      graph: main,
      node: {
        id: "n3",
        type: "code.python",
        config: { inputs: [{ id: "count", type: "integer" }], outputs: [] },
      },
      position: { x: 0, y: 400 },
    }),
  ];
  for (const step of steps) if (!step.ok) throw new Error(step.message);
  return editor;
}

const nodeOf = (editor: TestcaseEditor, id: string): Node | undefined =>
  editor.model.graph(main)?.node(id);

test("the pins of an answer of the runtime are read, and items of another shape left out", () => {
  expect(
    codePinsOf([
      { graph: "main", node: "n2", inputs: [{ id: "a", type: "string" }], outputs: [] },
      { graph: "main", node: "n3", inputs: "no", outputs: [] },
      { graph: "main", inputs: [], outputs: [] },
      "text",
    ]),
  ).toEqual([{ graph: "main", node: "n2", inputs: [{ id: "a", type: "string" }], outputs: [] }]);
  expect(codePinsOf(undefined)).toEqual([]);
});

test("pins differ when the id, the type or optional differ, not when only a description does", () => {
  const editor = withCodeNode();
  const node = nodeOf(editor, "n2");
  const same: CodePins = {
    graph: "main",
    node: "n2",
    inputs: [{ id: "count", type: "integer" }],
    outputs: [{ id: "total", type: "integer" }],
  };
  expect(changedPins([same], "main", node)).toBeUndefined();
  const optional = { ...same, inputs: [{ id: "count", type: "integer", optional: true }] };
  expect(changedPins([optional], "main", node)).toBe(optional);
  const renamed = { ...same, outputs: [{ id: "sum", type: "integer" }] };
  expect(changedPins([renamed], "main", node)).toBe(renamed);
  // Pins of another graph, of another node, or of a node that is not Python code, are not these.
  expect(changedPins([renamed], "fail", node)).toBeUndefined();
  expect(changedPins([renamed], "main", nodeOf(editor, "n3"))).toBeUndefined();
  expect(changedPins([{ ...renamed, node: "n1" }], "main", nodeOf(editor, "n1"))).toBeUndefined();
});

test("updating the pins is one step: the config takes them, keeps descriptions, and loses edges of pins that went", () => {
  const editor = withCodeNode();
  const connected = editor.execute({
    type: "connect",
    graph: main,
    from: ["n2", "total"],
    to: ["n3", "count"],
  });
  expect(connected.ok).toBe(true);
  const edgesBefore = editor.model.graph(main)?.edges.length ?? 0;
  const pins: CodePins = {
    graph: "main",
    node: "n2",
    inputs: [{ id: "count", type: "integer", optional: true }],
    outputs: [{ id: "sum", type: "integer" }],
  };
  const node = nodeOf(editor, "n2");
  if (node === undefined) throw new Error("no node n2");
  const result = editor.execute(updatePins(main, node, pins));
  expect(result.ok).toBe(true);
  expect(nodeOf(editor, "n2")?.config).toEqual({
    inputs: [{ id: "count", type: "integer", optional: true, description: "How many" }],
    outputs: [{ id: "sum", type: "integer" }],
  });
  expect(editor.model.graph(main)?.edges.length).toBe(edgesBefore - 1);
  expect(changedPins([pins], "main", nodeOf(editor, "n2"))).toBeUndefined();
  editor.undo();
  expect(nodeOf(editor, "n2")?.config?.["outputs"]).toEqual([{ id: "total", type: "integer" }]);
});
