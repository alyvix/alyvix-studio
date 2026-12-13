<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { onMounted, useId, useTemplateRef } from "vue";
import type { ConflictChoice, ServerConflict } from "./testcase-file.js";

// A save to the server found a newer revision there: the user sees who saved it and when, and
// chooses what happens to the changes.

const props = defineProps<{ conflict: ServerConflict; name: string }>();
const emit = defineEmits<{ choose: [choice: ConflictChoice]; compare: [] }>();
const { t } = useTranslation();

const when = props.conflict.savedAt === "" ? "" : new Date(props.conflict.savedAt).toLocaleString();
const textId = useId();
const notice = useTemplateRef("notice");
// The question waits for an answer: the keyboard starts on it.
onMounted(() => notice.value?.querySelector("button")?.focus());

const choices: readonly { choice: ConflictChoice; label: string; help: string }[] = [
  { choice: "mine", label: t("server.conflict.mine"), help: t("server.conflict.mine_help") },
  { choice: "theirs", label: t("server.conflict.theirs"), help: t("server.conflict.theirs_help") },
  { choice: "local", label: t("server.conflict.local"), help: t("server.conflict.local_help") },
  { choice: "cancel", label: t("server.conflict.later"), help: t("server.conflict.later_help") },
];
</script>

<template>
  <section
    ref="notice"
    class="server-conflict"
    role="alertdialog"
    data-test="server-conflict"
    :aria-labelledby="textId"
    @keydown.esc="emit('choose', 'cancel')"
  >
    <h2 class="server-conflict__title">{{ t("server.conflict.title") }}</h2>
    <p :id="textId">
      {{
        t("server.conflict.text", {
          who: conflict.savedBy ?? t("server.someone"),
          name,
          when,
        })
      }}
    </p>
    <ul class="server-conflict__choices">
      <li>
        <cv-button
          kind="tertiary"
          size="sm"
          data-test="server-conflict-compare"
          @click="emit('compare')"
        >
          {{ t("server.conflict.compare") }}
        </cv-button>
        <span class="bx--form__helper-text">{{ t("server.conflict.compare_help") }}</span>
      </li>
      <li v-for="each in choices" :key="each.choice">
        <cv-button
          :kind="each.choice === 'mine' ? 'primary' : 'secondary'"
          size="sm"
          :data-test="`server-conflict-${each.choice}`"
          @click="emit('choose', each.choice)"
        >
          {{ each.label }}
        </cv-button>
        <span class="bx--form__helper-text">{{ each.help }}</span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.server-conflict {
  position: fixed;
  z-index: 50;
  top: var(--cds-spacing-09);
  left: 50%;
  display: grid;
  gap: var(--cds-spacing-05);
  width: min(36rem, 90vw);
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-04);
  border-left: 4px solid var(--cds-support-03);
  background: var(--cds-ui-01);
  color: var(--cds-text-01);
  transform: translateX(-50%);
}

.server-conflict__title {
  font-size: 1rem;
  font-weight: 600;
}

.server-conflict__choices {
  display: grid;
  gap: var(--cds-spacing-03);
}

.server-conflict__choices li {
  display: grid;
  grid-template-columns: 14rem 1fr;
  align-items: center;
  gap: var(--cds-spacing-05);
}
</style>
