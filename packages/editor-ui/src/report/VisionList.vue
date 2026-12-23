<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { Node, ReportContent, ReportSpan } from "@alyvix/graph-model";
import { stepOfSpan, type NodeRef, type Replay } from "@alyvix/report-player";
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import {
  visionStepsOf,
  type VisionOutcome,
  type VisionScore,
  type VisionStep,
} from "./vision-report.js";

// The vision nodes that the run reached, in its order: found or not, the best score of each
// template next to its threshold, and the time. A click takes the replay to the node.

const props = defineProps<{
  report: ReportContent;
  replay: Replay;
  /** The name of a node, as the graph shows it. */
  name: (ref: NodeRef) => string;
  /** A node of the test case that ran. */
  nodeOf: (ref: NodeRef) => Node | undefined;
}>();
const { t } = useTranslation();

const steps = computed(() => visionStepsOf(props.report, props.nodeOf));
const { timeline, current } = props.replay;

const outcomes: Record<VisionOutcome, string> = {
  found: t("report.panels.vision.found"),
  not_found: t("report.panels.vision.not_found"),
  failed: t("report.panels.vision.failed"),
  stopped: t("run.status.stopped"),
};

const decimals = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function scoreText({ score, threshold }: VisionScore): string {
  return threshold === undefined
    ? t("report.panels.vision.score_alone", { score: decimals.format(score) })
    : t("report.panels.vision.score", {
        score: decimals.format(score),
        threshold: decimals.format(threshold),
      });
}

/** The score reached the threshold and the search still found nothing: the colors may differ. */
function overThreshold(step: VisionStep, { score, threshold }: VisionScore): boolean {
  return step.outcome !== "found" && threshold !== undefined && score >= threshold;
}

function timeText({ time }: VisionStep): string {
  return time === undefined
    ? ""
    : t("report.panels.milliseconds", { value: number.format(time / 1000) });
}

function choose(span: ReportSpan): void {
  const index = stepOfSpan(timeline.value, span);
  if (index >= 0) props.replay.toStep(index);
}
</script>

<template>
  <div class="vision-list" data-test="report-vision">
    <p v-if="steps.length === 0" class="vision-list__note" data-test="report-vision-none">
      {{ t("report.panels.vision.none") }}
    </p>
    <table v-else class="vision-list__table">
      <caption class="vision-list__caption">
        {{
          t("report.panels.vision.caption")
        }}
      </caption>
      <thead>
        <tr>
          <th scope="col">{{ t("report.panels.vision.node") }}</th>
          <th scope="col">{{ t("report.panels.vision.result") }}</th>
          <th scope="col">{{ t("report.panels.vision.scores") }}</th>
          <th scope="col" class="vision-list__number">{{ t("report.panels.vision.time") }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="step in steps"
          :key="step.span.span_id"
          data-test="report-vision-step"
          :data-node="step.ref.node"
          :data-outcome="step.outcome"
          :aria-current="current?.span?.span_id === step.span.span_id ? 'step' : undefined"
        >
          <td>
            <button
              type="button"
              class="vision-list__node"
              data-test="report-vision-node"
              :disabled="stepOfSpan(timeline, step.span) < 0"
              @click="choose(step.span)"
            >
              {{ name(step.ref) }}
            </button>
          </td>
          <td data-test="report-vision-outcome">
            <span class="vision-list__outcome">{{ outcomes[step.outcome] }}</span>
            <span
              v-if="
                (step.outcome === 'failed' || step.outcome === 'not_found') &&
                step.span.error_message !== undefined
              "
              class="vision-list__why"
            >
              {{ step.span.error_message }}
            </span>
          </td>
          <td>
            <span v-if="step.scores.length === 0" class="vision-list__quiet">
              {{ t("report.panels.vision.no_score") }}
            </span>
            <ul v-else class="vision-list__scores">
              <li
                v-for="score in step.scores"
                :key="score.component?.id ?? ''"
                data-test="report-vision-score"
              >
                <template v-if="score.component !== undefined">
                  {{
                    score.component.main
                      ? t("report.panels.vision.main", {
                          name: score.component.name ?? score.component.id,
                        })
                      : t("report.panels.vision.component", {
                          name: score.component.name ?? score.component.id,
                        })
                  }}
                </template>
                {{ scoreText(score) }}
                <span v-if="overThreshold(step, score)" class="vision-list__why">
                  {{ t("report.panels.vision.colors") }}
                </span>
              </li>
            </ul>
          </td>
          <td class="vision-list__number" data-test="report-vision-time">{{ timeText(step) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.vision-list {
  height: 100%;
}

.vision-list__note {
  margin: 0;
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  color: var(--cds-text-02);
}

.vision-list__table {
  width: 100%;
  border-collapse: collapse;
}

.vision-list__caption {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  color: var(--cds-text-02);
  text-align: left;
}

.vision-list__table th {
  position: sticky;
  top: 0;
  background: var(--cds-ui-background);
  font-weight: 600;
  text-align: left;
}

.vision-list__table th,
.vision-list__table td {
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
  vertical-align: top;
}

.vision-list__table .vision-list__number {
  text-align: right;
  white-space: nowrap;
}

.vision-list__table tr[aria-current="step"] td {
  background: var(--cds-selected-ui);
}

.vision-list__node {
  padding: 0;
  border: 0;
  background: none;
  color: var(--cds-text-01);
  font: inherit;
  text-align: left;
  text-decoration: underline;
  cursor: pointer;
}

.vision-list__node:disabled {
  text-decoration: none;
  cursor: default;
}

.vision-list__node:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: 1px;
}

.vision-list__outcome {
  font-weight: 600;
}

[data-outcome="not_found"] .vision-list__outcome,
[data-outcome="failed"] .vision-list__outcome {
  color: var(--cds-text-error);
}

.vision-list__why,
.vision-list__quiet {
  display: block;
  color: var(--cds-text-02);
}

.vision-list__scores {
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
