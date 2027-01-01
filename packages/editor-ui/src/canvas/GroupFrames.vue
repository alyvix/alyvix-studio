<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { openGroups, type GraphView } from "@alyvix/graph-model";
import { EdgeLabelRenderer, useVueFlow, type XYPosition } from "@xyflow/vue";
import { useTranslation } from "i18next-vue";
import { computed, inject } from "vue";
import { frameContents, groupNodeId } from "./adapter.js";
import { framesOf } from "./group-box.js";
import { CANVAS_BREAKPOINTS } from "./view.js";

// The frame around what lies in each group that is drawn open, with the name of the group. It is
// drawn in the coordinates of the graph, from the places and sizes the library has for the nodes
// now: a frame follows a node while it is dragged. A group in a group has its frame inside the
// frame of that group, and over it. The area of a frame lies under the edges and the nodes, so it
// takes the mouse only where the group is empty; its name lies over the edges. The area and the
// name do the same: a click selects the group, a drag moves it, a double click collapses it and
// a right click opens its menu. The wheel and the middle button stay with the canvas, which they
// move also when a large group fills the window. The left edge of the name sets the breakpoint
// of the group, as on a collapsed group.

const props = defineProps<{ graph: GraphView | undefined }>();

const emit = defineEmits<{
  /** Select what lies in the group; `add`: with what is selected already. */
  select: [group: string, add: boolean];
  /** Collapse the group; `deep`: with every group inside it. */
  collapse: [group: string, deep: boolean];
  menu: [group: string, event: MouseEvent];
  /** The user drags the group: how far the mouse is from its press, in pixels of the window. */
  drag: [group: string, by: XYPosition];
  /** The user let the group go. */
  drop: [];
}>();

const { getInternalNode } = useVueFlow();
const { t } = useTranslation();
const breakpoints = inject(CANVAS_BREAKPOINTS, undefined);

const frames = computed(() => {
  const graph = props.graph;
  if (graph === undefined) return [];
  const boxes = framesOf(
    frameContents(graph, (id) => {
      const node = getInternalNode(id);
      if (node === undefined) return undefined;
      // A node that is not in the page has no size yet.
      const { width = 0, height = 0 } = node.measured;
      return { ...node.internals.positionAbsolute, width, height };
    }),
  );
  // A group comes before the groups inside it, so their frames are drawn over its own.
  return openGroups(graph).flatMap((group) => {
    const frame = boxes.get(group.id);
    if (frame === undefined) return [];
    return [
      {
        group,
        place: {
          left: `${frame.x}px`,
          top: `${frame.y}px`,
          width: `${frame.width}px`,
          height: `${frame.height}px`,
        },
      },
    ];
  });
});

/** A press becomes a drag once the mouse is this far from it, in pixels of the window. */
const DRAG_DISTANCE = 4;

/** The press on a group that is going on. */
let press: { group: string; x: number; y: number; dragging: boolean } | undefined;
/** The last press became a drag: the click that ends it is not a click on the group. */
let dragged = false;

function pressed(group: string, event: PointerEvent): void {
  dragged = false;
  if (event.button !== 0 || !(event.currentTarget instanceof Element)) return;
  // The group follows the mouse also where the mouse leaves its frame.
  event.currentTarget.setPointerCapture(event.pointerId);
  press = { group, x: event.clientX, y: event.clientY, dragging: false };
}

function moved(event: PointerEvent): void {
  if (press === undefined) return;
  const by = { x: event.clientX - press.x, y: event.clientY - press.y };
  if (!press.dragging && Math.hypot(by.x, by.y) < DRAG_DISTANCE) return;
  press.dragging = true;
  emit("drag", press.group, by);
}

function released(): void {
  if (press?.dragging === true) {
    dragged = true;
    emit("drop");
  }
  press = undefined;
}

/** What the area and the name of a group do with the mouse. */
function mouseOn(group: string): Record<string, (event: PointerEvent) => void> {
  return {
    pointerdown: (event) => pressed(group, event),
    // The left button moves the group, so the canvas must not move with it. The middle button
    // and the wheel are left to the canvas, which they move from here as from anywhere.
    mousedown: (event) => {
      if (event.button === 0) event.stopPropagation();
    },
    touchstart: (event) => event.stopPropagation(),
    pointermove: moved,
    pointerup: released,
    pointercancel: released,
    click: (event) => {
      if (!dragged) emit("select", group, event.ctrlKey || event.metaKey);
    },
    dblclick: (event) => {
      // On the canvas itself a double click zooms in.
      event.stopPropagation();
      emit("collapse", group, event.altKey);
    },
    contextmenu: (event) => {
      event.preventDefault();
      event.stopPropagation();
      emit("menu", group, event);
    },
  };
}
</script>

<template>
  <EdgeLabelRenderer>
    <div
      v-for="frame in frames"
      :key="frame.group.id"
      class="group-frame"
      :data-group="frame.group.id"
      :style="frame.place"
    >
      <div class="group-frame__area" data-test="group-area" v-on="mouseOn(frame.group.id)" />
      <button
        v-if="breakpoints !== undefined"
        type="button"
        class="breakpoint-toggle nodrag nopan"
        data-test="group-breakpoint"
        :aria-pressed="breakpoints.boxes.value.has(groupNodeId(frame.group.id))"
        :aria-label="t('debug.breakpoint', { name: frame.group.name })"
        :title="t('debug.breakpoint', { name: frame.group.name })"
        @click="breakpoints.toggle(groupNodeId(frame.group.id))"
      />
      <button
        type="button"
        class="group-frame__title nodrag"
        :title="t('canvas.group_handle')"
        v-on="mouseOn(frame.group.id)"
      >
        {{ frame.group.name }}
      </button>
    </div>
  </EdgeLabelRenderer>
</template>
