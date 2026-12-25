<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { GraphRef, TestcaseEditor } from "@alyvix/graph-model";
import { ref } from "vue";
import type { NewNode } from "../canvas/adapter.js";
import OutlinePanel from "../outline/OutlinePanel.vue";
import NodePalette from "../palette/NodePalette.vue";
import ScreenshotsPanel from "../screenshots/ScreenshotsPanel.vue";

// The left panel of the window, with three tabs: the palette of node types, the outline of the
// test case and its definition screenshots. A tab that is not shown
// keeps its state.

withDefaults(
  defineProps<{
    editor: TestcaseEditor;
    /** The graph on the canvas. */
    graph: GraphRef;
    /** The code files of the test case, by their path in the archive. */
    code?: Readonly<Record<string, string>>;
  }>(),
  { code: () => ({}) },
);

const emit = defineEmits<{
  /** Add a node of this type, or this node, where the user looks on the canvas. */
  add: [node: string | NewNode];
  /** Show an event graph on the canvas. */
  show: [graph: GraphRef];
  openFunction: [id: string];
}>();

const tab = ref<"nodes" | "outline" | "screenshots">("nodes");
</script>

<template>
  <aside class="left-panel">
    <div class="left-panel__tabs" role="tablist">
      <button
        type="button"
        role="tab"
        class="left-panel__tab"
        data-test="left-nodes"
        :aria-selected="tab === 'nodes'"
        @click="tab = 'nodes'"
      >
        {{ $t("palette.title") }}
      </button>
      <button
        type="button"
        role="tab"
        class="left-panel__tab"
        data-test="left-outline"
        :aria-selected="tab === 'outline'"
        @click="tab = 'outline'"
      >
        {{ $t("outline.title") }}
      </button>
      <button
        type="button"
        role="tab"
        class="left-panel__tab"
        data-test="left-screenshots"
        :aria-selected="tab === 'screenshots'"
        @click="tab = 'screenshots'"
      >
        {{ $t("screenshots.title") }}
      </button>
    </div>
    <NodePalette
      v-show="tab === 'nodes'"
      role="tabpanel"
      :catalog="editor.model.catalog"
      :graph="graph"
      @add="emit('add', $event)"
    />
    <OutlinePanel
      v-show="tab === 'outline'"
      role="tabpanel"
      :editor="editor"
      :graph="graph"
      :code="code"
      @add="emit('add', $event)"
      @show="emit('show', $event)"
      @open-function="emit('openFunction', $event)"
    />
    <ScreenshotsPanel v-show="tab === 'screenshots'" role="tabpanel" :editor="editor" />
  </aside>
</template>

<style scoped>
.left-panel {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.left-panel__tabs {
  display: flex;
  /* At the smallest width of the panel the last tab goes to a second line rather than be cut off. */
  flex-wrap: wrap;
  border-bottom: 1px solid var(--cds-ui-03);
}

.left-panel__tab {
  flex: 1;
  padding: var(--cds-spacing-03);
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--cds-text-02);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
}

.left-panel__tab[aria-selected="true"] {
  border-bottom-color: var(--cds-interactive-01);
  color: var(--cds-text-01);
}

.left-panel__tab:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}
</style>
