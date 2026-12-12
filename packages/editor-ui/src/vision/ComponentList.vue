<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import "../canvas/canvas.css";
import "./component-list.css";
import { useTranslation } from "i18next-vue";
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from "vue";
import { keyOf } from "../app/shortcuts.js";
import NodeMenu from "../canvas/NodeMenu.vue";
import type { MenuItem } from "../canvas/menu.js";
import { ACTION_KEYS, actionsOf, type ComponentType, type ListAction } from "./component-list.js";
import type { VisionComponent } from "./components.js";
import ComponentThumbnail from "./ComponentThumbnail.vue";
import type { ComponentMatch } from "./vision-session.js";

// The component list of a vision node: the main first, then the subs in their order. It has no
// rule of its own: a row tells what the user wants (`act`, `move`), and the node editor applies
// the rules of `component-list.ts`. Only the rows on screen are in the page, so a node with
// hundreds of subs scrolls as fast as one with three.

const props = withDefaults(
  defineProps<{
    components: readonly VisionComponent[];
    /** The id of the selected component, shared with the picture. */
    selected: string | undefined;
    /** The picture the surface loaded: the thumbnails are cut from it. */
    image: HTMLImageElement | undefined;
    /** A run goes on: the list is shown and changes nothing. */
    readOnly: boolean;
    /** What the last "test now" found, by the id of the component. */
    results?: ReadonlyMap<string, ComponentMatch> | undefined;
    /** The components whose box is not whole on the picture. */
    notWhole?: ReadonlySet<string> | undefined;
  }>(),
  { results: () => new Map(), notWhole: () => new Set() },
);
const emit = defineEmits<{
  select: [id: string | undefined];
  act: [action: ListAction, index: number];
  /** A sub goes to another place of the list. */
  move: [from: number, to: number];
}>();

/** The height of a row, in CSS pixels: the same for every row, so the list knows where each is. */
const ROW = 36;
/** Rows built above and below the ones on screen, so a fast scroll shows no gap. */
const OVERSCAN = 4;
/** With more rows than this, a filter by name or id is shown. */
const FILTER_FROM = 20;
/** The list is as high as its rows up to this many: every component of a usual node is seen. */
const MOST_ROWS = 16;
/** How far the pointer goes before a press on a row becomes a drag. */
const DRAG_START = 4;

const { t } = useTranslation();
const baseId = useId();
const hintId = useId();
const root = useTemplateRef("root");
const scroller = useTemplateRef("scroller");
const filter = ref("");
const scrollTop = ref(0);
const height = ref(0);
/** The place between two rows where a dragged row would go, while one is dragged. */
const drop = ref<number | null>(null);
const menu = shallowRef<{
  x: number;
  y: number;
  items: MenuItem[];
  actions: ListAction[];
  index: number;
}>();
let pressed: { index: number; y: number } | undefined;
let observer: ResizeObserver | undefined;

interface Row {
  readonly component: VisionComponent;
  /** Its place in the list of components. */
  readonly index: number;
}

/** The rows that the filter lets through, in their order. */
const shown = computed((): Row[] => {
  const rows = props.components.map((component, index) => ({ component, index }));
  const wanted = props.components.length > FILTER_FROM ? filter.value.trim().toLowerCase() : "";
  if (wanted === "") return rows;
  return rows.filter(({ component }) =>
    `${component.name ?? ""} ${component.id}`.toLowerCase().includes(wanted),
  );
});

/** The rows on screen and a few around them, with their place among the shown rows. */
const visible = computed(() => {
  const first = Math.max(0, Math.floor(scrollTop.value / ROW) - OVERSCAN);
  const last = Math.min(
    shown.value.length,
    Math.ceil((scrollTop.value + height.value) / ROW) + OVERSCAN,
  );
  return shown.value.slice(first, last).map((row, offset) => ({
    ...row,
    place: first + offset,
    match: props.results.get(row.component.id),
  }));
});

const selectedPlace = computed(() =>
  shown.value.findIndex(({ component }) => component.id === props.selected),
);
const activeRow = computed(() =>
  selectedPlace.value < 0 ? undefined : rowId(props.selected ?? ""),
);

function rowId(component: string): string {
  return `${baseId}-${component}`;
}

function typeName(type: ComponentType): string {
  switch (type) {
    case "image":
      return t("vision.list.image");
    case "rectangle":
      return t("vision.list.rectangle");
    case "text":
      return t("vision.list.text");
  }
}

function labelOf(action: ListAction, component: VisionComponent): string {
  switch (action) {
    case "new":
      return t("vision.action.new");
    case "remove":
      return t("vision.action.remove");
    case "duplicate":
      return t("vision.action.duplicate");
    case "image":
      return t("vision.action.image");
    case "rectangle":
      return t("vision.action.rectangle");
    case "text":
      return t("vision.action.text");
    case "main":
      return t("vision.action.main");
    case "point":
      return t("vision.action.point");
    case "pins":
      return component.expose_pins === true
        ? t("vision.action.hide_pins")
        : t("vision.action.pins");
    case "click":
      return t("vision.action.click");
    case "type":
      return t("vision.action.type");
    case "remove_all":
      return t("vision.action.remove_all");
  }
}

/** What "test now" says about a component. */
function resultOf(match: ComponentMatch): string {
  if (!match.found) return t("vision.list.not_found");
  return match.text === undefined
    ? t("vision.list.found")
    : t("vision.list.read", { text: match.text });
}

function select(place: number): void {
  const row = shown.value[Math.max(0, Math.min(place, shown.value.length - 1))];
  if (row !== undefined && row.component.id !== props.selected) emit("select", row.component.id);
}

/** The selected row stays on screen. */
function reveal(): void {
  const element = scroller.value;
  const place = selectedPlace.value;
  if (element === null || place < 0) return;
  if (place * ROW < element.scrollTop) element.scrollTop = place * ROW;
  else if ((place + 1) * ROW > element.scrollTop + element.clientHeight) {
    element.scrollTop = (place + 1) * ROW - element.clientHeight;
  }
}

function keyPressed(event: KeyboardEvent): void {
  const place = selectedPlace.value;
  const index = shown.value[place]?.index;
  switch (keyOf(event)) {
    case "ArrowDown":
      select(place + 1);
      break;
    case "ArrowUp":
      select(place < 0 ? 0 : place - 1);
      break;
    case "Home":
      select(0);
      break;
    case "End":
      select(shown.value.length - 1);
      break;
    // On the picture Alt and the arrows move the component; here they move its row.
    case "Alt+ArrowUp":
      if (!props.readOnly && index !== undefined) emit("move", index, index - 1);
      break;
    case "Alt+ArrowDown":
      if (!props.readOnly && index !== undefined) emit("move", index, index + 1);
      break;
    default:
      return;
  }
  event.preventDefault();
}

function scrolled(): void {
  scrollTop.value = scroller.value?.scrollTop ?? 0;
}

function pressedRow(event: PointerEvent, index: number): void {
  if (event.button !== 0 && event.button !== 2) return;
  const id = props.components[index]?.id;
  if (id !== props.selected) emit("select", id);
  // The main stays first: it is not dragged.
  if (event.button !== 0 || props.readOnly || index === 0) return;
  pressed = { index, y: event.clientY };
  scroller.value?.setPointerCapture(event.pointerId);
}

function dragged(event: PointerEvent): void {
  const element = scroller.value;
  if (pressed === undefined || element === null) return;
  if (drop.value === null && Math.abs(event.clientY - pressed.y) < DRAG_START) return;
  const box = element.getBoundingClientRect();
  // Near the top or the bottom the list scrolls, so a row can go anywhere.
  // shortcut: it scrolls only while the pointer moves there; scroll on a timer if users ask.
  if (event.clientY < box.top + ROW) element.scrollTop -= ROW / 2;
  else if (event.clientY > box.bottom - ROW) element.scrollTop += ROW / 2;
  const y = event.clientY - box.top + element.scrollTop;
  drop.value = Math.max(0, Math.min(Math.round(y / ROW), shown.value.length));
}

function released(): void {
  const from = pressed?.index;
  const slot = drop.value;
  dropDrag();
  if (from === undefined || slot === null) return;
  const rows = shown.value;
  // The row goes before the row at the slot, or after the last one.
  const before = rows[slot]?.index ?? (rows.at(-1)?.index ?? 0) + 1;
  const to = Math.max(1, from < before ? before - 1 : before);
  if (to !== from) emit("move", from, to);
}

function dropDrag(): void {
  pressed = undefined;
  drop.value = null;
}

/**
 * The menu of a row: with the right button at the pointer, with the context menu key or
 * Shift+F10 at the selected row.
 */
function opened(event: MouseEvent): void {
  const section = root.value;
  const element = scroller.value;
  if (props.readOnly || section === null || element === null) return;
  const row = event.target instanceof Element ? event.target.closest("[data-index]") : null;
  const place = selectedPlace.value;
  const index = row === null ? shown.value[place]?.index : Number(row.getAttribute("data-index"));
  const component = index === undefined ? undefined : props.components[index];
  if (index === undefined || component === undefined) return;
  const box = section.getBoundingClientRect();
  const at =
    row === null
      ? { x: ROW, y: element.offsetTop + (place + 0.5) * ROW - element.scrollTop }
      : { x: event.clientX - box.left, y: event.clientY - box.top };
  const actions = actionsOf(props.components, index);
  const items = actions.map((action) => ({
    id: action,
    label: labelOf(action, component),
    ...(ACTION_KEYS[action] !== undefined && { key: ACTION_KEYS[action] }),
  }));
  menu.value = { ...at, items, actions, index };
}

function closeMenu(): void {
  menu.value = undefined;
  scroller.value?.focus();
}

function chosen(item: string): void {
  const index = menu.value?.index;
  const action = menu.value?.actions.find((listed) => listed === item);
  closeMenu();
  if (index !== undefined && action !== undefined) emit("act", action, index);
}

watch([() => props.selected, shown], reveal, { flush: "post" });

onMounted(() => {
  const element = scroller.value;
  if (element === null) return;
  height.value = element.clientHeight;
  observer = new ResizeObserver(() => (height.value = element.clientHeight));
  observer.observe(element);
  reveal();
});

onBeforeUnmount(() => observer?.disconnect());

defineExpose({
  /** Gives the keyboard to the list. */
  focus: () => scroller.value?.focus(),
});
</script>

<template>
  <section ref="root" class="component-list" :aria-label="t('vision.list.title')">
    <input
      v-if="components.length > FILTER_FROM"
      v-model="filter"
      class="component-list__filter"
      type="search"
      data-test="component-filter"
      :aria-label="t('vision.list.filter')"
      :placeholder="t('vision.list.filter')"
    />
    <p v-if="components.length === 0" class="component-list__empty">
      {{ t("vision.list.empty") }}
    </p>
    <div
      ref="scroller"
      class="component-list__rows"
      role="listbox"
      tabindex="0"
      data-test="component-list"
      :style="{ height: `${Math.min(shown.length, MOST_ROWS) * ROW}px` }"
      :aria-label="t('vision.list.label')"
      :aria-describedby="hintId"
      :aria-activedescendant="activeRow"
      @keydown="keyPressed"
      @scroll="scrolled"
      @pointermove="dragged"
      @pointerup="released"
      @pointercancel="dropDrag"
      @contextmenu.prevent="opened"
    >
      <div class="component-list__space" :style="{ height: `${shown.length * ROW}px` }">
        <div
          v-for="row in visible"
          :id="rowId(row.component.id)"
          :key="row.component.id"
          role="option"
          class="component-list__row"
          :style="{ top: `${row.place * ROW}px` }"
          :aria-selected="row.component.id === selected"
          :aria-posinset="row.place + 1"
          :aria-setsize="shown.length"
          :data-test="`component-${row.component.id}`"
          :data-index="row.index"
          @pointerdown="pressedRow($event, row.index)"
        >
          <span
            class="component-list__type"
            role="img"
            :data-type="row.component.type"
            :aria-label="typeName(row.component.type)"
            :title="typeName(row.component.type)"
          ></span>
          <ComponentThumbnail :image="image" :rect="row.component.rect" />
          <span class="component-list__name">{{ row.component.name ?? row.component.id }}</span>
          <span v-if="row.index === 0" class="component-list__main">
            {{ t("vision.list.main") }}
          </span>
          <span
            v-if="notWhole.has(row.component.id)"
            class="component-list__warning"
            data-test="component-not-whole"
            :title="t('vision.list.not_whole_help')"
          >
            {{ t("vision.list.not_whole") }}
          </span>
          <span
            v-if="row.match !== undefined"
            class="component-list__result"
            data-test="component-result"
            :data-found="row.match.found"
            :title="resultOf(row.match)"
          >
            {{ resultOf(row.match) }}
          </span>
        </div>
        <div
          v-if="drop !== null"
          class="component-list__drop"
          data-test="component-drop"
          :style="{ top: `${drop * ROW}px` }"
        ></div>
      </div>
    </div>
    <p :id="hintId" class="component-list__hint">{{ t("vision.list.hint") }}</p>
    <NodeMenu
      v-if="menu !== undefined"
      :x="menu.x"
      :y="menu.y"
      :items="menu.items"
      @choose="chosen"
      @close="closeMenu"
    />
  </section>
</template>
