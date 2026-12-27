// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The test page of the node editor of a vision node: a test case in memory with one
// `vision.object` node (n2) on a grey picture of 800 by 500 pixels, the picture and the
// component list next to it, and an object on the window that the tests use to read the test
// case and to measure. The query sets what the node starts with:
//   subs=200   a main and that many subs (two without it)
//   runtime    a runtime that answers the vision commands (none without it): one proposal, and
//              "test now" finds every component where it is drawn; a text reads "Sign in"
//   browser    a browser is open, so "test now" can also look at its page
//   outside    one more sub whose box goes past the right edge of the picture

import "@alyvix/theme/styles.scss";
import {
  TestcaseEditor,
  TestcaseModel,
  type DefinitionScreenshot,
  type GraphRef,
  type Node,
} from "@alyvix/graph-model";
import { applyTheme } from "@alyvix/theme";
import CarbonVue from "@carbon/vue";
import I18NextVue from "i18next-vue";
import { createApp, h, ref, shallowRef } from "vue";
import { CARBON_COMPONENTS } from "../../src/app/mount.js";
import { keyOf } from "../../src/app/shortcuts.js";
import { HostError, type JsonObject, type RuntimeSession } from "../../src/host/index.js";
import { createTranslator } from "../../src/i18n/index.js";
import { TESTCASE_SCREENSHOTS } from "../../src/screenshots/screenshots.js";
import { newImageComponent, type VisionComponent } from "../../src/vision/components.js";
import { withDrawn } from "../../src/vision/surface.js";
import VisionEditor from "../../src/vision/VisionEditor.vue";

/** What the tests can ask the page. */
export interface VisionTest {
  /** The node n2 as the test case has it now. */
  node(): Node | undefined;
  components(): readonly VisionComponent[];
  /** The edges of the main graph, as `node.pin>node.pin`. */
  edges(): string[];
  /** The ids and types of the nodes of the main graph. */
  types(): Record<string, string>;
  undo(): boolean;
  /** Adds the node `id`, which types what an output of n2 gives; false when refused. */
  feed(output: string, id: string): boolean;
  /** The messages of the commands that were refused. */
  readonly refusals: string[];
  /** The keys that went on to the window, where the editor of the application takes its own. */
  readonly reachedWindow: string[];
  closes(): number;
  setReadOnly(readOnly: boolean): void;
  /** The commands the runtime got, by method, with their parameters. */
  readonly requests: { method: string; params: JsonObject }[];
  /** The quiet lines for the status bar, in the order they came. */
  readonly notices: string[];
  /** Where each picture that was asked comes from: the open page, or a run to the node. */
  readonly pictures: string[];
  /** The addresses a browser was asked to open at, for a picture. */
  readonly pagesOpened: string[];
  /** The color of a point of the page on the surface. */
  pixel(x: number, y: number): [number, number, number];
  /** The time between two frames over some seconds, in milliseconds: the median and the worst. */
  watch(seconds: number): Promise<{ medianFrameMs: number; worstFrameMs: number }>;
}

declare global {
  interface Window {
    visionTest?: VisionTest;
  }
}

const PICTURE = { width: 800, height: 500 };
const main: GraphRef = { kind: "event", id: "main" };
const query = new URLSearchParams(location.search);

/** A picture with a dark block, so a thumbnail of the main is not plain grey. */
function picture(): string {
  const canvas = document.createElement("canvas");
  canvas.width = PICTURE.width;
  canvas.height = PICTURE.height;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("the page cannot draw");
  context.fillStyle = "#808080";
  context.fillRect(0, 0, PICTURE.width, PICTURE.height);
  context.fillStyle = "#000000";
  context.fillRect(20, 20, 60, 60);
  return canvas.toDataURL("image/png");
}

/** A main at the top left and subs in rows of ten under it, as on the page of the surface. */
function started(subs: number): readonly VisionComponent[] {
  const create = newImageComponent("n2");
  let components = withDrawn([], { x: 20, y: 20, width: 120, height: 60 }, PICTURE, create);
  for (let index = 0; index < subs; index++) {
    const rect = {
      x: 30 + (index % 10) * 75,
      y: 140 + (Math.floor(index / 10) % 4) * 90,
      width: 50,
      height: 30,
    };
    components = withDrawn(components, rect, PICTURE, create);
  }
  if (query.has("outside")) {
    components = withDrawn(components, { x: 780, y: 10, width: 50, height: 30 }, PICTURE, create);
  }
  return components;
}

const screenshot: DefinitionScreenshot = {
  id: "s1",
  ...PICTURE,
  context: {
    viewport: PICTURE,
    device_scale_factor: 1,
    browser_engine: "chromium",
    color_scheme: "light",
    locale: "en-US",
    operating_system: "windows",
    font_rendering: "directwrite",
  },
};

const editor = new TestcaseEditor(TestcaseModel.blank());
/** A second screenshot of the test case, which no node uses. */
const other: DefinitionScreenshot = { ...screenshot, id: "s2" };
for (const shot of [screenshot, other]) {
  const kept = editor.execute({ type: "add_screenshot", screenshot: shot });
  if (!kept.ok) throw new Error(kept.message);
}
const added = editor.execute({
  type: "add_node",
  graph: main,
  node: {
    id: "n2",
    type: "vision.object",
    screenshot_id: screenshot.id,
    config: { components: started(Number(query.get("subs") ?? 2)) },
  },
  position: { x: 0, y: 200 },
});
if (!added.ok) throw new Error(added.message);

const readOnly = ref(false);
const refusals: string[] = [];
const reachedWindow: string[] = [];
const requests: { method: string; params: JsonObject }[] = [];
const notices: string[] = [];
let closes = 0;
const pictures: string[] = [];
const pagesOpened: string[] = [];

/** The file of the picture, as a runtime would name it. */
const PICTURE_FILE = "C:/session/screenshot-s1.png";
const PROPOSAL = { x: 300, y: 300, width: 80, height: 40 };

/** Answers the vision commands as the runtime of a session does, without looking at a picture. */
const runtime = {
  request: (method: string, params: JsonObject): Promise<JsonObject> => {
    requests.push({ method, params });
    if (method === "vision.suggest") return Promise.resolve({ boxes: [PROPOSAL] });
    const config = params["config"] as unknown as { components: VisionComponent[] };
    // A text that checks a pattern nobody wrote is refused, as the runtime refuses it.
    const unset = config.components.find(
      ({ text }) => text?.mode === "check" && (text.pattern ?? "") === "",
    );
    if (unset !== undefined) {
      return Promise.reject(
        new HostError(
          "pattern_missing",
          `The component '${unset.id}': This text needs a pattern to look for.`,
          { code: "pattern_missing", component_id: unset.id },
        ),
      );
    }
    return Promise.resolve({
      found: true,
      duration_ms: 12.4,
      matches: config.components.map(({ id, rect, type }) => ({
        component_id: id,
        found: true,
        rect: { ...rect },
        ...(type === "text" && { text: "Sign in" }),
      })),
    });
  },
} as unknown as RuntimeSession;
window.addEventListener("keydown", (event) => {
  const key = keyOf(event);
  if (!event.defaultPrevented && key !== undefined) reachedWindow.push(key);
});

const graph = () => editor.model.graph(main);
const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

window.visionTest = {
  node: () => graph()?.node("n2"),
  components: () => {
    const components: unknown = graph()?.node("n2")?.config?.["components"];
    return Array.isArray(components) ? (components as VisionComponent[]) : [];
  },
  edges: () => (graph()?.edges ?? []).map(({ from, to }) => `${from.join(".")}>${to.join(".")}`),
  types: () => Object.fromEntries((graph()?.nodes ?? []).map(({ id, type }) => [id, type])),
  undo: () => editor.undo(),
  feed: (output, id) =>
    editor.execute(
      {
        type: "add_node",
        graph: main,
        node: { id, type: "vision.type_keys" },
        position: { x: 400, y: 200 },
      },
      { type: "connect", graph: main, from: ["n2", output], to: [id, "text"] },
    ).ok,
  refusals,
  reachedWindow,
  closes: () => closes,
  setReadOnly: (value) => (readOnly.value = value),
  requests,
  notices,
  pictures,
  pagesOpened,
  pixel: (x, y) => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-test="vision-surface"]');
    const context = canvas?.getContext("2d");
    if (context === null || context === undefined) throw new Error("the surface is not drawn");
    const ratio = window.devicePixelRatio;
    const [red = 0, green = 0, blue = 0] = context.getImageData(x * ratio, y * ratio, 1, 1).data;
    return [red, green, blue];
  },
  watch: async (seconds) => {
    const gaps: number[] = [];
    const began = performance.now();
    let previous = began;
    for (let now = await nextFrame(); now - began < seconds * 1000; now = await nextFrame()) {
      gaps.push(now - previous);
      previous = now;
    }
    gaps.sort((a, b) => a - b);
    return {
      medianFrameMs: gaps[Math.floor(gaps.length / 2)] ?? 0,
      worstFrameMs: gaps.at(-1) ?? 0,
    };
  },
};

applyTheme(document.documentElement, "light");

const address = picture();
const shots = {
  byId: shallowRef(
    new Map([
      [screenshot.id, screenshot],
      [other.id, other],
    ]),
  ),
  pictureOf: () => address,
  fileOf: () => Promise.resolve(PICTURE_FILE),
};

createApp({
  render: () =>
    h(VisionEditor, {
      editor,
      graph: main,
      node: "n2",
      readOnly: readOnly.value,
      session: query.has("runtime") ? runtime : undefined,
      browserOpen: query.has("browser"),
      testable: !readOnly.value,
      canTakePicture: !readOnly.value,
      pageForPicture: query.has("browser"),
      address: "https://example.test/",
      onRefused: (message: string) => refusals.push(message),
      onClose: () => (closes += 1),
      onNotice: (message: string) => notices.push(message),
      onTakePicture: (from: string) => pictures.push(from),
      onOpenPage: (url: string) => pagesOpened.push(url),
    }),
})
  .provide(TESTCASE_SCREENSHOTS, shots)
  .use(I18NextVue, { i18next: createTranslator() })
  // A CommonJS package: as in Node.js, its default export is the whole module.
  .use(CarbonVue.default, CARBON_COMPONENTS)
  .mount("#vision");
