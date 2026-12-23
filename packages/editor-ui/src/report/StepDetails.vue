<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { ReportContent } from "@alyvix/graph-model";
import { detailsOf, type ReplayStep } from "@alyvix/report-player";
import { useTranslation } from "i18next-vue";
import { computed, ref } from "vue";
import { displayStatus } from "../app/run-record.js";
import { statusLabel } from "../canvas/run-status.js";
import type { ReportPictureKey, ReportPictures } from "./report-media.js";
import type { PictureUse, RunPictureRole } from "./vision-report.js";

// The step where the replay is: its pictures (the definition, the run, the annotation, and the
// definition and the run on top of each other with a slider), and its measure with its limits
// and details. On a step of a vision object, a picture of the run can become the screenshot of
// the node in the test case open in the editor.

const props = defineProps<{
  report: ReportContent;
  /** The step where the replay is; undefined before the first one. */
  step: ReplayStep | undefined;
  /** The name of the node of the step, as the graph shows it. */
  name: string;
  /** The definition screenshot of the node of the step, by its id. */
  definition: string | undefined;
  pictures: ReportPictures;
  /** False while the runtime does not run: the pictures cannot be read. */
  runtime: boolean;
  /** What a picture of the run of this step can become; undefined: nothing. */
  use: PictureUse | undefined;
}>();
const emit = defineEmits<{ "use-picture": [role: RunPictureRole] }>();
const { t } = useTranslation();

type PictureKind = "definition" | "on_success" | "on_failure" | "annotation";
type Choice = PictureKind | "compare";

/** The pictures of the step, by kind, in the order the user reads them. */
const available = computed(() => {
  const found = new Map<PictureKind, ReportPictureKey>();
  if (props.definition !== undefined) found.set("definition", { id: props.definition });
  const shots = props.step?.span?.screenshots;
  for (const kind of ["on_success", "on_failure", "annotation"] as const) {
    const frame = shots?.[kind];
    if (frame !== undefined) found.set(kind, { frame });
  }
  return found;
});

/** The picture of the run that is compared with the definition. */
const runPicture = computed(
  () => available.value.get("on_failure") ?? available.value.get("on_success"),
);

const choices = computed((): Choice[] => {
  const kinds = [...available.value.keys()];
  return available.value.has("definition") && runPicture.value !== undefined
    ? ["compare", ...kinds]
    : kinds;
});

/** What the user chose last; it stays for the next steps that have it. */
const chosen = ref<Choice>("compare");
const shown = computed(() =>
  choices.value.includes(chosen.value) ? chosen.value : choices.value[0],
);

/** How much of the width shows the definition, in percent. */
const split = ref(50);

function pictureOf(key: ReportPictureKey | undefined): { address?: string; failure?: string } {
  if (key === undefined) return {};
  const picture = props.pictures.pictureOf(key);
  return picture === undefined ? {} : picture;
}

const single = computed(() =>
  shown.value === undefined || shown.value === "compare"
    ? {}
    : pictureOf(available.value.get(shown.value)),
);
const compared = computed(() =>
  shown.value === "compare"
    ? {
        definition: pictureOf(available.value.get("definition")),
        run: pictureOf(runPicture.value),
      }
    : undefined,
);

/** The picture of the run that becomes the screenshot: the one shown, else the one compared. */
const usedRole = computed((): RunPictureRole | undefined => {
  if (shown.value === "on_success" || shown.value === "on_failure") return shown.value;
  if (available.value.has("on_failure")) return "on_failure";
  return available.value.has("on_success") ? "on_success" : undefined;
});

function usePicture(): void {
  if (usedRole.value !== undefined) emit("use-picture", usedRole.value);
}

const kindLabels: Record<Choice, string> = {
  compare: t("report.panels.kinds.compare"),
  definition: t("report.panels.kinds.definition"),
  on_success: t("report.panels.kinds.on_success"),
  on_failure: t("report.panels.kinds.on_failure"),
  annotation: t("report.panels.kinds.annotation"),
};

const sourceLabels: Record<"browser" | "wall", string> = {
  browser: t("report.panels.sources.browser"),
  wall: t("report.panels.sources.wall"),
};

const span = computed(() => props.step?.span);
/** How the node of the step ended; undefined when it has no measure. */
const status = computed(() => {
  if (props.step?.status === "stopped") return "stopped";
  return span.value === undefined ? undefined : displayStatus(span.value.status);
});
const details = computed(() =>
  span.value === undefined ? [] : detailsOf(props.report, span.value),
);

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const milliseconds = (value: number | undefined): string =>
  value === undefined ? "" : t("report.panels.milliseconds", { value: number.format(value) });
const ofMicroseconds = (value: number | undefined): string =>
  milliseconds(value === undefined ? undefined : value / 1000);
</script>

<template>
  <div class="step-details" data-test="report-step">
    <p v-if="step === undefined" class="step-details__note">{{ t("report.panels.no_step") }}</p>
    <template v-else>
      <div class="step-details__pictures">
        <div
          v-if="choices.length > 0"
          class="step-details__choices"
          role="radiogroup"
          :aria-label="t('report.panels.picture')"
        >
          <button
            v-for="choice in choices"
            :key="choice"
            type="button"
            role="radio"
            class="step-details__choice"
            :data-test="`report-picture-${choice}`"
            :aria-checked="shown === choice"
            @click="chosen = choice"
          >
            {{ kindLabels[choice] }}
          </button>
        </div>
        <p v-if="choices.length === 0" class="step-details__note" data-test="report-no-picture">
          {{ t("report.panels.no_picture") }}
        </p>
        <p v-else-if="!runtime" class="step-details__note" role="status">
          {{ t("report.panels.no_runtime") }}
        </p>
        <div v-else-if="compared !== undefined" class="step-details__frame">
          <p
            v-if="compared.definition.failure ?? compared.run.failure"
            class="step-details__note"
            role="alert"
          >
            {{
              t("report.panels.picture_failed", {
                reason: compared.definition.failure ?? compared.run.failure,
              })
            }}
          </p>
          <template v-else-if="compared.definition.address && compared.run.address">
            <div class="step-details__box" data-test="report-compare">
              <img
                class="step-details__image"
                :src="compared.run.address"
                :alt="t('report.panels.run_side')"
              />
              <img
                class="step-details__image step-details__image--over"
                :src="compared.definition.address"
                :alt="t('report.panels.definition_side')"
                :style="{ clipPath: `inset(0 ${100 - split}% 0 0)` }"
              />
              <span class="step-details__side">{{ t("report.panels.definition_side") }}</span>
              <span class="step-details__side step-details__side--run">
                {{ t("report.panels.run_side") }}
              </span>
              <input
                v-model.number="split"
                type="range"
                min="0"
                max="100"
                class="step-details__split"
                data-test="report-compare-split"
                :aria-label="t('report.panels.compare')"
              />
            </div>
          </template>
          <p v-else class="step-details__note">{{ t("report.panels.reading") }}</p>
        </div>
        <div v-else class="step-details__frame">
          <p v-if="single.failure !== undefined" class="step-details__note" role="alert">
            {{ t("report.panels.picture_failed", { reason: single.failure }) }}
          </p>
          <div v-else-if="single.address !== undefined" class="step-details__box">
            <img
              class="step-details__image"
              data-test="report-picture"
              :src="single.address"
              :alt="shown === undefined ? '' : kindLabels[shown]"
            />
          </div>
          <p v-else class="step-details__note">{{ t("report.panels.reading") }}</p>
        </div>
      </div>
      <!-- It scrolls when the step tells much: the keyboard reaches it too. -->
      <div
        class="step-details__measure"
        data-test="report-measure"
        role="region"
        tabindex="0"
        :aria-label="name"
      >
        <h3 class="step-details__name">{{ name }}</h3>
        <div v-if="use !== undefined && usedRole !== undefined" class="step-details__use">
          <template v-if="use.target === 'node'">
            <cv-button
              kind="secondary"
              size="sm"
              data-test="report-use-picture"
              :disabled="use.busy || !runtime"
              @click="usePicture"
            >
              {{ use.busy ? t("report.panels.use.busy") : t("report.panels.use.button") }}
            </cv-button>
            <p class="step-details__help" data-test="report-use-picture-help">
              {{
                t("report.panels.use.help", { picture: kindLabels[usedRole], testcase: use.open })
              }}
            </p>
          </template>
          <p v-else class="step-details__help" data-test="report-use-picture-note">
            {{
              use.target === "gone"
                ? t("report.panels.use.gone", { node: use.node, testcase: use.open })
                : t("report.panels.use.other", { ran: use.ran, testcase: use.open })
            }}
          </p>
          <p
            v-if="use.refusal !== ''"
            role="alert"
            class="step-details__refusal"
            data-test="report-use-picture-refusal"
          >
            {{ use.refusal }}
          </p>
        </div>
        <p v-if="span === undefined" class="step-details__note">
          {{ t("report.panels.not_measured", { name }) }}
        </p>
        <dl v-else class="step-details__facts">
          <dt>{{ t("report.panels.measure") }}</dt>
          <dd>{{ span.name }}</dd>
          <dt>{{ t("report.panels.value") }}</dt>
          <dd data-test="report-measure-value">{{ ofMicroseconds(span.duration_us) }}</dd>
          <template v-if="span.timing_source !== undefined">
            <dt>{{ t("report.panels.source") }}</dt>
            <dd>{{ sourceLabels[span.timing_source] }}</dd>
          </template>
          <template v-if="span.warning_ms !== undefined">
            <dt>{{ t("report.panels.warning") }}</dt>
            <dd>{{ milliseconds(span.warning_ms) }}</dd>
          </template>
          <template v-if="span.critical_ms !== undefined">
            <dt>{{ t("report.panels.critical") }}</dt>
            <dd>{{ milliseconds(span.critical_ms) }}</dd>
          </template>
          <template v-if="span.timeout_ms !== undefined">
            <dt>{{ t("report.panels.timeout") }}</dt>
            <dd>{{ milliseconds(span.timeout_ms) }}</dd>
          </template>
          <dt>{{ t("report.panels.state") }}</dt>
          <dd v-if="status !== undefined" :data-status="status">{{ statusLabel(status, t) }}</dd>
          <template v-if="span.error_message !== undefined && status !== 'stopped'">
            <dt>{{ t("report.panels.error") }}</dt>
            <dd>{{ span.error_message }}</dd>
          </template>
        </dl>
        <template v-if="span !== undefined && (details.length > 0 || span.attributes)">
          <h4 class="step-details__heading">{{ t("report.panels.details") }}</h4>
          <dl class="step-details__facts" data-test="report-details">
            <template v-for="detail in details" :key="detail.span_id">
              <dt>{{ detail.name }}</dt>
              <dd>{{ ofMicroseconds(detail.duration_us) }}</dd>
            </template>
            <template v-for="(value, key) in span.attributes" :key="key">
              <dt>{{ key }}</dt>
              <dd class="step-details__text">{{ value }}</dd>
            </template>
          </dl>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.step-details {
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: minmax(0, 3fr) minmax(16rem, 2fr);
  gap: var(--cds-spacing-05);
  height: 100%;
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  font-size: 0.875rem;
}

.step-details__measure {
  overflow: auto;
}

.step-details__note {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--cds-text-02);
}

.step-details__pictures {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-03);
  min-height: 0;
}

.step-details__choices {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cds-spacing-02);
}

.step-details__choice {
  padding: var(--cds-spacing-01) var(--cds-spacing-04);
  border: 1px solid var(--cds-ui-04);
  background: var(--cds-ui-background);
  color: var(--cds-text-01);
  font: inherit;
  cursor: pointer;
}

.step-details__choice[aria-checked="true"] {
  border-color: var(--cds-interactive-01);
  background: var(--cds-interactive-01);
  color: var(--cds-text-04);
}

.step-details__choice:focus-visible,
.step-details__split:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: 1px;
}

.step-details__measure:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

/* A picture takes the height of the panel, as far as the width lets it. */
.step-details__frame {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
}

.step-details__box {
  position: relative;
  flex: 1 1 0;
  width: fit-content;
  max-width: 100%;
  min-height: 0;
}

.step-details__image {
  display: block;
  height: 100%;
  max-width: 100%;
  border: 1px solid var(--cds-ui-03);
  object-fit: contain;
  object-position: left top;
}

/* The definition lies on the run with the same size, so the slider shows one or the other. */
.step-details__image--over {
  position: absolute;
  inset: 0;
  width: 100%;
}

.step-details__side {
  position: absolute;
  top: var(--cds-spacing-02);
  left: var(--cds-spacing-02);
  padding: 0 var(--cds-spacing-02);
  background: var(--cds-ui-background);
  font-size: 0.75rem;
}

.step-details__side--run {
  right: var(--cds-spacing-02);
  left: auto;
}

/* The slider lies on the bottom of the pictures, so it is as wide as they are. */
.step-details__split {
  position: absolute;
  right: 0;
  bottom: var(--cds-spacing-02);
  left: 0;
  width: 100%;
  margin: 0;
  accent-color: var(--cds-interactive-01);
}

.step-details__name {
  margin: 0 0 var(--cds-spacing-03);
  font-size: 1rem;
  font-weight: 600;
}

.step-details__use {
  display: grid;
  justify-items: start;
  gap: var(--cds-spacing-02);
  margin-bottom: var(--cds-spacing-04);
}

.step-details__help {
  margin: 0;
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.step-details__refusal {
  margin: 0;
  color: var(--cds-text-error);
}

.step-details__heading {
  margin: var(--cds-spacing-04) 0 var(--cds-spacing-02);
  font-size: 0.875rem;
  font-weight: 600;
}

.step-details__facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: var(--cds-spacing-01) var(--cds-spacing-04);
  margin: 0;
}

.step-details__facts dt {
  color: var(--cds-text-02);
}

.step-details__facts dd {
  margin: 0;
}

.step-details__text {
  overflow-wrap: anywhere;
}

[data-status="failed"] {
  color: var(--cds-text-error);
}
</style>
