// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the outline of the left panel lists (the event graphs, the functions, the variables and
// the parameters of a test case) and what its items add to the canvas.

import {
  literalProblem,
  scalarTypes,
  type EventGraphId,
  type GraphRef,
  type Parameter,
  type TestcaseModel,
} from "@alyvix/graph-model";
import type { NewNode } from "../canvas/adapter.js";

/** The type of the data an item carries while it is dragged: an `OutlineDrop` as JSON. */
export const OUTLINE_DRAG_TYPE = "application/x-alyvix-outline-item";

export type OutlineItem =
  | { readonly kind: "graph"; readonly id: EventGraphId }
  | { readonly kind: "function"; readonly id: string; readonly name: string }
  | {
      readonly kind: "variable";
      /** The function of the variable; none for a variable of the test case. */
      readonly scope?: string;
      readonly name: string;
      readonly type: string;
    }
  | { readonly kind: "parameter"; readonly name: string; readonly type: Parameter["type"] };

export interface OutlineSection {
  readonly id: "graphs" | "functions" | "variables" | "function_variables" | "parameters";
  readonly items: readonly OutlineItem[];
}

const eventGraphs: readonly EventGraphId[] = ["main", "fail", "exit"];

/**
 * The sections of the outline. The variables of a function are listed while its graph is shown,
 * because a node of another graph cannot read them.
 */
export function outlineSections(model: TestcaseModel, shown: GraphRef): OutlineSection[] {
  const { testcase } = model;
  const scope = shown.kind === "function" ? shown.id : undefined;
  const sections: OutlineSection[] = [
    { id: "graphs", items: eventGraphs.map((id) => ({ kind: "graph", id })) },
    {
      id: "functions",
      items: Object.entries(testcase.functions).map(([id, { name }]) => ({
        kind: "function",
        id,
        name,
      })),
    },
    {
      id: "variables",
      items: testcase.variables.map(({ name, type }) => ({ kind: "variable", name, type })),
    },
  ];
  const local = scope === undefined ? undefined : model.function(scope);
  if (scope !== undefined && local !== undefined) {
    sections.push({
      id: "function_variables",
      items: (local.variables ?? []).map(({ name, type }) => ({
        kind: "variable",
        scope,
        name,
        type,
      })),
    });
  }
  sections.push({
    id: "parameters",
    items: testcase.parameters.map(({ name, type }) => ({ kind: "parameter", name, type })),
  });
  return sections;
}

/** A key of an item, unique in the outline. */
export function itemKey(item: OutlineItem): string {
  switch (item.kind) {
    case "graph":
    case "function":
      return `${item.kind}:${item.id}`;
    case "variable":
      return `variable:${item.scope ?? ""}:${item.name}`;
    case "parameter":
      return `parameter:${item.name}`;
  }
}

/** What an item adds to the canvas: `node`, or `withAlt` when Alt is held. */
export interface OutlineDrop {
  readonly node: NewNode;
  readonly withAlt?: NewNode;
}

/** What an item adds to the canvas: a node that reads it, writes it or calls it. */
export function dropOf(item: OutlineItem): OutlineDrop | undefined {
  switch (item.kind) {
    case "graph":
      return undefined;
    case "function":
      return { node: { type: "flow.call_function", config: { function: item.id } } };
    case "variable":
      return {
        node: { type: "data.get_variable", config: { variable: item.name } },
        withAlt: { type: "data.set_variable", config: { variable: item.name } },
      };
    case "parameter":
      return { node: { type: "data.get_parameter", config: { parameter: item.name } } };
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNewNode(value: unknown): value is NewNode {
  return (
    isRecord(value) &&
    typeof value["type"] === "string" &&
    (value["config"] === undefined || isRecord(value["config"]))
  );
}

/**
 * The node that dragged data of the outline adds; undefined when the data is not an
 * `OutlineDrop`. The data comes from a drag, so it is checked; the command checks the node.
 */
export function droppedNode(data: string, alt: boolean): NewNode | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const chosen = alt && parsed["withAlt"] !== undefined ? parsed["withAlt"] : parsed["node"];
  return isNewNode(chosen) ? chosen : undefined;
}

/** Every type a variable can have: the scalar types, then lists and maps of them. */
export const variableTypes: readonly string[] = [
  ...scalarTypes,
  ...scalarTypes.map((type) => `list<${type}>`),
  ...scalarTypes.map((type) => `map<string,${type}>`),
];

/** The types of a parameter: those a person can type or a server can send. */
export const parameterTypes: readonly Parameter["type"][] = [
  "string",
  "integer",
  "float",
  "boolean",
  "duration",
  "datetime",
  "secret",
  "file",
];

/**
 * The changes for another type. A default that is not a value of the new type goes, in the same
 * step, or the type could not change at all.
 */
export function typeChanges<Type extends string>(
  type: Type,
  current: unknown,
): { readonly type: Type; readonly default?: null } {
  return current === undefined || literalProblem(type, current) === undefined
    ? { type }
    : { type, default: null };
}

const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/** Whether a text can be the name of a variable or a parameter. */
export function isName(text: string): boolean {
  return identifier.test(text);
}

/**
 * The code files of a test case that name a variable or a parameter, as a whole word. The editor
 * cannot tell whether that code reads it, so the user decides before the name goes away.
 */
export function codeFilesNaming(code: Readonly<Record<string, string>>, name: string): string[] {
  // A name is an identifier: nothing in it means something else in a pattern.
  if (!isName(name)) return [];
  const word = new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`);
  return Object.keys(code)
    .filter((path) => word.test(code[path] ?? ""))
    .sort();
}

/** The first name `<prefix><number>` that is not taken. */
export function freeName(prefix: string, taken: readonly string[]): string {
  for (let number = taken.length + 1; ; number++) {
    if (!taken.includes(`${prefix}${number}`)) return `${prefix}${number}`;
  }
}
