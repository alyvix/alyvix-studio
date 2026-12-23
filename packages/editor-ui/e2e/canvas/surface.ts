// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The test page of the drawing surface: one surface with a grey picture of 800 by 500 pixels,
// and an object on the window that the tests use to read the components and to measure. The
// query sets what the surface starts with:
//   subs=30        a main and that many subs
//   proposals=1    two boxes of the rectangle finder
//   type=rectangle the new components are rectangles with a size range

import "@alyvix/theme/styles.scss";
import { applyTheme } from "@alyvix/theme";
import I18NextVue from "i18next-vue";
import { createApp, h, ref, shallowRef } from "vue";
import { createTranslator } from "../../src/i18n/index.js";
import {
  withDrawn,
  type Rect,
  type Region,
  type Size,
  type SurfaceComponent,
} from "../../src/vision/surface.js";
import VisionSurface from "../../src/vision/VisionSurface.vue";

/** What the tests can ask the page. */
export interface SurfaceTest {
  components(): readonly SurfaceComponent[];
  selected(): string | undefined;
  /** How many times the surface gave new components: one for each finished gesture. */
  changes(): number;
  /** How many times the surface asked to be closed. */
  closes(): number;
  /** Other properties of the surface; `size`: a picture of another size is there. */
  set(mode: { settingPoint?: boolean; showRange?: boolean; readOnly?: boolean; size?: Size }): void;
  select(id: string | undefined): void;
  /** The zoom and the place of the picture on the surface. */
  view(): { zoom: number; left: number; top: number };
  /** The color of the surface at a point of the page: red, green, blue. */
  pixel(x: number, y: number): [number, number, number];
  /** The time between two frames over some seconds, in milliseconds: the median and the worst. */
  watch(seconds: number): Promise<{ medianFrameMs: number; worstFrameMs: number }>;
}

declare global {
  interface Window {
    surfaceTest?: SurfaceTest;
  }
}

const PICTURE = { width: 800, height: 500 };
const query = new URLSearchParams(location.search);

/** A picture of one color, so that the tests know what lies under each fill. */
function greyPicture(): string {
  const canvas = document.createElement("canvas");
  canvas.width = PICTURE.width;
  canvas.height = PICTURE.height;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("the page cannot draw");
  context.fillStyle = "#808080";
  context.fillRect(0, 0, PICTURE.width, PICTURE.height);
  return canvas.toDataURL("image/png");
}

function create(id: string, rect: Rect, region: Region | undefined): SurfaceComponent {
  const kind =
    query.get("type") === "rectangle"
      ? {
          type: "rectangle" as const,
          rectangle: {
            width: { min: rect.width - 20, max: rect.width + 40 },
            height: { min: rect.height - 20, max: rect.height + 40 },
          },
        }
      : { type: "image" as const };
  return { id, rect, ...kind, ...(region !== undefined && { region }) };
}

/** A main at the top left and subs in rows of ten under it. */
function started(subs: number): readonly SurfaceComponent[] {
  let components: readonly SurfaceComponent[] = [];
  if (query.get("subs") === null) return components;
  components = withDrawn(components, { x: 20, y: 20, width: 120, height: 60 }, PICTURE, create);
  for (let index = 0; index < subs; index++) {
    const rect = {
      x: 30 + (index % 10) * 75,
      y: 140 + Math.floor(index / 10) * 90,
      width: 50,
      height: 30,
    };
    components = withDrawn(components, rect, PICTURE, create);
  }
  return components;
}

const components = shallowRef(started(Number(query.get("subs"))));
const selected = ref<string>();
const mode = ref({ settingPoint: false, showRange: false, readOnly: false, size: PICTURE });
const surface = shallowRef<{ view: { zoom: number; left: number; top: number } }>();
let changes = 0;
let closes = 0;

const picture = greyPicture();

const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

window.surfaceTest = {
  components: () => components.value,
  selected: () => selected.value,
  changes: () => changes,
  closes: () => closes,
  set: (changed) => (mode.value = { ...mode.value, ...changed }),
  select: (id) => (selected.value = id),
  view: () => {
    if (surface.value === undefined) throw new Error("the surface is not on the page");
    return { ...surface.value.view };
  },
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

createApp({
  render: () =>
    h(VisionSurface, {
      ref: surface,
      src: picture,
      components: components.value,
      selected: selected.value,
      suggestions:
        query.get("proposals") === null
          ? []
          : [
              { x: 500, y: 300, width: 200, height: 150 },
              { x: 520, y: 320, width: 60, height: 40 },
            ],
      ...mode.value,
      label: "Test picture",
      create,
      onChange: (next: readonly SurfaceComponent[]) => {
        changes += 1;
        components.value = next;
      },
      onSelect: (id: string | undefined) => (selected.value = id),
      onPointSet: () => (mode.value = { ...mode.value, settingPoint: false }),
      onClose: () => (closes += 1),
    }),
})
  .use(I18NextVue, { i18next: createTranslator() })
  .mount("#surface");
