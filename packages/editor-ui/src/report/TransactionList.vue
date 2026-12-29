<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { ReportContent, ReportSpan } from "@alyvix/graph-model";
import { stepOfSpan, stoppedIn, transactionsOf, type Replay } from "@alyvix/report-player";
import { useTranslation } from "i18next-vue";
import { computed, useTemplateRef, watch } from "vue";
import { displayStatus } from "../app/run-record.js";
import { statusLabel, type NodeRunStatus } from "../canvas/run-status.js";
import { chainName } from "../app/names.js";
import { groupRuns, type GroupPlace } from "./group-runs.js";

// The measures of the run side by side, as the classic list of a report shows them: the name,
// the state and the value of each one. A click takes the replay to the measure, and the list
// keeps the measure of the moment in view. The measures made inside a group stand on a bracket
// with the name of the group.

const props = defineProps<{
  report: ReportContent;
  replay: Replay;
  /** The group of a node of the run, or the group that a measure of a group is of. */
  group: (place: ReportSpan["ref"]) => GroupPlace | undefined;
  /** The list is on screen: behind another tab it has no size, and nothing to scroll. */
  shown: boolean;
}>();
const { t } = useTranslation();

const transactions = computed(() => transactionsOf(props.report));
const spans = computed(() => new Map(props.report.spans.map((span) => [span.span_id, span])));

/**
 * The group a measure was made in: the one of its node, after the group of what it was made
 * inside (a call of a function from a node of a group).
 */
function groupOf(span: ReportSpan): GroupPlace | undefined {
  const found: GroupPlace[] = [];
  let graph: string | undefined;
  let each: ReportSpan | undefined = span;
  // No span is deeper than the report has spans: a report that says so is not followed forever.
  for (let left = spans.value.size; each !== undefined && left > 0; left -= 1) {
    // The first span of a graph names every group of that graph around the measure.
    const place = each.ref.graph === graph ? undefined : props.group(each.ref);
    if (place !== undefined) {
      found.unshift(place);
      graph = each.ref.graph;
    }
    each = each.parent_span_id === null ? undefined : spans.value.get(each.parent_span_id);
  }
  return found.length === 0
    ? undefined
    : {
        key: found.map(({ key }) => key).join("\u0000"),
        name: chainName(found.map(({ name }) => name)),
      };
}

/** For each measure, its place on the bracket of its group; undefined outside a group. */
const brackets = computed(() => {
  const places: ({ name: string; count: number; first: boolean; last: boolean } | undefined)[] =
    transactions.value.map(() => undefined);
  for (const { name, from, count } of groupRuns(transactions.value, groupOf)) {
    for (let index = from; index < from + count; index += 1) {
      places[index] = { name, count, first: index === from, last: index === from + count - 1 };
    }
  }
  return places;
});
/** Only a run with groups keeps the room of the brackets under its measures. */
const grouped = computed(() => brackets.value.some((place) => place !== undefined));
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

function titleOf(span: ReportSpan, group: string | undefined): string {
  const said = { name: span.name, status: statusLabel(statusOf(span), t), value: valueOf(span) };
  return group === undefined
    ? t("report.panels.transactions.item", said)
    : t("report.panels.transactions.item_in_group", { ...said, group });
}

// The list follows the replay: the measure of the moment comes to the middle when it is at a
// border of the list or outside it. One measure of room on each side, so the next one is in
// view before the replay reaches it.
const list = useTemplateRef("list");
watch(
  [() => current.value?.span?.span_id, () => props.shown] as const,
  ([measure, shown]) => {
    const box = list.value;
    const item = box?.querySelector<HTMLElement>('[aria-current="step"]') ?? null;
    if (measure === undefined || !shown || box === null || item === null) return;
    const [around, own] = [box.getBoundingClientRect(), item.getBoundingClientRect()];
    if (own.left - own.width >= around.left && own.right + own.width <= around.right) return;
    const middle = own.left - around.left - (around.width - own.width) / 2;
    box.scrollTo({ left: box.scrollLeft + middle, behavior: "smooth" });
  },
  { flush: "post", immediate: true },
);
</script>

<template>
  <div ref="list" class="transactions" data-test="report-transactions">
    <p v-if="transactions.length === 0" class="transactions__note">
      {{ t("report.panels.transactions.none") }}
    </p>
    <ol
      v-else
      class="transactions__list"
      :class="{ 'transactions__list--grouped': grouped }"
      :aria-label="t('report.panels.transactions.title')"
    >
      <li v-for="(span, index) in transactions" :key="span.span_id" class="transactions__item">
        <button
          type="button"
          class="transactions__button"
          data-test="report-transaction"
          :data-status="statusOf(span)"
          :aria-current="current?.span?.span_id === span.span_id ? 'step' : undefined"
          :disabled="stepOfSpan(timeline, span) < 0"
          :title="titleOf(span, brackets[index]?.name)"
          @click="choose(span)"
        >
          <span class="transactions__name">{{ span.name }}</span>
          <span class="transactions__box">
            <span class="transactions__state">{{ statusLabel(statusOf(span), t) }}</span>
            <span class="transactions__value">{{ valueOf(span) }}</span>
          </span>
          <span
            v-if="grouped"
            class="transactions__group"
            :data-in="brackets[index] !== undefined"
            :data-first="brackets[index]?.first"
            :data-last="brackets[index]?.last"
          >
            <span
              v-if="brackets[index]?.first"
              class="transactions__group-name"
              data-test="report-transaction-group"
              :style="{ maxWidth: `${brackets[index].count * 5 - 1}rem` }"
            >
              {{ brackets[index].name }}
            </span>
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

/*
 * The brackets of the groups stand in the room under the measures, so the list is as high as
 * one without groups and still fits the panel at its default height.
 */
.transactions__list--grouped {
  padding-bottom: 0;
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
  background: none;
  color: var(--cds-text-01);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}

.transactions__button:disabled {
  cursor: default;
}

/* The measure of the moment: its whole name and its box, not the column under the name. */
.transactions__button[aria-current="step"] {
  font-weight: 600;
}

.transactions__button[aria-current="step"] .transactions__name,
.transactions__button[aria-current="step"] .transactions__box {
  background: var(--cds-selected-ui);
}

.transactions__button[aria-current="step"] .transactions__box {
  border-bottom-color: var(--cds-interactive-01);
}

.transactions__button:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

/* The names stand at an angle, so a long name does not widen its column. */
.transactions__name {
  display: block;
  box-sizing: border-box;
  width: max-content;
  max-width: 10rem;
  height: 1.25rem;
  margin: 0 0 0.25rem 1.25rem;
  padding: 0 0.25rem;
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
  border-bottom: 3px solid transparent;
  border-left: 4px solid var(--canvas-status-ok);
  background: var(--cds-ui-01);
}

/*
 * Under the measures of a group: a bracket that holds them together, with the name of the group
 * on its line, at its start. The name may be as long as the bracket, less its two ends.
 */
.transactions__group {
  position: relative;
  display: block;
  align-self: stretch;
  height: 0.75rem;
  font-weight: 400;
  text-align: left;
}

.transactions__group::before {
  position: absolute;
  inset: 0 0 auto;
  box-sizing: border-box;
  height: 0.4375rem;
  border: 0 solid var(--canvas-group-line);
  content: "";
}

.transactions__group[data-in="true"]::before {
  border-bottom-width: 2px;
}

.transactions__group[data-first="true"]::before {
  border-left-width: 2px;
}

.transactions__group[data-last="true"]::before {
  border-right-width: 2px;
}

/* Over the lines of the measures after it, which the name hides where it stands. */
.transactions__group-name {
  position: relative;
  z-index: 1;
  display: block;
  box-sizing: border-box;
  width: max-content;
  margin-left: var(--cds-spacing-03);
  padding: 0 var(--cds-spacing-02);
  overflow: hidden;
  background: var(--cds-ui-background);
  color: var(--cds-text-02);
  font-size: 0.6875rem;
  line-height: 0.75rem;
  text-overflow: ellipsis;
  white-space: nowrap;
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
