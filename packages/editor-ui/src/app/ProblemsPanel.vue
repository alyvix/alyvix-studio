<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import { placeName } from "./names.js";
import type { Problem } from "./testcase-documents.js";

// What the validation of the runtime found in the test case, and the warnings that Studio finds
// itself, which need no runtime and never refuse a run. A problem that names a node leads to it.

const props = defineProps<{
  /** The test case as it is now: it gives the names of the places. */
  model: TestcaseModel;
  problems: readonly Problem[];
  /** The warnings of the editor: the capture context of the vision nodes. */
  warnings: readonly Problem[];
  /** A runtime is there to check the test case. */
  hasRuntime: boolean;
  /** Why the last check could not be done; empty when it was done. */
  failure: string;
}>();

const { t } = useTranslation();
const checked = computed(() => props.hasRuntime && props.failure === "");
const shown = computed(() =>
  checked.value ? [...props.problems, ...props.warnings] : props.warnings,
);

const emit = defineEmits<{
  /** The user chose a problem that names a node. */
  choose: [problem: Problem];
}>();
</script>

<template>
  <section class="problems" data-test="problems" :aria-label="$t('problems.title')">
    <h2 class="problems__title">
      {{ $t("problems.title") }}
      <span v-if="checked" class="problems__count">{{ shown.length }}</span>
    </h2>
    <p v-if="!hasRuntime" class="problems__note">{{ $t("problems.no_runtime") }}</p>
    <p v-else-if="failure !== ''" class="problems__note" role="alert">
      {{ $t("problems.failed", { reason: failure }) }}
    </p>
    <p v-else-if="shown.length === 0" class="problems__note">{{ $t("problems.none") }}</p>
    <ul v-if="shown.length > 0" class="problems__list">
      <li v-for="(problem, index) in shown" :key="index">
        <button
          type="button"
          class="problems__item"
          :class="`problems__item--${problem.severity}`"
          data-test="problem"
          :disabled="problem.node === undefined"
          @click="emit('choose', problem)"
        >
          <span class="problems__severity">
            {{ problem.severity === "error" ? $t("problems.error") : $t("problems.warning") }}
          </span>
          <span>{{ problem.message }}</span>
          <span class="problems__place" data-test="problem-place">
            {{ placeName(model, problem, t) }}
          </span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.problems {
  max-height: 10rem;
  overflow: auto;
  border-top: 1px solid var(--cds-ui-03);
  font-size: 0.875rem;
}

.problems__title {
  position: sticky;
  top: 0;
  display: flex;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  background: var(--cds-ui-background);
  font-size: 0.875rem;
  font-weight: 600;
}

.problems__count {
  color: var(--cds-text-02);
  font-weight: 400;
}

.problems__note {
  padding: 0 var(--cds-spacing-05) var(--cds-spacing-03);
  color: var(--cds-text-02);
}

.problems__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.problems__item {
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

.problems__item:hover:not(:disabled) {
  background: var(--cds-hover-ui);
}

.problems__item:disabled {
  cursor: default;
}

.problems__item:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.problems__severity {
  min-width: 5rem;
  font-weight: 600;
}

.problems__item--error .problems__severity {
  color: var(--cds-text-error);
}

.problems__place {
  margin-left: auto;
  color: var(--cds-text-02);
}
</style>
