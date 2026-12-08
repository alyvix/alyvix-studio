<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { Position, useVueFlow, type NodeProps } from "@xyflow/vue";
import { useTranslation } from "i18next-vue";
import { computed, inject, nextTick, ref, watch } from "vue";
import type { CanvasBox, CanvasPin } from "./adapter.js";
import NodePins from "./NodePins.vue";
import { statusLabel, type NodeRunStatus } from "./run-status.js";
import { CANVAS_VIEW, RUN_STATUSES } from "./view.js";

// One component draws every node type, and a collapsed group: what it shows comes from the
// descriptor of the node, or from the edges across the border of the group.

const props = defineProps<NodeProps<CanvasBox>>();
// Outside a canvas a node is drawn in full, no edge is being dragged and nothing is written.
const { far, accepts } = inject(CANVAS_VIEW, {
  far: ref(false),
  accepts: () => undefined,
  setInput: () => undefined,
  refuse: () => undefined,
});
const { updateNodeInternals } = useVueFlow();
const { t } = useTranslation();

const vertical = computed(() => props.data.orientation === "vertical");

/** What the run that is going on, or the last one, did with this node. */
const statuses = inject(RUN_STATUSES, ref<ReadonlyMap<string, NodeRunStatus>>(new Map()));
const status = computed(() => statuses.value.get(props.id));

/**
 * Where the pins are. Vertical node: execution on top and at the bottom, data on the left and on
 * the right. Horizontal node: every input on the left, every output on the right. In the far view
 * only the execution pins are left, for the ends of the execution edges.
 */
const sides = computed(() => {
  const pins = (kind: CanvasPin["kind"], side: CanvasPin["side"]): CanvasPin[] =>
    props.data.pins.filter(
      (pin) => pin.kind === kind && pin.side === side && !(far.value && kind === "data"),
    );
  const inputs = [...pins("exec", "input"), ...pins("data", "input")];
  const outputs = [...pins("exec", "output"), ...pins("data", "output")];
  return vertical.value
    ? {
        top: pins("exec", "input"),
        left: pins("data", "input"),
        right: pins("data", "output"),
        bottom: pins("exec", "output"),
      }
    : { top: [], left: inputs, right: outputs, bottom: [] };
});

// The library measures where the handles are when the size of a node changes. Turning a node
// moves its handles and may leave its size as it was.
watch(vertical, () => void nextTick(() => updateNodeInternals([props.id])));
</script>

<template>
  <div
    class="testcase-node"
    :class="{
      'testcase-node--vertical': vertical,
      'testcase-node--selected': selected,
      'testcase-node--problem': data.problem !== undefined,
      'testcase-node--far': far,
    }"
    :data-category="data.category"
    :data-status="status"
  >
    <NodePins
      v-if="sides.top.length > 0"
      :node="id"
      :pins="sides.top"
      :position="Position.Top"
      :labels="!far"
      :accepts="accepts"
    />
    <header class="testcase-node__title">
      <span>{{ data.title }}</span>
      <!-- The icon of the status comes from the style sheet, next to the word. -->
      <span v-if="status !== undefined" class="testcase-node__status" data-test="node-status">
        {{ statusLabel(status, t) }}
      </span>
    </header>
    <p v-if="data.problem !== undefined && !far" class="testcase-node__problem">
      {{ $t("canvas.unknown_node") }}
    </p>
    <div v-if="sides.left.length + sides.right.length > 0" class="testcase-node__sides">
      <NodePins
        :node="id"
        :pins="sides.left"
        :position="Position.Left"
        :labels="!far"
        :accepts="accepts"
      />
      <NodePins
        :node="id"
        :pins="sides.right"
        :position="Position.Right"
        :labels="!far"
        :accepts="accepts"
      />
    </div>
    <NodePins
      v-if="sides.bottom.length > 0"
      :node="id"
      :pins="sides.bottom"
      :position="Position.Bottom"
      :labels="!far"
      :accepts="accepts"
    />
  </div>
</template>
