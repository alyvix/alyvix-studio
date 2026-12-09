// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel, type DefinitionScreenshot } from "@alyvix/graph-model";
import { nextTick, shallowRef } from "vue";
import { describe, expect, test, vi } from "vitest";
import { HostError, type JsonObject, type RuntimeSession } from "../host/index.js";
import { CROP_MARGIN, pictureView, useTestcaseScreenshots } from "./screenshots.js";

const context = {
  viewport: { width: 1000, height: 500 },
  device_scale_factor: 1,
  browser_engine: "chromium",
  color_scheme: "light",
  locale: "en-US",
  operating_system: "windows",
  font_rendering: "directwrite",
} as const;

const stored: DefinitionScreenshot = {
  id: "s0",
  width: 1000,
  height: 500,
  captured_at: "2026-12-09T10:00:00.000Z",
  context,
};
const recorded: DefinitionScreenshot = {
  id: "shot_1",
  width: 1000,
  height: 500,
  control_rect: { x: 100, y: 200, width: 50, height: 20 },
  context,
  path: "C:\\session\\recording-1\\rec_1.png",
};

describe("pictureView", () => {
  test("the whole picture, with the control in percent of it", () => {
    expect(pictureView(recorded, false)).toEqual({
      region: { x: 0, y: 0, width: 1000, height: 500 },
      image: { left: -0, top: -0, width: 100 },
      control: { left: 10, top: 40, width: 5, height: 4 },
    });
    expect(pictureView(stored, true).control).toBeUndefined();
    expect(pictureView(stored, true).region).toEqual({ x: 0, y: 0, width: 1000, height: 500 });
  });

  test("cut around the control with a margin, inside the picture", () => {
    const view = pictureView(recorded, true);
    expect(view.region).toEqual({
      x: 100 - CROP_MARGIN,
      y: 200 - CROP_MARGIN,
      width: 50 + 2 * CROP_MARGIN,
      height: 20 + 2 * CROP_MARGIN,
    });
    expect(view.control?.left).toBeCloseTo((CROP_MARGIN / view.region.width) * 100);
    expect(view.image.width).toBeCloseTo((1000 / view.region.width) * 100);

    const corner = { ...recorded, control_rect: { x: 0, y: 490, width: 10, height: 10 } };
    expect(pictureView(corner, true).region).toEqual({
      x: 0,
      y: 490 - CROP_MARGIN,
      width: 10 + CROP_MARGIN,
      height: 10 + CROP_MARGIN,
    });
  });
});

/** A runtime that writes out stored pictures and gives every named file. */
function fakeRuntime(failing: ReadonlySet<string> = new Set()) {
  const requests: { method: string; params: JsonObject }[] = [];
  const read: string[] = [];
  const session = {
    request: (method: string, params: JsonObject) => {
      requests.push({ method, params });
      return Promise.resolve({
        path: `C:\\session\\stored\\screenshot-${String(params["id"])}.png`,
      });
    },
    readPicture: (path: string) => {
      read.push(path);
      return failing.has(path)
        ? Promise.reject(new HostError("not_found", "The picture is not there any more."))
        : Promise.resolve(`data:image/png;base64,${path}`);
    },
  } as unknown as RuntimeSession;
  return { session, requests, read };
}

describe("useTestcaseScreenshots", () => {
  function setUp() {
    const editor = shallowRef(
      new TestcaseEditor(TestcaseModel.blank().withScreenshots([stored, recorded])),
    );
    return { editor, shots: useTestcaseScreenshots(editor) };
  }

  test("follows the screenshots of the test case by id", async () => {
    const { editor, shots } = setUp();
    expect([...shots.byId.value.keys()]).toEqual(["s0", "shot_1"]);
    editor.value.execute({ type: "remove_screenshot", screenshot: "s0" });
    expect([...shots.byId.value.keys()]).toEqual(["shot_1"]);
    editor.value = new TestcaseEditor(TestcaseModel.blank());
    await nextTick();
    expect(shots.byId.value.size).toBe(0);
  });

  test("a new picture is read from its file, a stored one is written out first, each once", async () => {
    const { shots } = setUp();
    expect(shots.pictureOf(recorded)).toBeUndefined();
    const runtime = fakeRuntime();
    shots.useSession(runtime.session);
    expect(shots.pictureOf(recorded)).toBeUndefined();
    expect(shots.pictureOf(stored)).toBeUndefined();
    await vi.waitFor(() => expect(shots.pictureOf(stored)).toBeDefined());
    expect(shots.pictureOf(recorded)).toBe(`data:image/png;base64,${recorded.path ?? ""}`);
    expect(shots.pictureOf(stored)).toBe(
      "data:image/png;base64,C:\\session\\stored\\screenshot-s0.png",
    );
    expect(runtime.requests).toEqual([{ method: "screenshot.read", params: { id: "s0" } }]);
    expect(runtime.read).toHaveLength(2);

    // Another runtime reads them again.
    const next = fakeRuntime();
    shots.useSession(next.session);
    expect(shots.pictureOf(recorded)).toBeUndefined();
    await vi.waitFor(() => expect(next.read).toHaveLength(1));
  });

  test("a picture that cannot be read is not shown, and not asked for again", async () => {
    const { shots } = setUp();
    const runtime = fakeRuntime(new Set([recorded.path ?? ""]));
    shots.useSession(runtime.session);
    shots.pictureOf(recorded);
    await vi.waitFor(() => expect(runtime.read).toHaveLength(1));
    await Promise.resolve();
    expect(shots.pictureOf(recorded)).toBeUndefined();
    expect(runtime.read).toHaveLength(1);
  });

  test("the file of a picture for the vision commands: a new one as it is, a stored one written out", async () => {
    const { shots } = setUp();
    await expect(shots.fileOf(recorded)).rejects.toBeInstanceOf(HostError);
    const runtime = fakeRuntime();
    shots.useSession(runtime.session);
    expect(await shots.fileOf(recorded)).toBe(recorded.path);
    expect(await shots.fileOf(stored)).toBe("C:\\session\\stored\\screenshot-s0.png");
    expect(runtime.requests).toEqual([{ method: "screenshot.read", params: { id: "s0" } }]);
  });
});
