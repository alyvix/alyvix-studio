<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, onMounted, useId, useTemplateRef } from "vue";

// The file that the user opened with Studio (a double click, "Open with", the command) could not
// be opened: what the file is, why, and what the user can do.

const props = defineProps<{
  name: string;
  /** The code of the refusal: of the host, of the runtime, or `unknown_file`. */
  code: string;
  /** The sentence of the runtime, for the refusals that have no text of their own. */
  reason: string;
}>();
const emit = defineEmits<{ close: []; open: [] }>();
const { t } = useTranslation();

/** Why the file was not opened, and what the user can do. */
const text = computed((): { why: string; todo: string } => {
  const reason = { reason: props.reason };
  switch (props.code) {
    case "alyvix4_file":
      return { why: t("file.given.alyvix4_file.why"), todo: t("file.given.alyvix4_file.todo") };
    case "file_not_found":
      return { why: t("file.given.file_not_found.why"), todo: t("file.given.file_not_found.todo") };
    case "file_not_readable":
      return {
        why: t("file.given.file_not_readable.why"),
        todo: t("file.given.file_not_readable.todo"),
      };
    case "format_too_new":
      return {
        why: t("file.given.format_too_new.why", reason),
        todo: t("file.given.format_too_new.todo"),
      };
    case "archive_invalid":
      return {
        why: t("file.given.archive_invalid.why", reason),
        todo: t("file.given.archive_invalid.todo"),
      };
    case "not_valid":
      return { why: t("file.given.not_valid.why"), todo: t("file.given.not_valid.todo") };
    case "unknown_file":
      return { why: t("file.given.unknown_file.why"), todo: t("file.given.unknown_file.todo") };
    default:
      return { why: props.reason, todo: t("file.given.other.todo") };
  }
});

const textId = useId();
const dialog = useTemplateRef("dialog");
onMounted(() => dialog.value?.querySelector("button")?.focus());
</script>

<template>
  <section
    ref="dialog"
    class="given-file"
    role="alertdialog"
    data-test="given-file-refusal"
    :aria-labelledby="textId"
    @keydown.esc="emit('close')"
  >
    <h2 :id="textId" class="given-file__title">{{ t("file.given.title", { name }) }}</h2>
    <p data-test="given-file-why">{{ text.why }}</p>
    <p data-test="given-file-todo">{{ text.todo }}</p>
    <div class="given-file__buttons">
      <cv-button kind="primary" size="sm" data-test="given-file-close" @click="emit('close')">
        {{ t("file.given.close") }}
      </cv-button>
      <cv-button kind="secondary" size="sm" data-test="given-file-open" @click="emit('open')">
        {{ t("file.given.open") }}
      </cv-button>
    </div>
  </section>
</template>

<style scoped>
.given-file {
  position: fixed;
  z-index: 50;
  top: var(--cds-spacing-09);
  left: 50%;
  display: grid;
  gap: var(--cds-spacing-05);
  width: min(36rem, 90vw);
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-04);
  border-left: 4px solid var(--cds-support-01);
  background: var(--cds-ui-01);
  color: var(--cds-text-01);
  transform: translateX(-50%);
  overflow-wrap: anywhere;
}

.given-file__title {
  font-size: 1rem;
  font-weight: 600;
}

.given-file__buttons {
  display: flex;
  gap: var(--cds-spacing-03);
}
</style>
