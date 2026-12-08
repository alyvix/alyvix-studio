<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type {
  GraphRef,
  MeasureSettings,
  NodeChanges,
  TestcaseEditor,
  TestcaseModel,
} from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, ref, shallowRef, watch } from "vue";
import { configEditor } from "./editors.js";
import InputField from "./InputField.vue";
import ValueEditor from "./ValueEditor.vue";

// The properties of the selected node: its title, its inputs, its
// config, its time limit and failure policy, its measure and its screenshots. Every change is a
// command of the editor, so Undo takes it back.

const props = defineProps<{
  editor: TestcaseEditor;
  graph: GraphRef;
  /** The ids of the selected nodes. */
  nodes: readonly string[];
}>();

const { t } = useTranslation();

const model = shallowRef<TestcaseModel>(props.editor.model);
watch(
  () => props.editor,
  (editor, _before, onCleanup) => {
    model.value = editor.model;
    onCleanup(editor.onChange((changed) => (model.value = changed)));
  },
  { immediate: true },
);

const view = computed(() => model.value.graph(props.graph));
const node = computed(() =>
  props.nodes.length === 1 && props.nodes[0] !== undefined
    ? view.value?.node(props.nodes[0])
    : undefined,
);
const pins = computed(() =>
  node.value === undefined ? undefined : view.value?.pins(node.value.id),
);
const descriptor = computed(() => (pins.value?.found === true ? pins.value.descriptor : undefined));
const inputs = computed(() =>
  pins.value?.found === true
    ? pins.value.pins.flatMap((pin) =>
        pin.kind === "data" && pin.side === "input"
          ? [{ id: pin.id, type: pin.type, label: pin.title ?? pin.id.replaceAll("_", " ") }]
          : [],
      )
    : [],
);
const config = computed(() =>
  Object.entries(descriptor.value?.config_schema?.properties ?? {}).map(([name, schema]) => ({
    name,
    label: name.replaceAll("_", " "),
    editor: configEditor(schema),
    description:
      typeof schema === "object" && schema !== null && "description" in schema
        ? String(schema.description)
        : undefined,
  })),
);
const canFail = computed(() => descriptor.value?.exec?.outputs.includes("on_failure") === true);
const measure = computed((): MeasureSettings | undefined => node.value?.measure);

/** Why the last change of a field was not written, by field. */
const errors = ref<Partial<Record<string, string>>>({});
watch(node, () => (errors.value = {}));

function update(field: string, changes: NodeChanges): void {
  const id = node.value?.id;
  if (id === undefined) return;
  const result = props.editor.execute({
    type: "update_node",
    graph: props.graph,
    node: id,
    changes,
  });
  errors.value = { ...errors.value, [field]: result.ok ? undefined : result.message };
}

const MAX_NAME_LENGTH = 200;

/** A text of at most 200 characters (the format allows no more); an empty one is no name. */
function withName(field: string, text: unknown, write: (name: string | undefined) => void): void {
  const name = typeof text === "string" ? text : "";
  if (name.length > MAX_NAME_LENGTH) {
    errors.value = {
      ...errors.value,
      [field]: t("properties.invalid.too_long", { maximum: MAX_NAME_LENGTH }),
    };
    return;
  }
  write(name === "" ? undefined : name);
}

function omit(record: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([other]) => other !== key));
}

function setConfig(name: string, value: unknown): void {
  const rest = omit(node.value?.config ?? {}, name);
  const changed = value === undefined ? rest : { ...rest, [name]: value };
  const id = node.value?.id;
  if (id === undefined) return;
  const result = props.editor.execute({
    type: "update_node",
    graph: props.graph,
    node: id,
    changes: { config: changed },
  });
  errors.value = {
    ...errors.value,
    [`config.${name}`]: result.ok ? undefined : t("properties.invalid.config"),
  };
}

function setMeasure(field: keyof MeasureSettings, value: unknown): void {
  const rest = omit(measure.value ?? {}, field);
  // The command checks the measure against its schema.
  const changed = {
    enabled: false,
    ...rest,
    ...(value === undefined ? {} : { [field]: value }),
  } as MeasureSettings;
  update(`measure.${field}`, { measure: changed });
}

const detailLevels = computed(() => [
  { id: "default", label: t("properties.measure.detail_default") },
  { id: "none", label: t("properties.measure.detail_none") },
  { id: "basic", label: t("properties.measure.detail_basic") },
  { id: "web_vitals", label: t("properties.measure.detail_web_vitals") },
  { id: "network", label: t("properties.measure.detail_network") },
  { id: "full", label: t("properties.measure.detail_full") },
]);

const screenshotChoices = computed(() => [
  { id: "inherit", label: t("properties.screenshots.inherit") },
  { id: "yes", label: t("properties.screenshots.yes") },
  { id: "no", label: t("properties.screenshots.no") },
]);

function screenshotOf(field: "on_success" | "on_failure"): string {
  const value = node.value?.screenshots?.[field];
  return value === undefined ? "inherit" : value ? "yes" : "no";
}

function setScreenshot(field: "on_success" | "on_failure", choice: string): void {
  const rest = omit(node.value?.screenshots ?? {}, field);
  const screenshots = choice === "inherit" ? rest : { ...rest, [field]: choice === "yes" };
  update(`screenshots.${field}`, {
    screenshots: Object.keys(screenshots).length === 0 ? null : screenshots,
  });
}
</script>

<template>
  <aside class="properties" data-test="properties" :aria-label="t('properties.title')">
    <h2 class="properties__title">{{ t("properties.title") }}</h2>
    <p v-if="nodes.length === 0" class="properties__note">{{ t("properties.none_selected") }}</p>
    <p v-else-if="nodes.length > 1" class="properties__note">
      {{ t("properties.several_selected", { count: nodes.length }) }}
    </p>
    <template v-else-if="node !== undefined">
      <p class="properties__type" data-test="node-type">
        {{ descriptor?.title ?? node.type }} <code>{{ node.type }}</code>
      </p>
      <p v-if="descriptor === undefined" class="properties__note">
        {{ t("properties.unknown_node") }}
      </p>
      <ValueEditor
        kind="text"
        data-test="node-title"
        :label="t('properties.node_title')"
        :helper="t('properties.node_title_help')"
        :value="node.title ?? ''"
        :error="errors['title']"
        @commit="
          (text: unknown) =>
            withName('title', text, (title) => update('title', { title: title ?? null }))
        "
      />

      <template v-if="descriptor !== undefined && view !== undefined">
        <section v-if="inputs.length > 0" class="properties__section">
          <h3 class="properties__heading">{{ t("properties.inputs") }}</h3>
          <InputField
            v-for="pin in inputs"
            :key="`${node.id}:${pin.id}`"
            :editor="editor"
            :graph="view"
            :node="node.id"
            :pin="pin"
            :listed="descriptor.data_inputs.find((listed) => listed.id === pin.id)"
            :limits="descriptor.type_variables"
          />
        </section>

        <section v-if="config.length > 0" class="properties__section">
          <h3 class="properties__heading">{{ t("properties.config") }}</h3>
          <ValueEditor
            v-for="setting in config"
            :key="`${node.id}:${setting.name}`"
            :data-test="`config-${setting.name}`"
            :kind="setting.editor.kind"
            :label="setting.label"
            :values="setting.editor.values"
            :minimum="setting.editor.minimum"
            :maximum="setting.editor.maximum"
            :helper="setting.description"
            :value="node.config?.[setting.name]"
            :error="errors[`config.${setting.name}`]"
            @commit="(value: unknown) => setConfig(setting.name, value)"
          />
        </section>

        <section v-if="descriptor.timeout === true || canFail" class="properties__section">
          <h3 class="properties__heading">{{ t("properties.run") }}</h3>
          <ValueEditor
            v-if="descriptor.timeout === true"
            kind="integer"
            data-test="timeout"
            :label="t('properties.timeout')"
            :helper="t('properties.timeout_help')"
            :minimum="0"
            :value="node.timeout_ms"
            :error="errors['timeout_ms']"
            @commit="
              (value: unknown) =>
                update('timeout_ms', { timeout_ms: typeof value === 'number' ? value : null })
            "
          />
          <cv-select
            v-if="canFail"
            data-test="on-failure"
            :label="t('properties.on_failure')"
            :model-value="node.on_failure ?? 'break'"
            @change="
              (choice: string) =>
                update('on_failure', { on_failure: choice === 'continue' ? 'continue' : null })
            "
          >
            <cv-select-option value="break">{{
              t("properties.on_failure_break")
            }}</cv-select-option>
            <cv-select-option value="continue">
              {{ t("properties.on_failure_continue") }}
            </cv-select-option>
          </cv-select>
        </section>

        <section v-if="descriptor.measurable === true" class="properties__section">
          <h3 class="properties__heading">{{ t("properties.measure.title") }}</h3>
          <cv-toggle
            value="measure"
            small
            data-test="measure-enabled"
            :label="t('properties.measure.enabled')"
            :model-value="measure?.enabled === true"
            @update:model-value="(on: boolean) => setMeasure('enabled', on)"
          />
          <template v-if="measure?.enabled === true">
            <ValueEditor
              kind="text"
              data-test="measure-name"
              :label="t('properties.measure.name')"
              :helper="t('properties.measure.name_help')"
              :value="measure.name ?? ''"
              :error="errors['measure.name']"
              @commit="
                (text: unknown) =>
                  withName('measure.name', text, (name) => setMeasure('name', name))
              "
            />
            <ValueEditor
              kind="duration"
              data-test="measure-warning"
              :label="t('properties.measure.warning')"
              :minimum="0"
              :value="measure.warning_ms"
              :error="errors['measure.warning_ms']"
              @commit="(value: unknown) => setMeasure('warning_ms', value)"
            />
            <ValueEditor
              kind="duration"
              data-test="measure-critical"
              :label="t('properties.measure.critical')"
              :minimum="0"
              :value="measure.critical_ms"
              :error="errors['measure.critical_ms']"
              @commit="(value: unknown) => setMeasure('critical_ms', value)"
            />
            <cv-select
              data-test="measure-detail"
              :label="t('properties.measure.detail')"
              :model-value="measure.detail ?? 'default'"
              @change="
                (choice: string) => setMeasure('detail', choice === 'default' ? undefined : choice)
              "
            >
              <cv-select-option v-for="level in detailLevels" :key="level.id" :value="level.id">
                {{ level.label }}
              </cv-select-option>
            </cv-select>
            <cv-toggle
              value="always_reported"
              small
              data-test="measure-always-reported"
              :label="t('properties.measure.always_reported')"
              :model-value="measure.always_reported === true"
              @update:model-value="
                (on: boolean) => setMeasure('always_reported', on ? true : undefined)
              "
            />
            <p class="bx--form__helper-text">{{ t("properties.measure.always_reported_help") }}</p>
          </template>
          <p v-if="errors['measure.enabled'] !== undefined" role="alert" class="properties__error">
            {{ errors["measure.enabled"] }}
          </p>
        </section>

        <section v-if="descriptor.screenshot === true" class="properties__section">
          <h3 class="properties__heading">{{ t("properties.screenshots.title") }}</h3>
          <cv-select
            v-for="field in ['on_success', 'on_failure'] as const"
            :key="field"
            :data-test="`screenshots-${field}`"
            :label="
              field === 'on_success'
                ? t('properties.screenshots.on_success')
                : t('properties.screenshots.on_failure')
            "
            :model-value="screenshotOf(field)"
            @change="(choice: string) => setScreenshot(field, choice)"
          >
            <cv-select-option
              v-for="choice in screenshotChoices"
              :key="choice.id"
              :value="choice.id"
            >
              {{ choice.label }}
            </cv-select-option>
          </cv-select>
        </section>
      </template>
    </template>
  </aside>
</template>

<style scoped>
.properties {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
  overflow: auto;
  padding: var(--cds-spacing-05);
  border-left: 1px solid var(--cds-ui-03);
}

.properties__title {
  font-size: 1rem;
  font-weight: 600;
}

.properties__heading {
  font-size: 0.875rem;
  font-weight: 600;
}

.properties__section {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
}

.properties__note,
.properties__type {
  color: var(--cds-text-02);
}

.properties__error {
  color: var(--cds-text-error);
  font-size: 0.75rem;
}
</style>
