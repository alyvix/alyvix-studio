<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import type { JsonValue } from "../host/index.js";
import { inputEditor } from "../properties/editors.js";
import ValueEditor from "../properties/ValueEditor.vue";
import type { PausedAt } from "./run-record.js";
import type { RunVariable, RunVariables } from "./run-variables.js";
import type { SentParameters } from "./testcase-run.js";

// The values of a run that waits at a node: its variables, which can be changed, the parameters
// the editor gave the run (a secret stays hidden), and the data pins of the node where it waits.

const props = defineProps<{
  values: RunVariables;
  paused: PausedAt | undefined;
  parameters: SentParameters | undefined;
  model: TestcaseModel;
}>();
const { t } = useTranslation();
const { variables, pins, notice } = props.values;

/** A value as the panel writes it; the runtime gives a secret as `***` and a picture as null. */
function shown(type: string | undefined, value: JsonValue | undefined): string {
  if (type === "secret") return t("variables.hidden");
  if (type === "image") return t("variables.picture");
  return typeof value === "string" ? value : JSON.stringify(value ?? null);
}

function helperOf(variable: RunVariable): string {
  return variable.function === undefined
    ? t("variables.of_type", { type: variable.type })
    : t("variables.of_function", {
        type: variable.type,
        name: props.model.function(variable.function)?.name ?? variable.function,
      });
}

function commit(variable: RunVariable, value: unknown): void {
  // An emptied field gives no value. The editors give only values that JSON can hold.
  if (value !== undefined) void props.values.change(variable, value as JsonValue);
}
</script>

<template>
  <section class="variables-panel" data-test="variables-panel" :aria-label="t('variables.title')">
    <p v-if="paused === undefined" class="variables-panel__note">{{ t("variables.none") }}</p>
    <p v-else-if="paused.reason === 'code_breakpoint'" class="variables-panel__note">
      {{ t("variables.in_ide") }}
    </p>
    <template v-else>
      <p
        v-if="notice !== ''"
        role="alert"
        class="variables-panel__notice"
        data-test="variables-notice"
      >
        {{ notice }}
      </p>
      <div class="variables-panel__columns">
        <section :aria-label="t('variables.variables')">
          <h3 class="variables-panel__title">{{ t("variables.variables") }}</h3>
          <p v-if="variables.length === 0" class="variables-panel__note">
            {{ t("variables.no_variables") }}
          </p>
          <div
            v-for="variable in variables"
            :key="`${variable.function ?? ''} ${variable.name}`"
            class="variables-panel__item"
            :data-test="`variable-${variable.name}`"
          >
            <ValueEditor
              v-if="inputEditor(undefined, variable.type) !== undefined"
              :kind="inputEditor(undefined, variable.type) ?? 'json'"
              :label="variable.name"
              :helper="helperOf(variable)"
              :value="variable.value"
              @commit="commit(variable, $event)"
            />
            <p v-else>
              <span class="variables-panel__name">{{ variable.name }}</span>
              {{ shown(variable.type, variable.value) }}
            </p>
          </div>
        </section>
        <section :aria-label="t('variables.parameters')">
          <h3 class="variables-panel__title">{{ t("variables.parameters") }}</h3>
          <dl v-if="parameters !== undefined" class="variables-panel__list">
            <template v-for="(value, name) in parameters.arguments" :key="name">
              <dt>{{ name }}</dt>
              <dd :data-test="`parameter-${name}`">{{ shown(undefined, value) }}</dd>
            </template>
            <template v-for="name in parameters.secrets" :key="name">
              <dt>{{ name }}</dt>
              <dd :data-test="`parameter-${name}`">{{ t("variables.hidden") }}</dd>
            </template>
            <template v-for="name in parameters.files" :key="name">
              <dt>{{ name }}</dt>
              <dd :data-test="`parameter-${name}`">{{ t("variables.file") }}</dd>
            </template>
          </dl>
          <p
            v-if="
              parameters === undefined ||
              Object.keys(parameters.arguments).length +
                parameters.secrets.length +
                parameters.files.length ===
                0
            "
            class="variables-panel__note"
          >
            {{ t("variables.no_parameters") }}
          </p>
        </section>
        <section :aria-label="t('variables.pins')">
          <h3 class="variables-panel__title">{{ t("variables.pins") }}</h3>
          <p v-if="pins.length === 0" class="variables-panel__note">{{ t("variables.no_pins") }}</p>
          <dl class="variables-panel__list">
            <template v-for="pin in pins" :key="`${pin.direction} ${pin.pin}`">
              <dt>
                {{
                  pin.direction === "input"
                    ? t("variables.input", { pin: pin.pin })
                    : t("variables.output", { pin: pin.pin })
                }}
              </dt>
              <dd :data-test="`pin-${pin.direction}-${pin.pin}`">
                {{ pin.missing ?? shown(pin.type, pin.value) }}
              </dd>
            </template>
          </dl>
        </section>
      </div>
    </template>
  </section>
</template>

<style scoped>
.variables-panel {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  font-size: 0.875rem;
}

.variables-panel__columns {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--cds-spacing-07);
}

.variables-panel__title {
  margin-bottom: var(--cds-spacing-03);
  font-size: 0.875rem;
  font-weight: 600;
}

.variables-panel__note {
  color: var(--cds-text-02);
}

.variables-panel__notice {
  margin-bottom: var(--cds-spacing-03);
  color: var(--cds-text-error);
}

.variables-panel__item {
  margin-bottom: var(--cds-spacing-03);
}

.variables-panel__name {
  margin-right: var(--cds-spacing-03);
  font-weight: 600;
}

.variables-panel__list {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--cds-spacing-02) var(--cds-spacing-05);
  margin: 0;
}

.variables-panel__list dd {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
