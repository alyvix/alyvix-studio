// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { createTranslator } from "../i18n/index.js";
import { groupNamesOf, groupsByNode, placeKey, placeName, spanName } from "./names.js";

const { t } = createTranslator();

test("the span of an event graph has the name of its tab, any other span its own", () => {
  expect(spanName({ kind: "graph", name: "main" }, t)).toBe("Main");
  expect(spanName({ kind: "graph", name: "The whole order" }, t)).toBe("The whole order");
  expect(spanName({ kind: "node", name: "main" }, t)).toBe("main");
});

test("a place says the graph as its tab does and the node as its block does", () => {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const made = editor.execute(
    { type: "add_function", function: { id: "fn1", name: "Log in" } },
    {
      type: "add_node",
      graph: { kind: "function", id: "fn1" },
      node: { id: "n7", type: "web.click" },
      position: { x: 0, y: 0 },
    },
  );
  expect(made.ok).toBe(true);
  const place = (graph?: string, node?: string) => placeName(editor.model, { graph, node }, t);
  expect(place("fn1", "n7")).toBe("Log in › Click 7");
  expect(place("main", "n1")).toBe("Main › Start");
  expect(place("fail")).toBe("Fail");
  // What the runtime found before the node or the function went away.
  expect(place("main", "n9")).toBe("Main › a node that is no longer in the test case");
  expect(place("fn9", "n1")).toBe("a function that is no longer in the test case");
  // A problem of the test case as a whole.
  expect(place()).toBe("");
});

test("every node of a group names its group, in an event graph and in a function", () => {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const fn1 = { kind: "function", id: "fn1" } as const;
  const main = { kind: "event", id: "main" } as const;
  const made = editor.execute(
    { type: "add_function", function: { id: "fn1", name: "Log in" } },
    {
      type: "add_node",
      graph: fn1,
      node: { id: "n7", type: "web.click" },
      position: { x: 0, y: 0 },
    },
    {
      type: "add_node",
      graph: main,
      node: { id: "n7", type: "web.click" },
      position: { x: 0, y: 0 },
    },
    {
      type: "add_node",
      graph: main,
      node: { id: "n8", type: "web.click" },
      position: { x: 0, y: 0 },
    },
    { type: "add_group", graph: fn1, group: { id: "g1", name: "Form" }, nodes: ["n7"] },
    { type: "add_group", graph: main, group: { id: "g1", name: "Menu" }, nodes: ["n8"] },
  );
  expect(made.ok).toBe(true);
  const groups = groupsByNode(editor.model);
  expect(groups.get(placeKey("fn1", "n7"))?.name).toBe("Form");
  expect(groups.get(placeKey("main", "n8"))?.name).toBe("Menu");
  expect(groups.get(placeKey("main", "n7"))).toBeUndefined();

  // The spans of a run, as its list has them: what a node of a group calls is in the group too,
  // and the span of a measured group names the group by itself.
  const span = (depth: number, kind: "graph" | "node" | "group", graph: string, node?: string) => ({
    depth,
    kind,
    graph,
    node,
    name: kind === "group" ? "Measured" : "",
  });
  const spans = [
    span(0, "graph", "main"),
    span(1, "node", "main", "n7"),
    span(1, "node", "main", "n8"),
    span(2, "node", "fn1", "n9"),
    span(1, "group", "main"),
    span(2, "node", "main", "n7"),
    span(1, "node", "main", "n7"),
  ];
  expect(groupNamesOf(editor.model, spans)).toEqual([
    undefined,
    undefined,
    "Menu",
    "Menu",
    undefined,
    "Measured",
    undefined,
  ]);
});
