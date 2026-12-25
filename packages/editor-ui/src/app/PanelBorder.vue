<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { ref, watch } from "vue";
import { DEFAULT_PANEL_SIZES, largestPanel, panelSize, type PanelName } from "./panel-size.js";

// The border between a panel and the canvas. Dragging it changes the size of the panel; a double
// click, or Enter, hides the panel or brings it back. With the keyboard the arrows move it.

const props = defineProps<{
  panel: PanelName;
  /** The size of the panel now, in CSS pixels; 0 when it is hidden. */
  size: number;
  label: string;
}>();

const emit = defineEmits<{
  /** While the border moves. */
  resize: [size: number];
  /** Once the user let the border go: the size to remember. */
  settle: [size: number];
}>();

const KEY_STEP = 24;
const root = ref<HTMLElement>();
/** The size before the panel was hidden, to bring it back as it was. */
let shown = DEFAULT_PANEL_SIZES[props.panel];
watch(
  () => props.size,
  (size) => {
    if (size > 0) shown = size;
  },
  { immediate: true },
);
let drag: { readonly from: number; readonly size: number } | undefined;

const upright = props.panel !== "bottom";

/** How far along its direction a pointer is: the panels at the right and at the bottom grow backwards. */
function along(event: PointerEvent): number {
  if (props.panel === "left") return event.clientX;
  return props.panel === "bottom" ? -event.clientY : -event.clientX;
}

function largest(): number {
  const page = document.documentElement;
  return largestPanel(props.panel, upright ? page.clientWidth : page.clientHeight);
}

function sized(wanted: number): number {
  return panelSize(props.panel, wanted, largest());
}

function pressed(event: PointerEvent): void {
  if (event.button !== 0) return;
  drag = { from: along(event), size: props.size };
  root.value?.setPointerCapture(event.pointerId);
  event.preventDefault();
}

function moved(event: PointerEvent): void {
  if (drag !== undefined) emit("resize", sized(drag.size + along(event) - drag.from));
}

function released(): void {
  if (drag === undefined) return;
  drag = undefined;
  emit("settle", props.size);
}

function toggle(): void {
  const size = props.size > 0 ? 0 : shown;
  emit("resize", size);
  emit("settle", size);
}

function keyPressed(event: KeyboardEvent): void {
  if (event.key === "Enter") {
    toggle();
  } else {
    const grows = props.panel === "left" ? "ArrowRight" : upright ? "ArrowLeft" : "ArrowUp";
    const shrinks = props.panel === "left" ? "ArrowLeft" : upright ? "ArrowRight" : "ArrowDown";
    if (event.key !== grows && event.key !== shrinks) return;
    const size = sized(props.size + (event.key === grows ? KEY_STEP : -KEY_STEP));
    emit("resize", size);
    emit("settle", size);
  }
  event.preventDefault();
}
</script>

<template>
  <div
    ref="root"
    class="panel-border"
    :class="{ 'panel-border--upright': upright }"
    role="separator"
    tabindex="0"
    :aria-orientation="upright ? 'vertical' : 'horizontal'"
    :aria-label="label"
    :aria-valuenow="size"
    :title="label"
    :data-test="`border-${panel}`"
    @pointerdown="pressed"
    @pointermove="moved"
    @pointerup="released"
    @pointercancel="released"
    @dblclick="toggle"
    @keydown="keyPressed"
  />
</template>

<style scoped>
.panel-border {
  height: 5px;
  background: var(--cds-ui-03);
  cursor: row-resize;
  touch-action: none;
}

.panel-border--upright {
  width: 5px;
  height: auto;
  cursor: col-resize;
}

.panel-border:hover,
.panel-border:focus-visible {
  background: var(--cds-interactive-01);
  outline: none;
}
</style>
