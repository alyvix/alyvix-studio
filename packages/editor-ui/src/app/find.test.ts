// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { findNodes, MAX_FOUND } from "./find.js";

const fixtures = join(import.meta.dirname, "..", "..", "..", "..", "alyvix-alpha", "alyvix");
const fixture = (file: string): unknown =>
  JSON.parse(
    readFileSync(join(fixtures, "spec", "fixtures", "testcases", "portal_login", file), "utf8"),
  );

/** Start (n1), Go to (n2, measure open_login), Fill (n3, locator by the label Password). */
const model = TestcaseModel.load(fixture("testcase.json"), fixture("layout.json"));
const ids = (query: string, from = model) =>
  findNodes(from, query).map(({ graph, node }) => `${graph.id}/${node}`);

test("finds a node by its name, its type, its locator and its measure, in every graph", () => {
  expect(ids("go to")).toEqual(["main/n2"]);
  // The automatic name of a node without a title.
  expect(ids("fill 3")).toEqual(["main/n3"]);
  expect(ids("web.fill")).toEqual(["main/n3"]);
  expect(ids("password")).toEqual(["main/n3"]);
  expect(ids("OPEN_LOGIN")).toEqual(["main/n2"]);
  expect(ids("start")).toEqual(["main/n1", "fail/f1", "exit/e1"]);
  // Every word must be there.
  expect(ids("fill password")).toEqual(["main/n3"]);
  expect(ids("fill login")).toEqual([]);
  expect(ids("   ")).toEqual([]);
  expect(findNodes(model, "fill")[0]).toEqual({
    graph: { kind: "event", id: "main" },
    node: "n3",
    name: "Fill 3",
    type: "Fill",
  });
});

test("finds a node inside a function, by the name of the function it calls, and not too many", () => {
  const editor = new TestcaseEditor(model);
  const made = editor.execute(
    { type: "add_function", function: { id: "login", name: "Sign in" } },
    {
      type: "add_node",
      graph: { kind: "event", id: "main" },
      node: { id: "call", type: "flow.call_function", config: { function: "login" } },
      position: { x: 0, y: 0 },
    },
  );
  expect(made.ok).toBe(true);
  expect(ids("sign in", editor.model)).toEqual(["main/call"]);
  expect(findNodes(editor.model, "call function")[0]).toMatchObject({
    name: "Sign in call",
    type: "Call function: Sign in",
  });
  expect(ids("function entry", editor.model)).toEqual(["login/n1"]);

  const many = Array.from({ length: MAX_FOUND + 5 }, (_unused, index) => ({
    type: "add_node" as const,
    graph: { kind: "event" as const, id: "main" as const },
    node: { type: "flow.delay" },
    position: { x: index, y: 0 },
  }));
  expect(editor.execute(...many).ok).toBe(true);
  expect(findNodes(editor.model, "delay")).toHaveLength(MAX_FOUND);
});
