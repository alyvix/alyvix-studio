<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, onMounted, ref, useTemplateRef } from "vue";
import type { CapturedPicture, ReportPicture } from "../vision/vision-session.js";
import { completedPicture, type GivenContext } from "./vision-report.js";

// The question that comes when a report does not tell how a picture was taken: the user gives
// exactly the members that are missing, each with what it is and why a vision node needs it,
// starting from what Studio proposes. Nothing is guessed without the user seeing it.

const props = defineProps<{
  picture: ReportPicture;
  proposed: GivenContext;
  /** The name of the node that gets the picture. */
  node: string;
}>();
const emit = defineEmits<{ use: [picture: CapturedPicture]; cancel: [] }>();
const { t } = useTranslation();

const width = ref(props.proposed.width);
const height = ref(props.proposed.height);
const scale = ref(props.proposed.device_scale_factor);
const engine = ref(props.proposed.browser_engine);
const scheme = ref(props.proposed.color_scheme);
const locale = ref(props.proposed.locale);
const wrong = ref<string>();

const missing = computed(() => new Set(props.picture.missing));

const ENGINES = ["chromium", "firefox", "webkit"] as const;
const engineNames: Record<(typeof ENGINES)[number], string> = {
  chromium: t("report.capture.engines.chromium"),
  firefox: t("report.capture.engines.firefox"),
  webkit: t("report.capture.engines.webkit"),
};

function confirm(): void {
  const done = completedPicture(props.picture, {
    width: Number(width.value),
    height: Number(height.value),
    device_scale_factor: Number(scale.value),
    browser_engine: engine.value,
    color_scheme: scheme.value,
    locale: locale.value.trim(),
  });
  if (!("wrong" in done)) {
    emit("use", done);
    return;
  }
  const size = { width: props.picture.width, height: props.picture.height };
  const sentences: Record<typeof done.wrong, string> = {
    viewport: t("report.capture.wrong.viewport"),
    device_scale_factor: t("report.capture.wrong.device_scale_factor"),
    locale: t("report.capture.wrong.locale"),
    size: t("report.capture.wrong.size", size),
  };
  wrong.value = sentences[done.wrong];
}

const dialog = useTemplateRef("dialog");
onMounted(() => dialog.value?.querySelector<HTMLElement>("input, select")?.focus());
</script>

<template>
  <div
    ref="dialog"
    class="capture-question"
    role="dialog"
    data-test="capture-question"
    :aria-label="t('report.capture.title')"
    @keydown.esc="emit('cancel')"
  >
    <h2 class="capture-question__title">{{ t("report.capture.title") }}</h2>
    <p>{{ t("report.capture.intro", { node }) }}</p>
    <p class="bx--form__helper-text">{{ t("report.capture.proposed") }}</p>
    <fieldset
      v-if="missing.has('viewport')"
      class="capture-question__pair"
      data-test="capture-viewport"
    >
      <legend class="capture-question__legend">{{ t("report.capture.viewport") }}</legend>
      <p class="bx--form__helper-text">
        {{ t("report.capture.viewport_help", { width: picture.width, height: picture.height }) }}
      </p>
      <cv-number-input
        v-model="width"
        data-test="capture-width"
        :min="1"
        :label="t('report.capture.width')"
        :aria-label-for-up-button="t('report.capture.increase')"
        :aria-label-for-down-button="t('report.capture.decrease')"
      />
      <cv-number-input
        v-model="height"
        data-test="capture-height"
        :min="1"
        :label="t('report.capture.height')"
        :aria-label-for-up-button="t('report.capture.increase')"
        :aria-label-for-down-button="t('report.capture.decrease')"
      />
    </fieldset>
    <cv-number-input
      v-if="missing.has('device_scale_factor')"
      v-model="scale"
      data-test="capture-scale"
      step="0.25"
      :label="t('report.capture.scale')"
      :helper-text="t('report.capture.scale_help')"
      :aria-label-for-up-button="t('report.capture.increase')"
      :aria-label-for-down-button="t('report.capture.decrease')"
    />
    <cv-select
      v-if="missing.has('browser_engine')"
      data-test="capture-engine"
      :label="t('report.capture.engine')"
      :helper-text="t('report.capture.engine_help')"
      :model-value="engine"
      @change="(chosen: (typeof ENGINES)[number]) => (engine = chosen)"
    >
      <cv-select-option v-for="each in ENGINES" :key="each" :value="each">
        {{ engineNames[each] }}
      </cv-select-option>
    </cv-select>
    <cv-select
      v-if="missing.has('color_scheme')"
      data-test="capture-scheme"
      :label="t('report.capture.scheme')"
      :helper-text="t('report.capture.scheme_help')"
      :model-value="scheme"
      @change="(chosen: 'light' | 'dark') => (scheme = chosen)"
    >
      <cv-select-option value="light">{{ t("report.capture.light") }}</cv-select-option>
      <cv-select-option value="dark">{{ t("report.capture.dark") }}</cv-select-option>
    </cv-select>
    <cv-text-input
      v-if="missing.has('locale')"
      v-model="locale"
      data-test="capture-locale"
      :label="t('report.capture.locale')"
      :helper-text="t('report.capture.locale_help')"
    />
    <p
      v-if="wrong !== undefined"
      role="alert"
      class="capture-question__wrong"
      data-test="capture-wrong"
    >
      {{ wrong }}
    </p>
    <div class="capture-question__buttons">
      <cv-button kind="secondary" size="sm" data-test="capture-cancel" @click="emit('cancel')">
        {{ t("report.capture.cancel") }}
      </cv-button>
      <cv-button kind="primary" size="sm" data-test="capture-confirm" @click="confirm">
        {{ t("report.capture.confirm") }}
      </cv-button>
    </div>
  </div>
</template>

<style scoped>
.capture-question {
  position: absolute;
  z-index: 20;
  top: 3rem;
  left: 50%;
  display: grid;
  gap: var(--cds-spacing-05);
  width: min(36rem, 90vw);
  max-height: calc(100vh - 6rem);
  overflow: auto;
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-03);
  background: var(--cds-ui-01);
  transform: translateX(-50%);
}

.capture-question__title {
  font-size: 1rem;
  font-weight: 600;
}

.capture-question__pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--cds-spacing-03) var(--cds-spacing-05);
  margin: 0;
  padding: 0;
  border: 0;
}

.capture-question__pair > p {
  grid-column: 1 / -1;
}

.capture-question__legend {
  margin-bottom: var(--cds-spacing-03);
  font-size: 0.875rem;
  font-weight: 600;
}

.capture-question__wrong {
  color: var(--cds-text-error);
}

.capture-question__buttons {
  display: flex;
  justify-content: flex-end;
  gap: var(--cds-spacing-03);
}
</style>
