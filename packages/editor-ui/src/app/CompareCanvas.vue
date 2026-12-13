<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { TestcaseEditor, type GraphRef, type TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, provide, ref, useId } from "vue";
import { groupNodeId } from "../canvas/adapter.js";
import GraphCanvas from "../canvas/GraphCanvas.vue";
import type { NodeRunStatus } from "../canvas/run-status.js";
import {
  CANVAS_BREAKPOINTS,
  CAPTURE_WARNINGS,
  NODE_DIFFERENCES,
  RUN_STATUSES,
  type CanvasRendering,
  type NodeDifference,
} from "../canvas/view.js";
import type { ClipboardAccess } from "../host/index.js";

// One side of the compare of two revisions: a graph of one of them on a canvas that takes no
// changes, with the nodes that differ from the other revision marked.

const props = defineProps<{
  /** Says which revision this is, for the eye and for a screen reader. */
  title: string;
  model: TestcaseModel;
  graph: GraphRef;
  /** The marks of the nodes of `graph`, by node id. */
  differences: ReadonlyMap<string, NodeDifference>;
  rendering: CanvasRendering;
  clipboard: ClipboardAccess;
}>();
const { t } = useTranslation();
const titleId = useId();

// The canvas draws through an editor; its changes of the drawing stay in this view.
const editor = new TestcaseEditor(props.model);
const shown = computed(() => props.model.graph(props.graph) !== undefined);

// A revision is not run and has no breakpoints: what the window provides for its own canvas does
// not reach this one.
provide(RUN_STATUSES, ref<ReadonlyMap<string, NodeRunStatus>>(new Map()));
provide(CAPTURE_WARNINGS, ref<ReadonlyMap<string, readonly string[]>>(new Map()));
provide(CANVAS_BREAKPOINTS, undefined);

// A collapsed group is one box: it is marked when a node inside it differs.
provide(
  NODE_DIFFERENCES,
  computed(() => {
    const view = props.model.graph(props.graph);
    const marks = new Map(props.differences);
    for (const group of view?.groups ?? []) {
      const collapsed = view?.layout?.groups?.[group.id]?.collapsed === true;
      if (collapsed && group.nodes.some((node) => props.differences.has(node))) {
        marks.set(groupNodeId(group.id), "changed");
      }
    }
    return marks;
  }),
);

/** Why the canvas took no change, when the user tried one. */
const refusal = ref("");
</script>

<template>
  <section class="compare-canvas" :aria-labelledby="titleId">
    <h3 :id="titleId" class="compare-canvas__title">{{ title }}</h3>
    <p v-if="refusal !== ''" class="compare-canvas__note" role="status">{{ refusal }}</p>
    <GraphCanvas
      v-if="shown"
      class="compare-canvas__graph"
      running
      replay
      whole
      :editor="editor"
      :graph="graph"
      :rendering="rendering"
      :clipboard="clipboard"
      @refused="refusal = t('compare.no_changes')"
    />
    <p v-else class="compare-canvas__note" data-test="compare-missing">
      {{ t("compare.missing") }}
    </p>
  </section>
</template>

<style scoped>
.compare-canvas {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.compare-canvas__title {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
  font-size: 0.875rem;
  font-weight: 600;
}

.compare-canvas__note {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  color: var(--cds-text-02);
  font-size: 0.875rem;
}

.compare-canvas__graph {
  flex: 1 1 0;
  min-height: 0;
}

/* The nodes of a revision wait for no run: their border is not the dashed one of a run. */
.compare-canvas :deep(.testcase-node:not([data-difference="removed"])) {
  border-style: solid;
}
</style>
