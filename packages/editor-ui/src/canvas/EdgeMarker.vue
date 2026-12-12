<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { EdgeLabelRenderer } from "@xyflow/vue";
import { ref, watchPostEffect } from "vue";

// A dot that travels along an edge of the canvas: where the execution of a replayed run is on its
// way from one node to the next. It is drawn in the coordinates of the graph, on the line that the
// library drew for the edge, so it follows the edge whatever its shape is.

const props = defineProps<{
  /** The id of the edge on the canvas. */
  edge: string;
  /** How far along the edge the dot is, from 0 (its start) to 1 (its end). */
  part: number;
}>();

const anchor = ref<HTMLElement>();
const place = ref<{ x: number; y: number }>();

// After the page is drawn: the line of the edge must be there to be measured.
watchPostEffect(() => {
  const canvas = anchor.value?.closest(".vue-flow");
  const line = canvas?.querySelector<SVGPathElement>(
    `.vue-flow__edge[data-id="${CSS.escape(props.edge)}"] .vue-flow__edge-path`,
  );
  // An edge that is not in the page (its nodes are off screen in a large graph) has no dot.
  if (line === null || line === undefined) {
    place.value = undefined;
    return;
  }
  const { x, y } = line.getPointAtLength(line.getTotalLength() * props.part);
  place.value = { x, y };
});
</script>

<template>
  <span ref="anchor" hidden />
  <EdgeLabelRenderer>
    <span
      v-if="place !== undefined"
      class="edge-marker"
      data-test="edge-marker"
      :style="{ transform: `translate(${place.x}px, ${place.y}px)` }"
    />
  </EdgeLabelRenderer>
</template>
