<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, onMounted, useId, useTemplateRef } from "vue";
import type { BrowserState } from "../host/index.js";

// The browser of web pages is being checked or downloaded before a recording, the inspector or a
// run; or it could not be downloaded, and the dialog says why and what to do.

const props = defineProps<{ state: BrowserState }>();
const emit = defineEmits<{ cancel: []; retry: []; close: [] }>();
const { t } = useTranslation();

const text = computed((): { title: string; why: string; todo: string } => {
  const state = props.state;
  switch (state.kind) {
    case "checking":
      return { title: t("browser.checking.title"), why: t("browser.checking.why"), todo: "" };
    case "downloading":
      return {
        title: t("browser.downloading.title"),
        why: t("browser.downloading.why"),
        todo:
          state.percent === undefined || state.size === undefined
            ? t("browser.downloading.starting")
            : t("browser.downloading.progress", {
                percent: String(state.percent),
                size: state.size,
              }),
      };
    case "ready":
      return { title: t("browser.ready.title"), why: t("browser.ready.why"), todo: "" };
    default:
      switch (state.reason) {
        case "no_network":
          return {
            title: t("browser.failed.title"),
            why: t("browser.failed.no_network.why"),
            todo: t("browser.failed.no_network.todo"),
          };
        case "proxy":
          return {
            title: t("browser.failed.title"),
            why: t("browser.failed.proxy.why"),
            todo: t("browser.failed.proxy.todo"),
          };
        case "disk_full":
          return {
            title: t("browser.failed.title"),
            why: t("browser.failed.disk_full.why"),
            todo: t("browser.failed.disk_full.todo"),
          };
        case "stalled":
          return {
            title: t("browser.failed.title"),
            why: t("browser.failed.stalled.why"),
            todo: t("browser.failed.stalled.todo"),
          };
        default:
          return {
            title: t("browser.failed.title"),
            why: t("browser.failed.other.why"),
            todo: t("browser.failed.other.todo"),
          };
      }
  }
});

const working = computed(
  () => props.state.kind === "checking" || props.state.kind === "downloading",
);
const percent = computed(() =>
  props.state.kind === "downloading" ? props.state.percent : undefined,
);

const titleId = useId();
const dialog = useTemplateRef("dialog");
onMounted(() => dialog.value?.querySelector("button")?.focus());
</script>

<template>
  <section
    ref="dialog"
    class="browser-dialog"
    :class="{ 'browser-dialog--failed': state.kind === 'failed' }"
    :role="state.kind === 'failed' ? 'alertdialog' : 'dialog'"
    data-test="browser-dialog"
    :aria-labelledby="titleId"
    @keydown.esc="working ? emit('cancel') : emit('close')"
  >
    <h2 :id="titleId" class="browser-dialog__title">{{ text.title }}</h2>
    <p data-test="browser-why">{{ text.why }}</p>
    <template v-if="working">
      <progress
        class="browser-dialog__progress"
        :value="percent"
        max="100"
        :aria-label="text.title"
      ></progress>
      <p v-if="text.todo !== ''" role="status" data-test="browser-progress">
        {{ text.todo }}
      </p>
    </template>
    <p v-else-if="text.todo !== ''" data-test="browser-todo">{{ text.todo }}</p>
    <div class="browser-dialog__buttons">
      <cv-button
        v-if="working"
        kind="secondary"
        size="sm"
        data-test="browser-cancel"
        @click="emit('cancel')"
      >
        {{ t("browser.cancel") }}
      </cv-button>
      <template v-else>
        <cv-button
          v-if="state.kind === 'failed'"
          kind="primary"
          size="sm"
          data-test="browser-retry"
          @click="emit('retry')"
        >
          {{ t("browser.retry") }}
        </cv-button>
        <cv-button
          :kind="state.kind === 'failed' ? 'secondary' : 'primary'"
          size="sm"
          data-test="browser-close"
          @click="emit('close')"
        >
          {{ t("browser.close") }}
        </cv-button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.browser-dialog {
  position: fixed;
  z-index: 50;
  top: var(--cds-spacing-09);
  left: 50%;
  display: grid;
  gap: var(--cds-spacing-05);
  width: min(36rem, 90vw);
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-04);
  border-left: 4px solid var(--cds-interactive-01);
  background: var(--cds-ui-01);
  color: var(--cds-text-01);
  transform: translateX(-50%);
  overflow-wrap: anywhere;
}

.browser-dialog--failed {
  border-left-color: var(--cds-support-01);
}

.browser-dialog__title {
  font-size: 1rem;
  font-weight: 600;
}

.browser-dialog__progress {
  width: 100%;
  height: 0.5rem;
  accent-color: var(--cds-interactive-01);
}

.browser-dialog__buttons {
  display: flex;
  gap: var(--cds-spacing-03);
}
</style>
