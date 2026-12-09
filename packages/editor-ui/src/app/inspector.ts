// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The data of the inspector (section "Inspecting" of the session protocol) and what the panel
// does with it: the checks of what the runtime sends, a locator as text and as code, the filters
// of "Refine", and the search in the outline of the page. A locator here is the JSON of
// `locator` in common.schema.json, the same that an input of a node holds.

import { literalProblem } from "@alyvix/graph-model";
import type { JsonObject, JsonValue } from "../host/index.js";
import { isActive, type RunState } from "./run-record.js";
import type { RecordPhase } from "./testcase-record.js";

/** A locator that addresses the inspected element (`candidate` of the protocol). */
export interface Candidate {
  readonly locator: JsonObject;
  /** How many elements it matches now. */
  readonly count: number;
  readonly unique: boolean;
  /** From 0 to 1: how well it holds when the page changes. */
  readonly score: number;
  /** Why it has this score, in words for the user. */
  readonly reason: string;
}

/** What an element says about itself (`elementProperties`). */
export interface ElementProperties {
  readonly tag: string;
  readonly classes: readonly string[];
  readonly role?: string | undefined;
  readonly name?: string | undefined;
  readonly label?: string | undefined;
  readonly placeholder?: string | undefined;
  readonly text?: string | undefined;
  readonly test_id?: string | undefined;
  readonly title?: string | undefined;
  readonly alt?: string | undefined;
  readonly id?: string | undefined;
  readonly attributes: Readonly<Record<string, string>>;
  /** The frames that lead to the element, outermost first. */
  readonly frames: readonly string[];
}

/** An element of the page as the inspector shows it (`inspected`). No candidate: nothing there. */
export interface Inspected {
  /** Best first. */
  readonly candidates: readonly Candidate[];
  readonly properties?: ElementProperties | undefined;
}

/** One element of the accessibility tree of the page (`outlineRow`). */
export interface OutlineRow {
  readonly depth: number;
  readonly role: string;
  readonly name?: string | undefined;
  readonly text?: string | undefined;
  /** Names the element for `inspect.pick`, until the next outline. */
  readonly ref?: string | undefined;
}

export interface Outline {
  readonly rows: readonly OutlineRow[];
  /** The page has more rows than the runtime gave. */
  readonly truncated: boolean;
}

/** The data type of a locator that is dragged out of the inspector. */
export const LOCATOR_DRAG_TYPE = "application/x-alyvix-locator";

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A locator as the specification defines it. */
export function isLocator(value: JsonValue | undefined): value is JsonObject {
  return isObject(value) && literalProblem("locator", value) === undefined;
}

function isCount(value: JsonValue | undefined): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isTexts(value: JsonValue | undefined): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isRect(value: JsonValue | undefined): boolean {
  if (!isObject(value)) return false;
  const { x, y, width, height } = value;
  return (
    typeof x === "number" &&
    Number.isSafeInteger(x) &&
    typeof y === "number" &&
    Number.isSafeInteger(y) &&
    isCount(width) &&
    isCount(height)
  );
}

function candidateOf(value: JsonValue | undefined): Candidate | undefined {
  if (!isObject(value)) return undefined;
  const { locator, count, unique, score, reason } = value;
  if (!isLocator(locator) || !isCount(count) || typeof unique !== "boolean") return undefined;
  if (typeof score !== "number" || score < 0 || score > 1 || typeof reason !== "string") {
    return undefined;
  }
  return { locator, count, unique, score, reason };
}

const PROPERTY_TEXTS = [
  "role",
  "name",
  "label",
  "placeholder",
  "text",
  "test_id",
  "title",
  "alt",
  "id",
] as const;

function propertiesOf(value: JsonValue | undefined): ElementProperties | undefined {
  if (!isObject(value) || typeof value["tag"] !== "string" || !isTexts(value["classes"])) {
    return undefined;
  }
  const texts: Partial<Record<(typeof PROPERTY_TEXTS)[number], string>> = {};
  for (const key of PROPERTY_TEXTS) {
    const text = value[key];
    if (text === undefined) continue;
    if (typeof text !== "string") return undefined;
    texts[key] = text;
  }
  const attributes = value["attributes"] ?? {};
  const frames = value["frames"] ?? [];
  if (
    !isObject(attributes) ||
    !Object.values(attributes).every((item) => typeof item === "string")
  ) {
    return undefined;
  }
  if (!isTexts(frames)) return undefined;
  return {
    ...texts,
    tag: value["tag"],
    classes: value["classes"],
    attributes: attributes as Readonly<Record<string, string>>,
    frames,
  };
}

/**
 * The element of an `inspect.candidates` event or of the answer to `inspect.pick`; undefined
 * when it does not follow the protocol.
 */
export function inspectedOf(params: JsonObject): Inspected | undefined {
  const candidates = params["candidates"];
  if (!Array.isArray(candidates)) return undefined;
  const checked = candidates.map(candidateOf);
  const properties =
    params["properties"] === undefined ? undefined : propertiesOf(params["properties"]);
  if (checked.some((candidate) => candidate === undefined)) return undefined;
  if (params["properties"] !== undefined && properties === undefined) return undefined;
  if (params["rect"] !== undefined && !isRect(params["rect"])) return undefined;
  return { candidates: checked.filter((candidate) => candidate !== undefined), properties };
}

function outlineRowOf(value: JsonValue | undefined): OutlineRow | undefined {
  if (!isObject(value)) return undefined;
  const { depth, role, name, text, ref } = value;
  if (!isCount(depth) || typeof role !== "string") return undefined;
  const optional = [name, text, ref];
  if (!optional.every((item) => item === undefined || typeof item === "string")) return undefined;
  return {
    depth,
    role,
    name: typeof name === "string" ? name : undefined,
    text: typeof text === "string" ? text : undefined,
    ref: typeof ref === "string" ? ref : undefined,
  };
}

/** The answer to `inspect.outline`; undefined when it does not follow the protocol. */
export function outlineOf(result: JsonObject): Outline | undefined {
  const { rows, truncated } = result;
  if (!Array.isArray(rows) || typeof truncated !== "boolean") return undefined;
  const checked = rows.map(outlineRowOf);
  if (checked.some((row) => row === undefined)) return undefined;
  return { rows: checked.filter((row) => row !== undefined), truncated };
}

/** The count of the answer to `inspect.test_locator`; undefined when it does not follow it. */
export function matchCountOf(result: JsonObject): number | undefined {
  const { count, rects } = result;
  return isCount(count) && Array.isArray(rects) && rects.every(isRect) ? count : undefined;
}

/** A locator that the user typed, or that a drag carries; undefined when it is not one. */
export function parsedLocator(text: string): JsonObject | undefined {
  let parsed: JsonValue;
  try {
    parsed = JSON.parse(text) as JsonValue;
  } catch {
    return undefined;
  }
  return isLocator(parsed) ? parsed : undefined;
}

// ---------------------------------------------------------------------------- locator as text

function matchText(value: JsonValue | undefined): string {
  if (isObject(value) && typeof value["pattern"] === "string") {
    return `/${value["pattern"]}/${typeof value["flags"] === "string" ? value["flags"] : ""}`;
  }
  return JSON.stringify(value);
}

/** The fields that make the first words of the text of a locator. */
const HEAD_FIELDS = new Set(["strategy", "role", "value", "locator", "candidates"]);
const NAMED_STRATEGIES = new Set(["text", "label", "placeholder", "alt", "title"]);

/**
 * A locator in one line, with the names of the schema: `role=button name="Sign in" exact`,
 * `label="Password"`, `css=#main`, and `>>` before the locator searched inside it.
 */
export function locatorText(locator: JsonObject): string {
  const strategy = String(locator["strategy"]);
  const named = NAMED_STRATEGIES.has(strategy);
  const words = [
    strategy === "role"
      ? `role=${String(locator["role"])}`
      : named
        ? `${strategy}=${matchText(locator["name"])}`
        : `${strategy}=${String(locator["value"])}`,
  ];
  for (const [key, value] of Object.entries(locator)) {
    if (HEAD_FIELDS.has(key) || (named && key === "name")) continue;
    if (value === true) words.push(key);
    else if (typeof value === "number" || value === false) words.push(`${key}=${String(value)}`);
    else if (isLocator(value)) words.push(`${key}=(${locatorText(value)})`);
    else words.push(`${key}=${matchText(value)}`);
  }
  const child = locator["locator"];
  if (isLocator(child)) words.push(">>", locatorText(child));
  return words.join(" ");
}

// ---------------------------------------------------------------------------- locator as code

/** The fields that the function of `alyvix.web` for each simple strategy takes. */
const WEB_FUNCTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ["role", ["role", "name", "exact"]],
  ["text", ["name", "exact"]],
  ["label", ["name", "exact"]],
  ["placeholder", ["name", "exact"]],
  ["alt", ["name", "exact"]],
  ["title", ["name", "exact"]],
  ["test_id", ["value"]],
  ["css", ["value"]],
  ["xpath", ["value"]],
]);

/** A JSON value as a Python literal. A JSON string is also a valid Python string. */
function python(value: JsonValue | undefined): string {
  if (value === true) return "True";
  if (value === false) return "False";
  if (value === null || value === undefined) return "None";
  if (Array.isArray(value)) return `[${value.map(python).join(", ")}]`;
  if (typeof value === "object") {
    const items = Object.entries(value).map(
      ([key, item]) => `${JSON.stringify(key)}: ${python(item)}`,
    );
    return `{${items.join(", ")}}`;
  }
  return JSON.stringify(value);
}

/**
 * A locator as code of a code node: the call of `alyvix.web` for a simple locator
 * (`web.role("button", "Sign in")`), the object as a Python literal for any other (inside a
 * frame, with a filter or `nth`, a name that is a pattern).
 */
export function locatorCode(locator: JsonObject): string {
  const strategy = String(locator["strategy"]);
  const fields = WEB_FUNCTIONS.get(strategy);
  const simple =
    fields !== undefined &&
    Object.keys(locator).every((key) => key === "strategy" || fields.includes(key)) &&
    (locator["name"] === undefined || typeof locator["name"] === "string");
  if (!simple) return python(locator);
  const exact = typeof locator["exact"] === "boolean" ? [`exact=${python(locator["exact"])}`] : [];
  const name = locator["name"] === undefined ? [] : [python(locator["name"])];
  const values =
    strategy === "role"
      ? [python(locator["role"]), ...name, ...exact]
      : fields.includes("value")
        ? [python(locator["value"])]
        : [...name, ...exact];
  return `web.${strategy}(${values.join(", ")})`;
}

// ---------------------------------------------------------------------------------- refine

/** The filters the user adds to a locator in "Refine"; a missing one is not added. */
export interface Refinement {
  /** The element also contains this text. */
  readonly hasText?: string | undefined;
  /** The element is searched inside the elements of this locator. */
  readonly inside?: JsonObject | undefined;
  /** Index among the matches; a negative number counts from the end. */
  readonly nth?: number | undefined;
}

/** The locator with its innermost locator (the one of the element itself) changed. */
function atTarget(locator: JsonObject, change: (target: JsonObject) => JsonObject): JsonObject {
  const child = locator["locator"];
  return isObject(child) ? { ...locator, locator: atTarget(child, change) } : change(locator);
}

/**
 * The locator with the filters of the user. `has_text` and `nth` go on the locator of the
 * element itself, also when it is inside a frame; "inside" puts the whole locator as the child
 * of the innermost locator of the other one.
 */
export function refined(locator: JsonObject, { hasText, inside, nth }: Refinement): JsonObject {
  const target = atTarget(locator, (element) => ({
    ...element,
    ...(hasText === undefined || hasText === "" ? {} : { has_text: hasText }),
    ...(nth === undefined ? {} : { nth }),
  }));
  return inside === undefined
    ? target
    : atTarget(inside, (outer) => ({ ...outer, locator: target }));
}

/** The index of "Refine" as the user typed it; undefined when empty, null when not an integer. */
export function parsedNth(text: string): number | undefined | null {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  return /^-?\d{1,9}$/.test(trimmed) ? Number(trimmed) : null;
}

// ------------------------------------------------------------------------------- the outline

function rowMatches(row: OutlineRow, query: string): boolean {
  return [row.role, row.name, row.text].some(
    (text) => text !== undefined && text.toLowerCase().includes(query),
  );
}

/**
 * The indexes of the rows the outline shows for a search: the rows whose role, name or text
 * holds it, and the rows above them in the tree, so that each keeps its place. An empty search
 * shows every row.
 */
export function outlineSearch(rows: readonly OutlineRow[], search: string): readonly number[] {
  const query = search.trim().toLowerCase();
  if (query === "") return rows.map((_, index) => index);
  const shown = new Set<number>();
  // The index of the last row at each depth: the path from the top to the current row.
  const path: (number | undefined)[] = [];
  rows.forEach((row, index) => {
    path.length = row.depth;
    path.push(index);
    if (!rowMatches(row, query)) return;
    for (const above of path) if (above !== undefined) shown.add(above);
  });
  return [...shown].sort((first, second) => first - second);
}

// ----------------------------------------------------------------------- when it can work

/**
 * - `ready`: a browser is open, in a recording, in "Inspect at URL", or in a run that waits at a
 *   node (session state `Recording` or `Paused`).
 * - `no_runtime`: no runtime. `busy`: a run goes on and does not wait. `idle`: nothing is open.
 */
export type InspectorAvailability = "ready" | "no_runtime" | "busy" | "idle";

/**
 * Whether the inspector can work, from what the editor knows of the session: the phase of the
 * recorder, the browser of "Inspect at URL", and the run.
 */
export function inspectorAvailability(
  hasRuntime: boolean,
  recordPhase: RecordPhase | undefined,
  inspectBrowser: boolean,
  run: RunState | undefined,
): InspectorAvailability {
  if (!hasRuntime) return "no_runtime";
  if (inspectBrowser || (recordPhase !== undefined && recordPhase !== "waiting")) return "ready";
  if (isActive(run)) return run?.paused === true && run.phase !== "stopping" ? "ready" : "busy";
  return recordPhase === "waiting" ? "busy" : "idle";
}
