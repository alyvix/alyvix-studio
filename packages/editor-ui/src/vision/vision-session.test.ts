// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel, type GraphRef } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { newImageComponent } from "./components.js";
import { withDrawn } from "./surface.js";
import {
  boxesOf,
  capturedOf,
  notWhole,
  pictureCommands,
  reportPictureOf,
  testOutcomeOf,
  type CapturedPicture,
} from "./vision-session.js";

const main: GraphRef = { kind: "event", id: "main" };
const context = {
  viewport: { width: 800, height: 500 },
  device_scale_factor: 1,
  browser_engine: "chromium",
  color_scheme: "light",
  locale: "en-US",
  operating_system: "windows",
  font_rendering: "directwrite",
} as const;
const captured: CapturedPicture = {
  path: "C:\\session\\captured\\capture-1.png",
  width: 800,
  height: 500,
  context,
};

test("the answer of capture.screenshot is used only when it has the shape of the protocol", () => {
  expect(capturedOf({ ...captured, context: { ...context } })).toEqual(captured);
  expect(capturedOf({ ...captured, width: 0, context: { ...context } })).toBeUndefined();
  expect(capturedOf({ path: captured.path, width: 800, height: 500 })).toBeUndefined();
  expect(capturedOf({ path: 7, width: 800, height: 500, context: {} })).toBeUndefined();
});

test("the answer of capture.report names only members of a capture context as missing", () => {
  const told = { operating_system: "linux", font_rendering: "freetype" };
  const answer = { ...captured, context: { ...told }, missing: ["color_scheme", "locale"] };
  expect(reportPictureOf(answer)).toEqual({ ...captured, context: told, missing: answer.missing });
  expect(reportPictureOf({ ...answer, missing: ["operating_system"] })).toBeUndefined();
  expect(reportPictureOf({ ...answer, missing: "locale" })).toBeUndefined();
  expect(reportPictureOf({ ...captured, context: { ...context } })).toBeUndefined();
});

test("the boxes of vision.suggest are whole pixels, or none are used", () => {
  const box = { x: 1, y: 2, width: 30, height: 40 };
  expect(boxesOf({ boxes: [box] })).toEqual([box]);
  expect(boxesOf({ boxes: [] })).toEqual([]);
  expect(boxesOf({ boxes: [{ ...box, x: 1.5 }] })).toBeUndefined();
  expect(boxesOf({})).toBeUndefined();
});

test("the answer of vision.test gives each component by its id, with where it was and what it read", () => {
  const rect = { x: 10, y: 20, width: 30, height: 40 };
  expect(
    testOutcomeOf({
      found: false,
      duration_ms: 8.5,
      matches: [
        { component_id: "c1", found: true, rect },
        { component_id: "c2", found: true, rect, text: "Sign in" },
        { component_id: "c3", found: false },
      ],
    }),
  ).toEqual({
    found: false,
    durationMs: 8.5,
    matches: new Map([
      ["c1", { found: true, rect }],
      ["c2", { found: true, rect, text: "Sign in" }],
      ["c3", { found: false }],
    ]),
  });
  expect(testOutcomeOf({ found: true, duration_ms: 1 })).toBeUndefined();
  expect(
    testOutcomeOf({ found: true, duration_ms: 1, matches: [{ component_id: "c1" }] }),
  ).toBeUndefined();
  expect(
    testOutcomeOf({
      found: true,
      duration_ms: 1,
      matches: [{ component_id: "c1", found: true, text: 3 }],
    }),
  ).toBeUndefined();
});

test("a box that is not whole on a new picture is named: no template is cut for it", () => {
  const create = newImageComponent("n2");
  let components = withDrawn([], { x: 20, y: 20, width: 120, height: 60 }, captured, create);
  components = withDrawn(components, { x: 700, y: 400, width: 100, height: 100 }, captured, create);
  expect(notWhole(components, captured)).toEqual(new Set());
  expect(notWhole(components, { width: 790, height: 500 })).toEqual(new Set(["c2"]));
  expect(notWhole(components, { width: 100, height: 70 })).toEqual(new Set(["c1", "c2"]));
});

test("a new picture takes the place of the old one in one step, and the boxes stay", () => {
  const old = { id: "shot_old", width: 800, height: 500, context };
  const editor = new TestcaseEditor(TestcaseModel.blank().withScreenshots([old]));
  const components = withDrawn(
    [],
    { x: 20, y: 20, width: 120, height: 60 },
    captured,
    newImageComponent("n2"),
  );
  for (const id of ["n2", "n3"]) {
    const added = editor.execute({
      type: "add_node",
      graph: main,
      node: { id, type: "vision.object", screenshot_id: old.id, config: { components } },
      position: { x: 0, y: 0 },
    });
    expect(added.ok).toBe(true);
  }

  // Another node uses the old picture: it stays.
  let commands = pictureCommands(editor.model, main, "n2", captured);
  expect(commands.map(({ type }) => type)).toEqual(["add_screenshot", "update_node"]);
  expect(editor.execute(...commands).ok).toBe(true);
  const shot = editor.model.graph(main)?.node("n2")?.screenshot_id;
  expect(shot).toMatch(/^shot_/);
  expect(editor.model.screenshots.find(({ id }) => id === shot)).toMatchObject({
    path: captured.path,
    width: 800,
  });
  expect(editor.model.graph(main)?.node("n2")?.config).toEqual({ components });

  // The last node that uses it gets a new one: the old picture goes, in the same step.
  commands = pictureCommands(editor.model, main, "n3", captured);
  expect(commands.map(({ type }) => type)).toEqual([
    "add_screenshot",
    "update_node",
    "remove_screenshot",
  ]);
  expect(editor.execute(...commands).ok).toBe(true);
  expect(editor.model.screenshots.map(({ id }) => id)).not.toContain(old.id);
  expect(editor.undo()).toBe(true);
  expect(editor.model.screenshots.map(({ id }) => id)).toContain(old.id);
  expect(editor.model.graph(main)?.node("n3")?.screenshot_id).toBe(old.id);

  // A node that is not there gets nothing.
  expect(pictureCommands(editor.model, main, "n9", captured)).toEqual([]);
});
