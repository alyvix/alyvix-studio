<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts" generic="C extends SurfaceComponent">
import "./vision-surface.css";
import { useTranslation } from "i18next-vue";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from "vue";
import type { Viewport } from "../app/views.js";
import { MAIN_MODIFIER, mainModifierHeld, shownKey } from "../platform.js";
import {
  cursorOf,
  drawnRect,
  HANDLES,
  hitTest,
  moved,
  pointOf,
  regionRect,
  regionResized,
  resized,
  sizeRange,
  suggestionAt,
  withDefaultRegion,
  withDrawn,
  without,
  withPoint,
  withUnlimited,
  type Hit,
  type Point,
  type Rect,
  type Region,
  type Side,
  type Size,
  type SurfaceComponent,
} from "./surface.js";

// The drawing surface of a `vision.object` node: the picture with the components of the node on
// it. It draws what `surface.ts` says and turns the pointer and the keys into calls of that
// module; it has no rule of its own. A gesture changes a preview; when it ends, the new
// components go out once, so each gesture is one step of the undo list of the editor.
//
// The picture lies in a box that scrolls: when it is larger than the surface, the scroll bars of
// the box move it, as the middle button and the wheel with Shift do. The canvas stays in the
// corner of that box and draws the part of the picture that the box shows.

const props = withDefaults(
  defineProps<{
    /** The picture as an address the window may load; undefined while there is none. */
    src: string | undefined;
    /** The size of the picture in its own pixels. */
    size: Size;
    components: readonly C[];
    /** The id of the selected component. */
    selected?: string | undefined;
    /** The boxes that the rectangle finder proposes on this picture. */
    suggestions?: readonly Rect[];
    /** The next click sets the interaction point of the selected component. */
    settingPoint?: boolean;
    /** The settings of the selected component are open: a rectangle shows its size range. */
    showRange?: boolean;
    /** Where "test now" found the components on this picture: drawn as outlines. */
    matches?: readonly Rect[];
    /** A run goes on: the picture is shown, not changed. */
    readOnly?: boolean;
    /** What a screen reader says about the picture. */
    label: string;
    /** Gives a new component its type and the settings of the type. */
    create: (id: string, rect: Rect, region: Region | undefined) => C;
    /** What the surface shows first: the pixel in its corner, and the zoom. Missing: all of it. */
    start?: Viewport | undefined;
  }>(),
  {
    selected: undefined,
    suggestions: () => [],
    settingPoint: false,
    showRange: false,
    matches: () => [],
    readOnly: false,
    start: undefined,
  },
);
const emit = defineEmits<{
  change: [components: readonly C[]];
  select: [id: string | undefined];
  /** The interaction point was set or put back: the mode "set point" is over. */
  "point-set": [];
  close: [];
  /** The picture once it is loaded, for the thumbnails of the component list. */
  picture: [image: HTMLImageElement | undefined];
  /** The place or zoom changed: the pixel in the top left corner of the surface, and the zoom. */
  viewport: [viewport: Viewport];
}>();

/** How transparent each fill is; the colors come from the theme. */
const OPACITY = { main: 0.5, sub: 0.3, region: 0.2, drawing: 0.3, crosshair: 0.7, proposal: 0.3 };
/** With more components than the old designer had in a group, the regions that are not selected are drawn as a thin outline. */
const FEW_COMPONENTS = 5;
const OUTLINE_OPACITY = 0.45;
const POINT_RADIUS = 4;
const MATCH_LINE = 2;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 16;
const ZOOM_STEP = 1.25;
/** From this zoom on, the pixels of the picture are drawn as squares; below, they are smoothed. */
const PIXELS_FROM = 4;
/**
 * The view is remembered by the pixel here, not in the middle: a surface that gets another size
 * keeps it.
 */
const CORNER: Point = { x: 0, y: 0 };
const ARROWS: Readonly<Record<string, Side>> = {
  ArrowLeft: "left",
  ArrowUp: "up",
  ArrowRight: "right",
  ArrowDown: "down",
};
const STEPS: Readonly<Record<Side, Point>> = {
  left: { x: -1, y: 0 },
  up: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  down: { x: 0, y: 1 },
};

type Gesture =
  | { readonly kind: "draw"; readonly from: Point; readonly to: Point }
  | { readonly kind: "move"; readonly index: number; readonly from: Point }
  | { readonly kind: "resize"; readonly hit: Exclude<Hit, { kind: "inside" }> }
  | { readonly kind: "pan"; readonly from: Point; readonly start: Point };

const { t } = useTranslation();
const hintId = useId();
const canvas = useTemplateRef("canvas");
const scroller = useTemplateRef("scroller");
const image = shallowRef<HTMLImageElement>();
const scale = ref(1);
/** How far the box of the picture is scrolled. */
const scroll = ref<Point>({ x: 0, y: 0 });
/** The part of the surface that shows the picture: its size without the scroll bars. */
const port = ref<Size>({ width: 0, height: 0 });
/** Where a picture of this zoom starts when nothing is scrolled: in the middle when it is smaller. */
function margin(at: number): Point {
  return {
    x: Math.max(0, Math.round((port.value.width - props.size.width * at) / 2)),
    y: Math.max(0, Math.round((port.value.height - props.size.height * at) / 2)),
  };
}
/** A pixel of the picture at (x, y) is at `x * zoom + left` on the screen, and so for y. */
const view = computed(() => {
  const start = margin(scale.value);
  return { zoom: scale.value, left: start.x - scroll.value.x, top: start.y - scroll.value.y };
});
/** The room that the picture takes in its box: what the scroll bars move through. */
const extent = computed(() => ({
  width: `${Math.ceil(props.size.width * scale.value)}px`,
  height: `${Math.ceil(props.size.height * scale.value)}px`,
}));
const percent = computed(() => Math.round(scale.value * 100));
/** Where the pointer is on the picture; null when it is not over the surface. */
const pointer = ref<Point | null>(null);
const gesture = shallowRef<Gesture | null>(null);
/** The components while a gesture changes them. */
const preview = shallowRef<readonly C[] | null>(null);
const proposalsShown = ref(false);
const cursor = ref("crosshair");
let frame = 0;
let observer: ResizeObserver | undefined;

const shown = computed(() => preview.value ?? props.components);
const selectedIndex = computed(() =>
  props.components.findIndex((component) => component.id === props.selected),
);
const hint = computed(() => {
  if (props.settingPoint) return t("vision.hint_point", { key: shownKey(`${MAIN_MODIFIER}+Z`) });
  return proposalsShown.value ? t("vision.hint_proposals") : t("vision.hint");
});
/** The pointer says what a press would do; while the picture is dragged it holds it. */
const shownCursor = computed(() => (gesture.value?.kind === "pan" ? "grabbing" : cursor.value));

function onPicture(event: MouseEvent): Point {
  const box = canvas.value?.getBoundingClientRect();
  return {
    x: (event.clientX - (box?.left ?? 0) - view.value.left) / view.value.zoom,
    y: (event.clientY - (box?.top ?? 0) - view.value.top) / view.value.zoom,
  };
}

function hitAt(point: Point): Hit | null {
  const hit = hitTest(props.components, point, view.value.zoom, props.size);
  // While the proposals are shown the regions are not taken, as their borders lie under them.
  return proposalsShown.value && hit?.kind === "region" ? null : hit;
}

/**
 * The room of the surface in whole pixels, with its scroll bars. The lines of help under it can
 * leave it a part of a pixel: rounded up, what fills the room would call for a scroll bar.
 */
function roomOf(element: HTMLElement): Size {
  const { width, height } = element.getBoundingClientRect();
  return { width: Math.floor(width), height: Math.floor(height) };
}

/** The whole picture in the middle of the surface, never larger than its real size. */
function fit(): void {
  const element = scroller.value;
  if (element === null) return;
  // The whole room of the surface: a picture that fits needs no scroll bar.
  const { width, height } = roomOf(element);
  scale.value = Math.min(1, width / props.size.width, height / props.size.height);
}

/**
 * Another zoom, with the point of the screen at `at` staying on the same pixel of the picture
 * as far as the picture can be scrolled there.
 */
function zoomTo(wanted: number, at: Point): void {
  const pixel = pixelAt(at);
  scale.value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, wanted));
  // The box has its new size once the page is drawn again: only then it scrolls that far.
  void nextTick(() => bring(pixel, at));
}

/** The pixel of the picture at a point of the screen. */
function pixelAt(at: Point): Point {
  const { zoom, left, top } = view.value;
  return { x: (at.x - left) / zoom, y: (at.y - top) / zoom };
}

/** Scrolls so that a pixel of the picture is at a point of the screen, as far as that goes. */
function bring(pixel: Point, at: Point): void {
  const element = scroller.value;
  if (element === null) return;
  const start = margin(scale.value);
  element.scrollLeft = Math.round(start.x + pixel.x * scale.value - at.x);
  element.scrollTop = Math.round(start.y + pixel.y * scale.value - at.y);
  scrolled();
}

function middle(): Point {
  return { x: port.value.width / 2, y: port.value.height / 2 };
}

function scrolled(): void {
  const element = scroller.value;
  if (element !== null) scroll.value = { x: element.scrollLeft, y: element.scrollTop };
}

/** The surface has another size: the canvas fills what the scroll bars leave. */
function measured(): void {
  const element = scroller.value;
  if (element === null) return;
  const { width, height } = roomOf(element);
  port.value = {
    width: width - (element.offsetWidth - element.clientWidth),
    height: height - (element.offsetHeight - element.clientHeight),
  };
  scrolled();
}

function change(components: readonly C[]): void {
  if (components !== props.components) emit("change", components);
}

function select(index: number): void {
  const id = props.components[index]?.id;
  if (id !== props.selected) emit("select", id);
}

function pressed(event: PointerEvent): void {
  const element = canvas.value;
  if (element === null) return;
  element.focus();
  const point = onPicture(event);
  if (event.button === 1) {
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
    gesture.value = {
      kind: "pan",
      from: { x: event.clientX, y: event.clientY },
      start: { ...scroll.value },
    };
    return;
  }
  if (props.readOnly) return;
  const hit = hitAt(point);
  if (event.button === 2) {
    pressedRight(hit, point, mainModifierHeld(event));
    return;
  }
  if (event.button !== 0) return;
  if (props.settingPoint) {
    if (selectedIndex.value >= 0) {
      change(withPoint(props.components, selectedIndex.value, point));
      emit("point-set");
    }
    return;
  }
  // The proposals are taken with the right button; the left one does nothing on them.
  if (proposalsShown.value) return;
  if (hit === null) {
    gesture.value = { kind: "draw", from: point, to: point };
  } else if (hit.kind !== "inside") {
    select(hit.index);
    gesture.value = { kind: "resize", hit };
  } else if (mainModifierHeld(event)) {
    select(hit.index);
    change(withDefaultRegion(props.components, hit.index, props.size));
    return;
  } else {
    select(hit.index);
    gesture.value = { kind: "move", index: hit.index, from: point };
  }
  element.setPointerCapture(event.pointerId);
}

function pressedRight(hit: Hit | null, point: Point, withModifier: boolean): void {
  if (props.settingPoint) return;
  if (hit?.kind === "region") {
    let components = props.components;
    for (const side of HANDLES[hit.handle]) {
      components = withUnlimited(components, hit.index, side);
    }
    select(hit.index);
    change(components);
  } else if (hit?.kind === "inside" && withModifier) {
    const remaining = without(props.components, hit.index);
    if (remaining !== props.components && props.components[hit.index]?.id === props.selected) {
      emit("select", undefined);
    }
    change(remaining);
  } else if (hit === null && !withModifier) {
    const proposal = suggestionAt(props.suggestions, point);
    if (proposal !== null) add(proposal);
  }
}

/** A new component for a rectangle, selected. */
function add(rect: Rect): void {
  const components = withDrawn(props.components, rect, props.size, props.create);
  emit("change", components);
  emit("select", components.at(-1)?.id);
}

function dragged(event: PointerEvent): void {
  const point = onPicture(event);
  pointer.value = point;
  const current = gesture.value;
  if (current === null) {
    cursor.value = props.settingPoint || props.readOnly ? "crosshair" : cursorOf(hitAt(point));
  } else if (current.kind === "pan") {
    // The picture follows the pointer: the box scrolls the other way.
    scroller.value?.scrollTo(
      current.start.x - (event.clientX - current.from.x),
      current.start.y - (event.clientY - current.from.y),
    );
  } else if (current.kind === "draw") {
    gesture.value = { ...current, to: point };
  } else if (current.kind === "move") {
    const delta = { x: point.x - current.from.x, y: point.y - current.from.y };
    preview.value = moved(props.components, current.index, delta, props.size);
  } else {
    const { kind, index, handle } = current.hit;
    preview.value =
      kind === "region"
        ? regionResized(props.components, index, handle, point, props.size)
        : resized(props.components, index, handle, point, props.size);
  }
}

function released(): void {
  const current = gesture.value;
  const changed = preview.value;
  gesture.value = null;
  preview.value = null;
  if (current?.kind === "draw") {
    const rect = drawnRect(current.from, current.to, props.size);
    if (rect !== null) add(rect);
  } else if (changed !== null) {
    change(changed);
  }
}

/** A drag that the system or the user ended before its end: nothing changes. */
function dropped(): void {
  gesture.value = null;
  preview.value = null;
}

function wheeled(event: WheelEvent): void {
  // With Shift, or sideways, the wheel moves the picture as it moves any page.
  if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  event.preventDefault();
  const box = canvas.value?.getBoundingClientRect();
  const at = { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  zoomTo(view.value.zoom * Math.exp(-event.deltaY * 0.0015), at);
}

function typed(event: KeyboardEvent): void {
  const side = ARROWS[event.key];
  if (event.key === "Escape" && gesture.value !== null) {
    dropped();
  } else if (event.key === "Escape" || event.key === "Enter") {
    emit("close");
  } else if (event.key === "+" || event.key === "=") {
    zoomTo(view.value.zoom * ZOOM_STEP, middle());
  } else if (event.key === "-") {
    zoomTo(view.value.zoom / ZOOM_STEP, middle());
  } else if (event.key === "0") {
    zoomTo(1, middle());
  } else if (event.key === "Home") {
    fit();
  } else if (props.readOnly || gesture.value !== null) {
    return;
  } else if (event.key === " ") {
    proposalsShown.value = !proposalsShown.value;
  } else if (props.settingPoint && mainModifierHeld(event) && event.key.toLowerCase() === "z") {
    change(withPoint(props.components, selectedIndex.value, null));
    emit("point-set");
    // The editor does not also take back its last step.
    event.stopPropagation();
  } else if (side !== undefined && selectedIndex.value >= 0) {
    change(
      event.altKey
        ? moved(props.components, selectedIndex.value, STEPS[side], props.size)
        : withUnlimited(props.components, selectedIndex.value, side),
    );
  } else {
    return;
  }
  event.preventDefault();
}

// Drawing --------------------------------------------------------------------------------------

function draw(): void {
  frame = 0;
  const element = canvas.value;
  const context = element?.getContext("2d");
  if (element === null || context === null || context === undefined) return;
  const ratio = window.devicePixelRatio;
  const width = Math.round(element.clientWidth * ratio);
  const height = Math.round(element.clientHeight * ratio);
  if (element.width !== width || element.height !== height) {
    element.width = width;
    element.height = height;
  }
  const style = getComputedStyle(element);
  const color = (name: string): string => style.getPropertyValue(name).trim();
  const { zoom, left, top } = view.value;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, element.clientWidth, element.clientHeight);
  if (image.value !== undefined) {
    // The picture is smoothed at every size but its own, so that text stays readable; from a
    // large zoom on, each pixel is a square, to put a border exactly on one.
    context.imageSmoothingEnabled = zoom !== 1 && zoom < PIXELS_FROM;
    context.imageSmoothingQuality = "high";
    context.drawImage(image.value, left, top, props.size.width * zoom, props.size.height * zoom);
  }
  context.lineWidth = 1;

  /** The place of a rectangle on the screen; the half pixel makes a line of one pixel sharp. */
  const placed = (rect: Rect): [number, number, number, number] => [
    Math.round(left + rect.x * zoom) + 0.5,
    Math.round(top + rect.y * zoom) + 0.5,
    Math.round(rect.width * zoom),
    Math.round(rect.height * zoom),
  ];
  const box = (rect: Rect, opacity: number, outline = 1): void => {
    const place = placed(rect);
    context.globalAlpha = opacity;
    context.fillRect(...place);
    context.globalAlpha = outline;
    context.strokeRect(...place);
    context.globalAlpha = 1;
  };
  const group = (): void => {
    context.strokeStyle = color("--vision-border");
    context.fillStyle = color("--vision-fill");
  };

  group();
  const chosen = props.selected;
  const many = shown.value.length > FEW_COMPONENTS && chosen !== undefined;
  for (const [index, component] of shown.value.entries()) {
    const isChosen = component.id === chosen;
    if (index > 0 && component.region !== undefined) {
      const region = regionRect(component.region, props.size);
      if (many && !isChosen) box(region, 0, OUTLINE_OPACITY);
      else box(region, OPACITY.region);
    }
    const opacity = index === 0 ? OPACITY.main : OPACITY.sub;
    const range = isChosen && props.showRange ? sizeRange(component, props.size) : null;
    if (range === null) {
      box(component.rect, opacity);
    } else {
      // The ring between the smallest and the largest accepted size.
      context.beginPath();
      context.rect(...placed(range.largest));
      context.rect(...placed(range.smallest));
      context.globalAlpha = opacity;
      context.fill("evenodd");
      context.globalAlpha = 1;
      context.stroke();
    }
    if (component.point !== undefined || (isChosen && props.settingPoint)) {
      const to = pointOf(component);
      const from = {
        x: component.rect.x + component.rect.width / 2,
        y: component.rect.y + component.rect.height / 2,
      };
      context.fillStyle = color("--vision-border");
      context.beginPath();
      context.moveTo(left + from.x * zoom, top + from.y * zoom);
      context.lineTo(left + to.x * zoom, top + to.y * zoom);
      context.stroke();
      context.beginPath();
      context.arc(left + to.x * zoom, top + to.y * zoom, POINT_RADIUS, 0, 2 * Math.PI);
      context.fill();
      group();
    }
  }

  if (proposalsShown.value) {
    for (const proposal of props.suggestions) {
      const taken = shown.value.some(
        ({ rect }) =>
          rect.x === proposal.x &&
          rect.y === proposal.y &&
          rect.width === proposal.width &&
          rect.height === proposal.height,
      );
      if (taken) {
        group();
        box(proposal, OPACITY.main);
      } else {
        context.strokeStyle = color("--vision-proposal-border");
        context.fillStyle = color("--vision-proposal-fill");
        box(proposal, OPACITY.proposal);
      }
    }
    group();
  }

  if (props.matches.length > 0) {
    context.strokeStyle = color("--vision-found");
    context.lineWidth = MATCH_LINE;
    for (const [x, y, width, height] of props.matches.map(placed)) {
      // A line of two pixels is sharp on whole pixels, without the half pixel.
      context.strokeRect(x - 0.5, y - 0.5, width, height);
    }
    context.lineWidth = 1;
    group();
  }

  const current = gesture.value;
  if (current?.kind === "draw") {
    // It follows the pointer also while it is too small to become a component.
    box(
      {
        x: Math.min(current.from.x, current.to.x),
        y: Math.min(current.from.y, current.to.y),
        width: Math.abs(current.to.x - current.from.x),
        height: Math.abs(current.to.y - current.from.y),
      },
      OPACITY.drawing,
    );
  }
  const at = pointer.value;
  const overPicture =
    at !== null && at.x >= 0 && at.y >= 0 && at.x < props.size.width && at.y < props.size.height;
  if (at !== null && overPicture && current === null && !props.readOnly && hitAt(at) === null) {
    // Two lines through the pointer, over the whole picture.
    context.strokeStyle = color("--vision-fill");
    context.globalAlpha = OPACITY.crosshair;
    const x = Math.round(left + at.x * zoom) + 0.5;
    const y = Math.round(top + at.y * zoom) + 0.5;
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, top + props.size.height * zoom);
    context.moveTo(left, y);
    context.lineTo(left + props.size.width * zoom, y);
    context.stroke();
    context.globalAlpha = 1;
  }
}

/** One drawing for a frame, however many things changed. */
function drawSoon(): void {
  if (frame === 0) frame = requestAnimationFrame(draw);
}

watch(
  () => props.src,
  (src) => {
    image.value = undefined;
    if (src === undefined) return;
    const loaded = new Image();
    loaded.onload = () => {
      if (props.src === src) image.value = loaded;
    };
    loaded.src = src;
  },
  { immediate: true },
);
watch(image, (loaded) => emit("picture", loaded));
// Only another size of the picture: the parent gives a new object for the same size. The zoom
// stays, and the box scrolls no further than the new picture goes.
watch([() => props.size.width, () => props.size.height], () => void nextTick(scrolled));
// A surface that is hidden has no size, and says nothing about the view of the user.
watch(view, ({ zoom }) => {
  if (port.value.width > 0) emit("viewport", { ...pixelAt(CORNER), zoom });
});
watch(
  [
    shown,
    view,
    pointer,
    gesture,
    image,
    proposalsShown,
    () => [
      props.selected,
      props.suggestions,
      props.settingPoint,
      props.showRange,
      props.matches,
      props.readOnly,
    ],
  ],
  drawSoon,
);

onMounted(() => {
  const element = canvas.value;
  if (element === null) return;
  // The keys of the surface work from the start: it took the place of what had the focus.
  element.focus();
  measured();
  const { start } = props;
  if (start === undefined) {
    fit();
  } else {
    scale.value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, start.zoom));
    // The scroll bars of the picture come with its size: its place is measured with them.
    void nextTick(() => {
      measured();
      bring(start, CORNER);
    });
  }
  // The size of the surface follows its panel; the picture keeps its zoom.
  observer = new ResizeObserver(() => {
    measured();
    drawSoon();
  });
  if (scroller.value !== null) observer.observe(scroller.value);
  // Not passive: the wheel zooms the picture and must not scroll anything else.
  element.addEventListener("wheel", wheeled, { passive: false });
  drawSoon();
});

onBeforeUnmount(() => {
  observer?.disconnect();
  canvas.value?.removeEventListener("wheel", wheeled);
  cancelAnimationFrame(frame);
});

defineExpose({
  /** The zoom and the place of the picture on the surface, for the tests. */
  view,
});
</script>

<template>
  <div class="vision-surface">
    <div
      ref="scroller"
      class="vision-surface__scroller"
      data-test="vision-scroller"
      @scroll="scrolled"
    >
      <canvas
        ref="canvas"
        class="vision-surface__canvas"
        data-test="vision-surface"
        tabindex="0"
        role="application"
        :style="{ width: `${port.width}px`, height: `${port.height}px` }"
        :aria-label="label"
        :aria-describedby="hintId"
        :data-cursor="shownCursor"
        @pointerdown="pressed"
        @pointermove="dragged"
        @pointerup="released"
        @pointercancel="dropped"
        @pointerleave="pointer = null"
        @keydown="typed"
        @contextmenu.prevent
      ></canvas>
      <div class="vision-surface__extent" :style="extent"></div>
    </div>
    <div class="vision-surface__zoom" role="toolbar" :aria-label="t('vision.zoom.label')">
      <button
        type="button"
        data-test="vision-zoom-out"
        :title="t('vision.zoom.out')"
        :aria-label="t('vision.zoom.out')"
        @click="zoomTo(scale / ZOOM_STEP, middle())"
      >
        −
      </button>
      <output data-test="vision-zoom" :aria-label="t('vision.zoom.now')">{{ percent }}%</output>
      <button
        type="button"
        data-test="vision-zoom-in"
        :title="t('vision.zoom.in')"
        :aria-label="t('vision.zoom.in')"
        @click="zoomTo(scale * ZOOM_STEP, middle())"
      >
        +
      </button>
      <button type="button" data-test="vision-zoom-real" @click="zoomTo(1, middle())">
        {{ t("vision.zoom.real") }}
      </button>
      <button type="button" data-test="vision-zoom-fit" @click="fit">
        {{ t("vision.zoom.fit") }}
      </button>
    </div>
    <p :id="hintId" class="vision-surface__hint" data-test="vision-hint">{{ hint }}</p>
  </div>
</template>
