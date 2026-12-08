<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { literalProblem } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, ref, watch } from "vue";
import { parseText, type TextProblem } from "./editors.js";
import {
  fieldsOf,
  LOCATOR_STRATEGIES,
  missingFields,
  ROLE_STATES,
  strategyOf,
  withField,
  withStrategy,
  type Locator,
  type LocatorField,
  type LocatorStrategy,
} from "./locator.js";

// A locator: its strategy and the fields of that strategy. The locator is sent only when it is
// complete and valid; until then the editor says what is missing. Other properties of the
// locator (filters, candidates) are kept as they are.

const props = defineProps<{ label: string; value: unknown; error?: string | undefined }>();
const emit = defineEmits<{ commit: [locator: Locator] }>();
const { t } = useTranslation();

type TextField = "role" | "name" | "value" | "level" | "nth";

const isRecord = (value: unknown): value is Locator =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const draft = ref<Locator>({ strategy: "role" });
const texts = ref<Partial<Record<TextField, string>>>({});
const problems = ref<Partial<Record<TextField, TextProblem>>>({});
/** Whether the user changed the draft: only then are missing fields shown. */
const touched = ref(false);
watch(
  () => props.value,
  (value) => {
    draft.value = isRecord(value) ? value : { strategy: "role" };
    texts.value = {};
    problems.value = {};
    touched.value = false;
  },
  { immediate: true },
);

const strategy = computed(() => strategyOf(draft.value));
const fields = computed(() => new Set<LocatorField>(fieldsOf(strategy.value)));
const missing = computed(() => new Set<string>(touched.value ? missingFields(draft.value) : []));
const invalid = computed(
  () =>
    touched.value &&
    missing.value.size === 0 &&
    literalProblem("locator", draft.value) !== undefined,
);
const pattern = computed(() => isRecord(draft.value["name"]));

const strategies = computed((): { id: LocatorStrategy; label: string }[] => {
  const labels: Readonly<Record<LocatorStrategy, string>> = {
    role: t("properties.locator.strategy_role"),
    text: t("properties.locator.strategy_text"),
    label: t("properties.locator.strategy_label"),
    placeholder: t("properties.locator.strategy_placeholder"),
    alt: t("properties.locator.strategy_alt"),
    title: t("properties.locator.strategy_title"),
    test_id: t("properties.locator.strategy_test_id"),
    css: t("properties.locator.strategy_css"),
    xpath: t("properties.locator.strategy_xpath"),
    frame: t("properties.locator.strategy_frame"),
  };
  return LOCATOR_STRATEGIES.map((id) => ({ id, label: labels[id] }));
});

const stateLabels = computed((): Readonly<Record<(typeof ROLE_STATES)[number], string>> => ({
  checked: t("properties.locator.checked"),
  disabled: t("properties.locator.disabled"),
  selected: t("properties.locator.selected"),
  expanded: t("properties.locator.expanded"),
  pressed: t("properties.locator.pressed"),
  include_hidden: t("properties.locator.include_hidden"),
}));

const valueLabel = computed(() => {
  switch (strategy.value) {
    case "test_id":
      return t("properties.locator.test_id");
    case "xpath":
      return t("properties.locator.xpath");
    case "frame":
      return t("properties.locator.frame");
    default:
      return t("properties.locator.css");
  }
});

function change(next: Locator): void {
  draft.value = next;
  touched.value = true;
  if (missingFields(next).length === 0 && literalProblem("locator", next) === undefined) {
    emit("commit", next);
  }
}

function textOf(field: TextField): string {
  const typed = texts.value[field];
  if (typed !== undefined) return typed;
  const value = draft.value[field];
  if (isRecord(value)) return typeof value["pattern"] === "string" ? value["pattern"] : "";
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function type(field: TextField, text: string): void {
  texts.value = { ...texts.value, [field]: text };
}

function commitText(field: TextField): void {
  const text = textOf(field);
  if (field === "level" || field === "nth") {
    const parsed = parseText("integer", text, field === "level" ? { minimum: 1 } : {});
    problems.value = {
      ...problems.value,
      [field]: parsed?.ok === false ? parsed.problem : undefined,
    };
    if (parsed?.ok !== false) change(withField(draft.value, field, parsed?.value));
    return;
  }
  const current = draft.value[field];
  const value =
    field === "name" && isRecord(current) && text !== "" ? { ...current, pattern: text } : text;
  change(withField(draft.value, field, value));
}

/** The name as a regular expression, or as a plain text again. */
function setPattern(on: boolean): void {
  const text = textOf("name");
  change({ ...draft.value, name: on ? { pattern: text } : text });
}

function setState(field: string, choice: string): void {
  change(
    withField(draft.value, field, choice === "yes" ? true : choice === "no" ? false : undefined),
  );
}

function stateOf(field: string): string {
  const value = draft.value[field];
  return value === true ? "yes" : value === false ? "no" : "any";
}

function messageOf(field: TextField): string | undefined {
  if (missing.value.has(field)) return t("properties.invalid.required");
  switch (problems.value[field]) {
    case "integer":
      return t("properties.invalid.integer");
    case "minimum":
      return t("properties.invalid.minimum", { minimum: 1 });
    default:
      return undefined;
  }
}

const message = computed(() => (invalid.value ? t("properties.invalid.locator") : props.error));
</script>

<template>
  <fieldset class="locator-editor">
    <legend class="bx--label">{{ label }}</legend>
    <cv-select
      data-test="locator-strategy"
      :label="t('properties.locator.strategy')"
      :model-value="strategy"
      @change="(chosen: LocatorStrategy) => change(withStrategy(draft, chosen))"
    >
      <cv-select-option v-for="choice in strategies" :key="choice.id" :value="choice.id">
        {{ choice.label }}
      </cv-select-option>
    </cv-select>

    <cv-text-input
      v-if="fields.has('role')"
      data-test="locator-role"
      :label="t('properties.locator.role')"
      :helper-text="t('properties.locator.role_help')"
      :model-value="textOf('role')"
      @update:model-value="(text: string) => type('role', text)"
      @change="commitText('role')"
    >
      <template v-if="messageOf('role') !== undefined" #invalid-message>
        <span role="alert">{{ messageOf("role") }}</span>
      </template>
    </cv-text-input>

    <template v-if="fields.has('name')">
      <cv-text-input
        data-test="locator-name"
        :label="strategy === 'role' ? t('properties.locator.name') : t('properties.locator.text')"
        :model-value="textOf('name')"
        @update:model-value="(text: string) => type('name', text)"
        @change="commitText('name')"
      >
        <template v-if="messageOf('name') !== undefined" #invalid-message>
          <span role="alert">{{ messageOf("name") }}</span>
        </template>
      </cv-text-input>
      <cv-checkbox
        value="pattern"
        :label="t('properties.locator.pattern')"
        :model-value="pattern"
        @update:model-value="setPattern"
      />
    </template>

    <cv-checkbox
      v-if="fields.has('exact')"
      value="exact"
      :label="t('properties.locator.exact')"
      :model-value="draft['exact'] === true"
      @update:model-value="
        (on: boolean) => change(withField(draft, 'exact', on ? true : undefined))
      "
    />

    <cv-text-input
      v-if="fields.has('level')"
      :label="t('properties.locator.level')"
      inputmode="numeric"
      :model-value="textOf('level')"
      @update:model-value="(text: string) => type('level', text)"
      @change="commitText('level')"
    >
      <template v-if="messageOf('level') !== undefined" #invalid-message>
        <span role="alert">{{ messageOf("level") }}</span>
      </template>
    </cv-text-input>

    <template v-for="state in ROLE_STATES" :key="state">
      <cv-select
        v-if="fields.has(state)"
        :label="stateLabels[state]"
        :model-value="stateOf(state)"
        @change="(choice: string) => setState(state, choice)"
      >
        <cv-select-option value="any">{{ t("properties.locator.state_any") }}</cv-select-option>
        <cv-select-option value="yes">{{ t("properties.locator.state_yes") }}</cv-select-option>
        <cv-select-option value="no">{{ t("properties.locator.state_no") }}</cv-select-option>
      </cv-select>
    </template>

    <cv-text-input
      v-if="fields.has('value')"
      data-test="locator-value"
      :label="valueLabel"
      :model-value="textOf('value')"
      @update:model-value="(text: string) => type('value', text)"
      @change="commitText('value')"
    >
      <template v-if="messageOf('value') !== undefined" #invalid-message>
        <span role="alert">{{ messageOf("value") }}</span>
      </template>
    </cv-text-input>

    <template v-if="fields.has('locator')">
      <LocatorEditor
        :label="t('properties.locator.inside')"
        :value="draft['locator']"
        @commit="(child: Locator) => change(withField(draft, 'locator', child))"
      />
      <p v-if="missing.has('locator')" role="alert" class="locator-editor__error">
        {{ t("properties.locator.inside_missing") }}
      </p>
    </template>

    <cv-text-input
      :label="t('properties.locator.nth')"
      :helper-text="t('properties.locator.nth_help')"
      inputmode="numeric"
      :model-value="textOf('nth')"
      @update:model-value="(text: string) => type('nth', text)"
      @change="commitText('nth')"
    >
      <template v-if="messageOf('nth') !== undefined" #invalid-message>
        <span role="alert">{{ messageOf("nth") }}</span>
      </template>
    </cv-text-input>

    <p v-if="message !== undefined" role="alert" class="locator-editor__error">{{ message }}</p>
  </fieldset>
</template>

<style scoped>
.locator-editor {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-04);
}

.locator-editor__error {
  color: var(--cds-text-error);
  font-size: 0.75rem;
}
</style>
