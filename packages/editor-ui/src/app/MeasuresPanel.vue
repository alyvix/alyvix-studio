<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import { statusLabel } from "../canvas/run-status.js";
import { spanName } from "./names.js";
import { displayStatus, type RunSpan, type RunState } from "./run-record.js";

// The measures the run reported, while it goes on and after it: every span that ended, but the
// span of the whole run, with its value, its limits and its state. A measure of a node leads to
// the node.

const props = defineProps<{ run: RunState | undefined }>();
const emit = defineEmits<{ choose: [span: RunSpan] }>();
const { t } = useTranslation();

const measures = computed(
  () => props.run?.spans.filter((span) => span.kind !== "run" && span.status !== "running") ?? [],
);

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
          v-for="span in measures"
          :key="span.id"
          data-test="measure"
          :data-status="displayStatus(span.status)"
        >
          <td>
            <button
              type="button"
              class="measures__name"
              :disabled="span.node === undefined"
              :style="{ paddingLeft: `${span.depth}rem` }"
              @click="emit('choose', span)"
            >
              {{ spanName(span, t) }}
            </button>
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

[data-status="failed"] .measures__state {
  color: var(--cds-text-error);
}
</style>
