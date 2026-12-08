// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { literalProblem } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { joinKey, splitKey } from "./keys.js";
import {
  fieldsOf,
  LOCATOR_STRATEGIES,
  missingFields,
  strategyOf,
  withField,
  withStrategy,
} from "./locator.js";

test("every strategy of the schema has its fields, and its required ones come first", () => {
  expect(fieldsOf("role").slice(0, 2)).toEqual(["role", "name"]);
  expect(fieldsOf("label")).toEqual(["name", "exact"]);
  expect(fieldsOf("css")).toEqual(["value"]);
  expect(fieldsOf("frame")).toEqual(["value", "locator"]);
  // A locator made of the required fields of each strategy is a valid locator.
  const complete = {
    role: "button",
    name: "OK",
    value: "#login",
    locator: { strategy: "role", role: "button" },
  };
  for (const strategy of LOCATOR_STRATEGIES) {
    const fields = new Set<string>(fieldsOf(strategy));
    const locator = {
      strategy,
      ...Object.fromEntries(Object.entries(complete).filter(([key]) => fields.has(key))),
    };
    expect(missingFields(locator), strategy).toEqual([]);
    expect(literalProblem("locator", locator), strategy).toBeUndefined();
  }
});

test("the fields that are missing are named", () => {
  expect(missingFields({ strategy: "role" })).toEqual(["role"]);
  expect(missingFields({ strategy: "text", name: "" })).toEqual(["name"]);
  expect(missingFields({ strategy: "frame", value: "#f" })).toEqual(["locator"]);
  expect(missingFields({ strategy: "text", name: { pattern: "^Log" } })).toEqual([]);
  expect(strategyOf({ strategy: "unknown" })).toBe("role");
});

test("a new strategy keeps the fields it shares and the filters, and drops the others", () => {
  const locator = { strategy: "role", role: "button", name: "OK", exact: true, nth: 1 };
  expect(withStrategy(locator, "text")).toEqual({
    strategy: "text",
    name: "OK",
    exact: true,
    nth: 1,
  });
  expect(withStrategy(locator, "css")).toEqual({ strategy: "css", nth: 1 });
  expect(withField(locator, "name", "")).toEqual({
    strategy: "role",
    role: "button",
    exact: true,
    nth: 1,
  });
  expect(withField(locator, "nth", -1)).toMatchObject({ nth: -1 });
});

test("a key is split into its modifiers and the key, and joined again", () => {
  expect(splitKey("Control+Shift+A")).toEqual({ modifiers: ["Control", "Shift"], key: "A" });
  expect(splitKey("Enter")).toEqual({ modifiers: [], key: "Enter" });
  expect(splitKey("Shift++")).toEqual({ modifiers: ["Shift"], key: "+" });
  expect(splitKey("+")).toEqual({ modifiers: [], key: "+" });
  // A part that is not a modifier stays in the key, as it was written.
  expect(splitKey("Ctrl+A")).toEqual({ modifiers: [], key: "Ctrl+A" });
  expect(joinKey(["Shift", "Control"], "A")).toBe("Control+Shift+A");
  expect(joinKey([], "Tab")).toBe("Tab");
});
