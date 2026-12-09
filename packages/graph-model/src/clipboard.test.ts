// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  copyNodes,
  pasteCommands,
  screenshotsOf,
  TestcaseEditor,
  TestcaseModel,
  type GraphRef,
} from "./index.js";

const fixtures = join(
  import.meta.dirname,
  ...["..", "..", "..", "alyvix-alpha", "alyvix", "spec", "fixtures", "testcases"],
);
const fixture = (file: string): unknown =>
  JSON.parse(readFileSync(join(fixtures, "portal_login", file), "utf8"));

const main: GraphRef = { kind: "event", id: "main" };
const fail: GraphRef = { kind: "event", id: "fail" };

/**
 * Start (n1), Go to (n2, with the screenshot s0), Fill (n3, horizontal); n2 and n3 in the group
 * g1 "Login".
 */
function portalLogin(): TestcaseEditor {
  const model = TestcaseModel.load(fixture("testcase.json"), fixture("layout.json"));
  return new TestcaseEditor(
    model.withScreenshots(screenshotsOf(fixture("assets/screenshots/index.json"))),
  );
}

function graphOf(editor: TestcaseEditor, ref: GraphRef = main) {
  const graph = editor.model.graph(ref);
  if (graph === undefined) throw new Error("the graph is missing");
  return graph;
}

function copied(editor: TestcaseEditor, ids: string[], ref: GraphRef = main): string {
  const copy = copyNodes(graphOf(editor, ref), ids);
  if (copy === undefined) throw new Error("nothing was copied");
  return copy.text;
}

/** Pastes as one step; the ids that the step created. */
function paste(editor: TestcaseEditor, text: string, ref: GraphRef, x = 500, y = 600): string[] {
  const commands = pasteCommands(editor.model, ref, text, { x, y });
  if (commands === undefined) throw new Error("nothing to paste");
  const result = editor.execute(...commands);
  if (!result.ok) throw new Error(result.message);
  return [...result.created];
}

/** The documents after a paste are still valid as a whole. */
function reloaded(editor: TestcaseEditor): void {
  expect(() => TestcaseModel.load(editor.model.testcase, editor.model.layout)).not.toThrow();
}

test("pasted nodes get new ids, keep what they had, and keep their edges and places", () => {
  const editor = portalLogin();
  const text = copied(editor, ["n2", "n3"]);
  const created = paste(editor, text, main);
  expect(created).toEqual(["n4", "n5", "g2"]);
  const graph = graphOf(editor);
  expect(graph.node("n4")).toEqual({ ...graph.node("n2"), id: "n4" });
  expect(graph.node("n5")?.inputs).toEqual(graph.node("n3")?.inputs);
  expect(graph.edges).toContainEqual({ kind: "exec", from: ["n4", "then"], to: ["n5", "in"] });
  // The edge from Start to Go to was not copied: Start was not.
  expect(graph.edgesOf({ node: "n4", pin: "in", side: "input" })).toEqual([]);
  // The top left corner lands at the point; the places keep their distances and directions.
  expect(graph.layout?.nodes["n4"]).toEqual({ x: 500, y: 600 });
  expect(graph.layout?.nodes["n5"]).toEqual({ x: 500, y: 760, orientation: "horizontal" });
  // The whole group came along, with a new id.
  expect(graph.group("g2")).toEqual({
    id: "g2",
    name: "Login",
    nodes: ["n4", "n5"],
    measure: { enabled: true, rollup: "wall_clock" },
  });
  reloaded(editor);
  // One step.
  editor.undo();
  expect(graphOf(editor).nodes.map((node) => node.id)).toEqual(["n1", "n2", "n3"]);
});

test("a node copied without the rest of its group is pasted outside any group", () => {
  const editor = portalLogin();
  const created = paste(editor, copied(editor, ["n3"]), main);
  expect(created).toEqual(["n4"]);
  expect(graphOf(editor).groups.map((group) => group.id)).toEqual(["g1"]);
});

test("Start is never copied, so nothing is left when it is the only node", () => {
  const editor = portalLogin();
  expect(copyNodes(graphOf(editor), ["n1"])).toBeUndefined();
  expect(copyNodes(graphOf(editor), ["n1", "n2"])?.nodes).toEqual(["n2"]);
  expect(copyNodes(graphOf(editor), ["missing"])).toBeUndefined();
});

test("nodes go into another graph and into a function; Return only into a function", () => {
  const editor = portalLogin();
  expect(paste(editor, copied(editor, ["n2"]), fail)).toEqual(["n2"]);
  expect(graphOf(editor, fail).node("n2")?.type).toBe("web.goto");

  const made = editor.execute({ type: "add_function", function: { id: "login", name: "Login" } });
  expect(made.ok).toBe(true);
  const inside: GraphRef = { kind: "function", id: "login" };
  // The function has Function entry (n1) and Return (n2): only Return is copied.
  const text = copied(editor, ["n1", "n2"], inside);
  expect(paste(editor, text, inside)).toEqual(["n3"]);
  expect(graphOf(editor, inside).node("n3")?.type).toBe("flow.return");
  expect(pasteCommands(editor.model, main, text, { x: 0, y: 0 })).toBeUndefined();
  reloaded(editor);
});

test("a text that is not nodes of Studio, or that breaks the schema, pastes nothing", () => {
  const editor = portalLogin();
  const good = JSON.parse(copied(editor, ["n2", "n3"])) as Record<string, unknown>;
  const nothing = (text: string): void =>
    expect(pasteCommands(editor.model, main, text, { x: 0, y: 0 })).toBeUndefined();
  nothing("Hello");
  nothing("[]");
  nothing(JSON.stringify({ ...good, alyvix_studio_nodes: 2 }));
  nothing(JSON.stringify({ ...good, nodes: [{ id: "bad id", type: "web.goto" }] }));
  nothing(JSON.stringify({ ...good, nodes: [{ id: "n9", type: "web.goto", extra: true }] }));
  nothing(JSON.stringify({ ...good, edges: [{ kind: "wire", from: ["n2", "then"], to: [] }] }));
  nothing(JSON.stringify({ ...good, places: { n2: { x: "left", y: 0 } } }));
  nothing(JSON.stringify({ ...good, groups: [{ id: "g1", nodes: ["n2"] }] }));
  nothing(JSON.stringify({ ...good, nodes: [good["nodes"], good["nodes"]].flat() }));
  nothing(JSON.stringify({ ...good, nodes: "n2" }));
});

test("a node of a type this editor does not know is refused with the reason", () => {
  const editor = portalLogin();
  const text = JSON.stringify({
    alyvix_studio_nodes: 1,
    nodes: [{ id: "x", type: "web.teleport" }],
    places: {},
    edges: [],
    groups: [],
  });
  const commands = pasteCommands(editor.model, main, text, { x: 0, y: 0 }) ?? [];
  const result = editor.execute(...commands);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.message).toContain("web.teleport");
});
