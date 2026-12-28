<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import { statusLabel } from "../canvas/run-status.js";
import { groupNamesOf, spanName } from "./names.js";
import { displayStatus, type RunSpan, type RunState } from "./run-record.js";

// The measures the run reported, while it goes on and after it: every span that ended, but the
// span of the whole run, with its value, its limits and its state. A measure of a node leads to
// the node. A measure made inside a group has a line at its left and the name of the group.

const props = defineProps<{
  run: RunState | undefined;
  /** The test case as it is now: it gives the groups of the nodes. */
  model: TestcaseModel;
}>();
const emit = defineEmits<{ choose: [span: RunSpan] }>();
const { t } = useTranslation();

const measures = computed(() => {
  const spans = props.run?.spans ?? [];
  const groups = groupNamesOf(props.model, spans);
  return spans.flatMap((span, index) =>
    span.kind !== "run" && span.status !== "running" ? [{ span, group: groups[index] }] : [],
  );
});

const milliseconds = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const format = (value: number | undefined): string =>
  value === undefined ? "" : milliseconds.format(value);
</script>

<template>
  <section class="measures" data-test="measures" :aria-label="t('measures.title')">
    <p v-if="measures.length === 0" class="measures__note">{{ t("measures.none") }}</p>
    <table v-else class="measures__table">
      <thead>
        <tr>
          <th scope="col">{{ t("measures.name") }}</th>
          <th scope="col" class="measures__number">{{ t("measures.value") }}</th>
          <th scope="col" class="measures__number">{{ t("measures.warning") }}</th>
          <th scope="col" class="measures__number">{{ t("measures.critical") }}</th>
          <th scope="col">{{ t("measures.state") }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="{ span, group } in measures"
          :key="span.id"
          data-test="measure"
          :data-status="displayStatus(span.status)"
        >
          <td :data-grouped="group !== undefined || span.kind === 'group'">
            <button
              type="button"
              class="measures__name"
              :disabled="span.node === undefined"
              :style="{ paddingLeft: `${span.depth}rem` }"
              @click="emit('choose', span)"
            >
              {{ spanName(span, t) }}
            </button>
            <span
              v-if="group !== undefined"
              class="measures__group"
              data-test="measure-group"
              :title="t('run.panel.in_group', { group })"
            >
              {{ group }}
            </span>
          </td>
          <td class="measures__number" data-test="measure-value">{{ format(span.durationMs) }}</td>
          <td class="measures__number">{{ format(span.warningMs) }}</td>
          <td class="measures__number">{{ format(span.criticalMs) }}</td>
          <td class="measures__state">{{ statusLabel(displayStatus(span.status), t) }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
.measures {
  height: 100%;
  overflow: auto;
  font-size: 0.875rem;
}

.measures__note {
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  color: var(--cds-text-02);
}

.measures__table {
  width: 100%;
  border-collapse: collapse;
}

.measures__table th {
  position: sticky;
  top: 0;
  background: var(--cds-ui-background);
  font-weight: 600;
  text-align: left;
}

.measures__table th,
.measures__table td {
  padding: var(--cds-spacing-01) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
}

.measures__table .measures__number {
  text-align: right;
}

.measures__name {
  border: 0;
  background: none;
  color: var(--cds-text-01);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.measures__name:disabled {
  cursor: default;
}

.measures__name:focus-visible {
  outline: 2px solid var(--cds-focus);
}

/* The measures of a group: one line down their left side, and the name of the group after theirs. */
.measures__table td[data-grouped="true"] {
  box-shadow: inset 3px 0 0 var(--canvas-group-line);
}

.measures__group {
  margin-left: var(--cds-spacing-03);
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

[data-status="failed"] .measures__state {
  color: var(--cds-text-error);
}
</style>
