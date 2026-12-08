<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type {
  FunctionChanges,
  MeasureSettings,
  TestcaseEditor,
  TestcaseFunction,
} from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { reactive, ref, watch } from "vue";
import { MAX_NAME_LENGTH, measureWith, nameProblem } from "./fields.js";
import MeasureFields from "./MeasureFields.vue";
import ValueEditor from "./ValueEditor.vue";

// The properties of the function whose graph is on the canvas: its name, its description, its
// inputs and outputs and its measure. Every change is the command `update_function`, or
// `rename_function_pin` for the id of a pin. The inputs and outputs are the pins of the entry
// node, of the return nodes and of every node that calls the function: the commands change them
// all. The edges of a pin that is gone go with it; those of a pin with a new id stay.

const props = defineProps<{ editor: TestcaseEditor; id: string; definition: TestcaseFunction }>();

const { t } = useTranslation();

type Side = "inputs" | "outputs";
const sides: readonly Side[] = ["inputs", "outputs"];

/** Why the last change of a field was not written, by field. */
const errors = ref<Partial<Record<string, string>>>({});
/** The pin the user is writing for each side, before it is added. */
const drafts = reactive<Record<Side, { id: string; type: string }>>({
  inputs: { id: "", type: "string" },
  outputs: { id: "", type: "string" },
});
watch(
  () => props.id,
  () => {
    errors.value = {};
    for (const side of sides) drafts[side] = { id: "", type: "string" };
  },
);

/** Writes the changes; true when they were accepted. */
function update(field: string, changes: FunctionChanges): boolean {
  const result = props.editor.execute({ type: "update_function", function: props.id, changes });
  errors.value = { ...errors.value, [field]: result.ok ? undefined : result.message };
  return result.ok;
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
  update(`measure.${field}`, { measure: measureWith(props.definition.measure, field, value) });
}

function setType(side: Side, pin: string, type: unknown): void {
  if (typeof type !== "string") return;
  const pins = props.definition[side].map((one) =>
    one.id === pin ? { ...one, type: type.trim() } : one,
  );
  update(`${side}.${pin}`, { [side]: pins });
}

/** Another id for a pin: its edges and values follow it in every graph. */
function setId(side: Side, pin: string, id: unknown): void {
  if (typeof id !== "string") return;
  const result = props.editor.execute({
    type: "rename_function_pin",
    function: props.id,
    side,
    pin,
    id: id.trim(),
  });
  errors.value = { ...errors.value, [`${side}.${pin}.id`]: result.ok ? undefined : result.message };
}

function removePin(side: Side, pin: string): void {
  update(`${side}.${pin}`, { [side]: props.definition[side].filter((one) => one.id !== pin) });
}

function addPin(side: Side): void {
  const pin = { id: drafts[side].id.trim(), type: drafts[side].type.trim() };
  if (update(`${side}.new`, { [side]: [...props.definition[side], pin] })) {
    drafts[side] = { id: "", type: pin.type };
  }
}
</script>

<template>
  <p class="properties__type" data-test="function-properties">
    {{ t("properties.function.title") }}
  </p>
  <ValueEditor
    kind="text"
    data-test="function-name"
    :label="t('properties.function.name')"
    :value="definition.name"
    :error="errors['name']"
    @commit="setName"
  />
  <ValueEditor
    kind="multiline"
    data-test="function-description"
    :label="t('properties.function.description')"
    :value="definition.description ?? ''"
    :error="errors['description']"
    @commit="
      (text: unknown) =>
        update('description', {
          description: typeof text === 'string' && text !== '' ? text : null,
        })
    "
  />

  <section v-for="side in sides" :key="side" class="properties__section" :data-test="side">
    <h3 class="properties__heading">
      {{ side === "inputs" ? t("properties.function.inputs") : t("properties.function.outputs") }}
    </h3>
    <p v-if="definition[side].length === 0" class="properties__note">
      {{ t("properties.function.no_pins") }}
    </p>
    <ul v-else class="properties__pins">
      <li
        v-for="pin in definition[side]"
        :key="pin.id"
        class="properties__pin"
        :data-test="`${side}-${pin.id}`"
      >
        <ValueEditor
          kind="text"
          :data-test="`${side}-${pin.id}-id`"
          :label="t('properties.function.pin_id')"
          :value="pin.id"
          :error="errors[`${side}.${pin.id}.id`]"
          @commit="(id: unknown) => setId(side, pin.id, id)"
        />
        <ValueEditor
          kind="text"
          :data-test="`${side}-${pin.id}-type`"
          :label="t('properties.function.pin_type')"
          :value="pin.type"
          :error="errors[`${side}.${pin.id}`]"
          @commit="(type: unknown) => setType(side, pin.id, type)"
        />
        <cv-button
          kind="ghost"
          size="sm"
          :data-test="`remove-${side}-${pin.id}`"
          :aria-label="t('properties.function.remove_pin', { pin: pin.id })"
          @click="removePin(side, pin.id)"
        >
          {{ t("properties.function.remove") }}
        </cv-button>
      </li>
    </ul>
    <form class="properties__pin" @submit.prevent="addPin(side)">
      <cv-text-input
        v-model="drafts[side].id"
        :data-test="`new-${side}-id`"
        :label="t('properties.function.new_pin_id')"
      />
      <cv-text-input
        v-model="drafts[side].type"
        :data-test="`new-${side}-type`"
        :label="t('properties.function.pin_type')"
      />
      <cv-button kind="tertiary" size="sm" type="submit" :data-test="`add-${side}`">
        {{ t("properties.function.add") }}
      </cv-button>
    </form>
    <p class="bx--form__helper-text">{{ t("properties.function.pin_help") }}</p>
    <p v-if="errors[`${side}.new`] !== undefined" role="alert" class="properties__error">
      {{ errors[`${side}.new`] }}
    </p>
  </section>

  <MeasureFields scope :measure="definition.measure" :errors="errors" @change="setMeasure" />
</template>
