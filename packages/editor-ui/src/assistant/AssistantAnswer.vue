<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { computed } from "vue";
import { answerBlocks } from "./answer.js";

// The text of an answer drawn with elements and text nodes only: no HTML of the answer reaches
// the page, so a link or a picture in it stays text and loads nothing.

const props = defineProps<{ text: string }>();
const blocks = computed(() => answerBlocks(props.text));
</script>

<template>
  <div class="answer">
    <template v-for="(block, index) in blocks" :key="index">
      <pre v-if="block.kind === 'code'" class="answer__code"><code>{{ block.text }}</code></pre>
      <p v-else-if="block.kind === 'paragraph'" class="answer__paragraph">
        <template v-for="(part, at) in block.parts" :key="at">
          <code v-if="part.kind === 'code'" class="answer__inline-code">{{ part.text }}</code>
          <strong v-else-if="part.kind === 'bold'">{{ part.text }}</strong>
          <template v-else>{{ part.text }}</template>
        </template>
      </p>
      <component
        :is="block.ordered ? 'ol' : 'ul'"
        v-else
        class="answer__list"
        :class="block.ordered ? 'answer__list--numbered' : 'answer__list--bullets'"
        :start="block.ordered ? block.start : undefined"
      >
        <li v-for="(item, number) in block.items" :key="number">
          <template v-for="(part, at) in item" :key="at">
            <code v-if="part.kind === 'code'" class="answer__inline-code">{{ part.text }}</code>
            <strong v-else-if="part.kind === 'bold'">{{ part.text }}</strong>
            <template v-else>{{ part.text }}</template>
          </template>
        </li>
      </component>
    </template>
  </div>
</template>

<style scoped>
.answer {
  justify-self: stretch;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-03);
  overflow-wrap: anywhere;
}

.answer__paragraph {
  white-space: pre-wrap;
}

.answer strong {
  font-weight: 600;
}

.answer__code,
.answer__inline-code {
  font-family: "IBM Plex Mono", monospace;
  font-size: 0.8125rem;
  background: var(--cds-field-01);
}

/* Code keeps its lines and indents: a long line scrolls instead of breaking. */
.answer__code {
  overflow-x: auto;
  padding: var(--cds-spacing-03);
  white-space: pre;
  overflow-wrap: normal;
}

.answer__inline-code {
  padding: 0 var(--cds-spacing-01);
}

/* An item reads as a paragraph does (Carbon gives a paragraph, not a list, the body size). */
.answer__list {
  padding-left: var(--cds-spacing-06);
  font-size: 1rem;
  line-height: 1.5;
}

.answer__list--bullets {
  list-style: disc;
}

.answer__list--numbered {
  list-style: decimal;
}
</style>
