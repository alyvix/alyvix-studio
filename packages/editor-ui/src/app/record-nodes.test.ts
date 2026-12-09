// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TestcaseEditor, TestcaseModel, type GraphRef } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import type { JsonObject } from "../host/index.js";
import { anchorOf, recordedAction, startAddress, type RecordingPlace } from "./record-nodes.js";

const fixtures = join(import.meta.dirname, "..", "..", "..", "..", "alyvix-alpha", "alyvix");
const fixture = (file: string): unknown =>
  JSON.parse(
    readFileSync(join(fixtures, "spec", "fixtures", "testcases", "portal_login", file), "utf8"),
  );

const main: GraphRef = { kind: "event", id: "main" };

/** Start (n1) at y 0, Go to (n2) at y 120, Fill (n3) at y 280, connected; n2 and n3 in g1. */
const portalLogin = (): TestcaseModel =>
  TestcaseModel.load(fixture("testcase.json"), fixture("layout.json"));

/** Sends the events of a recording to an editor, as the recorder does. */
function recordInto(model: TestcaseModel, options: Partial<RecordingPlace> = {}) {
  const editor = new TestcaseEditor(model);
  const graph = editor.model.graph(main);
  const anchor = graph === undefined ? undefined : anchorOf(graph, options.anchor);
  if (anchor === undefined) throw new Error("no anchor");
  let place: RecordingPlace = {
    graph: main,
    anchor,
    replaceRest: false,
    groupByPage: false,
    ids: new Map(),
    ...options,
  };
  return {
    editor,
    place: () => place,
    graph: () => {
      const view = editor.model.graph(main);
      if (view === undefined) throw new Error("the graph is missing");
      return view;
    },
    /** True when the event changed the test case. */
    send(params: JsonObject): boolean {
      const action = recordedAction(editor.model, place, params);
      if (action === undefined) return false;
      const result = editor.execute(...action.commands);
      if (!result.ok) throw new Error(result.message);
      place = action.place;
      return true;
    },
  };
}

const node = (id: string, type: string, inputs: JsonObject = {}): JsonObject => ({
  node: {
    id,
    type,
    inputs: Object.fromEntries(Object.entries(inputs).map(([key, value]) => [key, { value }])),
  },
});
const click = (id: string, text: string): JsonObject =>
  node(id, "web.click", { locator: { strategy: "text", text } });
const edgeIds = (view: { edges: readonly { from: readonly string[]; to: readonly string[] }[] }) =>
  view.edges.map(({ from, to }) => `${from.join(".")}>${to.join(".")}`);

test("a new recording starts at the end of the chain from Start", () => {
  const blank = TestcaseModel.blank().graph(main);
  const portal = portalLogin().graph(main);
  if (blank === undefined || portal === undefined) throw new Error("the graph is missing");
  expect(anchorOf(blank)).toBe("n1");
  expect(anchorOf(portal)).toBe("n3");
  expect(anchorOf(portal, "n2")).toBe("n2");
  expect(anchorOf(portal, "gone")).toBe("n3");
  expect(startAddress(blank)).toBe("");
});

test("each action becomes a node after the one before, connected, and the ids are kept in pairs", () => {
  const recording = recordInto(TestcaseModel.blank());
  expect(recording.send(node("rec_1", "web.goto", { url: "http://127.0.0.1/login" }))).toBe(true);
  expect(recording.send(node("rec_2", "web.expect_url", { url: "http://127.0.0.1/login" }))).toBe(
    true,
  );
  const graph = recording.graph();
  expect(graph.node("n2")).toMatchObject({ type: "web.goto" });
  expect(graph.node("n3")).toMatchObject({ type: "web.expect_url" });
  expect(edgeIds(graph)).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);
  expect(graph.layout?.nodes["n2"]).toEqual({ x: 0, y: 200 });
  expect(graph.layout?.nodes["n3"]).toEqual({ x: 0, y: 400 });
  expect([...recording.place().ids]).toEqual([
    ["rec_1", "n2"],
    ["rec_2", "n3"],
  ]);
  expect(startAddress(graph)).toBe("http://127.0.0.1/login");
});

test("an event that names an earlier node changes its inputs, unless the user deleted it", () => {
  const recording = recordInto(TestcaseModel.blank());
  recording.send(node("rec_1", "web.expect_url", { url: "http://127.0.0.1/a" }));
  recording.send({
    ...node("rec_1", "web.expect_url", { url: "http://127.0.0.1/b" }),
    replaces: "rec_1",
  });
  expect(recording.graph().nodes).toHaveLength(2);
  expect(recording.graph().node("n2")?.inputs).toEqual({ url: { value: "http://127.0.0.1/b" } });

  recording.editor.execute({ type: "remove_nodes", graph: main, nodes: ["n2"] });
  const before = recording.editor.model;
  expect(
    recording.send({
      ...node("rec_1", "web.expect_url", { url: "http://127.0.0.1/c" }),
      replaces: "rec_1",
    }),
  ).toBe(false);
  expect(recording.editor.model).toBe(before);
  // The next node goes after the anchor again: the node before it is gone.
  recording.send(click("rec_2", "OK"));
  expect(edgeIds(recording.graph())).toEqual(["n1.then>n2.in"]);
});

test("a text typed into a field that hides it reads a secret parameter, added once", () => {
  const recording = recordInto(TestcaseModel.blank());
  // More text in the field: the same node again, which names itself in `replaces`.
  const fill = (replaces?: string): JsonObject => ({
    node: {
      id: "rec_1",
      type: "web.fill",
      inputs: {
        locator: { value: { strategy: "label", name: "Password" } },
        value: { param: "password" },
      },
    },
    parameter: { name: "password", type: "secret" },
    ...(replaces === undefined ? {} : { replaces }),
  });
  recording.send(fill());
  recording.send(fill("rec_1"));
  expect(recording.graph().nodes).toHaveLength(2);
  expect(recording.editor.model.testcase.parameters).toEqual([
    { name: "password", type: "secret" },
  ]);
  expect(recording.graph().node("n2")?.inputs?.["value"]).toEqual({ param: "password" });
});

test("an event of another shape, or a node the model refuses, changes nothing", () => {
  const recording = recordInto(TestcaseModel.blank());
  expect(recording.send({ node: "web.click" })).toBe(false);
  expect(recording.send({ node: { id: 3, type: "web.click" } })).toBe(false);
  expect(() => recording.send(node("rec_1", "web.unknown"))).toThrow();
  expect(recording.graph().nodes).toHaveLength(1);
});

test("record from here: the nodes go after the node, and the rest follows them, moved away", () => {
  const recording = recordInto(portalLogin(), { anchor: "n2" });
  recording.send(click("rec_1", "Sign in"));
  recording.send(click("rec_2", "Continue"));
  const graph = recording.graph();
  expect(edgeIds(graph)).toEqual([
    "n1.then>n2.in",
    "n2.then>n4.in",
    "n4.then>n5.in",
    "n5.then>n3.in",
  ]);
  expect(graph.layout?.nodes["n4"]).toMatchObject({ x: 0, y: 320 });
  expect(graph.layout?.nodes["n5"]).toMatchObject({ x: 0, y: 520 });
  expect(graph.layout?.nodes["n3"]).toMatchObject({ y: 720 });
});

test("record from here, replacing the rest: the nodes that followed are left unplugged", () => {
  const recording = recordInto(portalLogin(), { anchor: "n2", replaceRest: true });
  recording.send(click("rec_1", "Sign in"));
  recording.send(click("rec_2", "Continue"));
  expect(edgeIds(recording.graph())).toEqual(["n1.then>n2.in", "n2.then>n4.in", "n4.then>n5.in"]);
  expect(recording.graph().node("n3")).toBeDefined();
});

test("grouped by page: a group per address reached, named by it", () => {
  const recording = recordInto(TestcaseModel.blank(), { groupByPage: true });
  recording.send(node("rec_1", "web.goto", { url: "http://127.0.0.1/login" }));
  recording.send(node("rec_2", "web.expect_url", { url: "http://127.0.0.1/login" }));
  recording.send(click("rec_3", "Sign in"));
  recording.send(node("rec_4", "web.expect_url", { url: "http://127.0.0.1/home" }));
  recording.send(click("rec_5", "Log out"));
  expect(recording.graph().groups).toEqual([
    { id: "g1", name: "http://127.0.0.1/login", nodes: ["n2", "n3", "n4"] },
    { id: "g2", name: "http://127.0.0.1/home", nodes: ["n5", "n6"] },
  ]);
});
