<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { canBeAdded, type GraphRef, type NodeCatalog } from "@alyvix/graph-model";
import { computed, ref, useId } from "vue";
import NodeList from "./NodeList.vue";
import { movedActive, nodeGroups, optionId } from "./palette.js";

// The palette: the node types of the catalog that the graph on the canvas can take, by category,
// with a search box. A node type is dragged to the canvas; with the keyboard, Enter adds the
// active one in the middle of the canvas.

const props = defineProps<{
  catalog: NodeCatalog;
  /** The graph on the canvas. */
  graph: GraphRef;
}>();

const emit = defineEmits<{
  /** Add a node of this type where the user looks on the canvas. */
  add: [type: string];
}>();

const prefix = useId();
const query = ref("");
const chosen = ref<string>();
const root = ref<HTMLElement>();
const groups = computed(() =>
  nodeGroups(props.catalog, query.value, ({ id }) => canBeAdded(id, props.graph)),
);
const types = computed(() => groups.value.flatMap((group) => group.nodes.map((node) => node.id)));
// The active item is the one the user chose, while the search still shows it.
const active = computed(() =>
  chosen.value !== undefined && types.value.includes(chosen.value) ? chosen.value : types.value[0],
);

function focusList(): void {
  root.value?.querySelector<HTMLElement>(".node-palette__list")?.focus();
}

function searchKey(event: KeyboardEvent): void {
  if (event.key !== "ArrowDown") return;
  event.preventDefault();
  focusList();
}

function listKey(event: KeyboardEvent): void {
  if (event.key === "Enter") {
    event.preventDefault();
    if (active.value !== undefined) emit("add", active.value);
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    root.value?.querySelector<HTMLElement>("input")?.focus();
    return;
  }
  const next = movedActive(types.value, active.value, event.key);
  if (next === undefined) return;
  event.preventDefault();
  chosen.value = next;
}
</script>

<template>
  <div ref="root" class="node-palette" data-test="palette">
    <cv-search
      v-model="query"
      class="node-palette__search"
      size="sm"
      :label="$t('palette.search')"
      :placeholder="$t('palette.search')"
      :clear-aria-label="$t('palette.clear')"
      @keydown="searchKey"
    />
    <NodeList
      class="node-palette__list"
      tabindex="0"
      :aria-label="$t('palette.list')"
      :aria-activedescendant="active === undefined ? undefined : optionId(prefix, active)"
      :groups="groups"
      :active="active"
      :id-prefix="prefix"
      draggable
      @pick="chosen = $event"
      @keydown="listKey"
    />
  </div>
</template>

<style scoped>
.node-palette {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  height: 100%;
}

.node-palette__search {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
}

.node-palette__list:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}
</style>
