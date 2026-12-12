<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, ref, watch } from "vue";
import { HostError, type RuntimeSession } from "../host/index.js";
import {
  matching,
  networkOf,
  waterfall,
  type NetworkLog,
  type NetworkRequest,
} from "./report-media.js";

// The network log of the run as a table: one row for each request, with a filter and a
// waterfall of when each request began and how long it took. The runtime reads the log of the
// report and gives the rows; the page never reads the file.

const props = defineProps<{
  /** The file names of the artifacts of the report. */
  artifacts: readonly string[];
  session: RuntimeSession | undefined;
}>();
const { t } = useTranslation();

const recorded = computed(() => props.artifacts.includes("network.har"));

type Loaded = { readonly log: NetworkLog } | { readonly failure: string } | undefined;
const loaded = ref<Loaded>();

watch(
  () => props.session,
  async (session) => {
    loaded.value = undefined;
    if (!recorded.value || session === undefined) return;
    try {
      const log = networkOf(await session.request("report.network", {}));
      loaded.value =
        log === undefined ? { failure: t("report.panels.network.unreadable") } : { log };
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      loaded.value = { failure: error.message };
    }
  },
  { immediate: true },
);

const filter = ref("");
const requests = computed(() =>
  loaded.value !== undefined && "log" in loaded.value ? loaded.value.log.requests : [],
);
const shown = computed(() => matching(requests.value, filter.value));
const bars = computed(() => waterfall(shown.value));

type Phase = "blocked" | "dns" | "connect" | "ssl" | "send" | "wait" | "receive";
const phaseLabels: Record<Phase, string> = {
  blocked: t("report.panels.network.phase_names.blocked"),
  dns: t("report.panels.network.phase_names.dns"),
  connect: t("report.panels.network.phase_names.connect"),
  ssl: t("report.panels.network.phase_names.ssl"),
  send: t("report.panels.network.phase_names.send"),
  wait: t("report.panels.network.phase_names.wait"),
  receive: t("report.panels.network.phase_names.receive"),
};

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

/** The phases of a request, for the tooltip of its bar. */
function phasesOf(request: NetworkRequest): string {
  return Object.entries(phaseLabels)
    .flatMap(([phase, label]) => {
      const value = request.timings[phase];
      return value === undefined
        ? []
        : [t("report.panels.network.phase", { name: label, value: number.format(value) })];
    })
    .join("\n");
}

const failed = (request: NetworkRequest): boolean => request.status === 0 || request.status >= 400;
</script>

<template>
  <div class="network" data-test="report-network">
    <p v-if="!recorded" class="network__note" data-test="report-no-network">
      {{ t("report.panels.network.none") }}
    </p>
    <p v-else-if="session === undefined" class="network__note" role="status">
      {{ t("report.panels.no_runtime") }}
    </p>
    <p v-else-if="loaded === undefined" class="network__note">
      {{ t("report.panels.network.loading") }}
    </p>
    <p v-else-if="'failure' in loaded" class="network__note" role="alert">
      {{ t("report.panels.network.failed", { reason: loaded.failure }) }}
    </p>
    <template v-else>
      <div class="network__bar">
        <cv-search
          v-model="filter"
          class="network__filter"
          size="sm"
          data-test="report-network-filter"
          :label="t('report.panels.network.filter')"
          :placeholder="t('report.panels.network.filter_placeholder')"
          :clear-aria-label="t('report.panels.network.clear')"
        />
        <span class="network__count" role="status">
          {{ t("report.panels.network.shown", { shown: shown.length, count: requests.length }) }}
        </span>
      </div>
      <p v-if="loaded.log.truncated" class="network__note">
        {{ t("report.panels.network.truncated", { count: requests.length }) }}
      </p>
      <p class="network__note">{{ t("report.panels.network.clock") }}</p>
      <p v-if="shown.length === 0" class="network__note">
        {{ t("report.panels.network.nothing_matches") }}
      </p>
      <table v-else class="network__table">
        <thead>
          <tr>
            <th scope="col" class="network__number">{{ t("report.panels.network.start") }}</th>
            <th scope="col">{{ t("report.panels.network.method") }}</th>
            <th scope="col">{{ t("report.panels.network.url") }}</th>
            <th scope="col" class="network__number">{{ t("report.panels.network.status") }}</th>
            <th scope="col">{{ t("report.panels.network.type") }}</th>
            <th scope="col" class="network__number">{{ t("report.panels.network.size") }}</th>
            <th scope="col" class="network__number">{{ t("report.panels.network.time") }}</th>
            <th scope="col" class="network__waterfall">
              {{ t("report.panels.network.waterfall") }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(request, index) in shown"
            :key="index"
            data-test="report-request"
            :data-failed="failed(request)"
          >
            <td class="network__number">{{ number.format(request.start_ms) }}</td>
            <td>{{ request.method }}</td>
            <td class="network__url" :title="request.url">{{ request.url }}</td>
            <td class="network__number network__status">
              {{ request.status === 0 ? t("report.panels.network.no_answer") : request.status }}
            </td>
            <td>{{ request.mime_type ?? "" }}</td>
            <td class="network__number">
              {{ request.bytes === undefined ? "" : number.format(request.bytes) }}
            </td>
            <td class="network__number">{{ number.format(request.duration_ms) }}</td>
            <td class="network__waterfall">
              <span
                class="network__span"
                :title="phasesOf(request)"
                :style="{
                  left: `${bars[index]?.left ?? 0}%`,
                  width: `${bars[index]?.width ?? 0}%`,
                }"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </template>
  </div>
</template>

<style scoped>
.network {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-02);
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
}

.network__note {
  margin: 0;
  color: var(--cds-text-02);
}

.network__bar {
  display: flex;
  align-items: flex-end;
  gap: var(--cds-spacing-05);
}

.network__filter {
  max-width: 24rem;
}

.network__count {
  color: var(--cds-text-02);
  white-space: nowrap;
}

.network__table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.network__table th {
  position: sticky;
  top: 0;
  background: var(--cds-ui-background);
  font-weight: 600;
  text-align: left;
}

.network__table th,
.network__table td {
  padding: var(--cds-spacing-01) var(--cds-spacing-03);
  border-bottom: 1px solid var(--cds-ui-03);
  white-space: nowrap;
}

.network__table .network__number {
  width: 6rem;
  text-align: right;
}

.network__url {
  width: 40%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.network__waterfall {
  position: relative;
  width: 25%;
}

.network__span {
  position: absolute;
  top: 25%;
  min-width: 2px;
  height: 50%;
  background: var(--cds-interactive-01);
}

[data-failed="true"] .network__status {
  color: var(--cds-text-error);
}

[data-failed="true"] .network__span {
  background: var(--canvas-status-failed);
}
</style>
