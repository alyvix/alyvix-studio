// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { toolDefinitions } from "@alyvix/assistant-tools";
import { expect, test } from "vitest";
import { createTranslator } from "../i18n/index.js";
import { toolTitle } from "./tool-title.js";

const translator = createTranslator();
const translate = (key: string, values: Record<string, string> = {}): string =>
  translator.t(key, values);
const general = translate("assistant.tool.unknown");

test("every tool of the assistant has a title in plain words", () => {
  const untitled = toolDefinitions()
    .map(({ name }) => name)
    .filter((name) => toolTitle(name, translate) === general);
  expect(untitled).toEqual([]);
  expect(toolTitle("add_node", translate)).toBe("Adding a node");
});

test("a tool name that is not known gives a general sentence without the name", () => {
  for (const name of ["delete_everything", "tool.running", "assistant:tool.done", ""]) {
    expect(toolTitle(name, translate)).toBe(general);
  }
});
