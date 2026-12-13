// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseModel, type Testcase } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { differencesOf } from "./revision-compare.js";

const blank = TestcaseModel.blank();
type Graph = Testcase["graphs"]["main"];

/** The blank test case with these nodes and edges in Main, and these functions. */
function withMain(
  nodes: Graph["nodes"],
  edges: Graph["edges"] = [],
  functions: Testcase["functions"] = {},
): TestcaseModel {
  const { graphs } = blank.testcase;
  return blank.changed(
    { ...blank.testcase, graphs: { ...graphs, main: { ...graphs.main, nodes, edges } }, functions },
    blank.layout,
  );
}

const start = blank.testcase.graphs.main.nodes;
const goTo = (id: string, url: string): Graph["nodes"][number] => ({
  id,
  type: "web.goto",
  config: { url },
});

test("a node only in theirs is removed, only in yours added, and one with other content changed", () => {
  const theirs = withMain([...start, goTo("a", "https://a"), goTo("b", "https://b")]);
  const yours = withMain([...start, goTo("a", "https://a2"), goTo("c", "https://c")]);
  const main = differencesOf(theirs, yours).get("event:main");
  expect(main?.theirs).toEqual(
    new Map([
      ["a", "changed"],
      ["b", "removed"],
    ]),
  );
  expect(main?.yours).toEqual(
    new Map([
      ["a", "changed"],
      ["c", "added"],
    ]),
  );
  expect(differencesOf(theirs, yours).get("event:fail")).toEqual({
    theirs: new Map(),
    yours: new Map(),
  });
});

test("the order of the keys does not count; a new connection changes both of its nodes", () => {
  const [first] = start;
  if (first === undefined) throw new Error("the blank test case has a start node");
  const theirs = withMain([...start, { config: { url: "https://a" }, type: "web.goto", id: "a" }]);
  expect(
    differencesOf(theirs, withMain([...start, goTo("a", "https://a")])).get("event:main"),
  ).toEqual({ theirs: new Map(), yours: new Map() });

  const connected = withMain(
    [...start, goTo("a", "https://a")],
    [{ kind: "exec", from: [first.id, "then"], to: ["a", "in"] }],
  );
  expect(differencesOf(theirs, connected).get("event:main")?.yours).toEqual(
    new Map([
      [first.id, "changed"],
      ["a", "changed"],
    ]),
  );
});

test("a function that only one side has: every node of it is added or removed", () => {
  const login = {
    name: "Login",
    inputs: [],
    outputs: [],
    nodes: [goTo("f1", "https://f")],
    edges: [],
  };
  const differences = differencesOf(withMain(start, [], { login }), withMain(start));
  expect(differences.get("function:login")).toEqual({
    theirs: new Map([["f1", "removed"]]),
    yours: new Map(),
  });
});
