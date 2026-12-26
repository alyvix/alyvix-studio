// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  copyNodes,
  DocumentError,
  newScreenshotId,
  pasteCommands,
  screenshotsOf,
  screenshotUsers,
  TestcaseEditor,
  TestcaseModel,
  type DefinitionScreenshot,
  type GraphRef,
} from "./index.js";

const fixtures = join(
  import.meta.dirname,
  ...["..", "..", "..", "alyvix-alpha", "alyvix", "spec", "fixtures", "testcases", "portal_login"],
);
const fixture = (...path: string[]): unknown =>
  JSON.parse(readFileSync(join(fixtures, ...path), "utf8"));

const main: GraphRef = { kind: "event", id: "main" };

/** portal_login with its index: the Go to node n2 names the screenshot s0. */
function portalLogin(): TestcaseEditor {
  const model = TestcaseModel.load(fixture("testcase.json"), fixture("layout.json"));
  return new TestcaseEditor(
    model.withScreenshots(screenshotsOf(fixture("assets", "screenshots", "index.json"))),
  );
}

const context = {
  viewport: { width: 1280, height: 800 },
  device_scale_factor: 1,
  browser_engine: "chromium",
  color_scheme: "light",
  locale: "en-US",
  operating_system: "windows",
  font_rendering: "directwrite",
} as const;

const recorded: DefinitionScreenshot = {
  id: "shot_1",
  path: "C:\\session\\recording-1\\rec_3.png",
  width: 1280,
  height: 800,
  control_rect: { x: 480, y: 380, width: 120, height: 40 },
  context,
};

describe("screenshotsOf", () => {
  test("keeps what an entry of the index says, without its place in the store", () => {
    expect(screenshotsOf(fixture("assets", "screenshots", "index.json"))).toEqual([
      { id: "s0", width: 1280, height: 800, captured_at: "2026-12-03T08:15:30.250Z", context },
    ]);
    expect(screenshotsOf(undefined)).toEqual([]);
  });

  test("refuses an index that does not follow its schema", () => {
    expect(() => screenshotsOf({ format: 1, screenshots: [{ id: "s0" }] })).toThrow(DocumentError);
  });
});

describe("the screenshot commands", () => {
  test("a new screenshot is checked, and its id must be free", () => {
    const editor = portalLogin();
    expect(editor.execute({ type: "add_screenshot", screenshot: recorded }).ok).toBe(true);
    expect(editor.model.screenshots.map(({ id }) => id)).toEqual(["s0", "shot_1"]);
    expect(editor.execute({ type: "add_screenshot", screenshot: recorded })).toMatchObject({
      ok: false,
      reason: "id_in_use",
    });
    const wrong = { ...recorded, id: "shot_2", width: 0 };
    expect(editor.execute({ type: "add_screenshot", screenshot: wrong })).toMatchObject({
      ok: false,
      reason: "invalid_document",
    });
  });

  test("removing a screenshot clears every node that names it, and one undo brings both back", () => {
    const editor = portalLogin();
    editor.execute({
      type: "update_node",
      graph: main,
      node: "n3",
      changes: { screenshot_id: "s0" },
    });
    const before = editor.model;
    expect(screenshotUsers(before, "s0")).toEqual([
      { graph: main, node: "n2" },
      { graph: main, node: "n3" },
    ]);

    expect(editor.execute({ type: "remove_screenshot", screenshot: "s0" }).ok).toBe(true);
    expect(editor.model.screenshots).toEqual([]);
    expect(screenshotUsers(editor.model, "s0")).toEqual([]);
    expect(editor.model.graph(main)?.node("n2")).not.toHaveProperty("screenshot_id");
    expect(() => TestcaseModel.load(editor.model.testcase, editor.model.layout)).not.toThrow();

    editor.undo();
    expect(editor.model).toBe(before);
    expect(editor.execute({ type: "remove_screenshot", screenshot: "s9" })).toMatchObject({
      ok: false,
      reason: "unknown_screenshot",
    });
  });
});

test("a new id is free among the screenshots and the nodes", () => {
  const model = portalLogin().model;
  const id = newScreenshotId(model);
  expect(id).toMatch(/^shot_[0-9a-f]{12}$/);
  expect(screenshotUsers(model, id)).toEqual([]);
  expect(model.screenshots.some((screenshot) => screenshot.id === id)).toBe(false);
});

test("a pasted node keeps its screenshot only when the test case has it", () => {
  const editor = portalLogin();
  const graph = editor.model.graph(main);
  if (graph === undefined) throw new Error("the graph is missing");
  const text = copyNodes(graph, ["n2"])?.text ?? "";
  const paste = (target: TestcaseEditor): string | undefined => {
    const result = target.execute(
      ...(pasteCommands(target.model, main, text, { x: 0, y: 0 }, target.options) ?? []),
    );
    if (!result.ok) throw new Error(result.message);
    const id = result.created[0] ?? "";
    return target.model.graph(main)?.node(id)?.screenshot_id;
  };
  expect(paste(editor)).toBe("s0");
  expect(paste(new TestcaseEditor(TestcaseModel.blank()))).toBeUndefined();
});

test("the screenshots of a save are no step, and a saved test case stays saved", () => {
  const editor = portalLogin();
  editor.replaceScreenshots([recorded]);
  expect(editor.model.screenshots).toEqual([recorded]);
  expect(editor.canUndo).toBe(false);
  expect(editor.isModified).toBe(false);

  editor.execute({ type: "remove_screenshot", screenshot: "shot_1" });
  editor.replaceScreenshots([]);
  expect(editor.isModified).toBe(true);
  editor.undo();
  expect(editor.model.screenshots).toEqual([recorded]);
});
