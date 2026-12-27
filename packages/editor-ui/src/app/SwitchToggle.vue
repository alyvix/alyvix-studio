<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useId } from "vue";

// A switch with the look of a Carbon toggle. The toggle component of Carbon gives its input the
// role "toggle", which does not exist, so a screen reader cannot tell what it is; this one is a
// checkbox with the role of a switch. The attributes go to the input (data-test, aria-*).

defineOptions({ inheritAttrs: false });
defineProps<{ label: string; small?: boolean }>();
const on = defineModel<boolean>({ required: true });
const id = useId();
</script>

<template>
  <div class="bx--form-item switch-toggle">
    <input
      :id="id"
      v-model="on"
      v-bind="$attrs"
      class="bx--toggle-input"
      :class="{ 'bx--toggle-input--small': small }"
      type="checkbox"
      role="switch"
    />
    <label class="bx--toggle-input__label" :for="id">
      {{ label }}
      <span class="bx--toggle__switch">
        <svg
          v-if="small"
          class="bx--toggle__check"
          width="6px"
          height="5px"
          viewBox="0 0 6 5"
          :aria-hidden="true"
        >
          <path d="M2.2 2.7L5 0 6 1 2.2 5 0 2.7 1 1.5z" />
        </svg>
      </span>
    </label>
  </div>
</template>

<style scoped>
/* The input is hidden and placed absolutely: here it stays in its own switch and scrolls with the
   panel. Placed in the window instead, it lies outside a scrolled panel, where the focus of a
   click would look for it. */
.switch-toggle {
  position: relative;
}
</style>
