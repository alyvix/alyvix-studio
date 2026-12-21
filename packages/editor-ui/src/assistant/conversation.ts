// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// One conversation with an assistant, without the page: the user sends a text; while the answer
// holds tool calls, the tools do them and their results go back; when the assistant stops, its
// changes are settled, and what the user answered goes to the assistant with the next request.

import {
  ASSISTANT_INSTRUCTIONS,
  AssistantTools,
  codeFileOf,
  REVIEW_INSTRUCTIONS,
  type AssistantHost,
  type CodeFiles,
  type Settled,
  type ToolDefinition,
  type ToolResult,
} from "@alyvix/assistant-tools";
import type { GraphRef, TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import type {
  AssistantAccess,
  AssistantEndReason,
  AssistantEvent,
  AssistantFailure,
  AssistantMessage,
  AssistantTool,
  AssistantToolCall,
  Disposable,
  JsonObject,
  JsonValue,
} from "../host/index.js";

/** The changes of the assistant wait for the review in the panel. */
const INSTRUCTIONS = `${ASSISTANT_INSTRUCTIONS} ${REVIEW_INSTRUCTIONS}`;

/** The most tool calls of one turn: then the turn waits until the user lets it go on. */
export const MAX_TOOL_CALLS = 25;

/**
 * The longest text of the user, in characters. Far below what one message may hold on its way to
 * the host, so a text that the panel lets through always fits.
 */
export const MAX_USER_TEXT = 50_000;

/**
 * The longest result of a tool that goes to the assistant, in characters: about 50,000 tokens.
 * A longer one, such as the page tree of a large page, would fill most of what a model reads at
 * once, and the conversation could not go on.
 */
export const MAX_TOOL_RESULT = 200_000;

/** The code files that accepted changes gave new texts, kept so that the user can put them back. */
export interface ReplacedCode {
  /** The texts before the changes, by path. */
  readonly old: CodeFiles;
  /** The texts of the changes, by path: a file that holds another text now was edited since. */
  readonly written: CodeFiles;
  /** The user put the old texts back. */
  readonly restored: boolean;
}

/** What the panel shows, in order. */
export type Entry =
  | { readonly kind: "user"; readonly text: string }
  | { readonly kind: "assistant"; readonly text: string }
  | {
      readonly kind: "tool";
      readonly name: string;
      readonly state: "running" | "done" | "refused";
      /** Why the tool refused: the code of the reason. */
      readonly reason?: string;
      /** Why the tool refused, in the words of the tool: they are written for the assistant. */
      readonly message?: string;
    }
  /**
   * How the changes of a turn ended; `applied` without a review, as the user allowed. `code` for
   * accepted changes that gave code files of nodes that were there already a new text.
   */
  | { readonly kind: "settled"; readonly outcome: Outcome; readonly code?: ReplacedCode }
  /** The user stopped the turn. */
  | { readonly kind: "stopped" }
  /** The turn made `MAX_TOOL_CALLS` tool calls and waits: `continueTurn` lets it go on. */
  | { readonly kind: "limit" }
  /** The answer was cut at the longest length the model gives. */
  | { readonly kind: "cut" }
  /** The request failed: `retry` sends it again. */
  | { readonly kind: "failure"; readonly code: AssistantFailure; readonly message?: string };

/** A tool that starts something on this computer, which the user allows first. */
export type StartTool = "run" | "start_recording";

/** The question to the user before the assistant starts a run or a recording. */
export interface StartQuestion {
  readonly tool: StartTool;
  /** The address the browser of a recording opens, when the assistant gave one. */
  readonly url?: string;
}

export interface ConversationState {
  readonly entries: readonly Entry[];
  /** `answering` from the text of the user to the end of the turn, review included. */
  readonly phase: "idle" | "answering";
  /** The assistant wants to start a run or a recording and waits for the user. */
  readonly question?: StartQuestion;
}

/** How a request ended. */
type Reply =
  | {
      readonly kind: "end";
      readonly text: string;
      readonly calls: readonly AssistantToolCall[];
      readonly reason: AssistantEndReason;
      readonly state?: JsonObject;
    }
  | { readonly kind: "stopped"; readonly text: string }
  | { readonly kind: "failure"; readonly code: AssistantFailure; readonly message?: string };

/** How the changes of a turn ended, for the user and for the assistant. */
export type Outcome = Exclude<Settled, "nothing"> | "applied";

/** What the assistant is told with its next request about the changes of the turn before. */
const NOTES: Readonly<Record<Outcome, string>> = {
  applied:
    "Note from Studio: the changes of your last turn went into the test case without a review, as the user allowed.",
  accepted:
    "Note from Studio: the user accepted the changes of your last turn; they are in the test case now.",
  rejected:
    "Note from Studio: the user rejected the changes of your last turn; the test case is as it was before them.",
  testcase_changed:
    "Note from Studio: the user changed the test case while your changes waited, so they were dropped. Read the test case again before you change it.",
};

const CODE_RESTORED =
  "Note from Studio: the user put back the code that your changes had replaced in these files:";

const notDone: ToolResult = {
  ok: false,
  reason: "stopped_by_user",
  message: "The user stopped the turn before this tool call was done.",
};

const startDeclined: ToolResult = {
  ok: false,
  reason: "start_declined",
  message:
    "The user chose not to start it now. Do not call it again in this turn; ask the user whether to start it.",
};

/** The most selected nodes that the note about the selection names one by one. */
const MAX_NOTED_NODES = 20;

/**
 * The note that goes with a text of the user: the graph the user looks at and the nodes selected
 * on it, so that "this node" has a meaning, and the history says what was selected when.
 */
export function selectionNote(
  model: TestcaseModel,
  graph: GraphRef,
  selection: readonly string[],
): string {
  const shown = model.graph(graph);
  const graphName =
    graph.kind === "event"
      ? `the event graph ${graph.id}`
      : `the function ${shown?.definition?.name ?? graph.id} (id ${graph.id})`;
  const nodes = selection.slice(0, MAX_NOTED_NODES).map((id) => {
    const node = shown?.node(id);
    if (node === undefined) return id;
    return node.title === undefined
      ? `${id} (${node.type})`
      : `${id} (${node.type}, "${node.title}")`;
  });
  const more = selection.length - nodes.length;
  const selected =
    nodes.length === 0
      ? "no node is selected"
      : `selected: ${nodes.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return `Note from Studio: the user looks at ${graphName}; ${selected}.`;
}

const FAILURES: ReadonlySet<string> = new Set<AssistantFailure>([
  "offline",
  "key_refused",
  "model_unavailable",
  "rate_limited",
  "no_credit",
  "refused",
  "not_set_up",
  "too_long",
  "failed",
]);

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An event of the host as the conversation takes it; undefined for one of another shape. */
export function checkedEvent(event: unknown): AssistantEvent | undefined {
  if (!isObject(event)) return undefined;
  switch (event["kind"]) {
    case "text":
      return typeof event["text"] === "string" ? { kind: "text", text: event["text"] } : undefined;
    case "tool_call": {
      const call: JsonValue | undefined = event["call"];
      if (!isObject(call)) return undefined;
      const { id, name, input } = call;
      return typeof id === "string" && typeof name === "string" && isObject(input)
        ? { kind: "tool_call", call: { id, name, input } }
        : undefined;
    }
    case "end": {
      const { reason, state } = event;
      if (reason !== "complete" && reason !== "max_length") return undefined;
      // The state is the host's own: kept and sent back, never read here.
      return isObject(state) ? { kind: "end", reason, state } : { kind: "end", reason };
    }
    case "failure": {
      const { code, message } = event;
      const failure = typeof code === "string" && FAILURES.has(code) ? code : "failed";
      return {
        kind: "failure",
        code: failure as AssistantFailure,
        ...(typeof message === "string" ? { message } : {}),
      };
    }
    default:
      return undefined;
  }
}

/** A result cut at `MAX_TOOL_RESULT`, with a note that tells the assistant how to ask for less. */
function shortened(content: string): string {
  if (content.length <= MAX_TOOL_RESULT) return content;
  return `${content.slice(0, MAX_TOOL_RESULT)}

Note from Studio: this result was cut after ${MAX_TOOL_RESULT} of its ${content.length} characters, so it is not complete JSON. Ask for less at a time: get_node for one node instead of the whole outline, test_locator for one element instead of the whole page.`;
}

/** The result of a tool call as the assistant gets it: JSON text, or the sentence of a refusal. */
function toolMessage(callId: string, result: ToolResult): AssistantMessage {
  return result.ok
    ? {
        role: "tool",
        callId,
        content: shortened(JSON.stringify(result.content) ?? "null"),
        error: false,
      }
    : { role: "tool", callId, content: shortened(result.message), error: true };
}

/**
 * A conversation on the test case of one editor, through the tools of that editor. Each method
 * that starts a turn resolves when the turn is over, after the review of its changes.
 */
export class Conversation {
  /** The id of the model that the next request goes to. */
  model: string;
  private entries: readonly Entry[] = [];
  private phase: ConversationState["phase"] = "idle";
  private readonly history: AssistantMessage[] = [];
  private readonly tools: readonly AssistantTool[];
  private readonly assistantTools: AssistantTools;
  /** The code that the accepted changes replaced, until an entry keeps it. */
  private replaced: { old: CodeFiles; written: CodeFiles } = { old: {}, written: {} };
  /** The note about the changes of the last turn, until a request takes it. */
  private note: string | undefined;
  /** The request that goes on, until its end. */
  private current: Disposable | undefined;
  /** Ends the request that goes on as stopped. */
  private finish: (() => void) | undefined;
  private stopping = false;
  /** Runs and recordings start without a question. Off at the start. */
  startWithoutAsking = false;
  private question: StartQuestion | undefined;
  /** Answers the question that waits. */
  private answerQuestion: ((yes: boolean) => void) | undefined;
  private readonly listeners = new Set<(state: ConversationState) => void>();

  constructor(
    private readonly access: Pick<AssistantAccess, "request">,
    private readonly editor: TestcaseEditor,
    private readonly host: AssistantHost,
    definitions: readonly ToolDefinition[],
    model: string,
  ) {
    this.model = model;
    this.assistantTools = new AssistantTools(editor, {
      code: () => host.code(),
      writeCode: (files, replaced) => {
        this.keep(files, replaced);
        host.writeCode(files, replaced);
      },
      review: (proposal) => host.review(proposal),
      validate: (model, code) => host.validate(model, code),
      // A run or a recording executes code of the test case on this computer: the user says yes
      // first, whatever the model was told by a page or a test case of somebody else.
      session: async (name, input) => {
        if (name === "run" || name === "start_recording") {
          const url = (input as { url?: unknown }).url;
          const allowed = await this.allowed({
            tool: name,
            ...(typeof url === "string" ? { url } : {}),
          });
          if (!allowed) return this.stopping ? notDone : startDeclined;
        }
        return host.session(name, input);
      },
    });
    // The schemas are JSON: they were written as JSON by the generator.
    this.tools = definitions.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema: inputSchema as JsonObject,
    }));
  }

  get state(): ConversationState {
    return {
      entries: this.entries,
      phase: this.phase,
      ...(this.question === undefined ? {} : { question: this.question }),
    };
  }

  /** The answer of the user to the question before a run or a recording. */
  answerStart(yes: boolean): void {
    this.answerQuestion?.(yes);
  }

  /** Changes of the assistant are applied without a review. Off at the start. */
  get autoApply(): boolean {
    return this.assistantTools.autoApply;
  }

  set autoApply(on: boolean) {
    this.assistantTools.autoApply = on;
  }

  /** The content of pages may go to the assistant. Off at the start. */
  get pageContentAllowed(): boolean {
    return this.assistantTools.pageContentAllowed;
  }

  set pageContentAllowed(on: boolean) {
    this.assistantTools.pageContentAllowed = on;
  }

  onChange(listener: (state: ConversationState) => void): Disposable {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  /**
   * Sends a text of the user, and does the turn that answers it. A text over `MAX_USER_TEXT` is
   * not sent. `note` goes to the assistant before the text (`selectionNote`); the panel shows the
   * text alone.
   */
  async send(text: string, note?: string): Promise<void> {
    if (this.phase !== "idle" || text.trim() === "" || text.length > MAX_USER_TEXT) return;
    this.history.push({ role: "user", text: note === undefined ? text : `${note}\n\n${text}` });
    this.add({ kind: "user", text });
    await this.turn();
  }

  /** Lets a turn that reached the most tool calls go on. */
  async continueTurn(): Promise<void> {
    if (this.phase === "idle" && this.entries.at(-1)?.kind === "limit") await this.turn();
  }

  /** Sends the request that failed again; a conversation that is too long only starts anew. */
  async retry(): Promise<void> {
    const last = this.entries.at(-1);
    if (this.phase === "idle" && last?.kind === "failure" && last.code !== "too_long") {
      await this.turn();
    }
  }

  /**
   * Puts back the code that the changes of the settled entry at `index` replaced, as typing does.
   * `edited` without writing when a file holds another text than the changes gave it, unless
   * `overwrite`. A file whose code node is gone is left out; `gone` when that is every file, and
   * the entry offers the old code no more.
   */
  restoreCode(index: number, overwrite: boolean): "restored" | "edited" | "gone" | "nothing" {
    const entry = this.entries[index];
    if (this.phase !== "idle" || entry?.kind !== "settled" || entry.code === undefined) {
      return "nothing";
    }
    const { old, written, restored } = entry.code;
    if (restored) return "nothing";
    const now = this.host.code();
    // The host keeps the text of a deleted code node, so the test case says which nodes are there.
    const model = this.editor.model;
    const files = Object.fromEntries(
      Object.entries(old).filter(
        ([path]) => codeFileOf(model, path.replace(/^code\/(.*)\.py$/, "$1")) === path,
      ),
    );
    if (Object.keys(files).length === 0) {
      this.show(index, { kind: "settled", outcome: entry.outcome });
      return "gone";
    }
    if (!overwrite && Object.keys(files).some((path) => now[path] !== written[path])) {
      return "edited";
    }
    this.host.writeCode(files, {});
    this.show(index, { ...entry, code: { ...entry.code, restored: true } });
    const note = `${CODE_RESTORED} ${Object.keys(files).join(", ")}. Read them again before you change them.`;
    this.note = this.note === undefined ? note : `${this.note}\n\n${note}`;
    return "restored";
  }

  /** Stops the turn: the request is cancelled, and no other tool call is done. */
  stop(): void {
    if (this.phase !== "answering") return;
    this.stopping = true;
    const current = this.current;
    const finish = this.finish;
    this.current = undefined;
    this.finish = undefined;
    current?.dispose();
    finish?.();
    this.answerQuestion?.(false);
  }

  /** Asks the user before a run or a recording, unless the user allowed them without asking. */
  private allowed(question: StartQuestion): Promise<boolean> {
    if (this.stopping) return Promise.resolve(false);
    if (this.startWithoutAsking) return Promise.resolve(true);
    return new Promise((resolve) => {
      this.question = question;
      this.answerQuestion = (yes) => {
        this.question = undefined;
        this.answerQuestion = undefined;
        this.changed();
        resolve(yes);
      };
      this.changed();
    });
  }

  private async turn(): Promise<void> {
    this.stopping = false;
    this.setPhase("answering");
    this.attachNote();
    try {
      await this.answer();
      await this.settle();
    } catch (error) {
      // The details are for the developer tools; the panel says what to do.
      console.error("A turn of the assistant failed.", error);
      this.add({ kind: "failure", code: "failed" });
    } finally {
      this.setPhase("idle");
    }
  }

  /** Requests and tool calls until the assistant stops, the user stops, or the turn waits. */
  private async answer(): Promise<void> {
    let calls = 0;
    for (;;) {
      const reply = await this.request();
      if (reply.kind === "failure") {
        const { code, message } = reply;
        this.add({ kind: "failure", code, ...(message === undefined ? {} : { message }) });
        return;
      }
      if (reply.kind === "stopped") {
        // The tool calls that came are not done, so the assistant does not hear of them.
        if (reply.text !== "")
          this.history.push({ role: "assistant", text: reply.text, toolCalls: [] });
        this.add({ kind: "stopped" });
        return;
      }
      if (reply.text !== "" || reply.calls.length > 0 || reply.state !== undefined) {
        this.history.push({
          role: "assistant",
          text: reply.text,
          toolCalls: reply.calls,
          ...(reply.state === undefined ? {} : { state: reply.state }),
        });
      }
      if (reply.calls.length === 0) {
        if (reply.reason === "max_length") this.add({ kind: "cut" });
        return;
      }
      // Every call gets a result, also after a stop: the assistant expects one for each.
      for (const call of reply.calls) {
        const result = this.stopping ? notDone : await this.callTool(call);
        this.history.push(toolMessage(call.id, result));
      }
      if (this.stopping) {
        this.add({ kind: "stopped" });
        return;
      }
      calls += reply.calls.length;
      if (calls >= MAX_TOOL_CALLS) {
        this.add({ kind: "limit" });
        return;
      }
    }
  }

  /** Sends the conversation, and shows the text of the answer as it comes. */
  private request(): Promise<Reply> {
    return new Promise((resolve) => {
      let text = "";
      const calls: AssistantToolCall[] = [];
      /** The entry that shows the text of this answer, once it has some. */
      let shown: number | undefined;
      let ended = false;
      /** An event of another shape came: the request is cancelled once the host returned it. */
      let refused = false;
      const end = (reply: Reply): void => {
        ended = true;
        this.current = undefined;
        this.finish = undefined;
        resolve(reply);
      };
      const heard = (given: AssistantEvent): void => {
        if (ended) return;
        const event = checkedEvent(given);
        if (event === undefined) {
          if (this.current === undefined) refused = true;
          else this.current.dispose();
          end({ kind: "failure", code: "failed" });
          return;
        }
        switch (event.kind) {
          case "text":
            text += event.text;
            shown = this.show(shown, { kind: "assistant", text });
            return;
          case "tool_call":
            calls.push(event.call);
            return;
          case "end":
            end({
              kind: "end",
              text,
              calls,
              reason: event.reason,
              ...(event.state === undefined ? {} : { state: event.state }),
            });
            return;
          case "failure":
            end(event);
            return;
        }
      };
      this.finish = () => end({ kind: "stopped", text });
      const request = this.access.request(
        {
          model: this.model,
          instructions: INSTRUCTIONS,
          messages: [...this.history],
          tools: this.tools,
        },
        heard,
      );
      // A host may answer before `request` returns.
      if (refused) request.dispose();
      else if (!ended) this.current = request;
    });
  }

  private async callTool(call: AssistantToolCall): Promise<ToolResult> {
    const at = this.show(undefined, { kind: "tool", name: call.name, state: "running" });
    let result: ToolResult;
    try {
      result = await this.assistantTools.call(call.name, call.input);
    } catch (error) {
      console.error(`The tool ${call.name} failed.`, error);
      result = {
        ok: false,
        reason: "internal_error",
        message: "Studio failed to do this tool call. Try it once more, or go on without it.",
      };
    }
    this.show(
      at,
      result.ok
        ? { kind: "tool", name: call.name, state: "done" }
        : {
            kind: "tool",
            name: call.name,
            state: "refused",
            reason: result.reason,
            message: result.message,
          },
    );
    return result;
  }

  /** The user reviews the changes of the turn; the next request tells the assistant the answer. */
  private async settle(): Promise<void> {
    const settled = await this.assistantTools.settle();
    const accepted: Outcome = this.autoApply ? "applied" : "accepted";
    const { old, written } = this.replaced;
    this.replaced = { old: {}, written: {} };
    const code = Object.keys(old).length > 0 ? { old, written, restored: false } : undefined;
    if (settled === "accepted") {
      this.add({ kind: "settled", outcome: accepted, ...(code === undefined ? {} : { code }) });
      this.note = NOTES[accepted];
      return;
    }
    // Changes accepted before a run or a recording of this turn may have changed code too.
    if (code !== undefined) this.add({ kind: "settled", outcome: accepted, code });
    if (settled === "nothing") return;
    this.add({ kind: "settled", outcome: settled });
    this.note = NOTES[settled];
  }

  /** Keeps the first text that the changes of the turn replaced, and the last one they wrote. */
  private keep(files: CodeFiles, replaced: CodeFiles): void {
    for (const [path, text] of Object.entries(files)) {
      const old = replaced[path];
      // A new code node has no text to put back.
      if (old === undefined || old === text) continue;
      this.replaced = {
        old: { [path]: old, ...this.replaced.old },
        written: { ...this.replaced.written, [path]: text },
      };
    }
  }

  /** Puts the note into the conversation: before the text of the user, or as a text of its own. */
  private attachNote(): void {
    const note = this.note;
    if (note === undefined) return;
    this.note = undefined;
    const last = this.history.at(-1);
    if (last?.role === "user") {
      this.history[this.history.length - 1] = { role: "user", text: `${note}\n\n${last.text}` };
    } else {
      this.history.push({ role: "user", text: note });
    }
  }

  private add(entry: Entry): void {
    this.show(undefined, entry);
  }

  /** Puts an entry at `at`, or after the others; where it is. */
  private show(at: number | undefined, entry: Entry): number {
    const index = at ?? this.entries.length;
    this.entries = at === undefined ? [...this.entries, entry] : this.entries.with(at, entry);
    this.changed();
    return index;
  }

  private setPhase(phase: ConversationState["phase"]): void {
    this.phase = phase;
    this.changed();
  }

  private changed(): void {
    const state = this.state;
    for (const listener of this.listeners) listener(state);
  }
}
