// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The tools that only the tool server has. Studio has a window with an open test case; the tool
// server has none until the client opens or starts one.

import type { ToolDefinition } from "@alyvix/assistant-tools";

/** The inputs of the file tools, by tool name, as their schemas below describe them. */
export interface FileToolInputs {
  open_testcase: { readonly path: string };
  new_testcase: Record<string, never>;
  save_testcase: { readonly path?: string };
}

export type FileTool = keyof FileToolInputs;

const testcasePath = {
  type: "string",
  description: "The full path of an Alyvix test case file, which ends with .alyvix.",
};

export const fileToolDefinitions: readonly (ToolDefinition & { readonly name: FileTool })[] = [
  {
    name: "open_testcase",
    description:
      "Opens an Alyvix test case file and makes it the test case that every other tool works on. Changes of the test case that was open before are lost when they were not saved. Answers with the name of the test case and the problems that the runtime finds in it.",
    inputSchema: {
      type: "object",
      properties: { path: testcasePath },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "new_testcase",
    description:
      "Starts a new test case, with the event graphs main, fail and exit, and makes it the test case that every other tool works on. Changes of the test case that was open before are lost when they were not saved. The new test case has no file until save_testcase gets a path.",
    inputSchema: { type: "object", additionalProperties: false },
  },
  {
    name: "save_testcase",
    description:
      "Saves the test case into its file, or into the file of path, which is then its file. A new test case needs a path. run saves the test case into its file before it starts, because a run uses the saved file.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          ...testcasePath,
          description: `${testcasePath.description} Without it: the file the test case was opened from or saved into last.`,
        },
      },
      additionalProperties: false,
    },
  },
];
