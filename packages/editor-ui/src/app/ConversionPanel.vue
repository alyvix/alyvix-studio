<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import { notesByKind, type ConversionNote, type NoteKind } from "./conversion.js";
import { placeName } from "./names.js";

// The report of the conversion of an imported script: its notes, by kind, with the line of the
// script each one is about. A note about a node leads to it.

const props = defineProps<{ notes: readonly ConversionNote[]; model: TestcaseModel }>();
const emit = defineEmits<{ choose: [note: ConversionNote] }>();
const { t } = useTranslation();

const KIND_TITLES: Readonly<Record<NoteKind, string>> = {
  attention: t("import.report.attention"),
  code: t("import.report.code"),
  info: t("import.report.info"),
};

const groups = computed(() => notesByKind(props.notes));
const summary = computed(() => {
  const count = (kind: NoteKind): string =>
    String(props.notes.filter((note) => note.kind === kind).length);
  return t("import.report.summary", {
    attention: count("attention"),
    code: count("code"),
    info: count("info"),
  });
});

/** The runtime names only the node: the ids of a converted test case are not used twice. */
function placeOf(node: string): string {
  const graph = props.model.graphs.find((each) => each.node(node) !== undefined);
  return graph === undefined
    ? t("place.node_gone")
    : placeName(props.model, { graph: graph.ref.id, node }, t);
}
</script>

<template>
  <section class="conversion" data-test="conversion" :aria-label="t('import.report.label')">
    <h2 class="conversion__title">
      {{ t("import.report.label") }}
      <span class="conversion__summary" data-test="conversion-summary">{{ summary }}</span>
    </h2>
    <p v-if="notes.length === 0" class="conversion__note">{{ t("import.report.none") }}</p>
    <template v-for="group in groups" :key="group.kind">
      <template v-if="group.notes.length > 0">
        <h3 class="conversion__kind" :class="`conversion__kind--${group.kind}`">
          {{ KIND_TITLES[group.kind] }}
        </h3>
        <ul class="conversion__list">
          <li v-for="(note, index) in group.notes" :key="index">
            <button
              type="button"
              class="conversion__item"
              data-test="conversion-note"
              :data-kind="note.kind"
              :disabled="note.node === undefined"
              @click="emit('choose', note)"
            >
              <span class="conversion__line">
                {{
                  note.line === 0
                    ? t("import.report.whole")
                    : t("import.report.line", { line: String(note.line) })
                }}
              </span>
              <span>{{ note.message }}</span>
              <span v-if="note.node !== undefined" class="conversion__node">{{
                placeOf(note.node)
              }}</span>
            </button>
          </li>
        </ul>
      </template>
    </template>
  </section>
</template>

<style scoped>
.conversion {
  border-top: 1px solid var(--cds-ui-03);
  font-size: 0.875rem;
}

.conversion__title {
  position: sticky;
  top: 0;
  display: flex;
  flex-wrap: wrap;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  background: var(--cds-ui-background);
  font-size: 0.875rem;
  font-weight: 600;
}

.conversion__summary {
  color: var(--cds-text-02);
  font-weight: 400;
}

.conversion__note {
  padding: 0 var(--cds-spacing-05) var(--cds-spacing-03);
  color: var(--cds-text-02);
}

.conversion__kind {
  padding: var(--cds-spacing-03) var(--cds-spacing-05) var(--cds-spacing-01);
  font-size: 0.75rem;
  font-weight: 600;
}

.conversion__kind--attention {
  color: var(--cds-text-error);
}

.conversion__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.conversion__item {
  display: flex;
  gap: var(--cds-spacing-04);
  width: 100%;
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  border: 0;
  background: none;
  color: var(--cds-text-01);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.conversion__item:hover:not(:disabled) {
  background: var(--cds-hover-ui);
}

.conversion__item:disabled {
  cursor: default;
}

.conversion__item:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.conversion__line {
  min-width: 6rem;
  color: var(--cds-text-02);
}

.conversion__node {
  margin-left: auto;
  color: var(--cds-text-02);
}
</style>
