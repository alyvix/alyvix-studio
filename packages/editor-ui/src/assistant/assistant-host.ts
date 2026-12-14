// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The host of the tools of an assistant in the editor (`AssistantHost`): the code files of the
// open test case, the validation by the runtime of the window, and the session tools on what the
// window already has: its run, its recorder and the browser it has open. Each refusal is a result
// with a sentence that the assistant can act on.

import type {
  AssistantHost,
  CodeFiles,
  Proposal,
  SessionTool,
  ToolInputs,
  ToolResult,
} from "@alyvix/assistant-tools";
import type { GraphRef, TestcaseModel } from "@alyvix/graph-model";
import { changedPins, codePinsOf } from "../app/code-pins.js";
import { anchorOf } from "../app/record-nodes.js";
import { isActive, type RunState } from "../app/run-record.js";
import { runResult } from "../app/run-result.js";
import { asJson, problemsOf, withStarterCode } from "../app/testcase-documents.js";
import { HostError, type JsonObject, type RuntimeSession } from "../host/index.js";

/** What the window gives the host of the tools. */
export interface EditorWindow {
  /** The test case of the editor. */
  model(): TestcaseModel;
  /** The code files of the open test case, with a starter file for each code node without one. */
  code(): CodeFiles;
  /** Puts new texts of code files into the open test case, as typing does. */
  writeCode(files: CodeFiles): void;
  /** Shows the changes to the user; resolves with true when the user accepts them. */
  review(proposal: Proposal): Promise<boolean>;
  /** The runtime of the window; undefined while there is none. */
  session(): RuntimeSession | undefined;
  /** The list of the Python packages of the open test case. */
  requirements(): string;
  /** The last run of the window; undefined before the first one. */
  run(): RunState | undefined;
  /** A recording goes on, or a recording waits for a run to reach its node. */
  recording(): boolean;
  /** A browser is open whose page can be inspected: a recording, or a run that waits at a node. */
  pageOpen(): boolean;
  /**
   * Does what the Run button does: saves the test case when needed, then opens the form of the
   * run. True when the form is open.
   */
  askToRun(): Promise<boolean>;
  /**
   * Starts a recording that puts its nodes into `graph` after `after`, in a browser at `url`.
   * Resolves with why it did not start (empty when the window does not know); undefined when it
   * started.
   */
  record(
    graph: GraphRef,
    after: string | undefined,
    url: string | undefined,
  ): Promise<string | undefined>;
}

const MAIN: GraphRef = { kind: "event", id: "main" };

function done(content: unknown): ToolResult {
  return { ok: true, content };
}

function refused(reason: string, message: string): ToolResult {
  return { ok: false, reason, message };
}

const noRuntime = refused(
  "no_runtime",
  "Studio has no Alyvix runtime now, so this cannot be done. Ask the user to set the Python interpreter of the runtime in Settings, Runtime.",
);

const runGoesOn = refused(
  "run_going_on",
  "A run of the test case is going on. get_run_result tells how it goes; start another one when it has ended.",
);

const recordingGoesOn = refused(
  "recording_going_on",
  "The user is recording into the test case. Wait until the user ends the recording.",
);

const noBrowser = refused(
  "no_browser",
  "No browser is open. This tool works on the page of a recording, or of a run that waits at a node: start a recording with start_recording first.",
);

/** A refusal of the host or of the runtime as a result: their messages are safe to show. */
function failure(error: unknown): ToolResult {
  if (error instanceof HostError) return refused(error.code, error.message);
  throw error;
}

/** The host of the tools of an assistant on the open test case of a window. */
export function editorAssistantHost(window: EditorWindow): AssistantHost {
  /** Sends a command of the session to the runtime of the window. */
  async function ask(method: string, params: JsonObject): Promise<ToolResult> {
    const runtime = window.session();
    if (runtime === undefined) return noRuntime;
    try {
      return done(await runtime.request(method, params));
    } catch (error) {
      return failure(error);
    }
  }

  async function validate(model: TestcaseModel, code: CodeFiles): Promise<ToolResult> {
    const runtime = window.session();
    if (runtime === undefined) return noRuntime;
    let answer: JsonObject;
    try {
      answer = await runtime.request("validate", {
        testcase: asJson(model.testcase),
        code: withStarterCode(model.testcase, code),
        requirements: window.requirements(),
      });
    } catch (error) {
      return failure(error);
    }
    // The editor never changes the pins of a node by itself: the assistant changes them with
    // update_node, which the user then reviews.
    const found = codePinsOf(answer["code_pins"]);
    const differ = model.graphs.flatMap((graph) =>
      graph.nodes.flatMap((node) => {
        const pins = changedPins(found, graph.ref.id, node);
        return pins === undefined ? [] : [pins];
      }),
    );
    return done({
      problems: problemsOf(answer["problems"]),
      ...(differ.length > 0
        ? {
            pins_of_code: differ,
            note: "The code of these code nodes has other pins than their config. To follow the code, set the inputs and outputs of each config to these with update_node.",
          }
        : {}),
    });
  }

  async function run(): Promise<ToolResult> {
    if (window.session() === undefined) return noRuntime;
    if (isActive(window.run())) return runGoesOn;
    if (window.recording()) return recordingGoesOn;
    if (!(await window.askToRun())) {
      return refused(
        "not_saved",
        "Nothing was started: a run uses the saved file of the test case, and the user did not save it. Ask the user to save the test case, then try again.",
      );
    }
    return done({
      note: "Studio shows the user the form of the run, with the values of the parameters. The run starts when the user starts it there; get_run_result then tells how it goes.",
    });
  }

  async function record(input: ToolInputs["start_recording"]): Promise<ToolResult> {
    if (window.session() === undefined) return noRuntime;
    if (window.recording()) return recordingGoesOn;
    if (isActive(window.run())) return runGoesOn;
    const ref = input.graph ?? MAIN;
    const graph = window.model().graph(ref);
    if (graph === undefined) {
      return refused(
        "unknown_graph",
        "The test case has no such graph. get_testcase_outline lists its graphs.",
      );
    }
    if (input.after !== undefined && graph.node(input.after) === undefined) {
      return refused("unknown_node", "This graph has no node with this id.");
    }
    if (anchorOf(graph, input.after) === undefined) {
      return refused(
        "no_anchor",
        "The graph has no start node to record after. Name the node that the new nodes go after in after.",
      );
    }
    const refusal = await window.record(ref, input.after, input.url);
    if (refusal !== undefined) {
      return refused(
        "not_started",
        refusal === ""
          ? "The recording did not start. Ask the user to look at the status bar of Studio, which says why."
          : refusal,
      );
    }
    return done({
      note: "The browser is open. The user does the steps there and ends the recording with the button at the top of the page or with Stop recording in Studio; each step becomes a node. Read the test case again with get_testcase_outline once the user has ended the recording.",
    });
  }

  return {
    code: () => window.code(),
    writeCode: (files) => window.writeCode(files),
    review: (proposal) => window.review(proposal),
    validate,
    session: async (name: SessionTool, input: ToolInputs[SessionTool]) => {
      switch (name) {
        case "run":
          return run();
        case "get_run_result": {
          const state = window.run();
          return state === undefined
            ? refused("no_run", "No run was started yet. Start one with run.")
            : done(runResult(state));
        }
        case "start_recording":
          return record(input as ToolInputs["start_recording"]);
        case "inspect_page":
          return window.pageOpen() ? ask("inspect.outline", {}) : noBrowser;
        case "test_locator": {
          if (!window.pageOpen()) return noBrowser;
          // The schema of the tool takes an object, and the assistant sent JSON.
          const locator = (input as ToolInputs["test_locator"]).locator as JsonObject;
          return ask("inspect.test_locator", { locator });
        }
      }
    },
  };
}
