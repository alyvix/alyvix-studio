<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { NodeCatalog } from "@alyvix/graph-model";
import NodePalette from "../palette/NodePalette.vue";

// The left panel of the window. For now it holds the palette of node types.

defineProps<{ catalog: NodeCatalog }>();

const emit = defineEmits<{
  /** Add a node of this type where the user looks on the canvas. */
  add: [type: string];
}>();
</script>

<template>
  <aside class="left-panel" :aria-label="$t('palette.title')">
    <h2 class="left-panel__title">{{ $t("palette.title") }}</h2>
    <NodePalette :catalog="catalog" @add="emit('add', $event)" />
  </aside>
</template>

<style scoped>
.left-panel {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  width: 16rem;
  min-height: 0;
  border-right: 1px solid var(--cds-ui-03);
}

.left-panel__title {
  padding: var(--cds-spacing-04) var(--cds-spacing-05) 0;
  font-size: 0.875rem;
  font-weight: 600;
}
</style>
