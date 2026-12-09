// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  TestcaseEditor,
  TestcaseModel,
  type Command,
  type GraphRef,
  type Testcase,
} from "@alyvix/graph-model";
import { expect, test } from "vitest";
import {
  captureDifferences,
  captureWarnings,
  differenceText,
  operatingSystemOf,
  type CaptureDifference,
} from "./capture-context.js";
import { newImageComponent } from "./components.js";

const main: GraphRef = { kind: "event", id: "main" };
const browser: Testcase["settings"]["browser"] = {
  engine: "chromium",
  viewport: { width: 1280, height: 800 },
  device_scale_factor: 1,
  locale: "en-US",
};
const context = {
  viewport: { width: 1280, height: 800 },
  device_scale_factor: 1,
  browser_engine: "chromium",
  color_scheme: "light",
  locale: "en-US",
  operating_system: "windows",
  font_rendering: "directwrite",
} as const;
const picture = { width: 1280, height: 800, context };

test("a picture taken as a run of the test case takes it has no difference", () => {
  expect(captureDifferences(picture, browser, "windows")).toEqual([]);
  // The version of the browser and the font rendering are not compared, as at run time.
  const other = { ...context, browser_version: "140.0", font_rendering: "freetype" };
  expect(captureDifferences({ ...picture, context: other }, browser, "windows")).toEqual([]);
});

test("another scale factor is the only difference named, as the run fails on it first", () => {
  const taken = { ...context, device_scale_factor: 2, locale: "de-DE" };
  expect(captureDifferences({ width: 2560, height: 1600, context: taken }, browser)).toEqual([
    { kind: "scale", picture: "2", run: "1" },
  ]);
});

test("another browser engine, operating system, color scheme or locale is a difference each", () => {
  const taken = {
    ...context,
    browser_engine: "firefox",
    operating_system: "linux",
    color_scheme: "dark",
    locale: "it-IT",
  } as const;
  expect(captureDifferences({ ...picture, context: taken }, browser, "windows")).toEqual([
    { kind: "engine", picture: "firefox", run: "chromium" },
    { kind: "operating_system", picture: "linux", run: "windows" },
    // A test case without a color scheme runs light.
    { kind: "color_scheme", picture: "dark", run: "light" },
    { kind: "locale", picture: "it-IT", run: "en-US" },
  ]);
  // Without a runtime the operating system is not known, and not compared.
  expect(
    captureDifferences({ ...picture, context: taken }, browser).map(({ kind }) => kind),
  ).toEqual(["engine", "color_scheme", "locale"]);
  expect(captureDifferences(picture, { ...browser, color_scheme: "dark" }, "windows")).toEqual([
    { kind: "color_scheme", picture: "light", run: "dark" },
  ]);
});

test("a picture of another size than the viewport of the test case gives is a difference", () => {
  expect(captureDifferences({ ...picture, height: 720 }, browser, "windows")).toEqual([
    { kind: "size", picture: "1280 × 720", run: "1280 × 800" },
  ]);
  // The size of a page picture is rounded as the runtime rounds it: a half goes to even.
  const scaled = { ...browser, viewport: { width: 1279, height: 801 }, device_scale_factor: 1.5 };
  const taken = { ...context, device_scale_factor: 1.5 };
  expect(captureDifferences({ width: 1918, height: 1202, context: taken }, scaled)).toEqual([]);
  expect(captureDifferences({ width: 1919, height: 1202, context: taken }, scaled)).toEqual([
    { kind: "size", picture: "1919 × 1202", run: "1918 × 1202" },
  ]);
});

test("every difference has a sentence of its own that says what to do", () => {
  const kinds: CaptureDifference["kind"][] = [
    "scale",
    "engine",
    "operating_system",
    "color_scheme",
    "locale",
    "size",
  ];
  const t = (key: string, values?: Record<string, string>): string =>
    `${key} ${JSON.stringify(values)}`;
  expect(kinds.map((kind) => differenceText({ kind, picture: "a", run: "b" }, t))).toEqual(
    kinds.map((kind) => `vision.context.${kind} {"picture":"a","run":"b"}`),
  );
});

test("the operating system of initialize is one that a capture context names", () => {
  expect(operatingSystemOf("macos")).toBe("macos");
  expect(operatingSystemOf("win32")).toBeUndefined();
  expect(operatingSystemOf(undefined)).toBeUndefined();
});

test("the vision nodes that look at the page with a picture of another size are found", () => {
  const shot = { id: "shot_a", width: 1280, height: 720, context };
  const editor = new TestcaseEditor(TestcaseModel.blank().withScreenshots([shot]));
  const components = [
    newImageComponent("n2")("main", { x: 10, y: 10, width: 40, height: 20 }, undefined),
  ];
  const add = (node: Extract<Command, { type: "add_node" }>["node"]): void => {
    const added = editor.execute({ type: "add_node", graph: main, node, position: { x: 0, y: 0 } });
    expect(added.ok).toBe(true);
  };
  add({ id: "n2", type: "vision.object", screenshot_id: shot.id, config: { components } });
  // A node that searches the picture of its input does not look at the page.
  add({ id: "n3", type: "vision.object", screenshot_id: shot.id, config: { components } });
  add({ id: "n4", type: "web.screenshot" });
  expect(
    editor.execute({ type: "connect", graph: main, from: ["n4", "image"], to: ["n3", "image"] }).ok,
  ).toBe(true);
  add({
    id: "n5",
    type: "vision.object",
    screenshot_id: shot.id,
    config: { components },
    inputs: { image: { var: "picture" } },
  });
  // A web node with a picture is no vision node.
  add({ id: "n6", type: "web.goto", screenshot_id: shot.id });

  expect(captureWarnings(editor.model, "windows")).toEqual([
    {
      graph: main,
      node: "n2",
      differences: [{ kind: "size", picture: "1280 × 720", run: "1280 × 800" }],
    },
  ]);
  expect(captureWarnings(editor.model.withScreenshots([{ ...shot, height: 800 }]))).toEqual([]);
});
