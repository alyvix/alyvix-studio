// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import {
  collapsedGroups,
  TestcaseEditor,
  TestcaseModel,
  type Command,
  type GraphRef,
} from "./index.js";

const main: GraphRef = { kind: "event", id: "main" };

test("the pins of a collapsed group are the pins that edges across its border end at", () => {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const add = (id: string, type: string): Command => ({
    type: "add_node",
    graph: main,
    node: { id, type },
    position: { x: 0, y: 0 },
  });
  const connect = (from: string, to: string): Command => {
    const [fromNode = "", fromPin = ""] = from.split(".");
    const [toNode = "", toPin = ""] = to.split(".");
    return { type: "connect", graph: main, from: [fromNode, fromPin], to: [toNode, toPin] };
  };
  const result = editor.execute(
    add("read", "web.get_text"),
    add("len", "string.length"),
    add("show", "convert.to_string"),
    add("more", "convert.to_string"),
    add("open", "web.goto"),
    connect("n1.then", "read.in"),
    connect("read.then", "open.in"),
    connect("read.text", "len.text"),
    connect("len.length", "show.value"),
    connect("len.length", "more.value"),
    { type: "add_group", graph: main, group: { id: "box", name: "Box" }, nodes: ["read", "len"] },
    { type: "add_group", graph: main, group: { id: "open", name: "Open" }, nodes: ["show"] },
  );
  expect(result).toMatchObject({ ok: true });
  const graph = (): NonNullable<ReturnType<typeof editor.model.graph>> => {
    const found = editor.model.graph(main);
    if (found === undefined) throw new Error("the graph is missing");
    return found;
  };

  // A group that is not collapsed is drawn as its nodes.
  expect(collapsedGroups(graph())).toEqual([]);

  editor.execute({ type: "collapse_group", graph: main, group: "box", collapsed: true });
  const [box, ...others] = collapsedGroups(graph());
  expect(others).toEqual([]);
  expect(box?.group.id).toBe("box");
  // The edge inside the group gives no pin, and two edges from one output give one pin.
  expect(box?.pins).toEqual([
    { kind: "exec", side: "input", node: "read", pin: "in", title: "in" },
    { kind: "exec", side: "output", node: "read", pin: "then", title: "then" },
    { kind: "data", side: "output", node: "len", pin: "length", title: "length", type: "integer" },
  ]);
});
