// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What a report says about the vision nodes of its run, and where the picture of a step can go:
// the rows of the list "Vision" (found or not, the best scores next to their thresholds, the
// time), the vision node of the open test case that takes the picture of a step, and the capture
// context that the user completes when the report does not tell all of it. No user interface.

import type {
  DefinitionScreenshot,
  GraphRef,
  Node,
  ReportContent,
  ReportSpan,
  Testcase,
  TestcaseModel,
} from "@alyvix/graph-model";
import { stoppedIn, type NodeRef } from "@alyvix/report-player";
import { roundHalfEven } from "../vision/capture-context.js";
import { componentsOf, VISION_OBJECT } from "../vision/components.js";
import type { CapturedPicture, MissingMember, ReportPicture } from "../vision/vision-session.js";

/** The vision nodes that look for something: each one is found or not. */
const SEARCHES: ReadonlySet<string> = new Set([
  VISION_OBJECT,
  "vision.find_image",
  "vision.find_rectangles",
  "vision.read_text",
]);

/**
 * How a search ended, from the outcome of its span. A score never tells it: the score is taken
 * before the colors are checked, so a score over the threshold can still be "not found". A
 * search of a given picture ends well also with nothing found: its attribute `found` tells it.
 * `stopped`: the run was stopped while it looked.
 */
export type VisionOutcome = "found" | "not_found" | "failed" | "stopped";

/** The best score of a template in the look that counted, from 0 to 1. */
export interface VisionScore {
  /** The image component of a vision object; undefined for `vision.find_image`. */
  readonly component?: { readonly id: string; readonly name?: string; readonly main: boolean };
  readonly score: number;
  /** The threshold of the template; undefined when neither the report nor the node tells it. */
  readonly threshold: number | undefined;
}

/** One vision node that the run reached. */
export interface VisionStep {
  readonly ref: NodeRef;
  readonly span: ReportSpan;
  readonly outcome: VisionOutcome;
  /** None for a rectangle and a text: they are found or not, without a degree. */
  readonly scores: readonly VisionScore[];
  /** The measure, or without one how long the node ran: microseconds. */
  readonly time: number | undefined;
}

function outcomeOf(span: ReportSpan): VisionOutcome {
  if (span.attributes?.found === false) return "not_found";
  if (span.status === "ok" || span.status === "warning" || span.status === "critical") {
    return "found";
  }
  return span.error_code === "vision_not_found" ? "not_found" : "failed";
}

const SCORE_PREFIX = "score_";

function scoresOf(node: Node, span: ReportSpan): VisionScore[] {
  const attributes = span.attributes ?? {};
  if (node.type !== VISION_OBJECT) {
    const { score, threshold } = attributes;
    return typeof score === "number"
      ? [{ score, threshold: typeof threshold === "number" ? threshold : undefined }]
      : [];
  }
  // The thresholds are in the test case that ran, which the report holds.
  const components = componentsOf(node) ?? [];
  return Object.entries(attributes).flatMap(([key, score]): VisionScore[] => {
    if (!key.startsWith(SCORE_PREFIX) || typeof score !== "number") return [];
    const id = key.slice(SCORE_PREFIX.length);
    const index = components.findIndex((component) => component.id === id);
    const component = components[index];
    return [
      {
        component: {
          id,
          ...(component?.name !== undefined && { name: component.name }),
          main: index === 0,
        },
        score,
        threshold: component?.image?.threshold,
      },
    ];
  });
}

/**
 * The vision nodes that the run reached, in the order they began; a node that ran again (in a
 * loop, for example) is there each time. `nodeOf` gives a node of the test case that ran.
 */
export function visionStepsOf(
  report: ReportContent,
  nodeOf: (ref: NodeRef) => Node | undefined,
): VisionStep[] {
  const stopped = stoppedIn(report).spans;
  return report.spans
    .flatMap((span): VisionStep[] => {
      const { graph, node: id } = span.ref;
      if (span.kind !== "node" || span.status === "not_executed") return [];
      if (graph === undefined || id === undefined) return [];
      const ref = { graph, node: id };
      const node = nodeOf(ref);
      if (node === undefined || !SEARCHES.has(node.type)) return [];
      return [
        {
          ref,
          span,
          outcome: stopped.has(span.span_id) ? "stopped" : outcomeOf(span),
          scores: scoresOf(node, span),
          time: span.duration_us ?? span.wall_us,
        },
      ];
    })
    .sort((one, other) => (one.span.start_offset_us ?? 0) - (other.span.start_offset_us ?? 0));
}

/** The graph of a step in a test case, when the test case has that graph. */
export function graphRefOf(model: TestcaseModel, graph: string): GraphRef | undefined {
  const ref: GraphRef =
    graph === "main" || graph === "fail" || graph === "exit"
      ? { kind: "event", id: graph }
      : { kind: "function", id: graph };
  return model.graph(ref) === undefined ? undefined : ref;
}

/**
 * Where the picture of a step can go in the test case open in the editor: its vision object
 * with the id of the node of the step; `other_testcase` when the report is of another test case;
 * `gone` when the open test case has no such vision object (any more).
 */
export type PictureTarget =
  | { readonly kind: "node"; readonly graph: GraphRef }
  | { readonly kind: "other_testcase" }
  | { readonly kind: "gone" };

export function pictureTargetOf(
  step: NodeRef,
  reportTestcase: string | undefined,
  open: TestcaseModel,
  openTestcase: string | undefined,
): PictureTarget {
  // A test case that was never saved has no identity yet: its nodes decide.
  if (
    reportTestcase !== undefined &&
    openTestcase !== undefined &&
    reportTestcase !== openTestcase
  ) {
    return { kind: "other_testcase" };
  }
  const graph = graphRefOf(open, step.graph);
  const node = graph === undefined ? undefined : open.graph(graph)?.node(step.node);
  return graph !== undefined && node?.type === VISION_OBJECT
    ? { kind: "node", graph }
    : { kind: "gone" };
}

/**
 * The pictures of a step that can become a definition screenshot: the page as the run took it.
 * An annotation is left out, because marks may be drawn on it.
 */
export type RunPictureRole = "on_success" | "on_failure";

/** What the picture of the step on screen can become, for the panel of the step. */
export interface PictureUse {
  readonly target: PictureTarget["kind"];
  /** The names of the test case that ran, of the one open in the editor, and of the node. */
  readonly ran: string;
  readonly open: string;
  readonly node: string;
  /** The picture is being taken. */
  readonly busy: boolean;
  /** Why the last picture was not taken; empty when it was. */
  readonly refusal: string;
}

type CaptureContext = DefinitionScreenshot["context"];
type Browser = Testcase["settings"]["browser"];

/** What the user gives for the members of a capture context that a report does not tell. */
export interface GivenContext {
  readonly width: number;
  readonly height: number;
  readonly device_scale_factor: number;
  readonly browser_engine: CaptureContext["browser_engine"];
  readonly color_scheme: CaptureContext["color_scheme"];
  readonly locale: string;
}

/**
 * What Studio proposes for the members that are missing: what the report tells, else the browser
 * settings of the test case open in the editor, which its runs use; the viewport is the size of
 * the picture at the scale factor.
 */
export function proposedContext(picture: ReportPicture, browser: Browser): GivenContext {
  const { context } = picture;
  const scale = context.device_scale_factor ?? browser.device_scale_factor;
  return {
    width: context.viewport?.width ?? Math.round(picture.width / scale),
    height: context.viewport?.height ?? Math.round(picture.height / scale),
    device_scale_factor: scale,
    browser_engine: context.browser_engine ?? browser.engine,
    color_scheme: context.color_scheme ?? browser.color_scheme ?? "light",
    locale: context.locale ?? browser.locale,
  };
}

/** A language tag as a browser takes it: `en-US`, `it`, `zh-Hant-TW`. */
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/**
 * The picture with a whole capture context: the members that the report tells, and of the given
 * ones those of `missing`. A member that cannot be right is named instead: `size` for a viewport
 * that at the scale factor does not give the size of the picture.
 */
export function completedPicture(
  picture: ReportPicture,
  given: GivenContext,
): CapturedPicture | { readonly wrong: "viewport" | "device_scale_factor" | "locale" | "size" } {
  const { width, height, ...rest } = given;
  const wanted: Pick<CaptureContext, MissingMember> = { ...rest, viewport: { width, height } };
  // The engine and the color scheme are chosen from a list: they are always right.
  const checks = [
    ["viewport", [width, height].every((side) => Number.isInteger(side) && side >= 1)],
    ["device_scale_factor", given.device_scale_factor > 0],
    ["locale", LOCALE.test(given.locale)],
  ] as const;
  const wrong = checks.find(([name, right]) => !right && picture.missing.includes(name));
  if (wrong !== undefined) return { wrong: wrong[0] };
  const context = {
    ...picture.context,
    ...Object.fromEntries(picture.missing.map((name) => [name, wanted[name]])),
  } as CaptureContext;
  const scale = context.device_scale_factor;
  if (
    roundHalfEven(context.viewport.width * scale) !== picture.width ||
    roundHalfEven(context.viewport.height * scale) !== picture.height
  ) {
    return { wrong: "size" };
  }
  return { path: picture.path, width: picture.width, height: picture.height, context };
}
