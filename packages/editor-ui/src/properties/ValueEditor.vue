<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, ref, watch } from "vue";
import { parseText, textOf, type EditorKind, type TextProblem } from "./editors.js";
import KeyEditor from "./KeyEditor.vue";
import LocatorEditor from "./LocatorEditor.vue";
import ModifiersEditor from "./ModifiersEditor.vue";
import SwitchToggle from "../app/SwitchToggle.vue";

// The editor of one value, chosen by its kind. It sends a value only when the text the user typed
// is one; `undefined` means that the user emptied the field.

const props = defineProps<{
  kind: EditorKind;
  label: string;
  value: unknown;
  /** The choices of an enum. */
  values?: readonly string[] | undefined;
  /** The name of a choice that is not shown as its value. */
  labels?: Readonly<Record<string, string>> | undefined;
  minimum?: number | undefined;
  maximum?: number | undefined;
  helper?: string | undefined;
  /** What an empty text field stands for. */
  placeholder?: string | undefined;
  /** Why the caller did not write the last value. */
  error?: string | undefined;
}>();

const emit = defineEmits<{ commit: [value: unknown] }>();
const { t } = useTranslation();

const draft = ref("");
const problem = ref<TextProblem>();
watch(
  () => [props.kind, props.value] as const,
  ([kind, value]) => {
    draft.value = textOf(kind, value);
    problem.value = undefined;
  },
  { immediate: true },
);

const message = computed((): string | undefined => {
  switch (problem.value) {
    case "integer":
      return t("properties.invalid.integer");
    case "number":
      return t("properties.invalid.number");
    case "minimum":
      return t("properties.invalid.minimum", { minimum: props.minimum });
    case "maximum":
      return t("properties.invalid.maximum", { maximum: props.maximum });
    case "json":
      return t("properties.invalid.json");
    default:
      return props.error;
  }
});

const helperText = computed(() =>
  props.kind === "duration" ? t("properties.value.milliseconds") : props.helper,
);
const listed = computed(
  () => typeof props.value === "string" && props.values?.includes(props.value) === true,
);
const isText = computed(() =>
  ["text", "integer", "float", "duration", "datetime"].includes(props.kind),
);
const isArea = computed(() => props.kind === "multiline" || props.kind === "json");

function commitText(): void {
  const parsed = parseText(props.kind, draft.value, {
    ...(props.minimum === undefined ? {} : { minimum: props.minimum }),
    ...(props.maximum === undefined ? {} : { maximum: props.maximum }),
  });
  problem.value = parsed?.ok === false ? parsed.problem : undefined;
  if (parsed === undefined) emit("commit", undefined);
  else if (parsed.ok) emit("commit", parsed.value);
}
</script>

<template>
  <cv-text-input
    v-if="isText"
    v-model="draft"
    class="value-editor"
    :label="label"
    :helper-text="helperText"
    :placeholder="placeholder"
    :inputmode="kind === 'text' || kind === 'datetime' ? undefined : 'decimal'"
    @change="commitText"
  >
    <template v-if="message !== undefined" #invalid-message>
      <span role="alert">{{ message }}</span>
    </template>
  </cv-text-input>
  <cv-text-area
    v-else-if="isArea"
    v-model="draft"
    class="value-editor"
    :label="label"
    :helper-text="kind === 'json' ? t('properties.value.json') : helper"
    @change="commitText"
  >
    <template v-if="message !== undefined" #invalid-message>
      <span role="alert">{{ message }}</span>
    </template>
  </cv-text-area>
  <div v-else-if="kind === 'boolean'" class="value-editor">
    <SwitchToggle
      small
      :label="label"
      :model-value="value === true"
      @update:model-value="(on: boolean) => emit('commit', on)"
    />
    <p v-if="message !== undefined" role="alert" class="value-editor__error">{{ message }}</p>
  </div>
  <cv-select
    v-else-if="kind === 'enum'"
    class="value-editor"
    :label="label"
    :helper-text="helper"
    :model-value="listed ? String(value) : undefined"
    @change="(chosen: string) => emit('commit', chosen)"
  >
    <cv-select-option v-if="!listed" value="" disabled selected>
      {{ t("properties.value.choose") }}
    </cv-select-option>
    <cv-select-option v-for="choice in values" :key="choice" :value="choice">
      {{ labels?.[choice] ?? choice }}
    </cv-select-option>
    <template v-if="message !== undefined" #invalid-message>
      <span role="alert">{{ message }}</span>
    </template>
  </cv-select>
  <LocatorEditor
    v-else-if="kind === 'locator'"
    :label="label"
    :value="value"
    :error="message"
    @commit="(locator: unknown) => emit('commit', locator)"
  />
  <KeyEditor
    v-else-if="kind === 'key'"
    :label="label"
    :value="value"
    :error="message"
    @commit="(key: string) => emit('commit', key)"
  />
  <ModifiersEditor
    v-else
    :label="label"
    :value="value"
    :error="message"
    @commit="(modifiers: string[]) => emit('commit', modifiers)"
  />
</template>

<style scoped>
.value-editor__error {
  color: var(--cds-text-error);
  font-size: 0.75rem;
}
</style>
