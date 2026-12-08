<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { GraphRef, TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, ref, useId, useTemplateRef } from "vue";
import { findNodes, type FoundNode } from "./find.js";

// The search for a node in every graph of the test case, in the top bar. Choosing a result shows
// the node on the canvas.

const props = defineProps<{ model: TestcaseModel }>();
const emit = defineEmits<{ choose: [found: FoundNode] }>();

const { t } = useTranslation();
const box = useTemplateRef("box");
const listId = useId();
const query = ref("");
const open = ref(false);
const active = ref(0);
const results = computed(() => (open.value ? findNodes(props.model, query.value) : []));

function graphName({ kind, id }: GraphRef): string {
  if (kind === "function") return props.model.function(id)?.name ?? id;
  return { main: t("graphs.main"), fail: t("graphs.fail"), exit: t("graphs.exit") }[id];
}

function choose(found: FoundNode | undefined): void {
  if (found === undefined) return;
  open.value = false;
  emit("choose", found);
}

function keyPressed(event: KeyboardEvent): void {
  const count = results.value.length;
  const moves: Partial<Record<string, number>> = {
    ArrowDown: (active.value + 1) % Math.max(count, 1),
    ArrowUp: (active.value - 1 + count) % Math.max(count, 1),
  };
  const next = moves[event.key];
  if (next !== undefined) {
    open.value = true;
    active.value = next;
  } else if (event.key === "Enter") {
    choose(results.value[active.value]);
  } else if (event.key === "Escape") {
    query.value = "";
    open.value = false;
  } else {
    return;
  }
  event.preventDefault();
}

function typed(): void {
  open.value = true;
  active.value = 0;
}

defineExpose({ focus: () => box.value?.focus() });
</script>

<template>
  <div class="node-finder">
    <input
      ref="box"
      v-model="query"
      type="search"
      class="node-finder__input"
      role="combobox"
      data-test="find-node"
      autocomplete="off"
      :placeholder="$t('find.placeholder')"
      :aria-label="$t('find.label')"
      :aria-expanded="open && query.trim() !== ''"
      :aria-controls="listId"
      :aria-activedescendant="results.length > 0 ? `${listId}-${active}` : undefined"
      @input="typed"
      @keydown="keyPressed"
      @blur="open = false"
    />
    <ul
      v-show="open && query.trim() !== ''"
      :id="listId"
      class="node-finder__results"
      role="listbox"
      :aria-label="$t('find.results')"
      data-test="found-nodes"
    >
      <li
        v-for="(found, index) in results"
        :id="`${listId}-${index}`"
        :key="`${found.graph.kind}:${found.graph.id}:${found.node}`"
        class="node-finder__result"
        role="option"
        :aria-selected="index === active"
        @mousedown.prevent="choose(found)"
      >
        <span>{{ found.title }}</span>
        <span class="node-finder__where">{{
          $t("find.where", { graph: graphName(found.graph), type: found.type })
        }}</span>
      </li>
      <li v-if="results.length === 0" class="node-finder__none" role="presentation">
        {{ $t("find.none") }}
      </li>
    </ul>
  </div>
</template>

<style scoped>
.node-finder {
  position: relative;
}

.node-finder__input {
  width: 16rem;
  padding: var(--cds-spacing-02) var(--cds-spacing-03);
  border: 0;
  border-bottom: 1px solid var(--cds-ui-04);
  background: var(--cds-field-01);
  color: var(--cds-text-01);
  font: inherit;
}

.node-finder__input:focus {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.node-finder__results {
  position: absolute;
  z-index: 20;
  top: 100%;
  left: 0;
  width: 24rem;
  max-height: 20rem;
  overflow: auto;
  margin: 0;
  padding: var(--cds-spacing-02) 0;
  border: 1px solid var(--cds-ui-03);
  background: var(--cds-ui-01);
  list-style: none;
}

.node-finder__result {
  display: flex;
  justify-content: space-between;
  gap: var(--cds-spacing-05);
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  cursor: pointer;
}

.node-finder__result[aria-selected="true"],
.node-finder__result:hover {
  background: var(--cds-hover-ui);
}

.node-finder__where,
.node-finder__none {
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.node-finder__none {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
}
</style>
