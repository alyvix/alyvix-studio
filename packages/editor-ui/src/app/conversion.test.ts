// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, test } from "vitest";
import { fileKind, notesByKind, notesOf } from "./conversion.js";

describe("notesOf", () => {
  test("keeps the notes of the protocol, with null as no node, and leaves out anything else", () => {
    expect(
      notesOf([
        { kind: "code", line: 20, message: "Kept as code.", node: "n3" },
        { kind: "info", line: 0, message: "The settings of the monitor.", node: null },
        { kind: "warning", line: 1, message: "x", node: null },
        { kind: "code", line: -1, message: "x", node: null },
        { kind: "code", line: 1.5, message: "x", node: null },
        { kind: "attention", line: 2, node: null },
        "text",
      ]),
    ).toEqual([
      { kind: "code", line: 20, message: "Kept as code.", node: "n3" },
      { kind: "info", line: 0, message: "The settings of the monitor.", node: undefined },
    ]);
    expect(notesOf(undefined)).toEqual([]);
  });
});

describe("notesByKind", () => {
  test("gives attention first, then code, then info, each in the order of the lines", () => {
    const note = (kind: "attention" | "code" | "info", line: number) =>
      ({ kind, line, message: `${kind} ${line}`, node: undefined }) as const;
    const groups = notesByKind([
      note("info", 37),
      note("code", 21),
      note("info", 21),
      note("attention", 17),
      note("attention", 8),
    ]);
    expect(groups.map(({ kind, notes }) => [kind, notes.map(({ line }) => line)])).toEqual([
      ["attention", [8, 17]],
      ["code", [21]],
      ["info", [21, 37]],
    ]);
    expect(notesByKind([]).every(({ notes }) => notes.length === 0)).toBe(true);
  });
});

describe("fileKind", () => {
  test("knows a script by the ending of its name, as the runtime does", () => {
    expect(fileKind("C:\\scripts\\login.py")).toBe("python");
    expect(fileKind("/home/me/Login.PY")).toBe("python");
    for (const ending of ["ts", "mts", "cts", "js", "mjs", "cjs", "tsx", "jsx"]) {
      expect(fileKind(`/scripts/journey.${ending}`)).toBe("script");
    }
    expect(fileKind("/cases/portal.alyvix")).toBe("testcase");
    expect(fileKind("/cases/portal.report.alyvix")).toBe("testcase");
    expect(fileKind("/notes/readme.txt")).toBe("other");
    expect(fileKind("/notes/python")).toBe("other");
  });
});
