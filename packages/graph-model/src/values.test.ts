// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { literalProblem } from "./values.js";

test("a literal must have the type of its input, as the runtime checks it", () => {
  const fits: [string, unknown][] = [
    ["boolean", true],
    ["integer", 3],
    ["float", 3],
    ["float", 2.5],
    ["duration", 1500.5],
    ["string", ""],
    ["datetime", "2026-12-08T09:30:00Z"],
    ["datetime", "2026-12-08T09:30:00.250+01:00"],
    ["locator", { strategy: "role", role: "button", name: "OK" }],
    ["list<string>", ["a", "b"]],
    ["map<string,integer>", { a: 1 }],
    ["any", null],
    ["T", { anything: [1] }],
    ["point", { x: 1, y: 2 }],
  ];
  for (const [type, value] of fits) expect(literalProblem(type, value), type).toBeUndefined();

  const wrong: [string, unknown][] = [
    ["boolean", "true"],
    ["integer", 2.5],
    ["integer", "3"],
    ["float", Number.NaN],
    ["string", 1],
    ["datetime", "2026-12-08T09:30:00"],
    ["datetime", "tomorrow"],
    ["locator", { strategy: "role" }],
    ["locator", { strategy: "css", value: "#ok", color: "red" }],
    ["list<string>", ["a", 1]],
    ["list<string>", "a"],
    ["map<string,integer>", [1]],
  ];
  for (const [type, value] of wrong) {
    expect(literalProblem(type, value), `${type} ${JSON.stringify(value)}`).toBe("wrong_type");
  }
});

test("a secret is never a literal, and a listed input takes only its values", () => {
  expect(literalProblem("secret", "hunter2")).toBe("secret");
  expect(literalProblem("list<secret>", [])).toBe("secret");
  expect(literalProblem("string", "left", ["left", "right"])).toBeUndefined();
  expect(literalProblem("string", "up", ["left", "right"])).toBe("not_listed");
});
