// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel, type GraphRef, type Node } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { componentsOf, newImageComponent, VISION_OBJECT } from "./components.js";
import { withDrawn, without } from "./surface.js";

const main: GraphRef = { kind: "event", id: "main" };
const picture = { width: 800, height: 500 };

function withVisionNode(config?: Record<string, unknown>): TestcaseEditor {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const added = editor.execute({
    type: "add_node",
    graph: main,
    node: { id: "n2", type: VISION_OBJECT, ...(config !== undefined && { config }) },
    position: { x: 0, y: 200 },
  });
  if (!added.ok) throw new Error(added.message);
  return editor;
}

function nodeOf(editor: TestcaseEditor): Node {
  const node = editor.model.graph(main)?.node("n2");
  if (node === undefined) throw new Error("The node is not in the graph.");
  return node;
}

test("a node without components has none, and a drawn one is an image the editor takes", () => {
  const editor = withVisionNode();
  const before = componentsOf(nodeOf(editor));
  expect(before).toEqual([]);

  const drawn = withDrawn(
    before ?? [],
    { x: 100, y: 80, width: 40, height: 20 },
    picture,
    newImageComponent("n2"),
  );
  const result = editor.execute({
    type: "update_node",
    graph: main,
    node: "n2",
    changes: { config: { components: drawn } },
  });
  expect(result.ok).toBe(true);
  expect(componentsOf(nodeOf(editor))).toEqual([
    {
      id: "c1",
      type: "image",
      rect: { x: 100, y: 80, width: 40, height: 20 },
      image: { template: "n2_c1.png", threshold: 0.9, colors: true },
    },
  ]);

  // Settings that are not the ones of a vision node are still refused.
  const small = { ...drawn[0], rect: { x: 0, y: 0, width: 2, height: 2 } };
  const refused = editor.execute({
    type: "update_node",
    graph: main,
    node: "n2",
    changes: { config: { components: [small] } },
  });
  expect(refused.ok).toBe(false);

  // The main can be deleted when it is alone: the node is as a new one again.
  const emptied = editor.execute({
    type: "update_node",
    graph: main,
    node: "n2",
    changes: { config: { components: without(drawn, 0) } },
  });
  expect(emptied.ok).toBe(true);
  expect(componentsOf(nodeOf(editor))).toEqual([]);

  editor.undo();
  expect(componentsOf(nodeOf(editor))).toHaveLength(1);
  editor.undo();
  expect(componentsOf(nodeOf(editor))).toEqual([]);
});

test("a second component of a node gets a region and a template of its own", () => {
  const create = newImageComponent("n2");
  const alone = withDrawn([], { x: 100, y: 80, width: 40, height: 20 }, picture, create);
  const [, sub] = withDrawn(alone, { x: 300, y: 200, width: 30, height: 30 }, picture, create);
  expect(sub).toMatchObject({ id: "c2", image: { template: "n2_c2.png" } });
  expect(sub?.region).toBeDefined();
});

test.each([
  ["not a list", { components: "c1" }],
  ["a component without a box", { components: [{ id: "c1", type: "image" }] }],
  [
    "a box that is not made of whole numbers",
    { components: [{ id: "c1", type: "image", rect: { x: 0.5, y: 0, width: 10, height: 10 } }] },
  ],
  [
    "a region without its box",
    {
      components: [
        {
          id: "c1",
          type: "image",
          rect: { x: 0, y: 0, width: 10, height: 10 },
          region: { unlimited: {} },
        },
      ],
    },
  ],
])("components that cannot be drawn are not read: %s", (_what, config) => {
  expect(componentsOf({ id: "n2", type: VISION_OBJECT, config })).toBeNull();
});
