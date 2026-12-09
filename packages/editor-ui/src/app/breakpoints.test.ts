// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TestcaseEditor, TestcaseModel, type GraphRef } from "@alyvix/graph-model";
import { nextTick, shallowRef } from "vue";
import { expect, test } from "vitest";
import { groupNodeId } from "../canvas/adapter.js";
import { HostError, type JsonObject, type RuntimeSession } from "../host/index.js";
import {
  breakpointNodes,
  present,
  toggled,
  useBreakpoints,
  type Breakpoints,
} from "./breakpoints.js";

const fixtures = join(import.meta.dirname, "..", "..", "..", "..", "alyvix-alpha", "alyvix");
const fixture = (file: string): unknown =>
  JSON.parse(
    readFileSync(join(fixtures, "spec", "fixtures", "testcases", "portal_login", file), "utf8"),
  );

const main: GraphRef = { kind: "event", id: "main" };

/** Start (n1), Go to (n2) and Fill (n3) one after the other; n2 and n3 are the group g1. */
const portalLogin = (): TestcaseModel =>
  TestcaseModel.load(fixture("testcase.json"), fixture("layout.json"));

const set = (...items: [string, string][]): Breakpoints =>
  items.reduce((all, [graph, box]) => toggled(all, graph, box), new Map() as Breakpoints);

test("a breakpoint is set, and taken away by a second toggle", () => {
  const once = set(["main", "n2"]);
  expect(once).toEqual(new Map([["main", new Set(["n2"])]]));
  expect(toggled(once, "main", "n2")).toEqual(new Map());
});

test("a node is a node; the Start node is the event graph; a group is the nodes the flow enters", () => {
  const model = portalLogin();
  expect(breakpointNodes(model, set(["main", "n3"]))).toEqual([{ graph: "main", node: "n3" }]);
  expect(breakpointNodes(model, set(["fail", "f1"]))).toEqual([{ graph: "fail", node: "f1" }]);
  // The flow comes into g1 at n2 only: n3 is reached from inside.
  expect(breakpointNodes(model, set(["main", groupNodeId("g1")]))).toEqual([
    { graph: "main", node: "n2" },
  ]);
  // A node that is in the group and has a breakpoint of its own is sent once.
  expect(breakpointNodes(model, set(["main", groupNodeId("g1")], ["main", "n2"]))).toEqual([
    { graph: "main", node: "n2" },
  ]);
  // What the test case does not have is left out.
  expect(breakpointNodes(model, set(["main", "n9"], ["f_none", "x1"]))).toEqual([]);
});

test("a group with the Start node waits at the Start; a function waits at its entry node", () => {
  const editor = new TestcaseEditor(portalLogin());
  const grouped = editor.execute({
    type: "add_group",
    graph: { kind: "event", id: "exit" },
    group: { name: "Begin" },
    nodes: ["e1"],
  });
  if (!grouped.ok) throw new Error(grouped.message);
  const group = grouped.created[0] ?? "";
  expect(breakpointNodes(editor.model, set(["exit", groupNodeId(group)]))).toEqual([
    { graph: "exit", node: "e1" },
  ]);

  const made = editor.execute({
    type: "function_from_nodes",
    graph: main,
    nodes: ["n3"],
    function: { name: "Fill the password" },
  });
  if (!made.ok) throw new Error(made.message);
  const [id] = Object.keys(editor.model.testcase.functions ?? {});
  const entry = editor.model
    .graph({ kind: "function", id: id ?? "" })
    ?.nodes.find((node) => node.type === "flow.function_entry");
  expect(entry).toBeDefined();
  expect(breakpointNodes(editor.model, set([id ?? "", entry?.id ?? ""]))).toEqual([
    { graph: id, node: entry?.id },
  ]);
});

test("a breakpoint goes away with its node or group, and stays with a node that changes", () => {
  const editor = new TestcaseEditor(portalLogin());
  const all = set(["main", "n2"], ["main", "n3"], ["main", groupNodeId("g1")]);
  const titled = editor.execute({
    type: "update_node",
    graph: main,
    node: "n3",
    changes: { title: "Type the password" },
  });
  if (!titled.ok) throw new Error(titled.message);
  expect(present(editor.model, all)).toBe(all);

  const removed = editor.execute({ type: "remove_nodes", graph: main, nodes: ["n3"] });
  if (!removed.ok) throw new Error(removed.message);
  const ungrouped = editor.execute({ type: "remove_group", graph: main, group: "g1" });
  if (!ungrouped.ok) throw new Error(ungrouped.message);
  expect(present(editor.model, all)).toEqual(new Map([["main", new Set(["n2"])]]));
});

function fakeSession(fail = false): { session: RuntimeSession; sent: JsonObject[] } {
  const sent: JsonObject[] = [];
  const session = {
    request: (method: string, params: JsonObject) => {
      if (method === "set_breakpoints") sent.push(params);
      return fail
        ? Promise.reject(new HostError("runtime_closed", "The runtime is not running."))
        : Promise.resolve({});
    },
  } as unknown as RuntimeSession;
  return { session, sent };
}

test("the runtime gets every breakpoint as nodes, when a session starts and when they change", async () => {
  const editor = shallowRef(new TestcaseEditor(portalLogin()));
  const breakpoints = useBreakpoints(editor);
  const { session, sent } = fakeSession();
  breakpoints.useSession(session);
  expect(sent).toEqual([{ nodes: [], code: [] }]);

  breakpoints.toggle("main", groupNodeId("g1"));
  breakpoints.toggle("main", "n3");
  expect(sent.at(-1)).toEqual({
    nodes: [
      { graph: "main", node: "n2" },
      { graph: "main", node: "n3" },
    ],
    code: [],
  });

  // A change that does not change the nodes sends nothing; one that does sends them all again.
  const count = sent.length;
  editor.value.execute({ type: "move_nodes", graph: main, positions: { n1: { x: 9, y: 9 } } });
  expect(sent).toHaveLength(count);
  editor.value.execute({ type: "remove_nodes", graph: main, nodes: ["n3"] });
  expect(sent.at(-1)).toEqual({ nodes: [{ graph: "main", node: "n2" }], code: [] });
  expect(breakpoints.all.value.get("main")).toEqual(new Set([groupNodeId("g1")]));

  // The next runtime gets them at once; another test case starts without any.
  const next = fakeSession(true);
  breakpoints.useSession(next.session);
  expect(next.sent).toEqual([{ nodes: [{ graph: "main", node: "n2" }], code: [] }]);
  editor.value = new TestcaseEditor(portalLogin());
  await nextTick();
  expect(breakpoints.all.value.size).toBe(0);
  expect(next.sent.at(-1)).toEqual({ nodes: [], code: [] });
  breakpoints.dispose();
});

test("lines of code files go to the runtime with the nodes, and go away with their code node", async () => {
  const editor = shallowRef(new TestcaseEditor(portalLogin()));
  const added = editor.value.execute({
    type: "add_node",
    graph: main,
    node: { id: "n7", type: "code.python", config: { inputs: [], outputs: [] } },
    position: { x: 0, y: 300 },
  });
  if (!added.ok) throw new Error(added.message);
  const breakpoints = useBreakpoints(editor);
  const { session, sent } = fakeSession();
  breakpoints.useSession(session);
  breakpoints.toggle("main", "n2");
  breakpoints.setLines("code/n7.py", new Set([9, 4]));
  expect(sent.at(-1)).toEqual({
    nodes: [{ graph: "main", node: "n2" }],
    code: [
      { file: "code/n7.py", line: 4 },
      { file: "code/n7.py", line: 9 },
    ],
  });
  breakpoints.setLines("code/n7.py", new Set());
  expect(breakpoints.lines.value.size).toBe(0);
  expect(sent.at(-1)).toEqual({ nodes: [{ graph: "main", node: "n2" }], code: [] });

  // A line of a file whose node goes away goes with it.
  breakpoints.setLines("code/n7.py", new Set([2]));
  editor.value.execute({ type: "remove_nodes", graph: main, nodes: ["n7"] });
  expect(breakpoints.lines.value.size).toBe(0);
  expect(sent.at(-1)).toEqual({ nodes: [{ graph: "main", node: "n2" }], code: [] });

  // Another test case starts without lines.
  breakpoints.setLines("code/n2.py", new Set([1]));
  editor.value = new TestcaseEditor(portalLogin());
  await nextTick();
  expect(breakpoints.lines.value.size).toBe(0);
  breakpoints.dispose();
});
