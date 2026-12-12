// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The definition screenshots of the open test case as the window shows them: the list of the
// model by id, and the picture of each one, which the host gives as an address that the page can
// show. A new picture of a recording is the file that the runtime named in its event; a picture of
// the file is first written out by the runtime (`screenshot.read`). The page never reads a file.

import {
  screenshotUsers,
  type DefinitionScreenshot,
  type Rect,
  type TestcaseEditor,
  type TestcaseModel,
} from "@alyvix/graph-model";
import { shallowReactive, shallowRef, watch, type InjectionKey, type ShallowRef } from "vue";
import { HostError, type RuntimeSession } from "../host/index.js";

export interface TestcaseScreenshots {
  /** The screenshots of the test case, by id, in their order. */
  readonly byId: Readonly<ShallowRef<ReadonlyMap<string, DefinitionScreenshot>>>;
  /**
   * The picture of a screenshot as a `data:` address. Undefined while it is read, without a
   * runtime, and when it cannot be read.
   */
  pictureOf(screenshot: DefinitionScreenshot): string | undefined;
  /**
   * The PNG file of a screenshot in the session folder of the runtime, for a command that reads
   * a picture (`vision.suggest`, `vision.test`). Rejects with a HostError without a runtime.
   */
  fileOf(screenshot: DefinitionScreenshot): Promise<string>;
  /** The runtime to use from now on; undefined while there is none. */
  useSession(session: RuntimeSession | undefined): void;
}

/** What the nodes of the canvas and the panels read; the window provides it. */
export const TESTCASE_SCREENSHOTS: InjectionKey<Omit<TestcaseScreenshots, "useSession">> =
  Symbol("testcase screenshots");

/**
 * One picture for each key. A new picture is its file; a picture of the file is its id with the
 * time it was taken, because a save can give an id that was deleted to another picture.
 */
function pictureKey({ id, path, captured_at }: DefinitionScreenshot): string {
  return path ?? `${id}@${captured_at ?? ""}`;
}

export function useTestcaseScreenshots(editor: ShallowRef<TestcaseEditor>): TestcaseScreenshots {
  const byId = shallowRef<ReadonlyMap<string, DefinitionScreenshot>>(new Map());
  const session = shallowRef<RuntimeSession>();
  /** A `data:` address, or null for a picture that cannot be read. */
  const pictures = shallowReactive(new Map<string, string | null>());
  const reading = new Set<string>();

  function forgetPictures(): void {
    pictures.clear();
    reading.clear();
  }

  watch(
    editor,
    (current, _before, onCleanup) => {
      // Another test case: the pictures read so far are of the one before.
      forgetPictures();
      let shown: readonly DefinitionScreenshot[] | undefined;
      const follow = (): void => {
        const { screenshots } = current.model;
        if (screenshots === shown) return;
        shown = screenshots;
        byId.value = new Map(screenshots.map((screenshot) => [screenshot.id, screenshot]));
      };
      follow();
      onCleanup(current.onChange(follow));
    },
    { immediate: true },
  );

  async function read(
    runtime: RuntimeSession,
    key: string,
    screenshot: DefinitionScreenshot,
  ): Promise<void> {
    let picture: string | null;
    try {
      picture = await runtime.readPicture(
        screenshot.path ?? (await writtenOut(runtime, screenshot)),
      );
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      picture = null;
    }
    // The runtime or the test case changed meanwhile: the answer is of no use any more.
    if (runtime === session.value && reading.has(key)) pictures.set(key, picture);
  }

  function pictureOf(screenshot: DefinitionScreenshot): string | undefined {
    const key = pictureKey(screenshot);
    const runtime = session.value;
    const picture = pictures.get(key);
    if (picture === undefined && runtime !== undefined && !reading.has(key)) {
      reading.add(key);
      void read(runtime, key, screenshot);
    }
    return picture ?? undefined;
  }

  return {
    byId,
    pictureOf,
    fileOf: async (screenshot) => {
      const runtime = session.value;
      if (runtime === undefined) {
        throw new HostError("runtime_closed", "The Alyvix runtime is not running.");
      }
      return screenshot.path ?? (await writtenOut(runtime, screenshot));
    },
    useSession: (next) => {
      session.value = next;
      forgetPictures();
    },
  };
}

/** The file that the runtime writes a stored screenshot into. */
async function writtenOut(runtime: RuntimeSession, { id }: DefinitionScreenshot): Promise<string> {
  const { path } = await runtime.request("screenshot.read", { id });
  if (typeof path !== "string") {
    throw new HostError("protocol_error", "The Alyvix runtime sent an answer Studio cannot read.");
  }
  return path;
}

/** Where a picture is drawn: in percent of the part of it that a view shows. */
/** The nodes that name a screenshot, as the user reads them: their title and id. */
export function userLabels(model: TestcaseModel, id: string): string[] {
  return screenshotUsers(model, id).map(({ graph, node }) => {
    const view = model.graph(graph);
    const found = view?.node(node);
    const title = found?.title ?? view?.catalog.get(found?.type ?? "")?.title ?? found?.type;
    return `${title ?? node} (${node})`;
  });
}

export interface PictureView {
  /** The part of the picture that is shown, in its pixels. */
  readonly region: Rect;
  /** The whole picture, placed so that the region fills the view. */
  readonly image: { readonly left: number; readonly top: number; readonly width: number };
  /** The control of the node, when the screenshot says where it is. */
  readonly control?: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
}

/** The space left around the control when a view shows only the part where it is. */
export const CROP_MARGIN = 32;

/**
 * The view of a screenshot: the whole picture, or with `crop` the control and a margin around
 * it, inside the picture. A screenshot without a control is shown whole.
 */
export function pictureView(screenshot: DefinitionScreenshot, crop: boolean): PictureView {
  const { width, height, control_rect: rect } = screenshot;
  let region: Rect = { x: 0, y: 0, width, height };
  if (crop && rect !== undefined) {
    const x = Math.min(Math.max(0, rect.x - CROP_MARGIN), width - 1);
    const y = Math.min(Math.max(0, rect.y - CROP_MARGIN), height - 1);
    region = {
      x,
      y,
      width: Math.max(1, Math.min(width, rect.x + rect.width + CROP_MARGIN) - x),
      height: Math.max(1, Math.min(height, rect.y + rect.height + CROP_MARGIN) - y),
    };
  }
  const percent = (value: number, of: number): number => (value / of) * 100;
  return {
    region,
    image: {
      left: -percent(region.x, region.width),
      top: -percent(region.y, region.height),
      width: percent(width, region.width),
    },
    ...(rect === undefined
      ? {}
      : {
          control: {
            left: percent(rect.x - region.x, region.width),
            top: percent(rect.y - region.y, region.height),
            width: percent(rect.width, region.width),
            height: percent(rect.height, region.height),
          },
        }),
  };
}
