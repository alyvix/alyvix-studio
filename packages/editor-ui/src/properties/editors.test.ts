// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { builtinCatalog } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import {
  configEditor,
  inlineLiteral,
  inputEditor,
  literalType,
  parseText,
  sourceChoices,
  sourceKindOf,
  textOf,
} from "./editors.js";

function pinOf(type: string, id: string) {
  const pin = builtinCatalog.get(type)?.data_inputs.find((input) => input.id === id);
  if (pin === undefined) throw new Error(`${type} has no input ${id}`);
  return pin;
}

test("an input gets the editor of its widget, or else of its type", () => {
  expect(inputEditor(pinOf("web.click", "locator"), "locator")).toBe("locator");
  expect(inputEditor(pinOf("web.click", "button"), "string")).toBe("enum");
  expect(inputEditor(pinOf("web.click", "modifiers"), "list<string>")).toBe("key_modifiers");
  expect(inputEditor(pinOf("web.press", "key"), "string")).toBe("key");
  expect(inputEditor(pinOf("flow.delay", "duration"), "duration")).toBe("duration");
  expect(inputEditor(pinOf("web.evaluate", "expression"), "string")).toBe("multiline");
  expect(inputEditor(undefined, "integer")).toBe("integer");
  expect(inputEditor(undefined, "boolean")).toBe("boolean");
  expect(inputEditor(undefined, "datetime")).toBe("datetime");
  // A type without an editor of its own is written as JSON.
  expect(inputEditor(undefined, "list<integer>")).toBe("json");
  expect(inputEditor(undefined, "point")).toBe("json");
  expect(inputEditor(undefined, "T")).toBe("json");
  // A secret, a picture and a measure have no literal at all.
  expect(inputEditor(pinOf("web.totp", "secret"), "secret")).toBeUndefined();
  expect(inputEditor(undefined, "image")).toBeUndefined();
  expect(inputEditor(undefined, "measure")).toBeUndefined();
});

test("a type variable that its descriptor limits is written as its first writable type", () => {
  const limits = builtinCatalog.get("web.fill")?.type_variables;
  expect(literalType("T", limits)).toBe("string");
  expect(literalType("list<T>", { T: ["secret", "integer"] })).toBe("list<integer>");
  expect(literalType("T", undefined)).toBe("T");
  expect(literalType("integer", limits)).toBe("integer");
});

test("a config property gets its editor from its schema", () => {
  expect(configEditor({ type: "integer", minimum: 2, maximum: 256 })).toEqual({
    kind: "integer",
    minimum: 2,
    maximum: 256,
  });
  expect(configEditor({ type: "string", enum: ["a", "b"] })).toEqual({
    kind: "enum",
    values: ["a", "b"],
  });
  expect(configEditor({ type: "boolean" })).toEqual({ kind: "boolean" });
  expect(configEditor({ type: "string" })).toEqual({ kind: "text" });
  expect(configEditor({ type: "array", items: { type: "string" } })).toEqual({ kind: "json" });
  expect(configEditor({})).toEqual({ kind: "json" });
});

test("a typed text becomes a value, or the reason why it cannot", () => {
  expect(parseText("integer", " 42 ")).toEqual({ ok: true, value: 42 });
  expect(parseText("integer", "4.2")).toEqual({ ok: false, problem: "integer" });
  expect(parseText("integer", "1", { minimum: 2 })).toEqual({ ok: false, problem: "minimum" });
  expect(parseText("float", "300", { maximum: 256 })).toEqual({ ok: false, problem: "maximum" });
  expect(parseText("duration", "1500.5")).toEqual({ ok: true, value: 1500.5 });
  expect(parseText("float", "ten")).toEqual({ ok: false, problem: "number" });
  expect(parseText("json", '{"x": 1}')).toEqual({ ok: true, value: { x: 1 } });
  expect(parseText("json", "{x: 1}")).toEqual({ ok: false, problem: "json" });
  expect(parseText("text", "")).toEqual({ ok: true, value: "" });
  // An emptied number or JSON field has no value: the input goes back to its default.
  expect(parseText("integer", " ")).toBeUndefined();
  expect(parseText("json", "")).toBeUndefined();

  expect(textOf("integer", 42)).toBe("42");
  expect(textOf("json", ["a"])).toBe('[\n  "a"\n]');
  expect(textOf("text", undefined)).toBe("");
});

test("an input source is read, and the choices of sources follow the type", () => {
  expect(sourceKindOf(undefined)).toBe("pin");
  expect(sourceKindOf({ value: 1 })).toBe("value");
  expect(sourceKindOf({ param: "base_url" })).toBe("param");
  expect(sourceKindOf({ var: "total" })).toBe("var");
  expect(sourceKindOf({ expr: "${base_url}/login" })).toBe("expr");

  expect(sourceChoices("string", "pin")).toEqual(["value", "param", "var", "expr", "pin"]);
  expect(sourceChoices("integer", "pin")).toEqual(["value", "param", "var", "pin"]);
  expect(sourceChoices("secret", "pin")).toEqual(["param", "pin"]);
  expect(sourceChoices("image", "pin")).toEqual(["param", "var", "pin"]);
  // What the input has now is always shown, also when it would not be offered.
  expect(sourceChoices("secret", "var")).toEqual(["param", "pin", "var"]);
});

test("a node shows a small editor only for simple inputs with a literal or no source", () => {
  expect(inlineLiteral(pinOf("web.click", "button"), "string", undefined, undefined)).toEqual({
    kind: "enum",
    value: "left",
    values: ["left", "middle", "right"],
  });
  expect(inlineLiteral(pinOf("web.goto", "url"), "string", undefined, { value: "a" })).toEqual({
    kind: "text",
    value: "a",
  });
  expect(
    inlineLiteral(pinOf("web.goto", "url"), "string", undefined, { param: "base_url" }),
  ).toBeUndefined();
  expect(inlineLiteral(pinOf("web.click", "locator"), "locator", undefined, undefined)).toBe(
    undefined,
  );
  // An advanced input waits for the advanced part of the node.
  expect(
    inlineLiteral(pinOf("web.click", "modifiers"), "list<string>", undefined, undefined),
  ).toBeUndefined();
});
