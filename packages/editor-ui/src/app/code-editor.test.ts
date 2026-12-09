// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { EditorState, type TransactionSpec } from "@codemirror/state";
import { expect, test } from "vitest";
import {
  breakpointGutter,
  breakpointLines,
  smallestChange,
  toggledBreakpoint,
  withBreakpoints,
} from "./code-editor.js";

const code = ["def run(ctx):", "    a = 1", "    b = 2", "    return a + b", ""].join("\n");

function editor(lines: number[]): EditorState {
  return EditorState.create({ doc: code, extensions: breakpointGutter() }).update(
    withBreakpoints(new Set(lines)),
  ).state;
}

const after = (state: EditorState, spec: TransactionSpec): EditorState => state.update(spec).state;
const lineStart = (state: EditorState, line: number): number => state.doc.line(line).from;
const lineEnd = (state: EditorState, line: number): number => state.doc.line(line).to;

test("a breakpoint is set on a line and taken away by a second toggle; lines outside are left out", () => {
  const state = editor([2, 9, 0]);
  expect(breakpointLines(state)).toEqual(new Set([2]));
  const toggled = after(state, toggledBreakpoint(state, 3));
  expect(breakpointLines(toggled)).toEqual(new Set([2, 3]));
  expect(breakpointLines(after(toggled, toggledBreakpoint(toggled, 2)))).toEqual(new Set([3]));
});

test("a breakpoint follows its line while the text is edited", () => {
  const state = editor([3]);
  // A new line above moves it down; typing on its line or a new line after it leaves it there.
  const above = after(state, { changes: { from: lineStart(state, 2), insert: "    x = 0\n" } });
  expect(breakpointLines(above)).toEqual(new Set([4]));
  const typed = after(state, { changes: { from: lineEnd(state, 3), insert: "  # two" } });
  expect(breakpointLines(typed)).toEqual(new Set([3]));
  const enter = after(state, { changes: { from: lineEnd(state, 3), insert: "\n    c = 3" } });
  expect(breakpointLines(enter)).toEqual(new Set([3]));
});

test("a breakpoint goes away with its line", () => {
  const state = editor([2, 3]);
  // The whole of line 3 with its line break, as "delete line" does.
  const deleted = after(state, {
    changes: { from: lineStart(state, 3), to: lineStart(state, 4) },
  });
  expect(breakpointLines(deleted)).toEqual(new Set([2]));
  // Lines 2 and 3 selected from the end of line 1.
  const both = after(state, { changes: { from: lineEnd(state, 1), to: lineEnd(state, 3) } });
  expect(breakpointLines(both)).toEqual(new Set());
});

test("a text from outside replaces only what differs, so the other breakpoints stay", () => {
  const state = editor([2, 4]);
  const next = code.replace("b = 2", "b = 20\n    print(b)");
  const place = code.indexOf("2\n    return") + 1;
  expect(smallestChange(code, next)).toEqual({ from: place, to: place, insert: "0\n    print(b)" });
  const changed = after(state, { changes: smallestChange(code, next) });
  expect(changed.doc.toString()).toBe(next);
  expect(breakpointLines(changed)).toEqual(new Set([2, 5]));
  expect(smallestChange("same", "same")).toEqual({ from: 4, to: 4, insert: "" });
  const repeated = EditorState.create({ doc: "aa" });
  expect(after(repeated, { changes: smallestChange("aa", "aaa") }).doc.toString()).toBe("aaa");
  expect(after(repeated, { changes: smallestChange("aa", "") }).doc.toString()).toBe("");
});
