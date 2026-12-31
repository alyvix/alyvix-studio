// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel, type Command, type GraphRef } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { groupings, leaving, planOfKey, type Grouping } from "./grouping.js";

const main: GraphRef = { kind: "event", id: "main" };

function mainOf(editor: TestcaseEditor) {
  const graph = editor.model.graph(main);
  if (graph === undefined) throw new Error("the graph is missing");
  return graph;
}

/** An editor with the nodes `names` next to Start (n1), in no group. */
function withNodes(...names: string[]): TestcaseEditor {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const added = editor.execute(
    ...names.map((id, index): Command => ({
      type: "add_node",
      graph: main,
      node: { id, type: "web.click" },
      position: { x: 0, y: 100 * (index + 1) },
    })),
  );
  expect(added.ok).toBe(true);
  return editor;
}

/**
 * The group `page` holds `open`, `read` and the group `login`, which holds `user` and `password`.
 * The group `other` holds `submit`, and `free` is in no group.
 */
function page(): TestcaseEditor {
  const editor = withNodes("open", "user", "password", "read", "submit", "free");
  const group = (id: string, nodes: string[], parent?: string): Command => ({
    type: "add_group",
    graph: main,
    group: { id, name: id, ...(parent === undefined ? {} : { parent }) },
    nodes,
  });
  const made = editor.execute(
    group("page", ["open", "user", "password", "read"]),
    group("login", ["user", "password"], "page"),
    group("other", ["submit"]),
  );
  expect(made.ok).toBe(true);
  return editor;
}

/** The groups as `id: nodes`, with `id < parent` for a group in a group. */
function tree(editor: TestcaseEditor): Record<string, string[]> {
  return Object.fromEntries(
    mainOf(editor).groups.map(({ id, parent, nodes }) => [
      parent === undefined ? id : `${id} < ${parent}`,
      [...nodes],
    ]),
  );
}

/** What the menu offers for these nodes: each action, with the group it names. */
function offered(editor: TestcaseEditor, nodes: string[]): string[] {
  return groupings(mainOf(editor), nodes).map(({ action, named }) =>
    named === undefined ? action : `${action} ${named.id}`,
  );
}

/** Does one of the offered actions, as one step. */
function act(editor: TestcaseEditor, nodes: string[], action: Grouping): void {
  const plan = groupings(mainOf(editor), nodes).find((each) => each.action === action);
  expect(plan, `${action} is not offered`).toBeDefined();
  expect(editor.execute(...(plan?.commands("Group") ?? []))).toMatchObject({ ok: true });
}

test("Group makes a group, adds nodes to the one group among them, or makes their groups one", () => {
  const editor = withNodes("n2", "n3", "n4", "n5");
  editor.execute({
    type: "add_group",
    graph: main,
    group: { id: "g1", name: "Login", budget_ms: 9000 },
    nodes: ["n2", "n3"],
  });
  expect(offered(editor, [])).toEqual([]);
  expect(offered(editor, ["n4", "n5"])).toEqual(["group"]);
  expect(offered(editor, ["n4", "n2"])).toEqual(["join_group g1", "subgroup g1"]);

  // The group of n2 takes n4, and keeps its name.
  act(editor, ["n4", "n2"], "join_group");
  expect(tree(editor)).toEqual({ g1: ["n2", "n3", "n4"] });
  act(editor, ["n5"], "group");
  expect(mainOf(editor).group("g2")).toEqual({ id: "g2", name: "Group", nodes: ["n5"] });

  // Two groups and a node in none: the group of the first node takes everything, and the name
  // says what it was made of. It has no time budget of its own, so it takes the one of the other.
  expect(offered(editor, ["n5", "n1", "n3"])).toEqual(["merge_groups"]);
  act(editor, ["n5", "n1", "n3"], "merge_groups");
  expect(mainOf(editor).groups).toEqual([
    { id: "g2", name: "Group + Login", nodes: ["n5", "n2", "n3", "n4", "n1"], budget_ms: 9000 },
  ]);
  // One step: one undo brings the two groups back.
  expect(editor.undo()).toBe(true);
  expect(Object.keys(tree(editor))).toEqual(["g1", "g2"]);
});

test("nodes of one group become a group inside it, with either key", () => {
  const editor = page();
  expect(offered(editor, ["open"])).toEqual(["nest_group page"]);
  const plans = groupings(mainOf(editor), ["open"]);
  expect(planOfKey(plans, false)?.action).toBe("nest_group");
  expect(planOfKey(plans, true)?.action).toBe("nest_group");
  act(editor, ["open"], "nest_group");
  expect(tree(editor)).toMatchObject({ page: ["read"], "g4 < page": ["open"] });

  // Everything of a group is that group: there is nothing in it to make a group of.
  expect(offered(page(), ["user", "password"])).toEqual(["nest_group page"]);
  expect(offered(page(), ["submit"])).toEqual(["wrap_groups"]);
});

test("a whole group goes into a new group only with the key for that", () => {
  const editor = page();
  const whole = ["open", "read", "user", "password"];
  expect(offered(editor, whole)).toEqual(["wrap_groups"]);
  const plans = groupings(mainOf(editor), whole);
  // Pressed twice, the key of Group would put the new group in a group again.
  expect(planOfKey(plans, false)).toBeUndefined();
  expect(planOfKey(plans, true)?.action).toBe("wrap_groups");
  act(editor, whole, "wrap_groups");
  expect(tree(editor)).toMatchObject({ "page < g4": ["open", "read"], g4: [] });

  // A group in a group gets its new group where it lies.
  const inner = page();
  act(inner, ["user", "password"], "nest_group");
  expect(tree(inner)).toMatchObject({ "login < g4": ["user", "password"], "g4 < page": [] });
});

test("nodes from outside a group join it, or become a group inside it", () => {
  const whole = ["open", "read", "user", "password", "free"];
  expect(offered(page(), whole)).toEqual(["join_group page", "subgroup page", "wrap_groups"]);
  const plans = groupings(mainOf(page()), whole);
  expect(planOfKey(plans, false)?.action).toBe("join_group");
  expect(planOfKey(plans, true)?.action).toBe("subgroup");

  const joined = page();
  act(joined, whole, "join_group");
  expect(tree(joined)).toMatchObject({ page: ["open", "read", "free"] });

  const inside = page();
  act(inside, whole, "subgroup");
  expect(tree(inside)).toMatchObject({ page: ["open", "read"], "g4 < page": ["free"] });

  const around = page();
  act(around, whole, "wrap_groups");
  expect(tree(around)).toMatchObject({ "page < g4": ["open", "read"], g4: ["free"] });

  // One node of a group names the group as well; only the nodes from outside move.
  const one = page();
  expect(offered(one, ["read", "free"])).toEqual(["join_group page", "subgroup page"]);
  act(one, ["read", "free"], "subgroup");
  expect(tree(one)).toMatchObject({ page: ["open", "read"], "g4 < page": ["free"] });
});

test("the innermost group among the nodes is the one that takes the others", () => {
  const editor = page();
  // `open` lies in the group around `login`, `free` in none.
  expect(offered(editor, ["user", "open", "free"])).toEqual(["join_group login", "subgroup login"]);
  act(editor, ["user", "open", "free"], "join_group");
  expect(tree(editor)).toMatchObject({
    page: ["read"],
    "login < page": ["user", "password", "open", "free"],
  });

  // The whole group in the group, with a node next to it: three ways.
  expect(offered(page(), ["user", "password", "open"])).toEqual([
    "join_group login",
    "subgroup login",
    "nest_group page",
  ]);
});

test("groups that lie next to each other merge, with what they hold", () => {
  const editor = page();
  expect(offered(editor, ["submit", "open"])).toEqual(["merge_groups"]);
  act(editor, ["submit", "open"], "merge_groups");
  expect(tree(editor)).toEqual({
    other: ["submit", "open", "read"],
    "login < other": ["user", "password"],
  });
  expect(mainOf(editor).group("other")?.name).toBe("other + page");

  // Whole, they can also go into a new group together.
  const whole = ["submit", "open", "read", "user", "password"];
  expect(offered(page(), whole)).toEqual(["merge_groups", "wrap_groups"]);
  const around = page();
  act(around, whole, "wrap_groups");
  expect(tree(around)).toMatchObject({ "page < g4": ["open", "read"], "other < g4": ["submit"] });

  // Groups that lie in different groups have no group to become.
  expect(offered(page(), ["user", "submit"])).toEqual([]);
});

/** What can leave its group among these nodes: `nodes and groups < the group they leave`. */
function leaves(editor: TestcaseEditor, nodes: string[]): string | undefined {
  const plan = leaving(mainOf(editor), nodes);
  return plan && `${[...plan.nodes, ...plan.groups].join(" ")} < ${plan.from.id}`;
}

test("nodes and whole groups leave the group they lie in, one group at a time", () => {
  const editor = page();
  // Nothing to leave: no group, or nodes of different groups.
  expect(leaves(editor, ["free"])).toBeUndefined();
  expect(leaves(editor, ["open", "user"])).toBeUndefined();
  expect(leaves(editor, ["open", "submit"])).toBeUndefined();
  // Everything of a group at the top is that group, which lies in no group.
  expect(leaves(editor, ["submit"])).toBeUndefined();

  // A node of a group in a group goes to the group around.
  expect(leaves(editor, ["user"])).toBe("user < login");
  expect(editor.execute(...(leaving(mainOf(editor), ["user"])?.commands ?? []))).toMatchObject({
    ok: true,
  });
  expect(tree(editor)).toMatchObject({
    page: ["open", "read", "user"],
    "login < page": ["password"],
  });
  // From there it leaves that group too, and is in none. One undo for each step.
  expect(leaves(editor, ["user"])).toBe("user < page");
  editor.execute(...(leaving(mainOf(editor), ["user"])?.commands ?? []));
  expect(tree(editor)).toMatchObject({ page: ["open", "read"], "login < page": ["password"] });
  expect(mainOf(editor).groupOfNode("user")).toBeUndefined();
  expect(editor.undo()).toBe(true);
  expect(mainOf(editor).groupOfNode("user")?.id).toBe("page");

  // A whole group leaves the group around it, with a node next to it; the group around stays.
  const whole = page();
  expect(leaves(whole, ["user", "password", "read"])).toBe("read login < page");
  whole.execute(...(leaving(mainOf(whole), ["user", "password", "read"])?.commands ?? []));
  expect(tree(whole)).toEqual({ page: ["open"], login: ["user", "password"], other: ["submit"] });
});
