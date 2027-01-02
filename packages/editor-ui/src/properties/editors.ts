// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Which editor a value gets, and the way between a value and the text a user types. The
// properties panel and the small editors inside the nodes both use these rules.

import { parseDataType, type DataPin, type InputSource } from "@alyvix/graph-model";

/** The editor of one value. */
export type EditorKind =
  | "text"
  | "multiline"
  | "integer"
  | "float"
  /** Milliseconds, as a float. */
  | "duration"
  | "boolean"
  | "enum"
  /** ISO 8601 with a time zone. */
  | "datetime"
  | "locator"
  /** A key with the modifiers held down, as one text: Control+Shift+A. */
  | "key"
  /** A list of modifier keys. */
  | "key_modifiers"
  /** Any other value, written as JSON. */
  | "json";

const editorOfWidget: Readonly<Record<NonNullable<DataPin["widget"]>, EditorKind>> = {
  text: "text",
  url: "text",
  pattern: "text",
  file: "text",
  multiline: "multiline",
  javascript: "multiline",
  json: "multiline",
  enum: "enum",
  key: "key",
  key_modifiers: "key_modifiers",
  locator: "locator",
  duration: "duration",
};

/** Types whose literal is never written into a test case. */
const noLiteral = new Set(["secret", "image", "measure"]);

/**
 * The editor of the literal of a data input: the widget the descriptor names, or else the editor
 * of the type of the pin. Undefined when the input takes no literal: a secret comes from a
 * parameter, and a picture or a measure from another node.
 */
export function inputEditor(
  pin: Pick<DataPin, "widget"> | undefined,
  type: string,
): EditorKind | undefined {
  const { container, element } = parseDataType(type);
  if (noLiteral.has(element)) return undefined;
  if (pin?.widget !== undefined) return editorOfWidget[pin.widget];
  if (container !== undefined) return "json";
  switch (element) {
    case "string":
      return "text";
    case "boolean":
    case "integer":
    case "float":
    case "duration":
    case "datetime":
    case "locator":
      return element;
    default:
      return "json";
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A property of a config schema, as an editor shows it. */
export interface ConfigEditor {
  readonly kind: EditorKind;
  readonly values?: readonly string[];
  /** What a choice of an enum is called, when that is not the value itself: a function by its id. */
  readonly labels?: Readonly<Record<string, string>>;
  readonly minimum?: number;
  readonly maximum?: number;
}

/** The editor of one property of the config of a node, from its schema. */
export function configEditor(schema: unknown): ConfigEditor {
  if (!isRecord(schema)) return { kind: "json" };
  const values = schema["enum"];
  if (Array.isArray(values) && values.every((value) => typeof value === "string")) {
    return { kind: "enum", values };
  }
  const limits = {
    ...(typeof schema["minimum"] === "number" ? { minimum: schema["minimum"] } : {}),
    ...(typeof schema["maximum"] === "number" ? { maximum: schema["maximum"] } : {}),
  };
  switch (schema["type"]) {
    case "boolean":
      return { kind: "boolean" };
    case "integer":
      return { kind: "integer", ...limits };
    case "number":
      return { kind: "float", ...limits };
    case "string":
      return { kind: "text" };
    default:
      return { kind: "json" };
  }
}

/** The text of a value in an editor that shows text. */
export function textOf(kind: EditorKind, value: unknown): string {
  if (value === undefined) return "";
  switch (kind) {
    case "integer":
    case "float":
    case "duration":
      return typeof value === "number" ? String(value) : "";
    case "json":
      return JSON.stringify(value, null, 2);
    default:
      return typeof value === "string" ? value : "";
  }
}

/** Why a typed text is not a value. */
export type TextProblem = "integer" | "number" | "minimum" | "maximum" | "json";

export type Parsed =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly problem: TextProblem };

/**
 * The value of a typed text. An empty text of a number or of JSON has no value: the caller
 * decides what that means (usually: back to the default).
 */
export function parseText(
  kind: EditorKind,
  text: string,
  limits: { readonly minimum?: number; readonly maximum?: number } = {},
): Parsed | undefined {
  const trimmed = text.trim();
  switch (kind) {
    case "integer":
    case "float":
    case "duration": {
      if (trimmed === "") return undefined;
      const value = Number(trimmed);
      if (kind === "integer" && (!/^[+-]?\d+$/.test(trimmed) || !Number.isSafeInteger(value))) {
        return { ok: false, problem: "integer" };
      }
      if (!Number.isFinite(value)) return { ok: false, problem: "number" };
      if (limits.minimum !== undefined && value < limits.minimum) {
        return { ok: false, problem: "minimum" };
      }
      if (limits.maximum !== undefined && value > limits.maximum) {
        return { ok: false, problem: "maximum" };
      }
      return { ok: true, value };
    }
    case "json":
      if (trimmed === "") return undefined;
      try {
        return { ok: true, value: JSON.parse(trimmed) as unknown };
      } catch {
        return { ok: false, problem: "json" };
      }
    default:
      return { ok: true, value: text };
  }
}

/** The small editor inside a node, for a data input without an edge. */
export interface InlineLiteral {
  readonly kind: "text" | "integer" | "float" | "duration" | "boolean" | "enum";
  /** The literal of the input, or else its default. */
  readonly value: unknown;
  readonly values?: readonly string[];
}

/**
 * The editor a node shows for one of its data inputs: only for the simple types, only when the
 * input has a literal or no source, and never for an advanced input.
 */
export function inlineLiteral(
  pin: DataPin | undefined,
  type: string,
  limits: Readonly<Record<string, readonly string[]>> | undefined,
  source: InputSource | undefined,
): InlineLiteral | undefined {
  if (pin?.advanced === true || (source !== undefined && !("value" in source))) return undefined;
  const kind = inputEditor(pin, literalType(type, limits));
  switch (kind) {
    case "text":
    case "integer":
    case "float":
    case "duration":
    case "boolean":
    case "enum":
      return {
        kind,
        value: source === undefined ? pin?.default : source.value,
        ...(pin?.values === undefined ? {} : { values: pin.values }),
      };
    default:
      return undefined;
  }
}

/** Where a data input takes its value: the four sources of the format, or no source ("pin"). */
export type SourceKind = "value" | "param" | "var" | "expr" | "pin";

export function sourceKindOf(source: InputSource | undefined): SourceKind {
  if (source === undefined) return "pin";
  if ("value" in source) return "value";
  if ("param" in source) return "param";
  if ("var" in source) return "var";
  return "expr";
}

/**
 * The sources a user may choose for an input. A secret only comes from a parameter (or a pin); a
 * picture and a measure take no literal; a template gives text. The source the input has now is
 * always among them, so it can be shown.
 */
export function sourceChoices(type: string, current: SourceKind): SourceKind[] {
  const { container, element } = parseDataType(type);
  const choices: SourceKind[] =
    element === "secret"
      ? ["param", "pin"]
      : [
          ...(inputEditor(undefined, type) === undefined ? [] : (["value"] as const)),
          "param",
          "var",
          ...(container === undefined && element === "string" ? (["expr"] as const) : []),
          "pin",
        ];
  return choices.includes(current) ? choices : [...choices, current];
}

/**
 * The type of a literal of a pin. A type variable that its descriptor limits (`T` of a Fill node
 * is a string or a secret) takes the first of its types that can be written; any other type
 * stays as it is.
 */
export function literalType(
  type: string,
  limits: Readonly<Record<string, readonly string[]>> | undefined,
): string {
  const { container, element } = parseDataType(type);
  const first = limits?.[element]?.find(
    (limit) => !noLiteral.has(limit) && parseDataType(limit).container === undefined,
  );
  if (!/^[A-Z]$/.test(element) || first === undefined) return type;
  if (container === "list") return `list<${first}>`;
  if (container === "map") return `map<string,${first}>`;
  return first;
}
