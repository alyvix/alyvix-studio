<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { onMounted, useId, useTemplateRef } from "vue";
import type { ScriptImport } from "./conversion.js";

// Before a Python file is imported: the user chooses whether it becomes nodes, or one Script node
// that runs it as it is.

defineProps<{ name: string }>();
const emit = defineEmits<{ choose: [choice: ScriptImport] }>();
const { t } = useTranslation();

const textId = useId();
const question = useTemplateRef("question");
// The question waits for an answer: the keyboard starts on it.
onMounted(() => question.value?.querySelector("button")?.focus());

const choices: readonly { choice: ScriptImport; label: string; help: string }[] = [
  { choice: "nodes", label: t("import.choice.nodes"), help: t("import.choice.nodes_help") },
  { choice: "script", label: t("import.choice.script"), help: t("import.choice.script_help") },
  { choice: "cancel", label: t("import.choice.cancel"), help: t("import.choice.cancel_help") },
];
</script>

<template>
  <section
    ref="question"
    class="script-choice"
    role="dialog"
    data-test="script-choice"
    :aria-labelledby="textId"
    @keydown.esc="emit('choose', 'cancel')"
  >
    <h2 class="script-choice__title">{{ t("import.choice.title", { name }) }}</h2>
    <p :id="textId">{{ t("import.choice.text") }}</p>
    <ul class="script-choice__choices">
      <li v-for="each in choices" :key="each.choice">
        <cv-button
          :kind="each.choice === 'nodes' ? 'primary' : 'secondary'"
          size="sm"
          :data-test="`script-choice-${each.choice}`"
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
.script-choice {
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
}

.script-choice__title {
  font-size: 1rem;
  font-weight: 600;
}

.script-choice__choices {
  display: grid;
  gap: var(--cds-spacing-03);
}

.script-choice__choices li {
  display: grid;
  grid-template-columns: 14rem 1fr;
  align-items: center;
  gap: var(--cds-spacing-05);
}
</style>
