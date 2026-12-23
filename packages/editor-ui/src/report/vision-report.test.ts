// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  TestcaseEditor,
  TestcaseModel,
  type GraphRef,
  type Node,
  type ReportContent,
  type ReportSpan,
} from "@alyvix/graph-model";
import { expect, test } from "vitest";
import type { ReportPicture } from "../vision/vision-session.js";
import {
  completedPicture,
  pictureTargetOf,
  proposedContext,
  visionStepsOf,
} from "./vision-report.js";

const main: GraphRef = { kind: "event", id: "main" };

const image = (id: string, threshold: number, name?: string): object => ({
  id,
  type: "image",
  rect: { x: 0, y: 0, width: 10, height: 10 },
  ...(name !== undefined && { name }),
  image: { template: `${id}.png`, threshold, colors: true },
});

const NODES: Record<string, Node> = {
  object: {
    id: "object",
    type: "vision.object",
    config: {
      components: [
        image("logo", 0.9, "Logo"),
        { id: "label", type: "text", rect: { x: 0, y: 0, width: 9, height: 9 } },
        image("mark", 0.8),
      ],
    },
  },
  image: { id: "image", type: "vision.find_image" },
  boxes: { id: "boxes", type: "vision.find_rectangles" },
  click: { id: "click", type: "vision.click_at" },
  page: { id: "page", type: "web.goto" },
};

function span(
  id: number,
  node: string,
  start: number,
  fields: Partial<ReportSpan> = {},
): ReportSpan {
  return {
    span_id: id,
    parent_span_id: null,
    kind: "node",
    ref: { graph: "main", node },
    name: node,
    iteration: [],
    start_offset_us: start,
    wall_us: 2_000_000,
    status: "ok",
    ...fields,
  };
}

function report(spans: ReportSpan[]): ReportContent {
  return { spans, run: {} } as unknown as ReportContent;
}

test("the vision searches that ran are listed in their order, found or not by their outcome", () => {
  const steps = visionStepsOf(
    report([
      span(1, "page", 0),
      span(5, "image", 300, {
        status: "timed_out",
        error_code: "vision_not_found",
        // Over the threshold, and still not found: the colors differ.
        attributes: { score: 0.97, threshold: 0.9, accuracy_ms: 3 },
      }),
      span(2, "object", 100, {
        duration_us: 41_000,
        attributes: { score_logo: 0.9931, score_mark: 0.85, accuracy_ms: 2.5 },
      }),
      span(3, "click", 200),
      span(4, "boxes", 250, { status: "failed", error_code: "screenshot_geometry_mismatch" }),
      // A search of a given picture ends well also when it finds nothing.
      span(8, "image", 600, { attributes: { found: false, score: 0.4, threshold: 0.9 } }),
      span(9, "boxes", 700, { attributes: { found: true } }),
      span(6, "object", 400, { status: "not_executed" }),
      span(7, "object", 500, { kind: "detail" }),
    ]),
    ({ node }) => NODES[node],
  );

  expect(steps.map(({ ref, outcome, time }) => [ref.node, outcome, time])).toEqual([
    ["object", "found", 41_000],
    ["boxes", "failed", 2_000_000],
    ["image", "not_found", 2_000_000],
    ["image", "not_found", 2_000_000],
    ["boxes", "found", 2_000_000],
  ]);
  // One line for each image component with a score, with the threshold of the test case that ran.
  expect(steps[0]?.scores).toEqual([
    { component: { id: "logo", name: "Logo", main: true }, score: 0.9931, threshold: 0.9 },
    { component: { id: "mark", main: false }, score: 0.85, threshold: 0.8 },
  ]);
  // A rectangle has no score; an image has the one of the report, with its threshold.
  expect(steps[1]?.scores).toEqual([]);
  expect(steps[2]?.scores).toEqual([{ score: 0.97, threshold: 0.9 }]);
});

test("a search that the stop of the run ended is stopped, not failed", () => {
  const steps = visionStepsOf(
    {
      ...report([
        span(1, "boxes", 0, { status: "failed", error_code: "screenshot_geometry_mismatch" }),
        span(2, "object", 100, { status: "failed", error_code: "stop_requested" }),
      ]),
      run: { error_code: "stop_requested" } as ReportContent["run"],
      flow: [],
    },
    ({ node }) => NODES[node],
  );
  expect(steps.map(({ outcome }) => outcome)).toEqual(["failed", "stopped"]);
});

test("a run without vision nodes, or with a report older than the scores, lists them without scores", () => {
  expect(visionStepsOf(report([span(1, "page", 0)]), ({ node }) => NODES[node])).toEqual([]);
  const [step] = visionStepsOf(report([span(1, "image", 0)]), ({ node }) => NODES[node]);
  expect(step?.scores).toEqual([]);
  // A node that the test case that ran does not have is no step of the list.
  expect(visionStepsOf(report([span(1, "gone", 0)]), ({ node }) => NODES[node])).toEqual([]);
});

test("the picture of a step goes to the vision object with its id in the open test case of the same identity", () => {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  for (const node of [NODES["object"], NODES["image"]]) {
    if (node === undefined) throw new Error("no node");
    expect(
      editor.execute({ type: "add_node", graph: main, node, position: { x: 0, y: 0 } }).ok,
    ).toBe(true);
  }
  const open = editor.model;
  const at = { graph: "main", node: "object" };
  expect(pictureTargetOf(at, "id-1", open, "id-1")).toEqual({ kind: "node", graph: main });
  // A test case that was never saved has no identity: its node decides.
  expect(pictureTargetOf(at, "id-1", open, undefined)).toEqual({ kind: "node", graph: main });
  expect(pictureTargetOf(at, "id-1", open, "id-2")).toEqual({ kind: "other_testcase" });
  expect(pictureTargetOf({ graph: "main", node: "n9" }, "id-1", open, "id-1")).toEqual({
    kind: "gone",
  });
  // Only a vision object has components drawn on a picture.
  expect(pictureTargetOf({ graph: "main", node: "image" }, undefined, open, undefined)).toEqual({
    kind: "gone",
  });
  expect(pictureTargetOf({ graph: "f1", node: "object" }, undefined, open, undefined)).toEqual({
    kind: "gone",
  });
});

test("the members a report does not tell are proposed from the test case, and checked before use", () => {
  const picture: ReportPicture = {
    path: "C:\\session\\captured\\capture-1.png",
    width: 1280,
    height: 800,
    context: {
      viewport: { width: 640, height: 400 },
      device_scale_factor: 2,
      browser_engine: "chromium",
      operating_system: "linux",
      font_rendering: "freetype",
    },
    missing: ["color_scheme", "locale"],
  };
  const browser = TestcaseModel.blank().testcase.settings.browser;
  const proposed = proposedContext(picture, browser);
  expect(proposed).toMatchObject({
    width: 640,
    height: 400,
    device_scale_factor: 2,
    browser_engine: "chromium",
    color_scheme: browser.color_scheme ?? "light",
    locale: browser.locale,
  });
  const done = completedPicture(picture, { ...proposed, color_scheme: "dark", locale: "it-IT" });
  expect(done).toEqual({
    path: picture.path,
    width: 1280,
    height: 800,
    context: { ...picture.context, color_scheme: "dark", locale: "it-IT" },
  });
  expect(completedPicture(picture, { ...proposed, locale: "not a locale" })).toEqual({
    wrong: "locale",
  });

  // Without the viewport and the scale: the size of the picture at the scale given.
  const sized: ReportPicture = {
    ...picture,
    context: { operating_system: "linux", font_rendering: "freetype" },
    missing: ["viewport", "device_scale_factor", "browser_engine", "color_scheme", "locale"],
  };
  const fromSettings = proposedContext(sized, { ...browser, device_scale_factor: 2 });
  expect([fromSettings.width, fromSettings.height]).toEqual([640, 400]);
  expect(completedPicture(sized, { ...fromSettings, width: 641 })).toEqual({ wrong: "size" });
  expect(completedPicture(sized, { ...fromSettings, width: 0 })).toEqual({ wrong: "viewport" });
  expect(completedPicture(sized, { ...fromSettings, device_scale_factor: 0 })).toEqual({
    wrong: "device_scale_factor",
  });
  expect(completedPicture(sized, fromSettings)).toMatchObject({
    context: { viewport: { width: 640, height: 400 }, device_scale_factor: 2 },
  });
});
