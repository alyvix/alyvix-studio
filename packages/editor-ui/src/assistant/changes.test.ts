// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { AssistantTools, type AssistantHost, type Proposal } from "@alyvix/assistant-tools";
import { TestcaseEditor, TestcaseModel, type Command } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { viewportKey } from "../app/testcase-file.js";
import { createTranslator } from "../i18n/index.js";
import english from "../i18n/en.json" with { type: "json" };
import { changedGraphs, changeSentences, codeNodeName } from "./changes.js";

const translator = createTranslator();
const translate = (key: string, values: Record<string, string> = {}): string =>
  translator.t(key, values);
const main = { kind: "event", id: "main" } as const;

/** The proposal of a turn: what the review would show. */
async function proposalOf(
  turn: (tools: AssistantTools) => Promise<unknown>,
  start: TestcaseModel = TestcaseModel.blank(),
): Promise<Proposal> {
  let proposal: Proposal | undefined;
  const host: AssistantHost = {
    code: () => ({}),
    writeCode: () => undefined,
    review: (given) => {
      proposal = given;
      return Promise.resolve(false);
    },
    validate: () => Promise.resolve({ ok: true, content: {} }),
    session: () => Promise.resolve({ ok: true, content: {} }),
  };
  const tools = new AssistantTools(new TestcaseEditor(start), host);
  await turn(tools);
  await tools.settle();
  if (proposal === undefined) throw new Error("The turn changed nothing.");
  return proposal;
}

test("each change is a sentence with the names that the canvas shows", async () => {
  const proposal = await proposalOf(async (tools) => {
    await tools.call("add_node", {
      graph: main,
      node: { type: "web.goto", id: "open", title: "Open the shop" },
      position: { x: 0, y: 200 },
    });
    await tools.call("add_node", {
      graph: main,
      node: { type: "web.click", id: "press" },
      position: { x: 300, y: 200 },
    });
    await tools.call("connect", { graph: main, from: ["open", "then"], to: ["press", "in"] });
    await tools.call("add_node", {
      graph: main,
      node: { type: "code.python", id: "sum", title: "Sum" },
      position: { x: 600, y: 200 },
    });
    await tools.call("write_code_node", { node: "sum", code: "x = 1\n" });
    // The test case gives the id, and so the name, of a node that comes without one.
    await tools.call("add_node", {
      graph: main,
      node: { type: "web.click" },
      position: { x: 900, y: 200 },
    });
  });

  expect(changeSentences(proposal, translate)).toEqual([
    "Add the node “Open the shop” to “Main”",
    "Add the node “Click press” to “Main”",
    "Connect “Open the shop” (then) to “Click press” (in)",
    "Add the node “Sum” to “Main”",
    "Add the node “Click 5” to “Main”",
    "Change the code of “Sum”",
  ]);
  expect(codeNodeName(proposal, "code/sum.py", translate)).toBe("Sum");
  expect(codeNodeName(proposal, "notes.txt", translate)).toBe("notes.txt");
  expect(changedGraphs(proposal, new Set([viewportKey(main)]), translate)).toEqual([
    { ref: main, label: "Main" },
  ]);
  expect(changedGraphs(proposal, new Set(), translate)).toEqual([]);
});

test("a node that the changes remove keeps the name it had before", async () => {
  const start = await proposalOf((tools) =>
    tools.call("add_node", {
      graph: main,
      node: { type: "web.click", id: "press", title: "Buy" },
      position: { x: 0, y: 200 },
    }),
  );
  const removal = await proposalOf(
    (tools) => tools.call("remove_nodes", { graph: main, nodes: ["press"] }),
    start.after,
  );
  expect(changeSentences(removal, translate)).toEqual(["Remove “Buy” from “Main”"]);
});

test("every command has its sentence in the English texts", () => {
  // `satisfies` makes this list grow with the commands of the graph model.
  const types = {
    add_node: true,
    remove_nodes: true,
    move_nodes: true,
    resize_node: true,
    orient_nodes: true,
    connect: true,
    disconnect: true,
    set_input: true,
    update_node: true,
    add_group: true,
    remove_group: true,
    update_group: true,
    collapse_group: true,
    add_function: true,
    remove_function: true,
    update_function: true,
    rename_function_pin: true,
    function_from_nodes: true,
    expand_function: true,
    add_variable: true,
    update_variable: true,
    remove_variable: true,
    add_parameter: true,
    update_parameter: true,
    remove_parameter: true,
    update_settings: true,
    add_screenshot: true,
    remove_screenshot: true,
  } satisfies Record<Command["type"], true>;
  const sentences: Record<string, string> = english.assistant.change;
  for (const type of [...Object.keys(types), "expand_group", "code"]) {
    expect(sentences[type], type).toEqual(expect.any(String));
  }
});
