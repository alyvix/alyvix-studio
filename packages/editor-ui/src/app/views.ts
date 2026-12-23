// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The place and zoom that the user left on the canvas of each graph and on the picture of each
// vision node. They are no part of the test case: they stay in the window and in the storage of
// the page on this machine, so remembering one changes nothing that can be saved or undone.

import type { GraphRef } from "@alyvix/graph-model";

/**
 * A place and a zoom. Of a canvas: where the graph begins, as `layout.json` keeps it. Of a
 * picture: the pixel in the top left corner of the surface.
 */
export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/** How long the editor waits after the last move or zoom before it writes the views. */
export const VIEWS_DELAY_MS = 300;

/** How many test cases keep their views; the ones not looked at for the longest time go. */
export const MOST_TESTCASES = 200;

const STORAGE_KEY = "alyvix.views";

export function viewportKey(graph: GraphRef): string {
  return `${graph.kind}:${graph.id}`;
}

/** The key of the picture of a vision node. */
export function pictureKey(graph: GraphRef, node: string): string {
  return `${viewportKey(graph)}/${node}`;
}

/** The test case on screen, as the views need to know it. */
export interface ViewedTestcase {
  /** Where it is stored; undefined for one that is not stored yet. */
  readonly location: string | undefined;
  /** The key belongs to a graph or a node that the test case has. */
  has(key: string): boolean;
}

export interface RememberedViews {
  /** The views of the test case on screen, by `viewportKey` or `pictureKey`. */
  readonly all: ReadonlyMap<string, Viewport>;
  /** Another test case is on screen: its views from the last time. */
  recall(): void;
  remember(key: string, view: Viewport): void;
  /** Writes the views in a moment. */
  keepSoon(): void;
  /** Writes now what waits to be written: the test case or the window is about to go. */
  keepNow(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isViewport(value: unknown): value is Viewport {
  return (
    isRecord(value) &&
    Number.isFinite(value["x"]) &&
    Number.isFinite(value["y"]) &&
    typeof value["zoom"] === "number" &&
    Number.isFinite(value["zoom"]) &&
    value["zoom"] > 0
  );
}

/** What is stored, by location, the test case looked at last at the end. What is damaged is left out. */
function stored(storage: Storage): Map<string, Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? "{}");
    if (!isRecord(value)) return new Map();
    return new Map(
      Object.entries(value).filter((entry): entry is [string, Record<string, unknown>] =>
        isRecord(entry[1]),
      ),
    );
  } catch (error) {
    // Not JSON, or a page whose browser refuses the storage: no view is remembered.
    if (error instanceof SyntaxError || error instanceof DOMException) return new Map();
    throw error;
  }
}

/** The storage of the page; undefined where there is none or the browser refuses it. */
export function pageStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch (error) {
    if (error instanceof DOMException) return undefined;
    throw error;
  }
}

/** The views of the test case that `current` gives, kept in `storage`. */
export function rememberedViews(
  storage: Storage | undefined,
  current: () => ViewedTestcase,
): RememberedViews {
  const views = new Map<string, Viewport>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function recall(): void {
    views.clear();
    const { location } = current();
    if (storage === undefined || location === undefined) return;
    for (const [key, view] of Object.entries(stored(storage).get(location) ?? {})) {
      if (isViewport(view)) views.set(key, view);
    }
  }

  function keepNow(): void {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    const testcase = current();
    if (storage === undefined || testcase.location === undefined) return;
    // Read again: another window may have written the views of its test case.
    const testcases = stored(storage);
    testcases.delete(testcase.location);
    testcases.set(
      testcase.location,
      Object.fromEntries([...views].filter(([key]) => testcase.has(key))),
    );
    const kept = Object.fromEntries([...testcases].slice(-MOST_TESTCASES));
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(kept));
    } catch (error) {
      // A storage that is full or refused: the views stay in this window.
      if (!(error instanceof DOMException)) throw error;
    }
  }

  function keepSoon(): void {
    clearTimeout(timer);
    timer = setTimeout(keepNow, VIEWS_DELAY_MS);
  }

  function remember(key: string, { x, y, zoom }: Viewport): void {
    views.set(key, { x, y, zoom });
    keepSoon();
  }

  return { all: views, recall, remember, keepSoon, keepNow };
}
