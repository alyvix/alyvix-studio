<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, ref, watch } from "vue";
import { joinKey, splitKey } from "./keys.js";
import ModifiersEditor from "./ModifiersEditor.vue";

// A key and the modifiers held down with it, written as one text: Control+Shift+A.

const props = defineProps<{ label: string; value: unknown; error?: string | undefined }>();
const emit = defineEmits<{ commit: [key: string] }>();
const { t } = useTranslation();

const parts = computed(() => splitKey(typeof props.value === "string" ? props.value : ""));
const key = ref("");
const empty = ref(false);
watch(
  parts,
  ({ key: written }) => {
    key.value = written;
    empty.value = false;
  },
  { immediate: true },
);

function commit(modifiers: readonly string[]): void {
  empty.value = key.value.trim() === "";
  if (!empty.value) emit("commit", joinKey(modifiers, key.value.trim()));
}

const message = computed(() => (empty.value ? t("properties.invalid.key") : props.error));
</script>

<template>
  <fieldset class="key-editor">
    <legend class="bx--label">{{ label }}</legend>
    <ModifiersEditor
      :label="t('properties.key.modifiers')"
      :value="parts.modifiers"
      @commit="commit"
    />
    <cv-text-input
      v-model="key"
      data-test="key"
      :label="t('properties.key.key')"
      :helper-text="t('properties.key.key_help')"
      @change="commit(parts.modifiers)"
    >
      <template v-if="message !== undefined" #invalid-message>
        <span role="alert">{{ message }}</span>
      </template>
    </cv-text-input>
  </fieldset>
</template>
