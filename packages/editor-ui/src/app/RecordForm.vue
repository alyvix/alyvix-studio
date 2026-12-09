<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { onMounted, ref, useTemplateRef } from "vue";

// What the user chooses before a new recording: the address the browser opens, and whether the
// user first brings the page to the right place and starts the recording in the page.

const props = defineProps<{ url: string }>();
const emit = defineEmits<{ record: [url: string, waitForUser: boolean]; cancel: [] }>();
const { t } = useTranslation();

const address = ref(props.url);
const waitForUser = ref(false);

const form = useTemplateRef("form");
onMounted(() => form.value?.querySelector<HTMLElement>("input")?.focus());
</script>

<template>
  <div
    ref="form"
    class="record-form"
    role="dialog"
    data-test="record-form"
    :aria-label="t('record.form.title')"
    @keydown.esc="emit('cancel')"
  >
    <h2 class="record-form__title">{{ t("record.form.title") }}</h2>
    <cv-text-input
      v-model="address"
      data-test="record-url"
      :label="t('record.form.url')"
      :helper-text="t('record.form.url_help')"
    />
    <cv-checkbox
      value="wait"
      data-test="record-wait"
      :label="t('record.form.wait')"
      :model-value="waitForUser"
      @update:model-value="(on: boolean) => (waitForUser = on)"
    />
    <p class="bx--form__helper-text">{{ t("record.form.wait_help") }}</p>
    <div class="record-form__buttons">
      <cv-button kind="secondary" size="sm" data-test="record-cancel" @click="emit('cancel')">
        {{ t("record.form.cancel") }}
      </cv-button>
      <cv-button
        kind="primary"
        size="sm"
        data-test="record-confirm"
        @click="emit('record', address.trim(), waitForUser)"
      >
        {{ t("record.start") }}
      </cv-button>
    </div>
  </div>
</template>

<style scoped>
.record-form {
  position: absolute;
  z-index: 20;
  top: 3rem;
  right: var(--cds-spacing-05);
  display: grid;
  gap: var(--cds-spacing-05);
  width: 24rem;
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-03);
  background: var(--cds-ui-01);
}

.record-form__title {
  font-size: 1rem;
  font-weight: 600;
}

.record-form__buttons {
  display: flex;
  justify-content: flex-end;
  gap: var(--cds-spacing-03);
}
</style>
