// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// A script of the browser library that the runtime converts into a test case (`convert` of the
// session protocol), and the notes that the conversion gives about it.

import type { JsonValue } from "../host/index.js";

/**
 * - `attention`: something to look at before the test case is used.
 * - `code`: lines of the script that were kept as code.
 * - `info`: something that the test case does in another way.
 */
export type NoteKind = "attention" | "code" | "info";

/** The kinds in the order the report shows them: what needs the user first. */
export const NOTE_KINDS: readonly NoteKind[] = ["attention", "code", "info"];

/** One note of a conversion, as the runtime gives it. */
export interface ConversionNote {
  readonly kind: NoteKind;
  /** The line of the script; 0 for the script as a whole. */
  readonly line: number;
  readonly message: string;
  /** The node that the note is about. */
  readonly node: string | undefined;
}

function isNoteKind(value: JsonValue | undefined): value is NoteKind {
  return NOTE_KINDS.some((kind) => kind === value);
}

/** The notes in an answer of `convert`. An item of another shape is left out. */
export function notesOf(value: JsonValue | undefined): ConversionNote[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): ConversionNote[] => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
    const { kind, line, message, node } = item;
    if (!isNoteKind(kind) || typeof message !== "string") return [];
    if (typeof line !== "number" || !Number.isInteger(line) || line < 0) return [];
    return [{ kind, line, message, node: typeof node === "string" ? node : undefined }];
  });
}

/** The notes of each kind, in the order of `NOTE_KINDS`; inside a kind, in the order of the script. */
export function notesByKind(
  notes: readonly ConversionNote[],
): { kind: NoteKind; notes: ConversionNote[] }[] {
  return NOTE_KINDS.map((kind) => ({
    kind,
    notes: notes.filter((note) => note.kind === kind).sort((a, b) => a.line - b.line),
  }));
}

/** What the user chose for a Python file: convert it into nodes, run it as it is, or nothing. */
export type ScriptImport = "nodes" | "script" | "cancel";

/**
 * What a file is, by the ending of its name: a Python script, which can be converted or run as it
 * is; another script, which is always converted; a test case or a report; or something else.
 */
export type FileKind = "python" | "script" | "testcase" | "other";

/** The endings of TypeScript and JavaScript files, as the runtime reads them. */
const SCRIPT_ENDINGS = [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs", ".tsx", ".jsx"];

export function fileKind(path: string): FileKind {
  const name = path.toLowerCase();
  if (name.endsWith(".py")) return "python";
  if (name.endsWith(".alyvix")) return "testcase";
  return SCRIPT_ENDINGS.some((ending) => name.endsWith(ending)) ? "script" : "other";
}
