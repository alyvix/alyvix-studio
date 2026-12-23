// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  ASSISTANT_INSTRUCTIONS,
  REVIEW_INSTRUCTIONS,
  toolDefinitions,
  type AssistantHost,
  type CodeFiles,
  type Proposal,
  type ToolResult,
} from "@alyvix/assistant-tools";
import { TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import { expect, test, vi } from "vitest";
import type {
  AssistantAccess,
  AssistantEvent,
  AssistantRequest,
  JsonObject,
} from "../host/index.js";
import {
  Conversation,
  MAX_TOOL_CALLS,
  MAX_TOOL_RESULT,
  MAX_USER_TEXT,
  checkedEvent,
  selectionNote,
  type Entry,
} from "./conversation.js";

const main = { kind: "event", id: "main" } as const;

/** What the test assistant answers to one request: its events, or nothing until the test says. */
type Script = readonly AssistantEvent[] | "wait";

/** An assistant that plays the answers of a script, one for each request, and notes the rest. */
class ScriptedAccess implements Pick<AssistantAccess, "request"> {
  readonly requests: AssistantRequest[] = [];
  cancelled = 0;
  constructor(private readonly scripts: Script[]) {}

  request(request: AssistantRequest, listener: (event: AssistantEvent) => void) {
    // A copy: the conversation goes on changing its own list.
    this.requests.push({ ...request, messages: [...request.messages] });
    const script = this.scripts.shift() ?? [];
    if (script !== "wait") for (const event of script) listener(event);
    return { dispose: () => (this.cancelled += 1) };
  }
}

class FakeHost implements AssistantHost {
  accept = true;
  readonly reviews: Proposal[] = [];
  readonly sessionCalls: string[] = [];
  /** Holds the session tools until the test lets them go. */
  hold: Promise<void> = Promise.resolve();
  /** What the session tools answer. */
  page: JsonObject = { outline: "a page" };

  /** The code files of the test case. */
  files: Record<string, string> = {};

  code(): CodeFiles {
    return this.files;
  }

  writeCode(files: CodeFiles): void {
    this.files = { ...this.files, ...files };
  }

  review(proposal: Proposal): Promise<boolean> {
    this.reviews.push(proposal);
    return Promise.resolve(this.accept);
  }

  validate(): Promise<ToolResult> {
    return Promise.resolve({ ok: true, content: { problems: [] } });
  }

  async session(name: string): Promise<ToolResult> {
    this.sessionCalls.push(name);
    await this.hold;
    return { ok: true, content: this.page };
  }
}

function start(scripts: Script[]): {
  editor: TestcaseEditor;
  host: FakeHost;
  access: ScriptedAccess;
  conversation: Conversation;
} {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const host = new FakeHost();
  const access = new ScriptedAccess(scripts);
  const conversation = new Conversation(access, editor, host, toolDefinitions(), "test");
  return { editor, host, access, conversation };
}

let lastCall = 0;
function call(name: string, input: JsonObject): AssistantEvent {
  lastCall += 1;
  return { kind: "tool_call", call: { id: `call-${lastCall}`, name, input } };
}

const end: AssistantEvent = { kind: "end", reason: "complete" };

/** The two nodes and the edge that the test assistant adds. */
const addTwoNodes: AssistantEvent[] = [
  { kind: "text", text: "I add " },
  { kind: "text", text: "two nodes." },
  call("add_node", {
    graph: main,
    node: { type: "web.goto", id: "open" },
    position: { x: 0, y: 200 },
  }),
  call("add_node", {
    graph: main,
    node: { type: "web.click", id: "press" },
    position: { x: 300, y: 200 },
  }),
  call("connect", { graph: main, from: ["open", "then"], to: ["press", "in"] }),
  end,
];

function nodeIds(model: TestcaseModel): string[] {
  return model.graph(main)?.nodes.map((node) => node.id) ?? [];
}

function kinds(entries: readonly Entry[]): string[] {
  return entries.map((entry) => entry.kind);
}

test("a turn does the tool calls of the assistant, sends their results, and ends with a review", async () => {
  const { editor, host, access, conversation } = start([
    addTwoNodes,
    [{ kind: "text", text: "Done." }, end],
  ]);
  const before = editor.model;
  const phases: string[] = [];
  conversation.onChange((state) => phases.push(state.phase));

  await conversation.send("Open the page and click.");

  expect(access.requests).toHaveLength(2);
  expect(access.requests[0]).toMatchObject({
    model: "test",
    instructions: `${ASSISTANT_INSTRUCTIONS} ${REVIEW_INSTRUCTIONS}`,
    messages: [{ role: "user", text: "Open the page and click." }],
  });
  expect(access.requests[0]?.tools.map((tool) => tool.name)).toContain("add_node");
  const [, answer, ...results] = access.requests[1]?.messages ?? [];
  expect(answer).toMatchObject({ role: "assistant", text: "I add two nodes." });
  expect(answer?.role === "assistant" ? answer.toolCalls : []).toHaveLength(3);
  expect(results).toHaveLength(3);
  for (const result of results) expect(result).toMatchObject({ role: "tool", error: false });

  expect(host.reviews).toHaveLength(1);
  expect(nodeIds(editor.model)).toEqual(expect.arrayContaining(["open", "press"]));
  expect(editor.undo()).toBe(true);
  expect(editor.model).toBe(before);
  expect(conversation.state).toMatchObject({ phase: "idle" });
  expect(kinds(conversation.state.entries)).toEqual([
    "user",
    "assistant",
    "tool",
    "tool",
    "tool",
    "assistant",
    "settled",
  ]);
  expect(conversation.state.entries.at(1)).toEqual({ kind: "assistant", text: "I add two nodes." });
  expect(conversation.state.entries.at(2)).toEqual({
    kind: "tool",
    name: "add_node",
    state: "done",
  });
  expect(phases).toContain("answering");
  expect(phases.at(-1)).toBe("idle");
});

test("the answer of the review goes to the assistant with the next text of the user", async () => {
  const { editor, host, access, conversation } = start([
    addTwoNodes,
    [end],
    [{ kind: "text", text: "Then I stop." }, end],
  ]);
  const before = editor.model;
  host.accept = false;
  await conversation.send("Add two nodes.");
  expect(editor.model).toBe(before);
  expect(conversation.state.entries.at(-1)).toEqual({ kind: "settled", outcome: "rejected" });

  await conversation.send("Why?");
  const last = access.requests.at(-1)?.messages.at(-1);
  expect(last).toMatchObject({ role: "user" });
  expect(last?.role === "user" ? last.text : "").toMatch(/^Note from Studio: the user rejected/);
  expect(last?.role === "user" ? last.text : "").toMatch(/Why\?$/);
});

test("a tool that refuses says why, to the panel and to the assistant", async () => {
  const { access, conversation, host } = start([[call("inspect_page", {}), end], [end]]);
  await conversation.send("What is on the page?");
  expect(host.sessionCalls).toEqual([]);
  expect(conversation.state.entries.at(1)).toMatchObject({
    kind: "tool",
    name: "inspect_page",
    state: "refused",
    reason: "page_content_not_allowed",
    message: expect.stringContaining("has not allowed the content of pages"),
  });
  expect(access.requests[1]?.messages.at(-1)).toMatchObject({ role: "tool", error: true });
});

test("the switches of the panel reach the tools", async () => {
  const { editor, host, conversation } = start([
    [call("inspect_page", {}), end],
    [end],
    addTwoNodes,
    [end],
  ]);
  expect(conversation.pageContentAllowed).toBe(false);
  expect(conversation.autoApply).toBe(false);
  conversation.pageContentAllowed = true;
  conversation.autoApply = true;

  await conversation.send("What is on the page?");
  expect(host.sessionCalls).toEqual(["inspect_page"]);
  await conversation.send("Add two nodes.");
  expect(host.reviews).toEqual([]);
  expect(nodeIds(editor.model)).toEqual(expect.arrayContaining(["open", "press"]));
  expect(conversation.state.entries.at(-1)).toEqual({ kind: "settled", outcome: "applied" });
});

test("a turn waits after the most tool calls, and goes on when the user says so", async () => {
  const outline = [call("get_testcase_outline", {}), { kind: "end", reason: "complete" } as const];
  const { access, conversation } = start([
    ...Array.from({ length: MAX_TOOL_CALLS }, () => outline),
    [{ kind: "text", text: "Finished." }, end],
  ]);
  await conversation.send("Read it many times.");
  expect(access.requests).toHaveLength(MAX_TOOL_CALLS);
  expect(conversation.state.entries.at(-1)).toEqual({ kind: "limit" });
  expect(conversation.state.phase).toBe("idle");

  await conversation.continueTurn();
  expect(access.requests).toHaveLength(MAX_TOOL_CALLS + 1);
  expect(conversation.state.entries.at(-1)).toEqual({ kind: "assistant", text: "Finished." });
});

test("stop cancels the request, keeps the text that came, and the next text starts a new turn", async () => {
  const { access, conversation } = start(["wait", [{ kind: "text", text: "Hello again." }, end]]);
  const turn = conversation.send("Hello.");
  expect(conversation.state.phase).toBe("answering");
  conversation.stop();
  await turn;
  expect(access.cancelled).toBe(1);
  expect(kinds(conversation.state.entries)).toEqual(["user", "stopped"]);
  expect(conversation.state.phase).toBe("idle");

  await conversation.send("Are you there?");
  expect(conversation.state.entries.at(-1)).toEqual({ kind: "assistant", text: "Hello again." });
});

test("a stop during a tool call does no other call, and every call gets a result", async () => {
  const { access, conversation, host } = start([
    [call("inspect_page", {}), call("inspect_page", {}), end],
    [end],
  ]);
  conversation.pageContentAllowed = true;
  let release: () => void = () => undefined;
  host.hold = new Promise((resolve) => (release = resolve));
  const turn = conversation.send("Read the page twice.");
  await expect.poll(() => host.sessionCalls).toEqual(["inspect_page"]);
  conversation.stop();
  release();
  await turn;
  expect(host.sessionCalls).toEqual(["inspect_page"]);
  expect(access.requests).toHaveLength(1);
  expect(conversation.state.entries.at(-1)).toEqual({ kind: "stopped" });

  await conversation.send("Go on.");
  const messages = access.requests[1]?.messages ?? [];
  expect(messages.filter((message) => message.role === "tool")).toMatchObject([
    { error: false },
    { error: true, content: expect.stringContaining("stopped the turn") },
  ]);
});

test.each([
  ["offline", "No connection."],
  ["key_refused", "The key was refused."],
  ["model_unavailable", "The model is gone."],
  ["rate_limited", "Too many requests."],
] as const)(
  "a failure %s keeps the text of the user, and Try again sends it again",
  async (code, message) => {
    const { access, conversation } = start([
      [{ kind: "failure", code, message }],
      [{ kind: "text", text: "Here I am." }, end],
    ]);
    await conversation.send("Hello.");
    expect(conversation.state.entries.at(-1)).toEqual({ kind: "failure", code, message });
    expect(conversation.state.phase).toBe("idle");

    await conversation.retry();
    expect(access.requests).toHaveLength(2);
    expect(access.requests[1]?.messages).toEqual([{ role: "user", text: "Hello." }]);
    expect(conversation.state.entries.at(-1)).toEqual({ kind: "assistant", text: "Here I am." });
  },
);

/** The turns of the test assistant that add a code node, and then give its code another text. */
function codeTurns(): Script[] {
  return [
    [
      call("add_node", {
        graph: main,
        node: { type: "code.python", id: "sum" },
        position: { x: 0, y: 200 },
      }),
      call("write_code_node", { node: "sum", code: "x = 1\n" }),
      end,
    ],
    [end],
    [call("write_code_node", { node: "sum", code: "x = 2\n" }), end],
    [end],
    [end],
  ];
}

test("accepted changes keep the code they replaced, and the user can put it back once", async () => {
  const { access, conversation, host } = start(codeTurns());
  await conversation.send("Add a code node.");
  // The node is new: its code replaced nothing.
  expect(conversation.state.entries.at(-1)).toEqual({ kind: "settled", outcome: "accepted" });
  await conversation.send("Change its code.");
  const index = conversation.state.entries.length - 1;
  expect(conversation.state.entries.at(index)).toEqual({
    kind: "settled",
    outcome: "accepted",
    code: {
      old: { "code/sum.py": "x = 1\n" },
      written: { "code/sum.py": "x = 2\n" },
      restored: false,
    },
  });

  expect(conversation.restoreCode(index, false)).toBe("restored");
  expect(host.files).toEqual({ "code/sum.py": "x = 1\n" });
  expect(conversation.state.entries.at(index)).toMatchObject({ code: { restored: true } });
  expect(conversation.restoreCode(index, false)).toBe("nothing");

  await conversation.send("What now?");
  const last = access.requests.at(-1)?.messages.at(-1);
  expect(last?.role === "user" ? last.text : "").toMatch(
    /the user put back the code that your changes had replaced in these files: code\/sum\.py\./,
  );
});

test("code edited after the changes is not overwritten without the answer of the user", async () => {
  const { conversation, host } = start(codeTurns());
  await conversation.send("Add a code node.");
  await conversation.send("Change its code.");
  const index = conversation.state.entries.length - 1;
  host.files = { "code/sum.py": "x = 3\n" };
  expect(conversation.restoreCode(index, false)).toBe("edited");
  expect(host.files).toEqual({ "code/sum.py": "x = 3\n" });
  expect(conversation.state.entries.at(index)).toMatchObject({ code: { restored: false } });
  expect(conversation.restoreCode(index, true)).toBe("restored");
  expect(host.files).toEqual({ "code/sum.py": "x = 1\n" });
});

test("old code whose code nodes are gone is not put back, and is offered no more", async () => {
  const { conversation, editor, host } = start(codeTurns());
  await conversation.send("Add a code node.");
  await conversation.send("Change its code.");
  const index = conversation.state.entries.length - 1;
  // The node goes; the host still has the text of its file, as the editor keeps it for a redo.
  expect(editor.undo()).toBe(true);
  expect(conversation.restoreCode(index, false)).toBe("gone");
  expect(host.files).toEqual({ "code/sum.py": "x = 2\n" });
  expect(conversation.state.entries.at(index)).toEqual({ kind: "settled", outcome: "accepted" });
  expect(conversation.restoreCode(index, true)).toBe("nothing");
});

test("a tool result that is too long is cut, and the assistant is told how to ask for less", async () => {
  const { access, conversation, host } = start([[call("inspect_page", {}), end], [end]]);
  conversation.pageContentAllowed = true;
  host.page = { outline: "x".repeat(MAX_TOOL_RESULT * 2) };
  await conversation.send("What is on the page?");
  const result = access.requests[1]?.messages.at(-1);
  const content = result?.role === "tool" ? result.content : "";
  expect(content.length).toBeLessThan(MAX_TOOL_RESULT + 1000);
  expect(content.startsWith(`{"outline":"xxx`)).toBe(true);
  expect(content).toMatch(
    /Note from Studio: this result was cut after 200000 of its 4000\d\d characters/,
  );
  expect(content).toContain("Ask for less at a time");
});

test("a text of the user over the longest length is not sent", async () => {
  const { access, conversation } = start([[{ kind: "text", text: "Read it." }, end]]);
  await conversation.send("x".repeat(MAX_USER_TEXT + 1));
  expect(access.requests).toEqual([]);
  expect(conversation.state.entries).toEqual([]);
  await conversation.send("x".repeat(MAX_USER_TEXT));
  expect(access.requests).toHaveLength(1);
});

test("a conversation too long for the assistant cannot be tried again", async () => {
  const { access, conversation } = start([[{ kind: "failure", code: "too_long" }]]);
  await conversation.send("Hello.");
  expect(conversation.state.entries.at(-1)).toEqual({ kind: "failure", code: "too_long" });
  await conversation.retry();
  expect(access.requests).toHaveLength(1);
});

test("an event of another shape ends the request as a failure", async () => {
  const { conversation, access } = start([
    [{ kind: "text", text: 3 } as unknown as AssistantEvent],
  ]);
  await conversation.send("Hello.");
  expect(conversation.state.entries.at(-1)).toEqual({ kind: "failure", code: "failed" });
  expect(access.cancelled).toBe(1);
});

test("an answer cut at the longest length says so", async () => {
  const { conversation } = start([
    [
      { kind: "text", text: "A long" },
      { kind: "end", reason: "max_length" },
    ],
  ]);
  await conversation.send("Write a lot.");
  expect(kinds(conversation.state.entries)).toEqual(["user", "assistant", "cut"]);
});

test("events are checked before the conversation takes them", () => {
  expect(checkedEvent({ kind: "failure", code: "unknown" })).toEqual({
    kind: "failure",
    code: "failed",
  });
  expect(
    checkedEvent({ kind: "tool_call", call: { id: "1", name: "x", input: [] } }),
  ).toBeUndefined();
  expect(checkedEvent({ kind: "end", reason: "other" })).toBeUndefined();
  expect(checkedEvent("text")).toBeUndefined();
});

test("the state of an answer goes back with its message, as it came", async () => {
  const state = { content: [{ type: "thinking", thinking: "", signature: "abc" }] };
  const { access, conversation } = start([
    [call("validate", {}), { kind: "end", reason: "complete", state }],
    [{ kind: "text", text: "No problems." }, end],
  ]);
  await conversation.send("Check it.");
  expect(access.requests[1]?.messages[1]).toMatchObject({ role: "assistant", state });
  // The panel never shows it.
  expect(JSON.stringify(conversation.state.entries)).not.toContain("abc");
});

test("the note about the selection goes to the assistant before the text, and the panel shows the text alone", async () => {
  const { editor, access, conversation } = start([[{ kind: "text", text: "Sure." }, end]]);
  const [first] = nodeIds(editor.model);
  expect(first).toBeDefined();
  const note = selectionNote(editor.model, main, [first ?? ""]);
  expect(note).toBe(
    'Note from Studio: the user looks at the event graph main; selected: n1 (flow.start, "Start").',
  );
  await conversation.send("Change this node.", note);
  expect(access.requests[0]?.messages).toEqual([
    { role: "user", text: `${note}\n\nChange this node.` },
  ]);
  expect(conversation.state.entries[0]).toEqual({ kind: "user", text: "Change this node." });
});

test("the note names at most 20 nodes, and says when none is selected", () => {
  const model = TestcaseModel.blank();
  expect(selectionNote(model, main, [])).toBe(
    "Note from Studio: the user looks at the event graph main; no node is selected.",
  );
  const many = Array.from({ length: 23 }, (_, index) => `x${index}`);
  const note = selectionNote(model, main, many);
  expect(note).toContain("x19");
  expect(note).not.toContain("x20");
  expect(note).toMatch(/and 3 more\.$/);
});

test("a run waits for the user: Not now tells the assistant, and nothing starts", async () => {
  const { host, access, conversation } = start([
    [call("run", {}), end],
    [{ kind: "text", text: "I will wait." }, end],
  ]);
  const sending = conversation.send("Run it.");
  await vi.waitFor(() => expect(conversation.state.question).toEqual({ tool: "run" }));
  expect(host.sessionCalls).toEqual([]);
  conversation.answerStart(false);
  await sending;
  expect(host.sessionCalls).toEqual([]);
  expect(conversation.state.question).toBeUndefined();
  expect(access.requests[1]?.messages.at(-1)).toMatchObject({ role: "tool", error: true });
  const result = access.requests[1]?.messages.at(-1);
  expect(result?.role === "tool" ? result.content : "").toContain("chose not to start it");
});

test("Run starts it; a recording names its address in the question", async () => {
  const { host, conversation } = start([
    [call("start_recording", { url: "https://shop.example.com" }), end],
    [end],
  ]);
  const sending = conversation.send("Record the login.");
  await vi.waitFor(() =>
    expect(conversation.state.question).toEqual({
      tool: "start_recording",
      url: "https://shop.example.com",
    }),
  );
  conversation.answerStart(true);
  await sending;
  expect(host.sessionCalls).toEqual(["start_recording"]);
});

test("with the third switch on, runs start without a question; Stop answers a question with no", async () => {
  const allowed = start([[call("run", {}), end], [end]]);
  allowed.conversation.startWithoutAsking = true;
  await allowed.conversation.send("Run it.");
  expect(allowed.host.sessionCalls).toEqual(["run"]);

  const stopped = start([[call("run", {}), end], [end]]);
  const sending = stopped.conversation.send("Run it.");
  await vi.waitFor(() => expect(stopped.conversation.state.question).toBeDefined());
  stopped.conversation.stop();
  await sending;
  expect(stopped.host.sessionCalls).toEqual([]);
  expect(stopped.conversation.state).toMatchObject({ phase: "idle" });
  expect(stopped.conversation.state.question).toBeUndefined();
});
