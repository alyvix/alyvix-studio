// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Translate } from "../app/testcase-file.js";

// Only plain tool names are looked up: a name of the assistant with dots or colons would reach
// other keys or namespaces of the translations.
const TOOL_NAME = /^[a-z_]+$/;

/** What a tool does, in the words of the user; never the raw name the assistant used. */
export function toolTitle(name: string, t: Translate): string {
  const key = `assistant.tools.${name}`;
  const title = TOOL_NAME.test(name) ? t(key) : key;
  return title === key ? t("assistant.tool.unknown") : title;
}
