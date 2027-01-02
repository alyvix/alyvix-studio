<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { NodeResizer, Position, type NodeProps, type OnResizeEnd } from "@xyflow/vue";
import { useTranslation } from "i18next-vue";
import { computed, inject, ref } from "vue";
import {
  COMMENT_TYPE,
  GROUP_TYPE,
  NODE_TYPE,
  REROUTE_TYPES,
  type CanvasBox,
  type CanvasNodeData,
  type CanvasPin,
} from "./adapter.js";
import ScreenshotPicture from "../screenshots/ScreenshotPicture.vue";
import { TESTCASE_SCREENSHOTS } from "../screenshots/screenshots.js";
import { componentsOf, VISION_OBJECT } from "../vision/components.js";
import NodePins from "./NodePins.vue";
import { statusLabel, type NodeRunStatus } from "./run-status.js";
import {
  CANVAS_BREAKPOINTS,
  CANVAS_VIEW,
  CAPTURE_WARNINGS,
  NODE_DIFFERENCES,
  RUN_NOTES,
  RUN_STATUSES,
} from "./view.js";

// One component draws every node type, and a collapsed group: what it shows comes from the
// descriptor of the node, or from the edges across the border of the group. A comment is a box
// with its text that can be resized; a reroute point is a dot with its two pins. In the far view
// every part that gives a node its size stays in the page: the style sheet hides the ones that are
// too small to read.

const props = defineProps<NodeProps<CanvasBox>>();
// Outside a canvas a node is drawn in full, no edge is being dragged and nothing is written.
const { far, accepts, resize, setConfig } = inject(CANVAS_VIEW, {
  far: ref(false),
  accepts: () => undefined,
  setInput: () => undefined,
  setConfig: () => undefined,
  refuse: () => undefined,
  resize: () => undefined,
});
const { t } = useTranslation();

/** A name of this many characters always fits the block, whatever its letters are. */
const SHORT_NAME = 24;

const vertical = computed(() => props.data.orientation === "vertical");

/** What the run that is going on, or the last one, did with this node. */
const statuses = inject(RUN_STATUSES, ref<ReadonlyMap<string, NodeRunStatus>>(new Map()));
const status = computed(() => statuses.value.get(props.id));
/** Why the node failed in a replayed run. */
const notes = inject(RUN_NOTES, undefined);
const note = computed(() => notes?.value.get(props.id));
/** How the node differs from the other revision, in a compare. */
const differences = inject(NODE_DIFFERENCES, undefined);
const difference = computed(() => differences?.value.get(props.id));

/** The node of the test case; a collapsed group has none. */
const node = computed(() =>
  props.type === NODE_TYPE ? (props.data as CanvasNodeData).node : undefined,
);
const typeLine = computed(
  () =>
    props.data.typeLine ?? (props.type === GROUP_TYPE ? t("properties.group.title") : undefined),
);
const reroute = computed(() => REROUTE_TYPES.has(node.value?.type ?? ""));
/** The functions a call without a function offers; undefined for any other node. */
const functions = computed(() =>
  props.type === NODE_TYPE ? (props.data as CanvasNodeData).functions : undefined,
);

function functionChosen(event: Event): void {
  if (!(event.target instanceof HTMLSelectElement)) return;
  setConfig(props.id, { ...node.value?.config, function: event.target.value });
  // A choice that was refused, during a run for example, does not stay written in the list.
  event.target.value = "";
}
/** The text of a comment box; undefined for any other node. */
const comment = computed(() => {
  if (node.value?.type !== COMMENT_TYPE) return undefined;
  const text = node.value.config?.["text"];
  return typeof text === "string" ? text : "";
});
/** The components of a vision node, the main first; undefined for any other node. */
const components = computed(() =>
  node.value?.type === VISION_OBJECT ? (componentsOf(node.value) ?? []) : undefined,
);
/**
 * The definition screenshot of a web node, when the test case has it. A vision node shows the
 * same cut around the box of its main component, once it has one.
 */
const shots = inject(TESTCASE_SCREENSHOTS, undefined);
const screenshot = computed(() => {
  const id = node.value?.screenshot_id;
  const shot = id === undefined ? undefined : shots?.byId.value.get(id);
  if (shot === undefined || props.data.category === "web") return shot;
  const main = components.value?.[0];
  return main === undefined ? undefined : { ...shot, control_rect: main.rect };
});
/** Where a run will differ from the picture of a vision node: one sentence for each difference. */
const captureWarnings = inject(CAPTURE_WARNINGS, undefined);
// The same empty list each time, so a node without warnings is not drawn again after a change.
const NO_WARNINGS: readonly string[] = [];
const warnings = computed(() => captureWarnings?.value.get(props.id) ?? NO_WARNINGS);

/**
 * A run can wait before a node that the flow goes through, and before a group: not before a
 * comment, a reroute point or a node without execution pins, which the flow never reaches.
 */
const breakpoints = inject(CANVAS_BREAKPOINTS, undefined);
const breakable = computed(
  () =>
    breakpoints !== undefined &&
    (props.type === GROUP_TYPE ||
      (!reroute.value && props.data.pins.some((pin) => pin.kind === "exec"))),
);
const breakpoint = computed(() => breakpoints?.boxes.value.has(props.id) === true);

function resized({ params }: OnResizeEnd): void {
  resize(props.id, params);
}

/**
 * Where the pins are. Vertical node: execution on top and at the bottom, data on the left and on
 * the right. Horizontal node: every input on the left, every output on the right.
 */
const sides = computed(() => {
  const pins = (kind: CanvasPin["kind"], side: CanvasPin["side"]): CanvasPin[] =>
    props.data.pins.filter((pin) => pin.kind === kind && pin.side === side);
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
</script>

<template>
  <div
    class="testcase-node"
    :class="{
      'testcase-node--vertical': vertical,
      'testcase-node--selected': selected,
      'testcase-node--problem': data.problem !== undefined,
      'testcase-node--far': far,
      'testcase-node--comment': comment !== undefined,
      'testcase-node--reroute': reroute,
    }"
    :data-category="data.category"
    :data-status="status"
    :data-difference="difference"
  >
    <NodeResizer
      v-if="comment !== undefined && !far"
      :is-visible="selected"
      :min-width="120"
      :min-height="60"
      @resize-end="resized"
    />
    <NodePins
      v-if="sides.top.length > 0"
      :node="id"
      :pins="sides.top"
      :position="Position.Top"
      :labels="!reroute"
      :far="far"
      :accepts="accepts"
    />
    <!-- A reroute point has no title and no names of pins: it is only a point on an edge. -->
    <header v-if="!reroute" class="testcase-node__title">
      <!-- The left edge of the header sets the breakpoint; a dot shows it. -->
      <button
        v-if="breakable"
        type="button"
        class="breakpoint-toggle nodrag nopan"
        data-test="node-breakpoint"
        :aria-pressed="breakpoint"
        :aria-label="t('debug.breakpoint', { name: data.title })"
        @click.stop="breakpoints?.toggle(id)"
        @dblclick.stop
      />
      <span
        class="testcase-node__name"
        :class="{ 'testcase-node__name--long': data.title.length > SHORT_NAME }"
        :title="data.title"
        >{{ data.title }}</span
      >
      <!-- The icon of the status comes from the style sheet, next to the word. -->
      <span v-if="status !== undefined" class="testcase-node__status" data-test="node-status">
        {{ statusLabel(status, t) }}
      </span>
      <span
        v-if="difference !== undefined"
        class="testcase-node__status"
        data-test="node-difference"
      >
        {{
          difference === "added"
            ? t("compare.added")
            : difference === "removed"
              ? t("compare.removed")
              : t("compare.changed")
        }}
      </span>
    </header>
    <!-- Under the node, outside its box: the size of the node stays as it is. -->
    <p
      v-if="note !== undefined && !far"
      class="testcase-node__note"
      role="note"
      data-test="node-note"
    >
      {{ note }}
    </p>
    <p v-if="comment !== undefined" class="testcase-node__comment">{{ comment }}</p>
    <p v-if="data.problem !== undefined" class="testcase-node__problem">
      {{ $t("canvas.unknown_node") }}
    </p>
    <!-- A call without a function asks for it here: its pins come with the function. -->
    <p v-if="functions?.length === 0" class="testcase-node__problem" data-test="node-no-function">
      {{ $t("canvas.no_function") }}
    </p>
    <div v-else-if="functions !== undefined" class="testcase-node__choice">
      <select
        class="node-literal nodrag nopan nokey"
        data-test="node-function"
        :aria-label="$t('canvas.choose_function')"
        @change="functionChosen"
        @keydown.stop
      >
        <option value="" disabled selected>{{ $t("canvas.choose_function") }}</option>
        <option v-for="one in functions" :key="one.id" :value="one.id">{{ one.name }}</option>
      </select>
    </div>
    <ScreenshotPicture
      v-if="screenshot !== undefined"
      class="testcase-node__thumbnail"
      data-test="node-thumbnail"
      :screenshot="screenshot"
      :src="far ? undefined : shots?.pictureOf(screenshot)"
      :label="components === undefined ? t('screenshots.thumbnail') : t('vision.thumbnail')"
      :max-height="40"
      crop
    />
    <p
      v-if="components !== undefined && components.length > 0"
      class="testcase-node__subs"
      data-test="node-subs"
    >
      {{ $t("vision.subs", { count: components.length - 1 }) }}
    </p>
    <!-- The icon comes from the style sheet; the word is read, and the sentences are its title. -->
    <p
      v-if="warnings.length > 0"
      class="testcase-node__warning"
      data-test="node-capture-warning"
      :title="warnings.join('\n')"
    >
      {{ $t("vision.context.mark", { count: warnings.length }) }}
    </p>
    <div v-if="sides.left.length + sides.right.length > 0" class="testcase-node__sides">
      <NodePins
        :node="id"
        :pins="sides.left"
        :position="Position.Left"
        :labels="!reroute"
        :far="far"
        :accepts="accepts"
      />
      <NodePins
        :node="id"
        :pins="sides.right"
        :position="Position.Right"
        :labels="!reroute"
        :far="far"
        :accepts="accepts"
      />
    </div>
    <p
      v-if="typeLine !== undefined"
      class="testcase-node__type"
      data-test="node-type-line"
      :title="typeLine"
    >
      {{ typeLine }}
    </p>
    <NodePins
      v-if="sides.bottom.length > 0"
      :node="id"
      :pins="sides.bottom"
      :position="Position.Bottom"
      :labels="!reroute"
      :far="far"
      :accepts="accepts"
    />
  </div>
</template>
