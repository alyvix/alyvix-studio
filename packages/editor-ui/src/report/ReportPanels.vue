<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { Node, ReportContent, ReportLog, ReportValue } from "@alyvix/graph-model";
import { logUntil, valuesAt, type NodeRef, type Replay } from "@alyvix/report-player";
import { useTranslation } from "i18next-vue";
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import type { RuntimeSession } from "../host/index.js";
import NetworkTable from "./NetworkTable.vue";
import { useReportPictures } from "./report-media.js";
import StepDetails from "./StepDetails.vue";
import type { GroupPlace } from "./group-runs.js";
import TransactionList from "./TransactionList.vue";
import VideoPanel from "./VideoPanel.vue";
import type { PictureUse, RunPictureRole } from "./vision-report.js";
import VisionList from "./VisionList.vue";

// The panels under the graph of a report: what the run knew at the moment of the replay (the
// step with its pictures and its measure, the values, the log), the video and the network log of
// the run, the list of its measures and the one of its vision nodes. They follow the replay and
// have no clock of their own.

type PanelTab = "step" | "values" | "log" | "video" | "network" | "transactions" | "vision";

const props = defineProps<{
  report: ReportContent;
  replay: Replay;
  /** The name of a node, as the graph shows it. */
  name: (step: NodeRef) => string;
  /** The definition screenshot of the node of a step, by its id. */
  definition: (step: NodeRef) => string | undefined;
  /** A node of the test case that ran. */
  nodeOf: (step: NodeRef) => Node | undefined;
  /** The group of a node of the run, or the group that a measure of a group is of. */
  group: (place: { graph?: string; node?: string; group?: string }) => GroupPlace | undefined;
  /** The runtime that loaded the report; undefined while it does not run. */
  session: RuntimeSession | undefined;
  /** The tab in front when the panels open. */
  first?: PanelTab | undefined;
  /** What the picture of the current step can become; undefined: nothing. */
  pictureUse: PictureUse | undefined;
}>();
const emit = defineEmits<{ "use-picture": [role: RunPictureRole] }>();
const { t } = useTranslation();

const tabs: readonly { id: PanelTab; label: string }[] = [
  { id: "step", label: t("report.panels.tabs.step") },
  { id: "values", label: t("report.panels.tabs.values") },
  { id: "log", label: t("report.panels.tabs.log") },
  { id: "video", label: t("report.panels.tabs.video") },
  { id: "network", label: t("report.panels.tabs.network") },
  { id: "transactions", label: t("report.panels.tabs.transactions") },
  { id: "vision", label: t("report.panels.tabs.vision") },
];
const tab = ref<PanelTab>(props.first ?? "step");
/** The tabs shown once: the video and the network log are read when their tab is first opened. */
const opened = ref(new Set<PanelTab>([tab.value]));
watch(tab, (shown) => opened.value.add(shown));

const pictures = useReportPictures(() => props.session);
const { moment, current } = props.replay;

const step = computed(() => current.value);
const values = computed(() => valuesAt(props.report, moment.value.run));
const log = computed(() => logUntil(props.report, moment.value.run));

const kindLabels: Record<ReportValue["kind"], string> = {
  variable: t("report.panels.values.kinds.variable"),
  output: t("report.panels.values.kinds.output"),
  text: t("report.panels.values.kinds.text"),
};
const sourceLabels: Record<ReportLog["source"], string> = {
  runtime: t("report.panels.log.sources.runtime"),
  browser_console: t("report.panels.log.sources.browser_console"),
  user: t("report.panels.log.sources.user"),
};
const levelLabels: Record<ReportLog["level"], string> = {
  debug: t("report.panels.log.levels.debug"),
  info: t("report.panels.log.levels.info"),
  warning: t("report.panels.log.levels.warning"),
  error: t("report.panels.log.levels.error"),
};

function textOf(value: ReportValue): string {
  const text = typeof value.value === "string" ? value.value : JSON.stringify(value.value);
  return value.truncated === true ? t("report.panels.values.cut", { value: text }) : text;
}

const seconds = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

// The last line written is the one of the moment: the log keeps it in view.
const logBox = useTemplateRef("logBox");
watch(
  () => log.value.length,
  async () => {
    await nextTick();
    logBox.value?.scrollTo({ top: logBox.value.scrollHeight });
  },
);
</script>

<template>
  <section class="report-panels" data-test="report-panels" :aria-label="t('report.panels.title')">
    <div class="report-panels__tabs" role="tablist" :aria-label="t('report.panels.title')">
      <button
        v-for="each in tabs"
        :key="each.id"
        type="button"
        role="tab"
        class="report-panels__tab"
        :data-test="`report-tab-${each.id}`"
        :aria-selected="tab === each.id"
        @click="tab = each.id"
      >
        {{ each.label }}
      </button>
    </div>
    <div v-show="tab === 'step'" class="report-panels__part" role="tabpanel">
      <StepDetails
        :report="report"
        :step="step"
        :name="step === undefined ? '' : name(step)"
        :definition="step === undefined ? undefined : definition(step)"
        :pictures="pictures"
        :runtime="session !== undefined"
        :use="pictureUse"
        @use-picture="(role) => emit('use-picture', role)"
      />
    </div>
    <div
      v-show="tab === 'values'"
      class="report-panels__part"
      role="tabpanel"
      data-test="report-values"
    >
      <p v-if="values.length === 0" class="report-panels__note">
        {{ t("report.panels.values.none") }}
      </p>
      <table v-else class="report-panels__table">
        <thead>
          <tr>
            <th scope="col">{{ t("report.panels.values.name") }}</th>
            <th scope="col">{{ t("report.panels.values.kind") }}</th>
            <th scope="col">{{ t("report.panels.values.type") }}</th>
            <th scope="col">{{ t("report.panels.values.value") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="value in values" :key="`${value.kind}:${value.name}`" data-test="report-value">
            <td>{{ value.name }}</td>
            <td>{{ kindLabels[value.kind] }}</td>
            <td>{{ value.type }}</td>
            <td class="report-panels__text">{{ textOf(value) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div
      v-show="tab === 'log'"
      ref="logBox"
      class="report-panels__part"
      role="tabpanel"
      data-test="report-log"
    >
      <p v-if="log.length === 0" class="report-panels__note">{{ t("report.panels.log.none") }}</p>
      <table v-else class="report-panels__table">
        <thead>
          <tr>
            <th scope="col" class="report-panels__number">{{ t("report.panels.log.time") }}</th>
            <th scope="col">{{ t("report.panels.log.source") }}</th>
            <th scope="col">{{ t("report.panels.log.level") }}</th>
            <th scope="col">{{ t("report.panels.log.message") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(line, index) in log"
            :key="index"
            data-test="report-log-line"
            :data-level="line.level"
          >
            <td class="report-panels__number">{{ seconds.format(line.offset_us / 1_000_000) }}</td>
            <td>{{ sourceLabels[line.source] }}</td>
            <td class="report-panels__level">{{ levelLabels[line.level] }}</td>
            <td class="report-panels__text">{{ line.message }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-show="tab === 'video'" class="report-panels__part" role="tabpanel">
      <VideoPanel
        v-if="opened.has('video')"
        :report="report"
        :session="session"
        :run="moment.run"
      />
    </div>
    <div v-show="tab === 'network'" class="report-panels__part" role="tabpanel">
      <NetworkTable v-if="opened.has('network')" :artifacts="report.artifacts" :session="session" />
    </div>
    <div v-show="tab === 'transactions'" class="report-panels__part" role="tabpanel">
      <TransactionList
        :report="report"
        :replay="replay"
        :group="group"
        :shown="tab === 'transactions'"
      />
    </div>
    <div v-show="tab === 'vision'" class="report-panels__part" role="tabpanel">
      <VisionList :report="report" :replay="replay" :name="name" :node-of="nodeOf" />
    </div>
  </section>
</template>

<style scoped>
.report-panels {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  border-top: 1px solid var(--cds-ui-03);
  background: var(--cds-ui-background);
}

.report-panels__tabs {
  display: flex;
}

.report-panels__tab {
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--cds-text-02);
  font: inherit;
  font-size: 0.875rem;
  cursor: pointer;
}

.report-panels__tab[aria-selected="true"] {
  border-bottom-color: var(--cds-interactive-01);
  color: var(--cds-text-01);
}

.report-panels__tab:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.report-panels__part {
  min-height: 0;
  overflow: auto;
  font-size: 0.875rem;
}

.report-panels__note {
  margin: 0;
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  color: var(--cds-text-02);
}

.report-panels__table {
  width: 100%;
  border-collapse: collapse;
}

.report-panels__table th {
  position: sticky;
  top: 0;
  background: var(--cds-ui-background);
  font-weight: 600;
  text-align: left;
}

.report-panels__table th,
.report-panels__table td {
  padding: var(--cds-spacing-01) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
  vertical-align: top;
}

.report-panels__table .report-panels__number {
  text-align: right;
  white-space: nowrap;
}

.report-panels__text {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

[data-level="error"] .report-panels__level {
  color: var(--cds-text-error);
}
</style>
