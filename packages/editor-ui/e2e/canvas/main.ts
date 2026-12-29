// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The test page of the canvas: the left panel (palette and outline), one graph on the canvas and
// the properties panel, and an object on the window that the tests use to read the test case and
// to measure. The query chooses the graph:
//   (nothing)      the fixture portal_login
//   ?nodes=2000    a generated graph with that many nodes
//   &zoom=0.2      and the zoom that its layout remembers
//   &unplaced      with either: the layout says nothing about where the nodes are
// and `theme=dark` the dark theme instead of the light one.

import "@alyvix/theme/styles.scss";
import {
  TestcaseEditor,
  TestcaseModel,
  type Command,
  type GraphRef,
  type Group,
  type Node,
  type Orientation,
  type Variable,
} from "@alyvix/graph-model";
import { applyTheme } from "@alyvix/theme";
import CarbonVue from "@carbon/vue";
import { useVueFlow, type Viewport } from "@xyflow/vue";
import I18NextVue from "i18next-vue";
import { createApp, defineComponent, h, nextTick, ref, shallowRef } from "vue";
import minimalLayout from "../../../../alyvix-alpha/alyvix/spec/fixtures/testcases/minimal/layout.json" with { type: "json" };
import minimalTestcase from "../../../../alyvix-alpha/alyvix/spec/fixtures/testcases/minimal/testcase.json" with { type: "json" };
import portalLayout from "../../../../alyvix-alpha/alyvix/spec/fixtures/testcases/portal_login/layout.json" with { type: "json" };
import portalTestcase from "../../../../alyvix-alpha/alyvix/spec/fixtures/testcases/portal_login/testcase.json" with { type: "json" };
import LeftPanel from "../../src/app/LeftPanel.vue";
import { CARBON_COMPONENTS } from "../../src/app/mount.js";
import type { NewNode } from "../../src/canvas/adapter.js";
import GraphCanvas from "../../src/canvas/GraphCanvas.vue";
import type { Held } from "../../src/canvas/group-box.js";
import type { NodeRunStatus } from "../../src/canvas/run-status.js";
import {
  CAPTURE_WARNINGS,
  DEFAULT_RENDERING,
  RUN_STATUSES,
  type CanvasRendering,
} from "../../src/canvas/view.js";
import type { ClipboardAccess } from "../../src/host/index.js";
import { createTranslator } from "../../src/i18n/index.js";
import PropertiesPanel from "../../src/properties/PropertiesPanel.vue";
import { TESTCASE_SCREENSHOTS, useTestcaseScreenshots } from "../../src/screenshots/screenshots.js";

/** The frames of a stretch of time. */
export interface Frames {
  readonly seconds: number;
  readonly frames: number;
  readonly framesPerSecond: number;
  /** The time between two frames, in milliseconds. */
  readonly medianFrameMs: number;
  readonly worstFrameMs: number;
}

/** What the tests can ask the page. */
export interface CanvasTest {
  /** The main graph as the test case has it now. */
  graph(): {
    nodes: Record<
      string,
      { x: number; y: number; orientation?: Orientation; width?: number; height?: number }
    >;
    edges: string[];
    /** The type of each node. */
    types: Record<string, string>;
    /**
     * The nodes of each group, the group it lies in, whether it is drawn as one node, and how
     * far its neighbours stayed behind when it closed.
     */
    groups: Record<
      string,
      { nodes: string[]; parent?: string; collapsed: boolean; held?: Held; heldAround?: Held[] }
    >;
  };
  /** The ids of the functions of the test case. */
  functions(): string[];
  /** The variables of the test case. */
  variables(): Variable[];
  /** The functions that the canvas asked to open. */
  readonly opened: string[];
  /** A node of the main graph as the test case has it now. */
  node(id: string): Node | undefined;
  /** A group of the main graph as the test case has it now. */
  group(id: string): Group | undefined;
  /** The messages of the commands that were refused. */
  readonly refusals: string[];
  /** Messages of the browser about content that the security policy stopped. */
  readonly blocked: string[];
  /** The clipboard of the page, which stands for the one of the system. */
  readonly clipboard: { text: string };
  undo(): boolean;
  redo(): boolean;
  /** Runs commands as one step, as the parts of the editor do; false when they are refused. */
  execute(...commands: Command[]): boolean;
  setRendering(changes: Partial<CanvasRendering>): void;
  viewport(): Viewport;
  /** Moves and zooms the canvas, then waits for the page to be drawn: the time it took. */
  setViewport(viewport: Viewport): Promise<number>;
  /** Moves the canvas in a circle for some seconds, one step per frame, and counts the frames. */
  pan(seconds: number): Promise<Frames>;
  /**
   * Zooms the canvas in and out by up to 15 % around the middle of the screen for some seconds,
   * one step per frame, and counts the frames.
   */
  zoom(seconds: number): Promise<Frames>;
  /** Counts the frames of some seconds, while the page does what it has to do. */
  watch(seconds: number): Promise<Frames>;
  /** Shows the warnings of the capture context of nodes, as the window does for vision nodes. */
  setWarnings(warnings: Record<string, string[]>): void;
  /** Shows the state of a run, as the window does from the events of the runtime. */
  setRun(statuses: Record<string, NodeRunStatus>, running: boolean): void;
  /**
   * Walks a run through the nodes n1 to n`count` of the main graph, one node a frame: the node
   * runs, the one before it passed. Counts the frames and the time the page takes to take in
   * each state, before the browser draws it.
   */
  walkRun(count: number): Promise<RunWalk>;
}

/** The frames of a run that walks through the graph. */
export interface RunWalk {
  readonly frames: Frames;
  /** The time from a new state to the page that shows it, before the browser draws it. */
  readonly medianUpdateMs: number;
  readonly worstUpdateMs: number;
}

declare global {
  interface Window {
    canvasTest?: CanvasTest;
  }
}

const main: GraphRef = { kind: "event", id: "main" };

const COLUMN_LENGTH = 25;

/**
 * A graph of `count` nodes in columns. Each node sends the execution and a text to the node below
 * it, so there are about two edges for each node.
 */
function largeModel(count: number, zoom: string | null, unplaced: boolean): TestcaseModel {
  const nodes: { id: string; type: string }[] = [{ id: "n0", type: "flow.start" }];
  const edges: { kind: "exec" | "data"; from: [string, string]; to: [string, string] }[] = [];
  const places: Record<string, { x: number; y: number }> = { n0: { x: 0, y: 0 } };
  for (let index = 1; index < count; index++) {
    const id = `n${index}`;
    nodes.push({ id, type: "web.get_attribute" });
    places[id] = {
      x: Math.floor(index / COLUMN_LENGTH) * 320,
      y: (index % COLUMN_LENGTH) * 190,
    };
    if (index % COLUMN_LENGTH === 0) continue;
    const above = `n${index - 1}`;
    edges.push({ kind: "exec", from: [above, "then"], to: [id, "in"] });
    if (index % COLUMN_LENGTH > 1)
      edges.push({ kind: "data", from: [above, "value"], to: [id, "name"] });
  }
  return TestcaseModel.load(
    { ...minimalTestcase, graphs: { ...minimalTestcase.graphs, main: { nodes, edges } } },
    {
      ...minimalLayout,
      graphs: {
        ...minimalLayout.graphs,
        main: {
          orientation: "vertical",
          nodes: unplaced ? {} : places,
          ...(zoom === null ? {} : { viewport: { x: 0, y: 0, zoom: Number(zoom) } }),
        },
      },
    },
  );
}

const query = new URLSearchParams(location.search);
const count = Number(query.get("nodes") ?? 0);
applyTheme(document.body, query.get("theme") === "dark" ? "dark" : "light");
// `unplaced`: the layout says nothing about where the nodes of the main graph are.
const layout = query.has("unplaced")
  ? {
      ...portalLayout,
      graphs: { ...portalLayout.graphs, main: { orientation: "vertical", nodes: {} } },
    }
  : portalLayout;
const editor = new TestcaseEditor(
  count > 0
    ? largeModel(count, query.get("zoom"), query.has("unplaced"))
    : TestcaseModel.load(portalTestcase, layout),
);
/** The picture of every definition screenshot that a test adds: one grey pixel. */
const PICTURE = "data:image/gif;base64,R0lGODdhAQABAIAAAICAgAAAACwAAAAAAQABAAACAkQBADs=";
const screenshots = {
  ...useTestcaseScreenshots(shallowRef(editor)),
  pictureOf: () => PICTURE,
};
const rendering = shallowRef(DEFAULT_RENDERING);
const statuses = shallowRef<ReadonlyMap<string, NodeRunStatus>>(new Map());
const warnings = shallowRef<ReadonlyMap<string, readonly string[]>>(new Map());
const running = ref(false);
const selection = ref<readonly string[]>([]);
const refusals: string[] = [];
const opened: string[] = [];
const blocked: string[] = [];
const clipboardText = { text: "" };
const clipboard: ClipboardAccess = {
  readText: () => Promise.resolve(clipboardText.text),
  writeText: (text) => {
    clipboardText.text = text;
    return Promise.resolve();
  },
};
document.addEventListener("securitypolicyviolation", (event) =>
  blocked.push(`${event.violatedDirective}: ${event.blockedURI}`),
);

const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

function summary(gaps: number[], seconds: number): Frames {
  const sorted = [...gaps].sort((a, b) => a - b);
  return {
    seconds,
    frames: gaps.length,
    framesPerSecond: gaps.length / seconds,
    medianFrameMs: sorted[Math.floor(sorted.length / 2)] ?? 0,
    worstFrameMs: sorted[sorted.length - 1] ?? 0,
  };
}

/** Stands inside the canvas, where the library can be asked about the viewport. */
const Probe = defineComponent({
  setup() {
    const flow = useVueFlow();

    async function setViewport(viewport: Viewport): Promise<number> {
      const began = performance.now();
      await flow.setViewport(viewport);
      // Two frames: the page is drawn with the change when the second one starts.
      await nextFrame();
      await nextFrame();
      return performance.now() - began;
    }

    async function watch(seconds: number, frame?: (elapsed: number) => void): Promise<Frames> {
      const gaps: number[] = [];
      const began = performance.now();
      let previous = began;
      for (let now = await nextFrame(); now - began < seconds * 1000; now = await nextFrame()) {
        gaps.push(now - previous);
        previous = now;
        frame?.((now - began) / 1000);
      }
      // A blocked page makes the run longer than asked, so the real time is what counts.
      return summary(gaps, (performance.now() - began) / 1000);
    }

    async function pan(seconds: number): Promise<Frames> {
      const start = flow.getViewport();
      const frames = await watch(seconds, (elapsed) => {
        void flow.setViewport({
          x: start.x + Math.cos(elapsed * 2) * 600 - 600,
          y: start.y + Math.sin(elapsed * 2) * 400,
          zoom: start.zoom,
        });
      });
      await flow.setViewport(start);
      return frames;
    }

    async function zoom(seconds: number): Promise<Frames> {
      const start = flow.getViewport();
      const { width, height } = document.querySelector(".vue-flow")?.getBoundingClientRect() ?? {
        width: 0,
        height: 0,
      };
      const frames = await watch(seconds, (elapsed) => {
        const scale = 1 + Math.sin(elapsed * 3) * 0.15;
        // The point in the middle of the screen stays there.
        void flow.setViewport({
          x: width / 2 - (width / 2 - start.x) * scale,
          y: height / 2 - (height / 2 - start.y) * scale,
          zoom: start.zoom * scale,
        });
      });
      await flow.setViewport(start);
      return frames;
    }

    window.canvasTest = {
      graph: () => {
        const graph = editor.model.graph(main);
        return {
          nodes: { ...graph?.layout?.nodes },
          edges: (graph?.edges ?? []).map(
            ({ from, to }) => `${from[0]}.${from[1]}>${to[0]}.${to[1]}`,
          ),
          types: Object.fromEntries((graph?.nodes ?? []).map(({ id, type }) => [id, type])),
          groups: Object.fromEntries(
            (graph?.groups ?? []).map(({ id, nodes, parent }) => {
              const place = graph?.layout?.groups?.[id];
              return [
                id,
                {
                  nodes: [...nodes],
                  ...(parent === undefined ? {} : { parent }),
                  collapsed: place?.collapsed === true,
                  ...(place?.held === undefined ? {} : { held: place.held }),
                  ...(place?.held_around === undefined ? {} : { heldAround: place.held_around }),
                },
              ];
            }),
          ),
        };
      },
      functions: () => Object.keys(editor.model.testcase.functions ?? {}),
      variables: () => editor.model.testcase.variables,
      opened,
      node: (id) => editor.model.graph(main)?.node(id),
      group: (id) => editor.model.graph(main)?.group(id),
      refusals,
      blocked,
      clipboard: clipboardText,
      undo: () => editor.undo(),
      redo: () => editor.redo(),
      execute: (...commands) => editor.execute(...commands).ok,
      setRendering: (changes) => (rendering.value = { ...rendering.value, ...changes }),
      viewport: () => flow.getViewport(),
      setViewport,
      pan,
      zoom,
      watch: (seconds) => watch(seconds),
      setWarnings: (given) => (warnings.value = new Map(Object.entries(given))),
      setRun: (states, isRunning) => {
        statuses.value = new Map(Object.entries(states));
        running.value = isRunning;
      },
      walkRun: async (count) => {
        running.value = true;
        await nextFrame();
        const gaps: number[] = [];
        const updates: number[] = [];
        const began = performance.now();
        let previous = began;
        for (let index = 1; index <= count; index++) {
          // A new map for each event, as the record of a run gives the canvas.
          const next = new Map(statuses.value);
          next.set(`n${index - 1}`, "ok");
          next.set(`n${index}`, "running");
          const changed = performance.now();
          statuses.value = next;
          await nextTick();
          updates.push(performance.now() - changed);
          const now = await nextFrame();
          gaps.push(now - previous);
          previous = now;
        }
        running.value = false;
        const sorted = updates.sort((a, b) => a - b);
        return {
          frames: summary(gaps, (performance.now() - began) / 1000),
          medianUpdateMs: sorted[Math.floor(sorted.length / 2)] ?? 0,
          worstUpdateMs: sorted[sorted.length - 1] ?? 0,
        };
      },
    };
    return () => null;
  },
});

const canvas = shallowRef<InstanceType<typeof GraphCanvas>>();
/** The graph on the canvas: the outline can show another one. */
const shown = shallowRef<GraphRef>(main);

createApp({
  render: () =>
    h("div", { class: "test-page" }, [
      h(LeftPanel, {
        editor,
        graph: shown.value,
        // A code file that names a variable no fixture has: a test adds it to remove it.
        code: { "code/n7.py": "print(ctx.variables['kept_in_code'])" },
        onAdd: (node: string | NewNode) => canvas.value?.addNode(node),
        onShow: (graph: GraphRef) => (shown.value = graph),
        onOpenFunction: (id: string) => {
          opened.push(id);
          shown.value = { kind: "function", id };
        },
      }),
      h(
        GraphCanvas,
        {
          ref: canvas,
          editor,
          graph: shown.value,
          rendering: rendering.value,
          running: running.value,
          clipboard,
          onRefused: (message: string) => refusals.push(message),
          onOpenFunction: (id: string) => opened.push(id),
          onSelected: (nodes: string[]) => (selection.value = nodes),
        },
        { default: () => h(Probe) },
      ),
      h(PropertiesPanel, { editor, graph: shown.value, nodes: selection.value }),
    ]),
})
  .provide(RUN_STATUSES, statuses)
  .provide(CAPTURE_WARNINGS, warnings)
  .provide(TESTCASE_SCREENSHOTS, screenshots)
  .use(I18NextVue, { i18next: createTranslator() })
  // A CommonJS package: as in Node.js, its default export is the whole module.
  .use(CarbonVue.default, CARBON_COMPONENTS)
  .mount("#canvas");
