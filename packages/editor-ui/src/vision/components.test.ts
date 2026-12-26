// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  TestcaseEditor,
  TestcaseModel,
  type GraphRef,
  type GraphView,
  type Node,
} from "@alyvix/graph-model";
import { expect, test } from "vitest";
import {
  clickHereCommands,
  componentsOf,
  hiddenPins,
  lostConnections,
  newImageComponent,
  typeHereCommands,
  VISION_OBJECT,
  type VisionComponent,
} from "./components.js";
import { withType } from "./component-list.js";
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

test("the canvas leaves out the pins of a sub that is not shown as pins, unless they have an edge", () => {
  const create = newImageComponent("n2");
  const components = [
    { x: 100, y: 80, width: 40, height: 20 },
    { x: 300, y: 200, width: 30, height: 30 },
    { x: 400, y: 200, width: 30, height: 30 },
  ].reduce<readonly VisionComponent[]>(
    (drawn, rect) => withDrawn(drawn, rect, picture, create),
    [],
  );
  const shown = components.map((component, index) =>
    index === 2 ? { ...component, expose_pins: true } : component,
  );
  const node: Node = { id: "n2", type: VISION_OBJECT, config: { components: shown } };
  expect([...hiddenPins(node)]).toEqual(["c2_area", "c2_point", "c2_scraped", "c2_extracted"]);
  expect(hiddenPins({ id: "n3", type: "web.click" }).size).toBe(0);

  // The pins are in the model whether they are shown or not.
  const editor = withVisionNode({ components: shown });
  const pins = editor.model.graph(main)?.pins("n2");
  const outputs = pins?.found === true ? pins.pins.map(({ id }) => id) : [];
  expect(outputs).toEqual(expect.arrayContaining(["c2_area", "c2_point", "c3_area"]));
  // An image has no text: only a text sub has the outputs of what it read.
  expect(outputs).not.toContain("c3_scraped");
});

test("a sub that is no longer a text loses the text it read, and the connection of it", () => {
  const create = newImageComponent("n2");
  const alone = withDrawn([], { x: 100, y: 80, width: 40, height: 20 }, picture, create);
  const images = withDrawn(alone, { x: 300, y: 200, width: 30, height: 30 }, picture, create);
  const components = withType(images, 1, "text", "n2", picture);
  const editor = withVisionNode({ components });
  const graph = (): GraphView => {
    const found = editor.model.graph(main);
    if (found === undefined) throw new Error("The graph is missing.");
    return found;
  };
  const wired = editor.execute(
    {
      type: "add_node",
      graph: main,
      node: { id: "n3", type: "vision.type_keys" },
      position: { x: 400, y: 200 },
    },
    {
      type: "add_node",
      graph: main,
      node: { id: "n4", type: "vision.click_at" },
      position: { x: 400, y: 400 },
    },
    { type: "connect", graph: main, from: ["n2", "c2_scraped"], to: ["n3", "text"] },
    { type: "connect", graph: main, from: ["n2", "c2_point"], to: ["n4", "point"] },
  );
  expect(wired.ok).toBe(true);
  const before = graph();
  expect(lostConnections(before, before, "n2")).toEqual([]);

  const asImage = editor.execute({
    type: "update_node",
    graph: main,
    node: "n2",
    changes: { config: { components: withType(components, 1, "image", "n2", picture) } },
  });
  expect(asImage.ok).toBe(true);
  // The point of the sub is still there, so its connection stays.
  expect(lostConnections(before, graph(), "n2")).toEqual([{ pin: "c2_scraped", to: "n3" }]);
  expect(lostConnections(before, undefined, "n2")).toHaveLength(2);
});

test("add click here: a click node beside the vision node, wired to the point, in one step", () => {
  const create = newImageComponent("n2");
  const alone = withDrawn([], { x: 100, y: 80, width: 40, height: 20 }, picture, create);
  const components = withDrawn(alone, { x: 300, y: 200, width: 30, height: 30 }, picture, create);
  const editor = withVisionNode({ components });
  const graph = (): GraphView => {
    const found = editor.model.graph(main);
    if (found === undefined) throw new Error("The graph is missing.");
    return found;
  };
  expect(editor.execute(...clickHereCommands(graph(), "n2", 1)).ok).toBe(true);
  expect(graph().node("n3")).toMatchObject({ type: "vision.click_at" });
  expect(graph().layout?.nodes["n3"]).toEqual({ x: 360, y: 200 });
  const edges = (): string[] =>
    graph().edges.map(({ from, to }) => `${from.join(".")}>${to.join(".")}`);
  expect(edges()).toEqual(["n2.c2_point>n3.point", "n2.then>n3.in"]);

  // The execution output of the vision node is taken now: the next click is not on it.
  expect(editor.execute(...clickHereCommands(graph(), "n2", 0)).ok).toBe(true);
  expect(edges()).toEqual(["n2.c2_point>n3.point", "n2.then>n3.in", "n2.main_point>n4.point"]);

  editor.undo();
  editor.undo();
  expect(edges()).toEqual([]);
  expect(graph().node("n3")).toBeUndefined();
  expect(clickHereCommands(graph(), "n2", 5)).toEqual([]);
});

test("add typing here: a click on the component, then a node that types, in one step", () => {
  const components = withDrawn(
    [],
    { x: 100, y: 80, width: 40, height: 20 },
    picture,
    newImageComponent("n2"),
  );
  const editor = withVisionNode({ components });
  const graph = (): GraphView => {
    const found = editor.model.graph(main);
    if (found === undefined) throw new Error("The graph is missing.");
    return found;
  };
  expect(editor.execute(...typeHereCommands(graph(), "n2", 0)).ok).toBe(true);
  expect(graph().node("n3")).toMatchObject({ type: "vision.click_at" });
  expect(graph().node("n4")).toMatchObject({ type: "vision.type_keys" });
  expect(graph().layout?.nodes["n4"]).toEqual({ x: 720, y: 200 });
  expect(graph().edges.map(({ from, to }) => `${from.join(".")}>${to.join(".")}`)).toEqual([
    "n2.main_point>n3.point",
    "n2.then>n3.in",
    "n3.then>n4.in",
  ]);

  editor.undo();
  expect(graph().nodes.map(({ id }) => id)).toEqual(["n1", "n2"]);
  expect(typeHereCommands(graph(), "n2", 5)).toEqual([]);
});

test("removing a sub takes the edges of its pins away in the same step", () => {
  const create = newImageComponent("n2");
  const alone = withDrawn([], { x: 100, y: 80, width: 40, height: 20 }, picture, create);
  const components = withDrawn(alone, { x: 300, y: 200, width: 30, height: 30 }, picture, create);
  const editor = withVisionNode({ components });
  const graph = editor.model.graph(main);
  if (graph === undefined) throw new Error("The graph is missing.");
  editor.execute(...clickHereCommands(graph, "n2", 1));
  editor.execute({
    type: "update_node",
    graph: main,
    node: "n2",
    changes: { config: { components: without(components, 1) } },
  });
  expect(editor.model.graph(main)?.edges.map(({ from }) => from.join("."))).toEqual(["n2.then"]);
  editor.undo();
  expect(editor.model.graph(main)?.edges).toHaveLength(2);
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
