<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import { MODIFIERS, type Modifier } from "./keys.js";

// The modifier keys held down during an action: a list such as ["Control", "Shift"].

const props = defineProps<{ label: string; value: unknown; error?: string | undefined }>();
const emit = defineEmits<{ commit: [modifiers: string[]] }>();
const { t } = useTranslation();

const chosen = computed(() =>
  Array.isArray(props.value)
    ? props.value.filter((item): item is string => typeof item === "string")
    : [],
);

const names: Readonly<Record<Modifier, () => string>> = {
  Alt: () => t("properties.key.alt"),
  Control: () => t("properties.key.control"),
  ControlOrMeta: () => t("properties.key.control_or_meta"),
  Meta: () => t("properties.key.meta"),
  Shift: () => t("properties.key.shift"),
};

function toggle(modifier: Modifier, on: boolean): void {
  const others = chosen.value.filter((item) => item !== modifier);
  // The modifiers keep a fixed order; a value the editor does not know stays at the end.
  const known = MODIFIERS.filter((item) => (item === modifier ? on : others.includes(item)));
  const unknown = others.filter((item) => !MODIFIERS.some((known) => known === item));
  emit("commit", [...known, ...unknown]);
}
</script>

<template>
  <fieldset class="modifiers-editor">
    <legend class="bx--label">{{ label }}</legend>
    <cv-checkbox
      v-for="modifier in MODIFIERS"
      :key="modifier"
      :value="modifier"
      :label="names[modifier]()"
      :data-test="`modifier-${modifier}`"
      :model-value="chosen.includes(modifier)"
      @update:model-value="(on: boolean) => toggle(modifier, on)"
    />
    <p v-if="error !== undefined" role="alert" class="modifiers-editor__error">{{ error }}</p>
  </fieldset>
</template>

<style scoped>
.modifiers-editor__error {
  color: var(--cds-text-error);
  font-size: 0.75rem;
}
</style>
