// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The parts of the text editor of the code view (CodeMirror) that are ours: the gutter of the
// breakpoints, whose lines follow the text while it is edited, and the change that brings a new
// text from outside into the editor without touching the lines that stay the same.

import {
  MapMode,
  RangeSet,
  StateEffect,
  StateField,
  type ChangeSpec,
  type EditorState,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import { gutter, GutterMarker } from "@codemirror/view";

/** The lines with a breakpoint from now on: the ones of the window, or a toggle. */
const setLines = StateEffect.define<ReadonlySet<number>>();

/** A line with a breakpoint, by the positions of its start and of its end. */
interface MarkedLine {
  readonly start: number;
  readonly end: number;
}

/**
 * The lines with a breakpoint. Their positions follow the text: a new line before a line moves
 * it down, a character typed on it or a new line after it leaves it where it is, and a deletion
 * across its start or its end takes the breakpoint away, because the line went.
 */
const markedLines = StateField.define<readonly MarkedLine[]>({
  create: () => [],
  update(marked, transaction) {
    const { changes } = transaction;
    let next = transaction.docChanged
      ? marked.flatMap(({ start, end }) => {
          const from = changes.mapPos(start, 1, MapMode.TrackDel);
          const to = changes.mapPos(end, -1, MapMode.TrackDel);
          return from === null || to === null ? [] : [{ start: from, end: to }];
        })
      : marked;
    for (const effect of transaction.effects) {
      if (effect.is(setLines)) {
        const doc = transaction.newDoc;
        next = [...effect.value]
          .filter((line) => line >= 1 && line <= doc.lines)
          .map((line) => ({ start: doc.line(line).from, end: doc.line(line).to }));
      }
    }
    return next;
  },
});

/** The lines that have a breakpoint, counted from 1. */
export function breakpointLines(state: EditorState): ReadonlySet<number> {
  return new Set(state.field(markedLines).map(({ end }) => state.doc.lineAt(end).number));
}

/** The transaction that gives the editor breakpoints on these lines. */
export function withBreakpoints(lines: ReadonlySet<number>): TransactionSpec {
  return { effects: setLines.of(lines) };
}

/** The transaction that sets the breakpoint of a line, or takes it away. */
export function toggledBreakpoint(state: EditorState, line: number): TransactionSpec {
  const lines = new Set(breakpointLines(state));
  if (!lines.delete(line)) lines.add(line);
  return withBreakpoints(lines);
}

/** The line of the cursor, counted from 1. */
export function cursorLine(state: EditorState): number {
  return state.doc.lineAt(state.selection.main.head).number;
}

class BreakpointMarker extends GutterMarker {
  override toDOM(): Node {
    const dot = document.createElement("span");
    dot.className = "code-view__breakpoint";
    return dot;
  }
}

const marker = new BreakpointMarker();

/** The gutter of the breakpoints: a click on a line sets or removes its breakpoint. */
export function breakpointGutter(): Extension {
  return [
    markedLines,
    gutter({
      class: "code-view__breakpoints",
      markers: (view) =>
        RangeSet.of(
          [...breakpointLines(view.state)].map((line) =>
            marker.range(view.state.doc.line(line).from),
          ),
          true,
        ),
      initialSpacer: () => marker,
      domEventHandlers: {
        mousedown: (view, block) => {
          view.dispatch(toggledBreakpoint(view.state, view.state.doc.lineAt(block.from).number));
          return true;
        },
      },
    }),
  ];
}

/**
 * The change from one text to another that replaces only what differs between the same start
 * and the same end: the breakpoints and the cursor of the lines around it stay where they are.
 */
export function smallestChange(from: string, to: string): ChangeSpec {
  let start = 0;
  const shorter = Math.min(from.length, to.length);
  while (start < shorter && from[start] === to[start]) start++;
  let end = 0;
  while (end < shorter - start && from[from.length - 1 - end] === to[to.length - 1 - end]) {
    end++;
  }
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}
