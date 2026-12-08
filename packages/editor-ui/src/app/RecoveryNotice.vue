<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { onMounted, useId, useTemplateRef } from "vue";

// Offers the changes that an earlier session of Studio did not save, when Studio stopped without
// saving or discarding them.

const props = defineProps<{
  /** The name of the test case of the changes. */
  name: string;
  /** When the changes were kept, ISO 8601. */
  savedAt: string;
  /** The changes could not be opened. */
  failed: boolean;
}>();

const emit = defineEmits<{ restore: []; discard: [] }>();

const notice = useTemplateRef("notice");
// The question waits for an answer: the keyboard starts on it.
onMounted(() => notice.value?.querySelector("button")?.focus());

const when = new Date(props.savedAt).toLocaleString();
const textId = useId();
</script>

<template>
  <section
    ref="notice"
    class="recovery-notice"
    role="alertdialog"
    :aria-labelledby="textId"
    data-test="recovery-notice"
  >
    <p :id="textId">{{ $t("recovery.found", { name, when }) }}</p>
    <p v-if="failed" role="alert" class="recovery-notice__failure">
      {{ $t("recovery.not_valid") }}
    </p>
    <div class="recovery-notice__actions">
      <cv-button
        kind="primary"
        size="sm"
        data-test="recovery-restore"
        :disabled="failed"
        @click="emit('restore')"
      >
        {{ $t("recovery.restore") }}
      </cv-button>
      <cv-button kind="secondary" size="sm" data-test="recovery-discard" @click="emit('discard')">
        {{ $t("recovery.discard") }}
      </cv-button>
    </div>
  </section>
</template>

<style scoped>
.recovery-notice {
  position: fixed;
  z-index: 50;
  top: var(--cds-spacing-09);
  left: 50%;
  width: min(36rem, 90vw);
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-04);
  border-left: 4px solid var(--cds-support-04);
  background: var(--cds-ui-01);
  color: var(--cds-text-01);
  transform: translateX(-50%);
}

.recovery-notice__failure {
  margin-top: var(--cds-spacing-03);
  color: var(--cds-text-error);
}

.recovery-notice__actions {
  display: flex;
  gap: var(--cds-spacing-03);
  margin-top: var(--cds-spacing-05);
}
</style>
