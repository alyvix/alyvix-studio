<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { Category } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { nextTick, watch } from "vue";
import { NODE_DRAG_TYPE, optionId, type NodeGroup } from "./palette.js";

// The node types of the palette and of the search menu, by category, as a list box. The parent
// moves the active item with the keyboard; a click picks an item.

const props = defineProps<{
  groups: readonly NodeGroup[];
  /** The type of the active item. */
  active: string | undefined;
  /** Makes the ids of the items unique in the page. */
  idPrefix: string;
  /** Items can be dragged to the canvas. */
  draggable: boolean;
}>();

const emit = defineEmits<{
  pick: [type: string];
}>();

const { t } = useTranslation();
const categoryTitles: Readonly<Record<Category, string>> = {
  web: t("palette.category.web"),
  vision: t("palette.category.vision"),
  flow: t("palette.category.flow"),
  data: t("palette.category.data"),
  perf: t("palette.category.perf"),
  code: t("palette.category.code"),
  util: t("palette.category.util"),
};

function dragStarted(event: DragEvent, type: string): void {
  if (event.dataTransfer === null) return;
  event.dataTransfer.setData(NODE_DRAG_TYPE, type);
  event.dataTransfer.effectAllowed = "copy";
}

// The active item stays in sight while the arrows move it.
watch(
  () => props.active,
  (type) =>
    void nextTick(() => {
      if (type === undefined) return;
      document.getElementById(optionId(props.idPrefix, type))?.scrollIntoView({ block: "nearest" });
    }),
);
</script>

<template>
  <div role="listbox" class="node-list">
    <p v-if="groups.length === 0" class="node-list__empty">{{ $t("palette.empty") }}</p>
    <div
      v-for="group in groups"
      :key="group.category"
      role="group"
      :aria-labelledby="`${idPrefix}-category-${group.category}`"
    >
      <div
        :id="`${idPrefix}-category-${group.category}`"
        role="presentation"
        class="node-list__category"
      >
        {{ categoryTitles[group.category] }}
      </div>
      <div
        v-for="node in group.nodes"
        :id="optionId(idPrefix, node.id)"
        :key="node.id"
        role="option"
        class="node-list__item"
        :aria-selected="node.id === active"
        :data-type="node.id"
        :data-category="group.category"
        :title="node.description"
        :draggable="draggable"
        @dragstart="dragStarted($event, node.id)"
        @click="emit('pick', node.id)"
      >
        {{ node.title }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.node-list {
  overflow-y: auto;
}

.node-list__empty {
  padding: var(--cds-spacing-03, 0.5rem) var(--cds-spacing-05, 1rem);
  color: var(--cds-text-02, inherit);
}

.node-list__category {
  padding: var(--cds-spacing-03, 0.5rem) var(--cds-spacing-05, 1rem) var(--cds-spacing-02, 0.25rem);
  color: var(--cds-text-02, inherit);
  font-size: 0.75rem;
  font-weight: 600;
}

.node-list__item {
  padding: var(--cds-spacing-02, 0.25rem) var(--cds-spacing-05, 1rem);
  border-left: 3px solid transparent;
  cursor: pointer;
  user-select: none;
}

.node-list__item:hover {
  background: var(--cds-hover-ui, rgb(141 141 141 / 12%));
}

.node-list__item[aria-selected="true"] {
  border-left-color: var(--cds-interactive-01, currentColor);
  background: var(--cds-selected-ui, rgb(141 141 141 / 20%));
}
</style>
