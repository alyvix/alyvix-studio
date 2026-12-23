<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { ReportContent, ReportSpan } from "@alyvix/graph-model";
import { stepOfSpan, stoppedIn, transactionsOf, type Replay } from "@alyvix/report-player";
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import { displayStatus } from "../app/run-record.js";
import { statusLabel, type NodeRunStatus } from "../canvas/run-status.js";

// The measures of the run side by side, as the classic list of a report shows them: the name,
// the state and the value of each one. A click takes the replay to the measure.

const props = defineProps<{ report: ReportContent; replay: Replay }>();
const { t } = useTranslation();

const transactions = computed(() => transactionsOf(props.report));
const stopped = computed(() => stoppedIn(props.report).spans);
const { timeline, current } = props.replay;

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function statusOf(span: ReportSpan): NodeRunStatus {
  return stopped.value.has(span.span_id) ? "stopped" : displayStatus(span.status);
}

function valueOf(span: ReportSpan): string {
  return span.duration_us === undefined
    ? t("report.panels.transactions.not_executed")
    : t("report.panels.milliseconds", { value: number.format(span.duration_us / 1000) });
}

function choose(span: ReportSpan): void {
  const index = stepOfSpan(timeline.value, span);
  if (index >= 0) props.replay.toStep(index);
}
</script>

<template>
  <div class="transactions" data-test="report-transactions">
    <p v-if="transactions.length === 0" class="transactions__note">
      {{ t("report.panels.transactions.none") }}
    </p>
    <ol v-else class="transactions__list" :aria-label="t('report.panels.transactions.title')">
      <li v-for="span in transactions" :key="span.span_id" class="transactions__item">
        <button
          type="button"
          class="transactions__button"
          data-test="report-transaction"
          :data-status="statusOf(span)"
          :aria-current="current?.span?.span_id === span.span_id ? 'step' : undefined"
          :disabled="stepOfSpan(timeline, span) < 0"
          :title="
            t('report.panels.transactions.item', {
              name: span.name,
              status: statusLabel(statusOf(span), t),
              value: valueOf(span),
            })
          "
          @click="choose(span)"
        >
          <span class="transactions__name">{{ span.name }}</span>
          <span class="transactions__box">
            <span class="transactions__state">{{ statusLabel(statusOf(span), t) }}</span>
            <span class="transactions__value">{{ valueOf(span) }}</span>
          </span>
        </button>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.transactions {
  height: 100%;
  overflow: auto;
}

.transactions__note {
  margin: 0;
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  color: var(--cds-text-02);
}

/* The names stand at an angle over the top of their buttons: the list keeps that room above them,
   10rem × sin 30° + 1.25rem × cos 30° − 1.25rem, so no name is cut by the top of the panel. At 30°
   the names and the bars fit the bottom panel at its default height, also with the scroll bar of
   a long list. */
.transactions__list {
  display: flex;
  box-sizing: border-box;
  align-items: flex-end;
  width: max-content;
  min-width: 100%;
  min-height: 100%;
  margin: 0;
  padding: 4.9rem var(--cds-spacing-09) var(--cds-spacing-03);
  list-style: none;
}

.transactions__item {
  flex: 0 0 5rem;
  min-width: 0;
}

.transactions__button {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  padding: 0;
  border: 0;
  border-bottom: 3px solid transparent;
  background: none;
  color: var(--cds-text-01);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}

.transactions__button:disabled {
  cursor: default;
}

.transactions__button[aria-current="step"] {
  border-bottom-color: var(--cds-interactive-01);
  background: var(--cds-selected-ui);
  font-weight: 600;
}

.transactions__button:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

/* The names stand at an angle, so a long name does not widen its column. */
.transactions__name {
  display: block;
  width: 10rem;
  height: 1.25rem;
  margin: 0 0 0.25rem 1.5rem;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  transform: rotate(-30deg);
  transform-origin: left bottom;
}

.transactions__box {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-01);
  align-self: stretch;
  padding: var(--cds-spacing-02);
  border-left: 4px solid var(--canvas-status-ok);
  background: var(--cds-ui-01);
}

[data-status="warning"] .transactions__box {
  border-left-color: var(--canvas-status-warning);
}

[data-status="critical"] .transactions__box {
  border-left-color: var(--canvas-status-critical);
}

[data-status="failed"] .transactions__box {
  border-left-color: var(--canvas-status-failed);
}

[data-status="stopped"] .transactions__box {
  border-left-color: var(--canvas-status-stopped);
}

[data-status="skipped"] .transactions__box {
  border-left-color: var(--canvas-status-skipped);
}

.transactions__value {
  white-space: nowrap;
}
</style>
