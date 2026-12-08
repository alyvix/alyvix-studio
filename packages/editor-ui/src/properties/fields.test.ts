// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { MAX_NAME_LENGTH, measureWith, nameProblem } from "./fields.js";

test("one setting of a measure changes, and undefined takes an optional one away", () => {
  expect(measureWith(undefined, "enabled", true)).toEqual({ enabled: true });
  // A measure always says whether it is on.
  expect(measureWith(undefined, "name", "login")).toEqual({ enabled: false, name: "login" });
  const measure = { enabled: true, name: "login", warning_ms: 2000 };
  expect(measureWith(measure, "warning_ms", 1500)).toEqual({ ...measure, warning_ms: 1500 });
  expect(measureWith(measure, "name", undefined)).toEqual({ enabled: true, warning_ms: 2000 });
  expect(measure).toEqual({ enabled: true, name: "login", warning_ms: 2000 });
});

test("a group and a function need a name that is not too long", () => {
  expect(nameProblem("Login")).toBeUndefined();
  expect(nameProblem("")).toBe("needed");
  expect(nameProblem("   ")).toBe("needed");
  expect(nameProblem("a".repeat(MAX_NAME_LENGTH))).toBeUndefined();
  expect(nameProblem("a".repeat(MAX_NAME_LENGTH + 1))).toBe("too_long");
});
