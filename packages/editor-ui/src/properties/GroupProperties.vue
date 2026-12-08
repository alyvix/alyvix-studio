<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type {
  GraphRef,
  Group,
  GroupChanges,
  MeasureSettings,
  TestcaseEditor,
} from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { ref, watch } from "vue";
import { MAX_NAME_LENGTH, measureWith, nameProblem } from "./fields.js";
import MeasureFields from "./MeasureFields.vue";
import ValueEditor from "./ValueEditor.vue";

// The properties of a group: its name, its time budget and its measure. Every change is the
// command `update_group`, so Undo takes it back.

const props = defineProps<{ editor: TestcaseEditor; graph: GraphRef; group: Group }>();

const { t } = useTranslation();

/** Why the last change of a field was not written, by field. */
const errors = ref<Partial<Record<string, string>>>({});
watch(
  () => props.group.id,
  () => (errors.value = {}),
);

function update(field: string, changes: GroupChanges): void {
  const result = props.editor.execute({
    type: "update_group",
    graph: props.graph,
    group: props.group.id,
    changes,
  });
  errors.value = { ...errors.value, [field]: result.ok ? undefined : result.message };
}

function setName(text: unknown): void {
  const name = typeof text === "string" ? text : "";
  const problem = nameProblem(name);
  if (problem === undefined) {
    update("name", { name });
    return;
  }
  errors.value = {
    ...errors.value,
    name:
      problem === "needed"
        ? t("properties.invalid.name_needed")
        : t("properties.invalid.too_long", { maximum: MAX_NAME_LENGTH }),
  };
}

function setMeasure(field: keyof MeasureSettings, value: unknown): void {
  update(`measure.${field}`, { measure: measureWith(props.group.measure, field, value) });
}
</script>

<template>
  <p class="properties__type" data-test="group-properties">{{ t("properties.group.title") }}</p>
  <ValueEditor
    kind="text"
    data-test="group-name"
    :label="t('properties.group.name')"
    :value="group.name"
    :error="errors['name']"
    @commit="setName"
  />
  <ValueEditor
    kind="integer"
    data-test="group-budget"
    :label="t('properties.group.budget')"
    :helper="t('properties.group.budget_help')"
    :minimum="0"
    :value="group.budget_ms"
    :error="errors['budget_ms']"
    @commit="
      (value: unknown) =>
        update('budget_ms', { budget_ms: typeof value === 'number' ? value : null })
    "
  />
  <MeasureFields scope :measure="group.measure" :errors="errors" @change="setMeasure" />
</template>
