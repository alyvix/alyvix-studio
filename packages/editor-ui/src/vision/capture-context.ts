// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The warnings of the capture context: where the page of a run will differ from the picture a
// vision node was drawn on. The rule is the one of the runtime (`_same_context` and `_same_size` of
// `alyvix/nodes/vision.py`), so Studio names a difference exactly where a run finds one. No user
// interface; the warnings never stop a save or a run.

import type { DefinitionScreenshot, GraphRef, Testcase, TestcaseModel } from "@alyvix/graph-model";
import { VISION_OBJECT } from "./components.js";

/** The operating systems as `initialize` of the runtime and a capture context name them. */
export type OperatingSystem = DefinitionScreenshot["context"]["operating_system"];

const SYSTEMS: readonly OperatingSystem[] = ["windows", "linux", "macos"];

/** The operating system that `initialize` named; undefined for any other value. */
export function operatingSystemOf(value: unknown): OperatingSystem | undefined {
  return SYSTEMS.find((system) => system === value);
}

/** One way in which the page of a run differs from the picture a vision node was drawn on. */
export interface CaptureDifference {
  readonly kind: "scale" | "engine" | "operating_system" | "color_scheme" | "locale" | "size";
  /** What the picture was taken with. */
  readonly picture: string;
  /** What a run has: the browser settings of the test case, or the machine of the runtime. */
  readonly run: string;
}

type Browser = Testcase["settings"]["browser"];
type Picture = Pick<DefinitionScreenshot, "width" | "height" | "context">;

/** Rounds as Python does, which gives the size of a page picture at run time: a half goes to even. */
export function roundHalfEven(value: number): number {
  const down = Math.floor(value);
  if (value - down !== 0.5) return Math.round(value);
  return down % 2 === 0 ? down : down + 1;
}

/**
 * How a run with these browser settings, on a runtime of `system`, differs from the picture. As at
 * run time: another scale factor is the only difference named, because the node fails on it first;
 * the browser engine, the operating system, the color scheme and the locale come next, then the
 * size of the picture. The version of the browser and the font rendering are not compared.
 * Without `system` (no runtime) the operating system is not compared.
 */
export function captureDifferences(
  picture: Picture,
  browser: Browser,
  system?: OperatingSystem,
): CaptureDifference[] {
  const { context } = picture;
  const scale = browser.device_scale_factor;
  if (context.device_scale_factor !== scale) {
    return [{ kind: "scale", picture: String(context.device_scale_factor), run: String(scale) }];
  }
  const compared: readonly (readonly [CaptureDifference["kind"], string, string | undefined])[] = [
    ["engine", context.browser_engine, browser.engine],
    ["operating_system", context.operating_system, system],
    // A browser without a color scheme of the test case is light.
    ["color_scheme", context.color_scheme, browser.color_scheme ?? "light"],
    ["locale", context.locale, browser.locale],
  ];
  const differences = compared.flatMap(([kind, taken, run]): CaptureDifference[] =>
    run === undefined || taken === run ? [] : [{ kind, picture: taken, run }],
  );
  const width = roundHalfEven(browser.viewport.width * scale);
  const height = roundHalfEven(browser.viewport.height * scale);
  if (picture.width !== width || picture.height !== height) {
    differences.push({
      kind: "size",
      picture: `${picture.width} × ${picture.height}`,
      run: `${width} × ${height}`,
    });
  }
  return differences;
}

/** The differences of one vision node of the test case. */
export interface NodeCaptureWarnings {
  readonly graph: GraphRef;
  readonly node: string;
  readonly differences: readonly CaptureDifference[];
}

/**
 * The vision nodes of every graph whose picture differs from what a run has. A node that searches
 * the picture of its `image` input does not look at the page, and the runtime compares nothing
 * for it.
 */
export function captureWarnings(
  model: TestcaseModel,
  system?: OperatingSystem,
): NodeCaptureWarnings[] {
  const { browser } = model.testcase.settings;
  const pictures = new Map(model.screenshots.map((shot) => [shot.id, shot]));
  return model.graphs.flatMap((graph) =>
    graph.nodes.flatMap((node): NodeCaptureWarnings[] => {
      if (node.type !== VISION_OBJECT || node.screenshot_id === undefined) return [];
      const picture = pictures.get(node.screenshot_id);
      const fromInput =
        node.inputs?.["image"] !== undefined ||
        graph.edgesOf({ node: node.id, pin: "image", side: "input" }).length > 0;
      if (picture === undefined || fromInput) return [];
      const differences = captureDifferences(picture, browser, system);
      return differences.length === 0 ? [] : [{ graph: graph.ref, node: node.id, differences }];
    }),
  );
}

/** The sentence of a difference, from the translation of the editor: it says what to do. */
export function differenceText(
  difference: CaptureDifference,
  t: (key: string, values?: Record<string, string>) => string,
): string {
  const values = { picture: difference.picture, run: difference.run };
  switch (difference.kind) {
    case "scale":
      return t("vision.context.scale", values);
    case "engine":
      return t("vision.context.engine", values);
    case "operating_system":
      return t("vision.context.operating_system", values);
    case "color_scheme":
      return t("vision.context.color_scheme", values);
    case "locale":
      return t("vision.context.locale", values);
    case "size":
      return t("vision.context.size", values);
  }
}
