// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { GraphRef } from "@alyvix/graph-model";

/**
 * The inputs of the tools that are not commands of the editor, by tool name. The comment of a
 * member is the description that the assistant gets with the tool: scripts/generate.ts makes
 * src/generated/tool-schemas.ts from this interface.
 */
export interface ToolInputs {
  /**
   * The whole test case in short: its settings, parameters and variables, and for each graph
   * (the event graphs main, fail and exit, then the functions) the nodes with their types, the
   * edges and the groups. Call it before any change.
   */
  get_testcase_outline: Record<string, never>;
  /**
   * One node with everything the test case says of it: its inputs, its config, its measure. With
   * it come the pins it has now and the edges that touch it.
   */
  get_node: { readonly graph: GraphRef; readonly node: string };
  /**
   * What a node type is: what it does, its execution pins and data pins, and the JSON Schema of
   * its config. Call it before adding a node of a type for the first time.
   */
  get_node_type: {
    /** The id of the node type, for example web.click. */
    readonly type: string;
  };
  /**
   * The user guide of Alyvix Studio: how to record, change, run and debug a test case, what the
   * panels, menus and settings do. Without input: the chapters, each with its id, what it is
   * about and the titles of its sections; a topic may be a section of a chapter with a broader
   * title. With a chapter id: the whole text of that chapter. Read it before answering a question
   * about how to do something in Studio.
   */
  read_guide: {
    /** The id of a chapter of the list, for example 04-edit. */
    readonly chapter?: string;
  };
  /** The Python text of the code file of a code node. */
  read_code_node: {
    /** The id of the code node. */
    readonly node: string;
  };
  /**
   * Puts a new Python text in the place of the code file of a code node. Call validate next: it
   * tells whether the inputs and outputs of the node follow the code, and what to change when
   * they do not.
   */
  write_code_node: {
    /** The id of the code node. */
    readonly node: string;
    /** The whole new text of the file. */
    readonly code: string;
  };
  /**
   * Full validation of the test case, with the changes made so far: lists the problems, each
   * with its graph, node and pin. Call it after a set of changes and repair what it finds.
   */
  validate: Record<string, never>;
  /**
   * Starts a run of the test case as the user would, with the parameter values of the user. It
   * answers as soon as the run has started: get_run_result tells how it went. Changes that wait
   * for the user are shown to the user first.
   */
  run: Record<string, never>;
  /**
   * The state of the last run: still running, or how it ended, with the node that failed, the
   * message of the failure and the measures. Secret values are masked.
   */
  get_run_result: Record<string, never>;
  /**
   * Opens a browser in which the user does the steps; each action becomes a node when the user
   * ends the recording. Changes that wait for the user are shown to the user first.
   */
  start_recording: {
    /**
     * The address the browser opens: a web address that starts with http:// or https://.
     *
     * @pattern ^https?://
     */
    readonly url?: string;
    /** The graph that gets the nodes. Without it: main. */
    readonly graph?: GraphRef;
    /** The node the new nodes go after. Without it: the last node of the chain from the start. */
    readonly after?: string;
  };
  /**
   * The elements of the page that the browser of a paused run or of a recording shows, as rows of
   * its accessibility tree. It works only when the user allowed page content for this
   * conversation.
   */
  inspect_page: Record<string, never>;
  /**
   * Counts the elements that a locator finds in the page of a paused run or of a recording, and
   * highlights them for the user. It works only when the user allowed page content for this
   * conversation.
   */
  test_locator: {
    /** A locator as the web nodes keep it, for example {"strategy": "role", "role": "button", "name": "Save"}. */
    readonly locator: Readonly<Record<string, unknown>>;
  };
}
