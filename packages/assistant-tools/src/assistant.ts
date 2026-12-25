// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { Validator, type Schema } from "@cfworker/json-schema";
import {
  applyCommand,
  type Command,
  type TestcaseEditor,
  type TestcaseModel,
} from "@alyvix/graph-model";
import { generatedTools } from "./generated/tool-schemas.js";
import { guideChapter, guideContents } from "./guide.js";
import type { ToolInputs } from "./inputs.js";
import { codeFileOf, nodeDetails, nodeTypeDetails, outline } from "./read.js";

/** What a tool answers. `message` is written for the assistant, which may tell it to the user. */
export type ToolResult =
  | { readonly ok: true; readonly content: unknown }
  | { readonly ok: false; readonly reason: string; readonly message: string };

/** The text of code files, by path in the test case: `code/<node id>.py`. */
export type CodeFiles = Readonly<Record<string, string>>;

/** The changes of the assistant that the user has not answered yet. */
export interface Proposal {
  /** The test case the changes start from: the one of the editor. */
  readonly before: TestcaseModel;
  /** The test case with the changes. */
  readonly after: TestcaseModel;
  /** The commands that make `after` of `before`, in order. */
  readonly commands: readonly Command[];
  /** The new texts of code files. */
  readonly code: CodeFiles;
}

/** The tools that only a host with a runtime session can do. */
export type SessionTool =
  "run" | "get_run_result" | "start_recording" | "inspect_page" | "test_locator";

/** What the tools need from the program they run in: Studio, or the tool server. */
export interface AssistantHost {
  /** Every code file of the test case of the editor. */
  code(): CodeFiles;
  /**
   * Puts new texts in the place of code files, as the typing of the user would. `replaced` holds
   * the texts that these files had before the changes, for the code nodes that were there already.
   */
  writeCode(files: CodeFiles, replaced: CodeFiles): void;
  /** Shows the changes to the user and resolves with the answer: true to accept them. */
  review(proposal: Proposal): Promise<boolean>;
  /** Full validation by the runtime of a test case that may not be the one of the editor. */
  validate(model: TestcaseModel, code: CodeFiles): Promise<ToolResult>;
  /** Does a tool of the session, on the test case of the editor. */
  session(name: SessionTool, input: ToolInputs[SessionTool]): Promise<ToolResult>;
}

/**
 * How the changes that waited ended. `testcase_changed`: the user changed the test case
 * meanwhile, so the changes were dropped.
 */
export type Settled = "nothing" | "accepted" | "rejected" | "testcase_changed";

// The validator interprets the schemas; it never compiles code, so it also works under a
// content security policy that forbids eval.
const tools = new Map(
  generatedTools.map((tool) => [
    tool.name,
    { kind: tool.kind, validator: new Validator(tool.inputSchema as Schema, "7", false) },
  ]),
);

const MAX_INPUT_ISSUES = 5;

function done(content: unknown): ToolResult {
  return { ok: true, content };
}

function refused(reason: string, message: string): ToolResult {
  return { ok: false, reason, message };
}

const testcaseChanged = refused(
  "testcase_changed",
  "The user changed the test case meanwhile, so the changes that waited were dropped. " +
    "Read the test case again before changing it.",
);

/**
 * The tools of one conversation with an assistant, on the test case of an editor.
 *
 * A change does not touch the test case of the editor: it goes into a proposal, which the
 * reading tools and `validate` already see. `settle` shows the proposal to the user; accepted,
 * it becomes one step of the undo list.
 */
export class AssistantTools {
  /** True when the user allowed changes without a review for this conversation. */
  autoApply = false;
  /** True when the user allowed the content of pages to leave the machine for this conversation. */
  pageContentAllowed = false;
  private waiting: Proposal | undefined;
  /** `changesMade` of the editor when `waiting` started. */
  private startedAt = 0;

  constructor(
    private readonly editor: TestcaseEditor,
    private readonly host: AssistantHost,
  ) {}

  /** The changes that wait for the user; undefined when there are none. */
  get proposal(): Proposal | undefined {
    return this.waiting;
  }

  /** Does one tool call of the assistant. The input is checked against the schema of the tool. */
  async call(name: string, input: unknown): Promise<ToolResult> {
    const tool = tools.get(name);
    // The refusal is shown to the user too: it does not repeat a name that the assistant made up.
    if (tool === undefined) {
      return refused(
        "unknown_tool",
        "There is no tool with this name: call only the tools of the list.",
      );
    }
    const { valid, errors } = tool.validator.validate(input);
    if (!valid) {
      const issues = errors
        .slice(-MAX_INPUT_ISSUES)
        .map((issue) => `${issue.instanceLocation}: ${issue.error}`);
      return refused(
        "invalid_input",
        `The input does not follow the schema of ${name}. ${issues.join(" ")}`,
      );
    }
    if (this.dropOutdated()) return testcaseChanged;
    if (tool.kind === "command") {
      return this.change({ type: name, ...(input as object) } as Command);
    }
    return this.other(name as keyof ToolInputs, input);
  }

  /**
   * Ends the wait of the proposal: the host calls it when a turn of the assistant is over. The
   * user reviews the changes, unless `autoApply` is set. Accepted changes are one undo step.
   */
  async settle(): Promise<Settled> {
    if (this.dropOutdated()) return "testcase_changed";
    const proposal = this.waiting;
    if (proposal === undefined) return "nothing";
    const accepted = this.autoApply || (await this.host.review(proposal));
    // The review takes the time the user wants: the test case may be another one by now.
    if (this.dropOutdated()) return "testcase_changed";
    this.waiting = undefined;
    if (!accepted) return "rejected";
    // Read before the commands: the code nodes that they add have no text to replace.
    const before = this.host.code();
    const result = this.editor.execute(...proposal.commands);
    if (!result.ok) {
      throw new Error(`A command that was applied before is refused now: ${result.message}`);
    }
    const paths = Object.keys(proposal.code);
    if (paths.length > 0) {
      const replaced = Object.fromEntries(
        paths.flatMap((path) => (before[path] === undefined ? [] : [[path, before[path]]])),
      );
      this.host.writeCode(proposal.code, replaced);
    }
    return "accepted";
  }

  /** The test case as the assistant sees it: with the changes that wait. */
  private get model(): TestcaseModel {
    return this.waiting?.after ?? this.editor.model;
  }

  private get code(): CodeFiles {
    return { ...this.host.code(), ...this.waiting?.code };
  }

  /**
   * Drops a proposal when the user changed the test case since it started. True when it did. After
   * a change that the user did not make (the canvas gave nodes their places, a save) the proposal
   * starts from the test case as it is now: where both moved a node, the proposal says where it goes.
   */
  private dropOutdated(): boolean {
    const { waiting, editor } = this;
    if (waiting === undefined || waiting.before === editor.model) return false;
    this.waiting = undefined;
    if (editor.changesMade !== this.startedAt) return true;
    let after = editor.model;
    for (const command of waiting.commands) {
      const outcome = applyCommand(after, command, editor.options);
      if (!outcome.ok) return true;
      after = outcome.model;
    }
    this.waiting = { ...waiting, before: editor.model, after };
    return false;
  }

  private propose(after: TestcaseModel, commands: readonly Command[], code: CodeFiles): void {
    if (this.waiting === undefined) this.startedAt = this.editor.changesMade;
    this.waiting = { before: this.waiting?.before ?? this.editor.model, after, commands, code };
  }

  private change(command: Command): ToolResult {
    const outcome = applyCommand(this.model, command, this.editor.options);
    if (!outcome.ok) return refused(outcome.reason, outcome.message);
    if (outcome.model !== this.model) {
      const id = outcome.created[0];
      // The review names the new node, and the editor gives it the same id as this answer.
      const made: Command =
        command.type === "add_node" && id !== undefined
          ? { ...command, node: { ...command.node, id } }
          : command;
      this.propose(
        outcome.model,
        [...(this.waiting?.commands ?? []), made],
        this.waiting?.code ?? {},
      );
    }
    return done({ created: outcome.created });
  }

  private async other(name: keyof ToolInputs, input: unknown): Promise<ToolResult> {
    switch (name) {
      case "get_testcase_outline":
        return done(outline(this.model));
      case "get_node": {
        const { graph, node } = input as ToolInputs["get_node"];
        const details = nodeDetails(this.model, graph, node);
        return details === undefined
          ? refused("unknown_node", "This graph has no node with this id.")
          : done(details);
      }
      case "get_node_type": {
        const details = nodeTypeDetails(this.model, (input as ToolInputs["get_node_type"]).type);
        return details === undefined
          ? refused("unknown_type", "There is no node type with this id.")
          : done(details);
      }
      case "read_guide": {
        const { chapter } = input as ToolInputs["read_guide"];
        if (chapter === undefined) return done({ chapters: guideContents() });
        const found = guideChapter(chapter);
        return found === undefined
          ? refused(
              "unknown_chapter",
              "The guide has no chapter with this id. Call read_guide without input for the list.",
            )
          : done({ title: found.title, text: found.text });
      }
      case "read_code_node": {
        const file = codeFileOf(this.model, (input as ToolInputs["read_code_node"]).node);
        if (file === undefined) return notCodeNode;
        const text = this.code[file];
        return text === undefined
          ? refused("no_code", "The node has no code yet. Write it with write_code_node.")
          : done({ code: text });
      }
      case "write_code_node": {
        const { node, code } = input as ToolInputs["write_code_node"];
        const file = codeFileOf(this.model, node);
        if (file === undefined) return notCodeNode;
        this.propose(this.model, this.waiting?.commands ?? [], {
          ...this.waiting?.code,
          [file]: code,
        });
        return done({});
      }
      case "validate":
        return this.host.validate(this.model, this.code);
      // What a locator finds tells what the page holds too, one question at a time.
      case "inspect_page":
      case "test_locator":
        if (!this.pageContentAllowed) {
          return refused(
            "page_content_not_allowed",
            "The user has not allowed the content of pages for this conversation. " +
              "The user can allow it in the panel of the assistant.",
          );
        }
        return this.host.session(name, input as ToolInputs[SessionTool]);
      case "run":
      case "start_recording": {
        // Both work on the test case of the editor, so the changes are settled first.
        const settled = await this.settle();
        if (settled === "testcase_changed") return testcaseChanged;
        if (settled === "rejected") {
          return refused(
            "changes_rejected",
            "The user rejected the changes, so nothing was started. Ask the user what to change.",
          );
        }
        return this.host.session(name, input as ToolInputs[SessionTool]);
      }
      case "get_run_result":
        return this.host.session(name, input as ToolInputs[SessionTool]);
    }
  }
}

const notCodeNode = refused("not_a_code_node", "The test case has no code node with this id.");
