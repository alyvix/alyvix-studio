// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the vision commands of a runtime session answer (`capture.screenshot`, `capture.report`,
// `vision.suggest`, `vision.test`), checked before the window uses it, and the commands that make
// a new picture the definition screenshot of a vision node. No user interface.

import {
  newScreenshotId,
  screenshotUsers,
  type Command,
  type DefinitionScreenshot,
  type GraphRef,
  type TestcaseModel,
} from "@alyvix/graph-model";
import type { JsonObject } from "../host/index.js";
import { isRect } from "./components.js";
import type { Rect, Size, SurfaceComponent } from "./surface.js";

/** A picture of the page that `capture.screenshot` wrote into the session folder. */
export type CapturedPicture = Pick<DefinitionScreenshot, "width" | "height" | "context"> & {
  readonly path: string;
};

/** What `vision.test` found of one component. */
export interface ComponentMatch {
  readonly found: boolean;
  /** Where it was found, on the picture that was tried. */
  readonly rect?: Rect;
  /** What a text component read. */
  readonly text?: string;
}

/** The answer of `vision.test`. */
export interface TestOutcome {
  /** The main was found with all its subs. */
  readonly found: boolean;
  readonly durationMs: number;
  /** By the id of the component. */
  readonly matches: ReadonlyMap<string, ComponentMatch>;
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSize(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

/** The picture of an answer to `capture.screenshot`; undefined for an answer of another shape. */
export function capturedOf(answer: JsonObject): CapturedPicture | undefined {
  const { path, width, height, context } = answer;
  if (typeof path !== "string" || !isSize(width) || !isSize(height) || !isObject(context)) {
    return undefined;
  }
  // `add_screenshot` checks the context against the schema of the index.
  return { path, width, height, context: context as unknown as CapturedPicture["context"] };
}

/** The members of a capture context that a report may not tell. */
export const MISSING_MEMBERS = [
  "viewport",
  "device_scale_factor",
  "browser_engine",
  "color_scheme",
  "locale",
] as const;
export type MissingMember = (typeof MISSING_MEMBERS)[number];

/**
 * A picture of a step of a report that `capture.report` wrote into the session folder: its
 * context lacks the members of `missing`, which the user gives before it becomes a screenshot.
 */
export interface ReportPicture {
  readonly path: string;
  readonly width: number;
  readonly height: number;
  readonly context: Partial<CapturedPicture["context"]>;
  readonly missing: readonly MissingMember[];
}

/** The picture of an answer to `capture.report`; undefined for an answer of another shape. */
export function reportPictureOf(answer: JsonObject): ReportPicture | undefined {
  const { path, width, height, context, missing } = answer;
  if (
    typeof path !== "string" ||
    !isSize(width) ||
    !isSize(height) ||
    !isObject(context) ||
    !Array.isArray(missing) ||
    !missing.every((name) => MISSING_MEMBERS.some((member) => member === name))
  ) {
    return undefined;
  }
  return {
    path,
    width,
    height,
    // The runtime checks the context of a new screenshot against the schema of the index.
    context: context as ReportPicture["context"],
    missing: missing as MissingMember[],
  };
}

/** The boxes of an answer to `vision.suggest`; undefined for an answer of another shape. */
export function boxesOf(answer: JsonObject): readonly Rect[] | undefined {
  const boxes: unknown = answer["boxes"];
  return Array.isArray(boxes) && boxes.every(isRect) ? boxes : undefined;
}

/** The answer to `vision.test`; undefined for an answer of another shape. */
export function testOutcomeOf(answer: JsonObject): TestOutcome | undefined {
  const { found, duration_ms: duration } = answer;
  const listed: unknown = answer["matches"];
  if (typeof found !== "boolean" || typeof duration !== "number" || !Array.isArray(listed)) {
    return undefined;
  }
  const matches = new Map<string, ComponentMatch>();
  for (const match of listed) {
    if (!isObject(match)) return undefined;
    const { component_id: id, found: seen, rect, text } = match;
    if (typeof id !== "string" || typeof seen !== "boolean") return undefined;
    if ((rect !== undefined && !isRect(rect)) || !["undefined", "string"].includes(typeof text)) {
      return undefined;
    }
    matches.set(id, {
      found: seen,
      ...(rect !== undefined && { rect }),
      ...(typeof text === "string" && { text }),
    });
  }
  return { found, durationMs: duration, matches };
}

/** The ids of the components whose box is not whole on a picture: no template is cut for them. */
export function notWhole(
  components: readonly SurfaceComponent[],
  picture: Size,
): ReadonlySet<string> {
  return new Set(
    components
      .filter(
        ({ rect }) =>
          rect.x < 0 ||
          rect.y < 0 ||
          rect.x + rect.width > picture.width ||
          rect.y + rect.height > picture.height,
      )
      .map(({ id }) => id),
  );
}

/**
 * The commands that make a captured picture the definition screenshot of a node, as one step:
 * the new screenshot, the node that names it, and the old screenshot taken away when no other
 * node uses it. The components keep their boxes.
 */
export function pictureCommands(
  model: TestcaseModel,
  graph: GraphRef,
  node: string,
  picture: CapturedPicture,
): Command[] {
  const found = model.graph(graph)?.node(node);
  if (found === undefined) return [];
  const id = newScreenshotId(model);
  const commands: Command[] = [
    { type: "add_screenshot", screenshot: { id, ...picture } },
    { type: "update_node", graph, node, changes: { screenshot_id: id } },
  ];
  const old = found.screenshot_id;
  const alone = (user: { readonly graph: GraphRef; readonly node: string }): boolean =>
    user.node === node && user.graph.kind === graph.kind && user.graph.id === graph.id;
  if (
    old !== undefined &&
    model.screenshots.some((screenshot) => screenshot.id === old) &&
    screenshotUsers(model, old).every(alone)
  ) {
    commands.push({ type: "remove_screenshot", screenshot: old });
  }
  return commands;
}
