// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { TestcaseEditor, TestcaseModel, type Command } from "@alyvix/graph-model";
import {
  AssistantTools,
  toolDefinitions,
  type AssistantHost,
  type CodeFiles,
  type Proposal,
  type ToolResult,
} from "./index.js";

const main = { kind: "event", id: "main" } as const;

/** A host that writes down what it was asked, and answers a review as the test says. */
class FakeHost implements AssistantHost {
  files: Record<string, string> = {};
  accept = true;
  readonly reviews: Proposal[] = [];
  readonly sessionCalls: string[] = [];
  validated: { nodes: number; code: CodeFiles } | undefined;
  /** What the user does while the review is open. */
  duringReview: () => void = () => undefined;

  code(): CodeFiles {
    return this.files;
  }

  /** The texts that each write replaced. */
  readonly replaced: CodeFiles[] = [];

  writeCode(files: CodeFiles, replaced: CodeFiles): void {
    this.files = { ...this.files, ...files };
    this.replaced.push(replaced);
  }

  review(proposal: Proposal): Promise<boolean> {
    this.reviews.push(proposal);
    this.duringReview();
    return Promise.resolve(this.accept);
  }

  validate(model: TestcaseModel, code: CodeFiles): Promise<ToolResult> {
    this.validated = { nodes: model.graph(main)?.nodes.length ?? 0, code };
    return Promise.resolve({ ok: true, content: { problems: [] } });
  }

  session(name: string): Promise<ToolResult> {
    this.sessionCalls.push(name);
    return Promise.resolve({ ok: true, content: {} });
  }
}

function start(): { editor: TestcaseEditor; host: FakeHost; tools: AssistantTools } {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const host = new FakeHost();
  return { editor, host, tools: new AssistantTools(editor, host) };
}

function addNode(tools: AssistantTools, type: string, id: string): Promise<ToolResult> {
  return tools.call("add_node", { graph: main, node: { type, id }, position: { x: 0, y: 200 } });
}

function nodeIds(model: TestcaseModel): string[] {
  return model.graph(main)?.nodes.map((node) => node.id) ?? [];
}

test("every command but the one that needs a picture is a tool, with the node types in add_node", () => {
  const definitions = toolDefinitions();
  const names = definitions.map((tool) => tool.name);
  expect(names).toEqual(expect.arrayContaining(["add_node", "connect", "set_input", "validate"]));
  expect(names).toContain("remove_screenshot");
  expect(names).not.toContain("add_screenshot");
  expect(new Set(names).size).toBe(names.length);
  for (const tool of definitions) {
    expect(tool.description).not.toBe("");
    expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
  }
  // The member that says which command it is became the name of the tool.
  const connect = definitions.find((tool) => tool.name === "connect");
  expect(Object.keys(connect?.inputSchema["properties"] ?? {})).toEqual(["graph", "from", "to"]);
  expect(connect?.inputSchema["required"]).toEqual(["graph", "from", "to"]);
  // A pin is a pair of strings, with no list in `items`: some providers refuse that form.
  expect(JSON.stringify(definitions)).not.toMatch(/"items":\[/);
  expect(connect?.inputSchema["properties"]).toMatchObject({
    from: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2 },
  });
  const addNodeTool = definitions.find((tool) => tool.name === "add_node");
  expect(addNodeTool?.description).toContain("web.click (Click)");
});

test("changes wait in a proposal that the reading tools see, and become one undo step", async () => {
  const { editor, host, tools } = start();
  const before = editor.model;

  expect(await addNode(tools, "web.goto", "open")).toEqual({
    ok: true,
    content: { created: ["open"] },
  });
  expect(await addNode(tools, "web.click", "press")).toMatchObject({ ok: true });
  expect(
    await tools.call("connect", { graph: main, from: ["open", "then"], to: ["press", "in"] }),
  ).toMatchObject({ ok: true });

  expect(editor.model).toBe(before);
  expect(tools.proposal?.commands).toHaveLength(3);
  expect(tools.proposal?.before).toBe(before);
  const outline = await tools.call("get_testcase_outline", {});
  expect(JSON.stringify(outline)).toContain('"id":"press"');
  expect(await tools.call("get_node", { graph: main, node: "press" })).toMatchObject({
    ok: true,
    content: { node: { type: "web.click" }, edges: [{ from: ["open", "then"] }] },
  });

  expect(await tools.settle()).toBe("accepted");
  expect(host.reviews).toHaveLength(1);
  expect(tools.proposal).toBeUndefined();
  expect(nodeIds(editor.model)).toEqual(expect.arrayContaining(["open", "press"]));
  expect(editor.undo()).toBe(true);
  expect(editor.model).toBe(before);
  expect(await tools.settle()).toBe("nothing");
});

test("rejected changes leave the test case as it was", async () => {
  const { editor, host, tools } = start();
  const before = editor.model;
  host.accept = false;
  await addNode(tools, "web.click", "press");
  expect(await tools.settle()).toBe("rejected");
  expect(editor.model).toBe(before);
  expect(editor.canUndo).toBe(false);
  expect(tools.proposal).toBeUndefined();
});

test("with automatic application nobody is asked", async () => {
  const { editor, host, tools } = start();
  tools.autoApply = true;
  await addNode(tools, "web.click", "press");
  expect(await tools.settle()).toBe("accepted");
  expect(host.reviews).toHaveLength(0);
  expect(nodeIds(editor.model)).toContain("press");
});

test("a refused command, a wrong input and an unknown tool change nothing and say why", async () => {
  const { tools } = start();
  expect(
    await tools.call("connect", { graph: main, from: ["a", "then"], to: ["b", "in"] }),
  ).toMatchObject({ ok: false, reason: "connection_refused" });
  expect(await tools.call("add_node", { graph: main, node: { type: "web.click" } })).toMatchObject({
    ok: false,
    reason: "invalid_input",
  });
  expect(await tools.call("add_node", "web.click")).toMatchObject({ reason: "invalid_input" });
  expect(await tools.call("get_node_type", { type: "web.fly" })).toMatchObject({
    reason: "unknown_type",
  });
  expect(await tools.call("add_screenshot", {})).toMatchObject({ reason: "unknown_tool" });
  expect(tools.proposal).toBeUndefined();
});

test("a change of the user drops the changes that wait", async () => {
  const { editor, host, tools } = start();
  await addNode(tools, "web.click", "press");
  editor.execute({ type: "add_variable", variable: { name: "count", type: "integer" } });

  expect(await tools.call("get_testcase_outline", {})).toMatchObject({
    reason: "testcase_changed",
  });
  expect(tools.proposal).toBeUndefined();
  expect(await tools.settle()).toBe("nothing");

  // Also when the user changes the test case while the review is open.
  await addNode(tools, "web.click", "press");
  host.duringReview = () => {
    editor.execute({ type: "add_variable", variable: { name: "other", type: "integer" } });
  };
  expect(await tools.settle()).toBe("testcase_changed");
  expect(nodeIds(editor.model)).not.toContain("press");
});

test("places that the canvas gives by itself, and a save, leave the changes waiting", async () => {
  const { editor, host, tools } = start();
  const [first = ""] = nodeIds(editor.model);
  editor.execute({
    type: "add_node",
    graph: main,
    node: { type: "web.goto", id: "open" },
    position: { x: 0, y: 0 },
  });
  const placeOf = (model: TestcaseModel, id: string) => model.graph(main)?.layout?.nodes[id];
  const place = (id: string, x: number): Command => ({
    type: "move_nodes",
    graph: main,
    positions: { [id]: { x, y: 0 } },
  });

  await addNode(tools, "web.click", "press");
  await tools.call("move_nodes", { graph: main, positions: { open: { x: 500, y: 0 } } });
  editor.adjust(place(first, 40), place("open", 80));
  // The assistant goes on, on the test case as it is now.
  expect(await tools.call("get_node", { graph: main, node: "press" })).toMatchObject({ ok: true });
  expect(tools.proposal?.before).toBe(editor.model);

  // The canvas may do it while the review is open too, and a save changes no more than the files
  // of the screenshots.
  host.duringReview = () => {
    editor.adjust(place(first, 60));
    editor.replaceScreenshots([]);
  };
  const { model: placed } = editor;
  expect(await tools.settle()).toBe("accepted");
  // The review showed the node that both moved where the canvas had put it, and where it goes.
  const [reviewed] = host.reviews;
  expect(reviewed?.before).toBe(placed);
  expect(reviewed?.after && placeOf(reviewed.after, "open")).toMatchObject({ x: 500, y: 0 });

  expect(nodeIds(editor.model)).toContain("press");
  expect(placeOf(editor.model, first)).toMatchObject({ x: 60, y: 0 });
  expect(placeOf(editor.model, "open")).toMatchObject({ x: 500, y: 0 });
  // One undo takes the changes back, and with them the place of the assistant: not the canvas's.
  editor.undo();
  expect(nodeIds(editor.model)).not.toContain("press");
  expect(placeOf(editor.model, first)).toMatchObject({ x: 60, y: 0 });
  expect(placeOf(editor.model, "open")).toMatchObject({ x: 80, y: 0 });

  // A move of the user is a change of the user, also after one of the canvas.
  host.duringReview = () => undefined;
  await addNode(tools, "web.click", "again");
  editor.adjust(place(first, 20));
  editor.execute(place(first, 30));
  expect(await tools.settle()).toBe("testcase_changed");
  expect(nodeIds(editor.model)).not.toContain("again");
});

test("a run settles the changes first, and does not start when they are rejected", async () => {
  const { editor, host, tools } = start();
  await addNode(tools, "web.click", "press");
  expect(await tools.call("run", {})).toMatchObject({ ok: true });
  expect(host.sessionCalls).toEqual(["run"]);
  expect(nodeIds(editor.model)).toContain("press");

  host.accept = false;
  await addNode(tools, "web.click", "again");
  expect(await tools.call("start_recording", { url: "https://example.org" })).toMatchObject({
    reason: "changes_rejected",
  });
  expect(host.sessionCalls).toEqual(["run"]);
  expect(await tools.call("get_run_result", {})).toMatchObject({ ok: true });
});

test("the content of a page is given only when the user allowed it", async () => {
  const { host, tools } = start();
  expect(await tools.call("inspect_page", {})).toMatchObject({
    reason: "page_content_not_allowed",
  });
  const locator = { strategy: "text", text: "Balance" };
  expect(await tools.call("test_locator", { locator })).toMatchObject({
    reason: "page_content_not_allowed",
  });
  expect(host.sessionCalls).toEqual([]);
  tools.pageContentAllowed = true;
  expect(await tools.call("inspect_page", {})).toMatchObject({ ok: true });
  expect(await tools.call("test_locator", { locator })).toMatchObject({ ok: true });
  expect(host.sessionCalls).toEqual(["inspect_page", "test_locator"]);
});

test("a recording opens only a web address", async () => {
  const { host, tools } = start();
  for (const url of ["file:///C:/Users", "chrome://settings", "javascript:alert(1)"]) {
    expect(await tools.call("start_recording", { url })).toMatchObject({
      reason: "invalid_input",
    });
  }
  expect(host.sessionCalls).toEqual([]);
  expect(await tools.call("start_recording", { url: "http://localhost:8080" })).toMatchObject({
    ok: true,
  });
});

test("the code of a code node waits with the other changes", async () => {
  const { host, tools } = start();
  await addNode(tools, "web.click", "press");
  expect(await tools.call("write_code_node", { node: "press", code: "x = 1\n" })).toMatchObject({
    reason: "not_a_code_node",
  });
  await addNode(tools, "code.python", "sum");
  expect(await tools.call("read_code_node", { node: "sum" })).toMatchObject({ reason: "no_code" });
  expect(await tools.call("write_code_node", { node: "sum", code: "x = 1\n" })).toMatchObject({
    ok: true,
  });
  expect(await tools.call("read_code_node", { node: "sum" })).toEqual({
    ok: true,
    content: { code: "x = 1\n" },
  });

  await tools.call("validate", {});
  expect(host.validated?.code).toEqual({ "code/sum.py": "x = 1\n" });
  expect(host.validated?.nodes).toBe(3);
  expect(host.files).toEqual({});

  expect(await tools.settle()).toBe("accepted");
  expect(host.files).toEqual({ "code/sum.py": "x = 1\n" });
  // The node was new: its code replaced no text.
  expect(host.replaced).toEqual([{}]);

  await tools.call("write_code_node", { node: "sum", code: "x = 2\n" });
  expect(await tools.settle()).toBe("accepted");
  expect(host.replaced.at(-1)).toEqual({ "code/sum.py": "x = 1\n" });
});

test("read_guide lists the chapters of the user guide, gives one, and touches nothing else", async () => {
  const { editor, host, tools } = start();
  const before = editor.model;
  const listed = await tools.call("read_guide", {});
  expect(listed.ok).toBe(true);
  const chapters = (
    listed as {
      content: { chapters: { id: string; title: string; summary: string; sections: string[] }[] };
    }
  ).content.chapters;
  expect(chapters.map((chapter) => chapter.id)).toContain("04-edit");
  for (const chapter of chapters) {
    expect(chapter.title).not.toBe("");
    expect(chapter.summary.length).toBeLessThanOrEqual(240);
    // A summary is text, never a row of a table.
    expect(chapter.summary).not.toMatch(/^\|/u);
  }
  // A topic inside a chapter with a broader title is found by its section.
  expect(chapters.find((chapter) => chapter.id === "03-record")?.sections).toContain(
    "Click a component that a vision step found",
  );
  expect(JSON.stringify(listed)).not.toContain("Add click here");

  const edit = await tools.call("read_guide", { chapter: "04-edit" });
  expect(edit.ok).toBe(true);
  const { title, text } = (edit as { content: { title: string; text: string } }).content;
  expect(title).toBe("4. Change a test case");
  // The answers to how-to questions are there, and the pictures are not.
  expect(text).toContain("To give the node an output");
  expect(text).not.toMatch(/!\[/u);
  const record = await tools.call("read_guide", { chapter: "03-record" });
  expect(JSON.stringify(record)).toContain("Add click here");

  expect(await tools.call("read_guide", { chapter: "../SECURITY" })).toMatchObject({
    ok: false,
    reason: "unknown_chapter",
  });
  expect(editor.model).toBe(before);
  expect(host.sessionCalls).toEqual([]);
});
