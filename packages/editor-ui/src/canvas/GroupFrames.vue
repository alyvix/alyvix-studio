<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { Group } from "@alyvix/graph-model";
import { EdgeLabelRenderer, useVueFlow } from "@xyflow/vue";
import { useTranslation } from "i18next-vue";
import { computed, inject } from "vue";
import { groupNodeId } from "./adapter.js";
import { CANVAS_BREAKPOINTS } from "./view.js";

// The frame around the nodes of each group that is not collapsed, with the name of the group. It
// is drawn in the coordinates of the graph, under the nodes, from the places and sizes the library
// has for them now: a frame follows a node while it is dragged. The left edge of the name sets the
// breakpoint of the group, as on a collapsed group.

const props = defineProps<{ groups: readonly Group[] }>();

const emit = defineEmits<{
  /** Select the nodes of the group. */
  select: [group: string];
  collapse: [group: string];
  menu: [group: string, event: MouseEvent];
}>();

const { getInternalNode } = useVueFlow();
const { t } = useTranslation();
const breakpoints = inject(CANVAS_BREAKPOINTS, undefined);

// Space between the nodes and the frame, and the height of the name above them.
const PADDING = 16;
const TITLE = 28;

const frames = computed(() =>
  props.groups.flatMap((group) => {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const id of group.nodes) {
      const node = getInternalNode(id);
      if (node === undefined) continue;
      const { x, y } = node.internals.positionAbsolute;
      left = Math.min(left, x);
      top = Math.min(top, y);
      // A node that is not in the page has no size yet.
      right = Math.max(right, x + (node.measured.width ?? 0));
      bottom = Math.max(bottom, y + (node.measured.height ?? 0));
    }
    if (left === Infinity) return [];
    return [
      {
        group,
        place: {
          left: `${left - PADDING}px`,
          top: `${top - PADDING - TITLE}px`,
          width: `${right - left + 2 * PADDING}px`,
          height: `${bottom - top + 2 * PADDING + TITLE}px`,
        },
      },
    ];
  }),
);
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
      <button
        v-if="breakpoints !== undefined"
        type="button"
        class="breakpoint-toggle nodrag nopan"
        data-test="group-breakpoint"
        :aria-pressed="breakpoints.boxes.value.has(groupNodeId(frame.group.id))"
        :aria-label="t('debug.breakpoint', { name: frame.group.name })"
        @click="breakpoints.toggle(groupNodeId(frame.group.id))"
      />
      <button
        type="button"
        class="group-frame__title nodrag nopan"
        @click="emit('select', frame.group.id)"
        @dblclick="emit('collapse', frame.group.id)"
        @contextmenu.prevent.stop="emit('menu', frame.group.id, $event)"
      >
        {{ frame.group.name }}
      </button>
    </div>
  </EdgeLabelRenderer>
</template>
