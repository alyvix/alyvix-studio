<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { inject } from "vue";
import { parseText, textOf, type InlineLiteral } from "../properties/editors.js";
import { CANVAS_VIEW } from "./view.js";

// The small editor of a data input inside a node. It is drawn for every input without an edge,
// so it stays a plain element of the page. Pointer and keys stay in it: typing never moves,
// deletes or turns the node.

const props = defineProps<{ node: string; pin: string; label: string; literal: InlineLiteral }>();
const view = inject(CANVAS_VIEW);
const { t } = useTranslation();

function write(value: unknown): void {
  view?.setInput(props.node, props.pin, value === undefined ? null : { value });
}

function typed(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return;
  const parsed = parseText(props.literal.kind, event.target.value);
  if (parsed === undefined || parsed.ok) {
    write(parsed?.value);
    return;
  }
  // The typed text stays, and the status bar says why it was not written.
  view?.refuse(
    parsed.problem === "integer" ? t("properties.invalid.integer") : t("properties.invalid.number"),
  );
}

function chosen(event: Event): void {
  if (event.target instanceof HTMLSelectElement) write(event.target.value);
}

function checked(event: Event): void {
  if (event.target instanceof HTMLInputElement) write(event.target.checked);
}
</script>

<template>
  <select
    v-if="literal.kind === 'enum'"
    class="node-literal nodrag nopan nowheel nokey"
    :aria-label="label"
    :value="typeof literal.value === 'string' ? literal.value : ''"
    @change="chosen"
    @keydown.stop
  >
    <option v-if="!literal.values?.includes(String(literal.value))" value="" disabled></option>
    <option v-for="choice in literal.values" :key="choice" :value="choice">{{ choice }}</option>
  </select>
  <input
    v-else-if="literal.kind === 'boolean'"
    type="checkbox"
    class="node-literal node-literal--switch nodrag nopan nokey"
    :aria-label="label"
    :checked="literal.value === true"
    @change="checked"
    @keydown.stop
  />
  <input
    v-else
    class="node-literal nodrag nopan nokey"
    :aria-label="label"
    :inputmode="literal.kind === 'text' ? undefined : 'decimal'"
    :value="textOf(literal.kind, literal.value)"
    @change="typed"
    @keydown.stop
  />
</template>
