// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { GraphRef } from "@alyvix/graph-model";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  MOST_TESTCASES,
  pictureKey,
  rememberedViews,
  VIEWS_DELAY_MS,
  viewportKey,
  type RememberedViews,
} from "./views.js";

const main: GraphRef = { kind: "event", id: "main" };
const mainKey = viewportKey(main);
const picture = pictureKey(main, "n4");
const view = { x: 12.5, y: -3, zoom: 0.75 };

/** A storage as the page has it, which counts what is written. */
function memory(): Storage & { writes: number } {
  const items = new Map<string, string>();
  return {
    writes: 0,
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem(key, value) {
      this.writes++;
      items.set(key, value);
    },
  };
}

describe("rememberedViews", () => {
  let storage: ReturnType<typeof memory>;
  beforeEach(() => {
    vi.useFakeTimers();
    storage = memory();
  });
  afterEach(() => vi.useRealTimers());

  /** The views of a window that has just opened the test case of `location`. */
  function opened(location: string | undefined, gone: readonly string[] = []): RememberedViews {
    const views = rememberedViews(storage, () => ({
      location,
      has: (key) => !gone.includes(key),
    }));
    views.recall();
    return views;
  }

  test("a view comes back in the same window, and in the next one that opens the test case", () => {
    const views = opened("file:a");
    expect(views.all.get(mainKey)).toBeUndefined();
    views.remember(mainKey, view);
    views.remember(picture, { x: 640, y: 360, zoom: 2 });
    expect(views.all.get(mainKey)).toEqual(view);
    vi.advanceTimersByTime(VIEWS_DELAY_MS);

    const next = opened("file:a");
    expect(next.all.get(mainKey)).toEqual(view);
    expect(next.all.get(picture)).toEqual({ x: 640, y: 360, zoom: 2 });
    expect(opened("file:b").all.size).toBe(0);
  });

  test("a pan is written once, after its end; a window that goes away writes at once", () => {
    const views = opened("file:a");
    for (let x = 0; x < 50; x++) {
      views.remember(mainKey, { ...view, x });
      vi.advanceTimersByTime(16);
    }
    expect(storage.writes).toBe(0);
    vi.advanceTimersByTime(VIEWS_DELAY_MS);
    expect(storage.writes).toBe(1);
    expect(opened("file:a").all.get(mainKey)?.x).toBe(49);

    views.remember(mainKey, { ...view, x: 99 });
    views.keepNow();
    expect(opened("file:a").all.get(mainKey)?.x).toBe(99);
    // Nothing waits any more: nothing is written.
    views.keepNow();
    vi.advanceTimersByTime(VIEWS_DELAY_MS);
    expect(storage.writes).toBe(2);
  });

  test("the test cases not looked at for the longest time go", () => {
    for (let index = 0; index < MOST_TESTCASES; index++) {
      const views = opened(`file:${index}`);
      views.remember(mainKey, view);
      views.keepNow();
    }
    // The first one is looked at again: the second one is the oldest now.
    for (const location of ["file:0", "file:new"]) {
      const views = opened(location);
      views.remember(mainKey, view);
      views.keepNow();
    }
    expect(opened("file:0").all.size).toBe(1);
    expect(opened("file:1").all.size).toBe(0);
    expect(opened("file:2").all.size).toBe(1);
    expect(opened("file:new").all.size).toBe(1);
  });

  test("the views of a graph or a node that is gone are not kept", () => {
    const views = opened("file:a", [picture]);
    views.remember(mainKey, view);
    views.remember(picture, view);
    views.keepNow();
    expect([...opened("file:a").all.keys()]).toEqual([mainKey]);
  });

  test("a damaged value is ignored, and the next write puts it right", () => {
    for (const damaged of ["{", "null", "[]", "7", '{"file:a":[1]}', '{"file:a":null}']) {
      storage.setItem("alyvix.views", damaged);
      expect(opened("file:a").all.size).toBe(0);
    }
    storage.setItem(
      "alyvix.views",
      JSON.stringify({
        "file:a": {
          [mainKey]: view,
          "event:fail": { x: 1, y: 2 },
          "event:exit": { x: 1, y: 2, zoom: 0 },
          "function:log_in": { x: "1", y: 2, zoom: 1 },
          "function:pay": null,
        },
        "file:b": "text",
      }),
    );
    const views = opened("file:a");
    expect([...views.all]).toEqual([[mainKey, view]]);
    views.remember(picture, view);
    views.keepNow();
    expect(JSON.parse(storage.getItem("alyvix.views") ?? "")).toEqual({
      "file:a": { [mainKey]: view, [picture]: view },
    });
  });

  test("a test case without a location keeps its views in the window, and takes them with it to its first one", () => {
    const place: { location: string | undefined } = { location: undefined };
    const views = rememberedViews(storage, () => ({ ...place, has: () => true }));
    views.recall();
    views.remember(mainKey, view);
    vi.advanceTimersByTime(VIEWS_DELAY_MS);
    expect(storage.writes).toBe(0);
    expect(views.all.get(mainKey)).toEqual(view);

    place.location = "file:a";
    views.keepSoon();
    vi.advanceTimersByTime(VIEWS_DELAY_MS);
    expect(opened("file:a").all.get(mainKey)).toEqual(view);
  });

  test("without a storage, or with one that is full, the views stay in the window", () => {
    for (const broken of [
      undefined,
      Object.assign(memory(), {
        setItem: () => {
          throw new DOMException("full", "QuotaExceededError");
        },
      }),
    ]) {
      const views = rememberedViews(broken, () => ({ location: "file:a", has: () => true }));
      views.recall();
      views.remember(mainKey, view);
      expect(() => views.keepNow()).not.toThrow();
      expect(views.all.get(mainKey)).toEqual(view);
    }
  });
});
