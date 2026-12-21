// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { answerBlocks, inlineParts } from "./answer.js";

const text = (value: string) => ({ kind: "text", text: value }) as const;

test("paragraphs, bold and inline code", () => {
  expect(answerBlocks("Select the **Python code** node.\nThen `run` it.\n\nDone.")).toEqual([
    {
      kind: "paragraph",
      parts: [
        text("Select the "),
        { kind: "bold", text: "Python code" },
        text(" node.\nThen "),
        { kind: "code", text: "run" },
        text(" it."),
      ],
    },
    { kind: "paragraph", parts: [text("Done.")] },
  ]);
});

test("a fenced block keeps its code as it is, Markdown and all", () => {
  const answer = [
    "Write this:",
    "```python",
    "@node",
    'def run(ctx) -> {"greeting": str}:',
    '    return {"greeting": "**Hello**"}',
    "```",
    "Then update the pins.",
  ].join("\n");
  expect(answerBlocks(answer)).toEqual([
    { kind: "paragraph", parts: [text("Write this:")] },
    {
      kind: "code",
      text: '@node\ndef run(ctx) -> {"greeting": str}:\n    return {"greeting": "**Hello**"}',
    },
    { kind: "paragraph", parts: [text("Then update the pins.")] },
  ]);
});

test("bullet and numbered lists; a numbered list cut by code goes on with its number", () => {
  const answer = [
    "1. Select the node.",
    "2. Write the outputs:",
    "   ```python",
    "   -> {'total': float}",
    "       {'count': int}",
    "   ```",
    "   Several outputs work too.",
    "3. Click **Update the pins**.",
    "",
    "- `str`, `int`",
    "* `bool`",
  ].join("\n");
  expect(answerBlocks(answer)).toEqual([
    {
      kind: "list",
      ordered: true,
      start: 1,
      items: [[text("Select the node.")], [text("Write the outputs:")]],
    },
    // The code and the line after it lose the indent that puts them under the item.
    { kind: "code", text: "-> {'total': float}\n    {'count': int}" },
    { kind: "paragraph", parts: [text("Several outputs work too.")] },
    {
      kind: "list",
      ordered: true,
      start: 3,
      items: [[text("Click "), { kind: "bold", text: "Update the pins" }, text(".")]],
    },
    {
      kind: "list",
      ordered: false,
      start: 1,
      items: [
        [{ kind: "code", text: "str" }, text(", "), { kind: "code", text: "int" }],
        [{ kind: "code", text: "bool" }],
      ],
    },
  ]);
});

test("an indented line goes on with the item above it", () => {
  expect(answerBlocks("- Draw a data edge\n  to the point input.")).toEqual([
    {
      kind: "list",
      ordered: false,
      start: 1,
      items: [[text("Draw a data edge to the point input.")]],
    },
  ]);
});

test("a link, a picture and HTML stay text, so nothing is loaded", () => {
  const answer =
    "See ![x](http://example.com/x.png) and [the guide](http://example.com).\n" +
    '<img src="http://example.com/y.png" onerror="alert(1)"> <script>alert(2)</script>';
  expect(answerBlocks(answer)).toEqual([{ kind: "paragraph", parts: [text(answer)] }]);
});

test("while an answer comes: a fence without its end runs to the end, a bold without it stays text", () => {
  expect(answerBlocks("Like this:\n```python\n@node\ndef run(ctx")).toEqual([
    { kind: "paragraph", parts: [text("Like this:")] },
    { kind: "code", text: "@node\ndef run(ctx" },
  ]);
  expect(inlineParts("Click **Update the")).toEqual([text("Click **Update the")]);
  expect(inlineParts("Use `run")).toEqual([text("Use `run")]);
  expect(inlineParts("Empty ** and `` stay")).toEqual([text("Empty ** and `` stay")]);
  expect(answerBlocks("")).toEqual([]);
});

test("headings, italics and tables are not part of it: they stay text", () => {
  expect(answerBlocks("# Title\n*standard* | a |")).toEqual([
    { kind: "paragraph", parts: [text("# Title\n*standard* | a |")] },
  ]);
});
