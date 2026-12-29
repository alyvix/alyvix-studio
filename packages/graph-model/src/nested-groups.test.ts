// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// A group can lie in a group: the group of a page holds the group of its login form.

import { expect, test } from "vitest";
import {
  closedGroups,
  collapsedGroups,
  copyNodes,
  DocumentError,
  openGroups,
  pasteCommands,
  TestcaseEditor,
  TestcaseModel,
  type Command,
  type GraphRef,
} from "./index.js";

const main: GraphRef = { kind: "event", id: "main" };

function graphOf(editor: TestcaseEditor, ref: GraphRef = main) {
  const graph = editor.model.graph(ref);
  if (graph === undefined) throw new Error("the graph is missing");
  return graph;
}

function refused(editor: TestcaseEditor, ...commands: Command[]): string {
  const before = editor.model;
  const result = editor.execute(...commands);
  expect(editor.model, "a refused command changed the model").toBe(before);
  if (result.ok) throw new Error("the command was accepted");
  return result.reason;
}

/** The groups of the main graph as `id: nodes` with `id < parent` for a group in a group. */
function tree(editor: TestcaseEditor): Record<string, string[]> {
  return Object.fromEntries(
    graphOf(editor).groups.map(({ id, parent, nodes }) => [
      parent === undefined ? id : `${id} < ${parent}`,
      [...nodes],
    ]),
  );
}

/**
 * Start (n1), then `open`, `user`, `password`, `submit`, `read` in a row, and `free` alone. The
 * group `page` holds `open`, `read` and the group `login`, which holds `user` and `password`.
 */
function page(): TestcaseEditor {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const names = ["open", "user", "password", "submit", "read", "free"];
  const result = editor.execute(
    ...names.map((id, index): Command => ({
      type: "add_node",
      graph: main,
      node: { id, type: "web.goto" },
      position: { x: 0, y: 100 * (index + 1) },
    })),
    ...["n1", ...names.slice(0, 4)].map((id, index): Command => ({
      type: "connect",
      graph: main,
      from: [id, "then"],
      to: [names[index] ?? "", "in"],
    })),
    {
      type: "add_group",
      graph: main,
      group: { id: "page", name: "Page" },
      nodes: ["open", "user", "password", "read"],
    },
    {
      type: "add_group",
      graph: main,
      group: { id: "login", name: "Login", parent: "page" },
      nodes: ["user", "password"],
    },
  );
  expect(result).toMatchObject({ ok: true });
  return editor;
}

test("a group made in a group takes its nodes from it, and the lookups follow", () => {
  const editor = page();
  expect(tree(editor)).toEqual({ page: ["open", "read"], "login < page": ["user", "password"] });
  const graph = graphOf(editor);
  expect(graph.groupOfNode("user")?.id).toBe("login");
  expect(graph.groupOfNode("open")?.id).toBe("page");
  expect(graph.groupOfNode("free")).toBeUndefined();
  expect(graph.groupsIn("page").map(({ id }) => id)).toEqual(["login"]);
  expect(graph.groupsAround("login").map(({ id }) => id)).toEqual(["page"]);
  expect(graph.nodesIn("page")).toEqual(["open", "read", "user", "password"]);
  TestcaseModel.load(editor.model.testcase, editor.model.layout);
});

test("a group takes nodes from the groups around it and gives them back to the nearest", () => {
  const editor = page();
  const update = (group: string, changes: object): Command => ({
    type: "update_group",
    graph: main,
    group,
    changes,
  });
  // From the group around it, and from no group.
  expect(editor.execute(update("login", { nodes: ["user", "password", "open", "free"] })).ok).toBe(
    true,
  );
  expect(tree(editor)).toEqual({
    page: ["read"],
    "login < page": ["user", "password", "open", "free"],
  });
  // What it loses lies in the group around it.
  editor.execute(update("login", { nodes: ["user"] }));
  expect(tree(editor)).toEqual({
    page: ["read", "password", "open", "free"],
    "login < page": ["user"],
  });
  // A group never takes a node from a group that is not around it.
  editor.execute({
    type: "add_group",
    graph: main,
    group: { id: "other", name: "Other" },
    nodes: ["submit"],
  });
  expect(refused(editor, update("login", { nodes: ["user", "submit"] }))).toBe("node_in_group");
  expect(refused(editor, update("other", { nodes: ["submit", "user"] }))).toBe("node_in_group");
  // A group with something in it is not left with nothing.
  expect(refused(editor, update("login", { nodes: [] }))).toBe("no_nodes");
});

test("a group moves into a group, and never into itself", () => {
  const editor = page();
  const move = (group: string, parent: string | null): Command => ({
    type: "update_group",
    graph: main,
    group,
    changes: { parent },
  });
  expect(refused(editor, move("page", "login"))).toBe("group_in_itself");
  expect(refused(editor, move("page", "page"))).toBe("group_in_itself");
  expect(refused(editor, move("login", "nowhere"))).toBe("unknown_group");
  expect(editor.execute(move("login", null)).ok).toBe(true);
  expect(tree(editor)).toEqual({ page: ["open", "read"], login: ["user", "password"] });
  expect(editor.execute(move("page", "login")).ok).toBe(true);
  expect(tree(editor)).toEqual({ "page < login": ["open", "read"], login: ["user", "password"] });
});

test("a new group takes groups in, also as all it holds", () => {
  const editor = page();
  const result = editor.execute({
    type: "add_group",
    graph: main,
    group: { id: "site", name: "Site" },
    nodes: [],
    groups: ["page"],
  });
  expect(result).toMatchObject({ ok: true, created: ["site"] });
  expect(tree(editor)).toEqual({
    "page < site": ["open", "read"],
    "login < page": ["user", "password"],
    site: [],
  });
  const empty: Command = { type: "add_group", graph: main, group: { name: "None" }, nodes: [] };
  expect(refused(editor, empty)).toBe("no_nodes");
  // A new group in `login` cannot take the group that `login` lies in.
  expect(
    refused(editor, { ...empty, group: { name: "In", parent: "login" }, groups: ["page"] }),
  ).toBe("group_in_itself");
  TestcaseModel.load(editor.model.testcase, editor.model.layout);
});

test("a group that is taken away leaves what it held to the group around it", () => {
  const editor = page();
  editor.execute({ type: "collapse_group", graph: main, group: "login", collapsed: true });
  editor.execute({ type: "remove_group", graph: main, group: "login" });
  expect(tree(editor)).toEqual({ page: ["open", "read", "user", "password"] });
  expect(graphOf(editor).layout?.groups?.["login"]).toBeUndefined();

  const outer = page();
  outer.execute({ type: "remove_group", graph: main, group: "page" });
  expect(tree(outer)).toEqual({ login: ["user", "password"] });
});

test("a group without nodes and without groups goes with its last node", () => {
  const editor = page();
  editor.execute({ type: "remove_nodes", graph: main, nodes: ["user", "password"] });
  expect(tree(editor)).toEqual({ page: ["open", "read"] });

  // The group around stays for as long as a group inside it holds something.
  const inner = page();
  inner.execute({ type: "remove_nodes", graph: main, nodes: ["open", "read"] });
  expect(tree(inner)).toEqual({ page: [], "login < page": ["user", "password"] });
  inner.execute({ type: "remove_nodes", graph: main, nodes: ["user", "password"] });
  expect(tree(inner)).toEqual({});
});

test("a file with a group in a group that is not there, or in itself, does not load", () => {
  const { testcase, layout } = page().model;
  const withGroups = (groups: object[]): unknown => ({
    ...testcase,
    graphs: { ...testcase.graphs, main: { ...testcase.graphs.main, groups } },
  });
  const group = (id: string, parent: string): object => ({ id, name: id, nodes: [], parent });
  const issuesOf = (groups: object[]): string[] => {
    try {
      TestcaseModel.load(withGroups(groups), layout);
    } catch (error) {
      if (error instanceof DocumentError) return error.issues.map((issue) => issue.message);
      throw error;
    }
    return [];
  };
  expect(issuesOf([group("a", "missing")])).toEqual([
    'The group "a" lies in a group that this graph does not have.',
  ]);
  expect(issuesOf([group("a", "a")])).toEqual(['The group "a" lies in itself.']);
  // The group around a circle is not a part of it.
  expect(issuesOf([group("a", "b"), group("b", "a"), group("c", "a")])).toEqual([
    'The group "a" lies in itself.',
    'The group "b" lies in itself.',
  ]);
});

test("inside a collapsed group nothing is drawn, whatever the groups inside it are", () => {
  const editor = page();
  const collapse = (group: string, collapsed: boolean): Command => ({
    type: "collapse_group",
    graph: main,
    group,
    collapsed,
  });
  const drawn = (): { closed: string[]; open: string[] } => ({
    closed: closedGroups(graphOf(editor)).map(({ group }) => group.id),
    open: openGroups(graphOf(editor)).map(({ id }) => id),
  });
  expect(drawn()).toEqual({ closed: [], open: ["page", "login"] });

  editor.execute(collapse("login", true));
  expect(drawn()).toEqual({ closed: ["login"], open: ["page"] });
  // Its pins are the pins of the edges that cross its own border, also from the group around.
  expect(collapsedGroups(graphOf(editor))[0]?.pins).toMatchObject([
    { side: "input", node: "user", pin: "in" },
    { side: "output", node: "password", pin: "then" },
  ]);

  editor.execute(collapse("page", true));
  expect(drawn()).toEqual({ closed: ["page"], open: [] });
  const [box] = collapsedGroups(graphOf(editor));
  expect(box?.nodes).toEqual(["open", "read", "user", "password"]);
  // The edge from `open` to the group inside does not cross the border of `page`; the edges
  // to and from `submit`, which is outside, do.
  expect(box?.pins).toMatchObject([
    { side: "input", node: "open", pin: "in" },
    { side: "input", node: "read", pin: "in" },
    { side: "output", node: "password", pin: "then" },
  ]);

  // The group inside is still collapsed when the one around it opens again.
  editor.execute(collapse("page", false));
  expect(drawn()).toEqual({ closed: ["login"], open: ["page"] });
});

test("a copy keeps a group in its group, and leaves a group around it that is not copied", () => {
  const editor = page();
  const paste = (nodes: string[]): void => {
    const copied = copyNodes(graphOf(editor), nodes);
    const commands = pasteCommands(
      editor.model,
      main,
      copied?.text ?? "",
      { x: 900, y: 0 },
      editor.options,
    );
    expect(editor.execute(...(commands ?? []))).toMatchObject({ ok: true });
  };
  paste(["open", "read", "user", "password"]);
  expect(tree(editor)).toEqual({
    page: ["open", "read"],
    "login < page": ["user", "password"],
    "g3 < g4": ["n9", "n10"],
    g4: ["n8", "n11"],
  });

  // Only the group inside: its copy lies in no group.
  paste(["user", "password"]);
  expect(tree(editor)).toMatchObject({ g5: ["n12", "n13"] });
});

test("a function takes a whole group along, and its call lies where the nodes lay", () => {
  const editor = page();
  const made = editor.execute({
    type: "function_from_nodes",
    graph: main,
    nodes: ["user", "password"],
    function: { name: "Sign in" },
  });
  expect(made).toMatchObject({ ok: true });
  const [functionId = "", call = ""] = made.ok ? made.created : [];
  // The group of the login is in the function, in no group; the call took its place in `page`.
  expect(tree(editor)).toEqual({ page: ["open", "read", call] });
  expect(graphOf(editor, { kind: "function", id: functionId }).groups).toEqual([
    { id: "login", name: "Login", nodes: ["user", "password"] },
  ]);

  // Expanded again, the group of the function lies in the group of the call.
  expect(editor.execute({ type: "expand_function", graph: main, node: call }).ok).toBe(true);
  const [inner] = graphOf(editor).groupsIn("page");
  expect(inner).toMatchObject({ name: "Login", parent: "page" });
  expect(inner?.nodes).toHaveLength(2);
  expect(graphOf(editor).group("page")?.nodes).toEqual(["open", "read"]);
  TestcaseModel.load(editor.model.testcase, editor.model.layout);
});
