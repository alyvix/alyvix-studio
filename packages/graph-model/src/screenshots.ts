// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Definition screenshots: the pictures that nodes name with `screenshot_id`. The pictures are in
// the test case file, not in its JSON documents, so the model keeps what the index of the file
// says about each one, and for a new picture of a recording the path of its file in the session
// folder of the runtime, until a save puts it into the file.

import { checked, Refused } from "./command-support.js";
import { DocumentError, documentIssues } from "./documents.js";
import type {
  Graph,
  Screenshot,
  ScreenshotsIndex,
  TestcaseFunction,
} from "./generated/spec-types.js";
import type { GraphRef, TestcaseModel } from "./model.js";

/** An entry of the index without its place in the store, or a new picture with its `path`. */
export type DefinitionScreenshot = Omit<Screenshot, "store" | "frame"> & {
  /** A new picture: a PNG file that the runtime wrote in its session folder. */
  readonly path?: string;
};

/**
 * The screenshots of the index that `load` or `save` of the runtime answered with; none when it
 * sent no index. Throws DocumentError when the index does not follow its schema.
 */
export function screenshotsOf(index: unknown): DefinitionScreenshot[] {
  if (index === undefined) return [];
  const issues = documentIssues("assets/screenshots/index.json", index);
  if (issues.length > 0) throw new DocumentError(issues);
  return (index as ScreenshotsIndex).screenshots.map(
    (entry) =>
      Object.fromEntries(
        Object.entries(entry).filter(([key]) => key !== "store" && key !== "frame"),
      ) as DefinitionScreenshot,
  );
}

/** The nodes that name a screenshot, in every graph of the test case. */
export function screenshotUsers(
  model: TestcaseModel,
  id: string,
): { readonly graph: GraphRef; readonly node: string }[] {
  return model.graphs.flatMap((graph) =>
    graph.nodes
      .filter((node) => node.screenshot_id === id)
      .map((node) => ({ graph: graph.ref, node: node.id })),
  );
}

/**
 * An id for a new screenshot that no screenshot and no node of the test case has. It is random,
 * so that a node pasted into another test case does not name a picture of that one by chance.
 */
export function newScreenshotId(model: TestcaseModel): string {
  const taken = new Set(model.screenshots.map(({ id }) => id));
  for (const graph of model.graphs) {
    for (const node of graph.nodes)
      if (node.screenshot_id !== undefined) taken.add(node.screenshot_id);
  }
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const id = `shot_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    if (!taken.has(id)) return id;
  }
}

export function addScreenshot(
  model: TestcaseModel,
  screenshot: DefinitionScreenshot,
): TestcaseModel {
  const added = checked("screenshot", screenshot);
  if (model.screenshots.some(({ id }) => id === added.id)) {
    throw new Refused(
      "id_in_use",
      `The test case already has a screenshot with the id ${added.id}.`,
    );
  }
  return model.withScreenshots([...model.screenshots, added]);
}

/** Takes the screenshot away, and `screenshot_id` from every node that names it. */
export function removeScreenshot(model: TestcaseModel, id: string): TestcaseModel {
  if (!model.screenshots.some((screenshot) => screenshot.id === id)) {
    throw new Refused("unknown_screenshot", `The test case has no screenshot ${id}.`);
  }
  const cleared = <Content extends Graph | TestcaseFunction>(content: Content): Content => {
    if (!content.nodes.some((node) => node.screenshot_id === id)) return content;
    return {
      ...content,
      nodes: content.nodes.map((node) => {
        if (node.screenshot_id !== id) return node;
        const kept = { ...node };
        delete kept.screenshot_id;
        return kept;
      }),
    };
  };
  const { testcase } = model;
  return model.changed(
    {
      ...testcase,
      graphs: {
        main: cleared(testcase.graphs.main),
        fail: cleared(testcase.graphs.fail),
        exit: cleared(testcase.graphs.exit),
      },
      functions: Object.fromEntries(
        Object.entries(testcase.functions).map(([key, content]) => [key, cleared(content)]),
      ),
    },
    model.layout,
    model.screenshots.filter((screenshot) => screenshot.id !== id),
  );
}
