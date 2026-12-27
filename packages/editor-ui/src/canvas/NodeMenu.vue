<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { onMounted, ref } from "vue";
import { shownKey } from "../platform.js";
import { useMenuPlace, type MenuItem } from "./menu.js";

// The context menu of a node or of a group. Its items are the commands that need no other input.

const props = defineProps<{
  /** Where the menu opens, in pixels from the top left corner of the canvas. */
  x: number;
  y: number;
  items: readonly MenuItem[];
}>();

const emit = defineEmits<{
  choose: [item: string];
  close: [];
}>();

const root = ref<HTMLElement>();
const place = useMenuPlace(root, () => props);

function buttons(): HTMLElement[] {
  return [...(root.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
}

onMounted(() => buttons()[0]?.focus());

function keyPressed(event: KeyboardEvent): void {
  const all = buttons();
  const index = all.findIndex((item) => item === document.activeElement);
  const next: Partial<Record<string, number>> = {
    ArrowDown: (index + 1) % all.length,
    ArrowUp: (index - 1 + all.length) % all.length,
    Home: 0,
    End: all.length - 1,
  };
  if (event.key === "Escape" || event.key === "Tab") {
    event.preventDefault();
    emit("close");
  } else if (next[event.key] !== undefined) {
    event.preventDefault();
    all[next[event.key] ?? 0]?.focus();
  }
}

function focusLeft(event: FocusEvent): void {
  if (!(event.relatedTarget instanceof Node && root.value?.contains(event.relatedTarget))) {
    emit("close");
  }
}
</script>

<template>
  <ul
    ref="root"
    class="canvas-menu node-menu"
    role="menu"
    :aria-label="$t('canvas.node_menu')"
    data-test="node-menu"
    :style="place"
    @focusout="focusLeft"
    @keydown.stop="keyPressed"
  >
    <li v-for="item in props.items" :key="item.id" role="none">
      <button
        type="button"
        role="menuitem"
        class="node-menu__item"
        :data-test="item.id"
        :aria-keyshortcuts="item.key"
        :aria-disabled="item.unavailable !== undefined"
        @click="item.unavailable === undefined && emit('choose', item.id)"
      >
        <span>
          {{ item.label }}
          <small v-if="item.unavailable !== undefined" class="node-menu__reason">
            {{ item.unavailable }}
          </small>
        </span>
        <kbd v-if="item.key !== undefined">{{ shownKey(item.key) }}</kbd>
      </button>
    </li>
  </ul>
</template>
