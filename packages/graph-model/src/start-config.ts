// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The settings a new node starts with. Some node types need settings (a Literal its type and
// value, a Python code node its pins): a node that is added without them would be a problem of
// the test case before the user did anything.

import type { BuiltinNodeType } from "./generated/spec-data.js";

/** Types whose first settings a schema cannot say: a type name, a list that may not be empty. */
const START_CONFIGS: Readonly<Partial<Record<BuiltinNodeType, Readonly<Record<string, unknown>>>>> =
  {
    "data.literal": { type: "string", value: "" },
    "flow.switch": { cases: ["case"] },
    "perf.get_measure": { graph: "main" },
  };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The smallest value a property of a config schema takes. */
function startValue(schema: unknown): unknown {
  if (!isRecord(schema)) return "";
  if ("default" in schema) return schema["default"];
  switch (schema["type"]) {
    case "integer":
    case "number":
      return typeof schema["minimum"] === "number" ? schema["minimum"] : 0;
    case "boolean":
      return false;
    case "array":
      return [];
    case "object":
      return {};
    default:
      return "";
  }
}

/**
 * The settings of a new node of a type: a value for every setting its schema requires. Undefined
 * for a type that needs none. A name the settings must hold (a variable, a function) starts empty:
 * the user chooses it, and until then the validation says that it is missing.
 */
export function startConfig(
  type: string,
  schema: unknown,
): Readonly<Record<string, unknown>> | undefined {
  const fixed = (START_CONFIGS as Readonly<Record<string, Readonly<Record<string, unknown>>>>)[
    type
  ];
  if (fixed !== undefined) return fixed;
  if (!isRecord(schema)) return undefined;
  const required = schema["required"];
  const properties = schema["properties"];
  if (!Array.isArray(required) || required.length === 0 || !isRecord(properties)) return undefined;
  return Object.fromEntries(
    required.map((name: string) => [name, startValue(properties[name])] as const),
  );
}

/**
 * True for the settings a new node of the type starts with. A node may always get them back,
 * also when its schema does not take them: a Vision object whose last component was deleted is
 * a new one again, and the validation says what it misses.
 */
export function isStartConfig(type: string, schema: unknown, config: unknown): boolean {
  // The settings are JSON; with their members in another order they are checked as any others.
  return JSON.stringify(config) === JSON.stringify(startConfig(type, schema));
}
