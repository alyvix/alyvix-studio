<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { onBeforeUnmount, shallowRef, useId } from "vue";
import type { UpdateAccess, UpdateNotice } from "../host/index.js";

// A newer version of Studio: a notice in a corner, which takes no focus from the work. Studio
// restarts only when the user chooses "Restart and update".

const props = defineProps<{ updates: UpdateAccess }>();
const { t } = useTranslation();

const notice = shallowRef<UpdateNotice | null>(null);
/** A button of the notice failed: the release page is the way left. */
const failed = shallowRef(false);

const listening = props.updates.onNotice((next) => (notice.value = next));
// Without the notice the window shows none; the error goes to the console.
void props.updates.current().then(
  (current) => (notice.value = current),
  (error: unknown) => console.error(error),
);
onBeforeUnmount(() => listening.dispose());

async function act(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    console.error(error);
    failed.value = true;
  }
}

const titleId = useId();
</script>

<template>
  <aside
    v-if="notice !== null"
    class="update-notice"
    data-test="update-notice"
    :aria-labelledby="titleId"
  >
    <h2 :id="titleId" class="update-notice__title">
      {{ t("updates.title", { version: notice.version }) }}
    </h2>
    <p data-test="update-why">
      {{ notice.mode === "install" ? t("updates.install_why") : t("updates.notify_why") }}
    </p>
    <details v-if="notice.notes !== ''" class="update-notice__notes">
      <summary>{{ t("updates.notes") }}</summary>
      <p data-test="update-notes">{{ notice.notes }}</p>
    </details>
    <p v-if="failed" role="alert" data-test="update-failed">
      {{ t("updates.failed") }}
    </p>
    <div class="update-notice__buttons">
      <cv-button
        v-if="notice.mode === 'install'"
        kind="primary"
        size="sm"
        data-test="update-restart"
        @click="act(() => updates.install())"
      >
        {{ t("updates.restart") }}
      </cv-button>
      <cv-button
        v-else
        kind="primary"
        size="sm"
        data-test="update-release-page"
        @click="act(() => updates.openReleasePage())"
      >
        {{ t("updates.release_page") }}
      </cv-button>
      <cv-button
        kind="secondary"
        size="sm"
        data-test="update-later"
        @click="act(() => updates.later())"
      >
        {{ t("updates.later") }}
      </cv-button>
    </div>
  </aside>
</template>

<style scoped>
.update-notice {
  position: fixed;
  z-index: 40;
  right: var(--cds-spacing-05);
  bottom: var(--cds-spacing-07);
  display: grid;
  gap: var(--cds-spacing-04);
  width: min(26rem, 90vw);
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-04);
  border-left: 4px solid var(--cds-interactive-01);
  background: var(--cds-ui-01);
  color: var(--cds-text-01);
  overflow-wrap: anywhere;
}

.update-notice__title {
  font-size: 1rem;
  font-weight: 600;
}

/* The notes keep their lines, and a long list scrolls inside the notice. */
.update-notice__notes p {
  max-height: 12rem;
  margin-top: var(--cds-spacing-03);
  overflow-y: auto;
  white-space: pre-line;
}

.update-notice__buttons {
  display: flex;
  gap: var(--cds-spacing-03);
}
</style>
