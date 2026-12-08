<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { NodeCatalog, NodeDescriptor } from "@alyvix/graph-model";
import { computed, onMounted, ref, useId } from "vue";
import NodeList from "../palette/NodeList.vue";
import { movedActive, nodeGroups, optionId } from "../palette/palette.js";
import { useMenuPlace } from "./menu.js";

// The search menu of the canvas: the user types a few letters of a node type and picks it with the
// arrows and Enter, or with the mouse.

const props = defineProps<{
  catalog: NodeCatalog;
  /** Where the menu opens, in pixels from the top left corner of the canvas. */
  x: number;
  y: number;
  /** Leaves out the node types that do not fit, for example those that cannot take an edge. */
  keep: (descriptor: NodeDescriptor) => boolean;
}>();

const emit = defineEmits<{
  choose: [type: string];
  close: [];
}>();

const prefix = useId();
const query = ref("");
const chosen = ref<string>();
const root = ref<HTMLElement>();
const input = ref<HTMLInputElement>();
const place = useMenuPlace(root, () => props);

const groups = computed(() => nodeGroups(props.catalog, query.value, props.keep));
const types = computed(() => groups.value.flatMap((group) => group.nodes.map((node) => node.id)));
const active = computed(() =>
  chosen.value !== undefined && types.value.includes(chosen.value) ? chosen.value : types.value[0],
);

onMounted(() => input.value?.focus());

function keyPressed(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    emit("close");
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    if (active.value !== undefined) emit("choose", active.value);
    return;
  }
  const next = movedActive(types.value, active.value, event.key);
  if (next === undefined) return;
  event.preventDefault();
  chosen.value = next;
}

// A click or a key outside the menu closes it.
function focusLeft(event: FocusEvent): void {
  if (!(event.relatedTarget instanceof Node && root.value?.contains(event.relatedTarget))) {
    emit("close");
  }
}
</script>

<template>
  <div
    ref="root"
    class="canvas-menu node-search-menu"
    role="dialog"
    :aria-label="$t('canvas.add_node')"
    data-test="node-search"
    :style="place"
    @focusout="focusLeft"
    @keydown.stop="keyPressed"
  >
    <input
      ref="input"
      v-model="query"
      class="node-search-menu__input"
      type="text"
      role="combobox"
      :aria-autocomplete="'list'"
      :aria-expanded="true"
      :aria-controls="`${prefix}-list`"
      :aria-activedescendant="active === undefined ? undefined : optionId(prefix, active)"
      :aria-label="$t('canvas.search_node')"
      :placeholder="$t('canvas.search_node')"
    />
    <NodeList
      :id="`${prefix}-list`"
      class="node-search-menu__list"
      :aria-label="$t('palette.list')"
      :groups="groups"
      :active="active"
      :id-prefix="prefix"
      :draggable="false"
      @pick="emit('choose', $event)"
      @mousedown.prevent
    />
  </div>
</template>
