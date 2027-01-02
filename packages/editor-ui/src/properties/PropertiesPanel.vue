<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import "./properties.css";
import {
  callableFunctions,
  nodeName,
  scalarTypes,
  type GraphRef,
  type MeasureSettings,
  type NodeChanges,
  type TestcaseEditor,
  type TestcaseModel,
} from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, inject, ref, shallowRef, watch } from "vue";
import { changedPins, updatePins, type CodePins } from "../app/code-pins.js";
import { groupOf } from "../canvas/adapter.js";
import ScreenshotPicture from "../screenshots/ScreenshotPicture.vue";
import { TESTCASE_SCREENSHOTS } from "../screenshots/screenshots.js";
import { VISION_OBJECT } from "../vision/components.js";
import { configEditor, inputEditor, type ConfigEditor } from "./editors.js";
import { MAX_NAME_LENGTH, measureWith } from "./fields.js";
import FunctionProperties from "./FunctionProperties.vue";
import GroupProperties from "./GroupProperties.vue";
import InputField from "./InputField.vue";
import MeasureFields from "./MeasureFields.vue";
import TestcaseSettings from "./TestcaseSettings.vue";
import ValueEditor from "./ValueEditor.vue";

// The properties of what is selected on the canvas. One node: its
// title, the preview of its definition screenshot, its inputs, its config, its time limit and
// failure policy, its measure and its screenshots. A group, when it is collapsed or all its nodes are selected: `GroupProperties`.
// Nothing, on the graph of a function: `FunctionProperties`; nothing on an event graph: the
// settings of the test case (`TestcaseSettings`). Every change is a command of the
// editor, so Undo takes it back.

const props = withDefaults(
  defineProps<{
    editor: TestcaseEditor;
    graph: GraphRef;
    /** The ids of the selected nodes. */
    nodes: readonly string[];
    /** The pins of the code nodes as their files have them, from the last validation. */
    codePins?: readonly CodePins[];
    /** Why the panel takes no change now: a run goes on, or changes of the assistant wait. */
    locked?: "run" | "review" | undefined;
  }>(),
  { codePins: () => [] },
);
const emit = defineEmits<{ "edit-code": [node: string]; "edit-picture": [node: string] }>();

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
/**
 * The group the selection stands for: a collapsed group, or the group whose nodes are all
 * selected, when they are more than one (one selected node shows the node).
 */
const group = computed(() => {
  const [first] = props.nodes;
  if (first === undefined) return undefined;
  const collapsed = groupOf(first);
  if (collapsed !== undefined) {
    return props.nodes.length === 1 ? view.value?.group(collapsed) : undefined;
  }
  if (props.nodes.length === 1) return undefined;
  // Every node of a group, also in the groups inside it: of two such groups, the outer one.
  const selected = new Set(props.nodes);
  const whole = (view.value?.groups ?? []).filter((one) => {
    const inside = view.value?.nodesIn(one.id) ?? [];
    return inside.length === selected.size && inside.every((id) => selected.has(id));
  });
  return whole.find((one) => !whole.some((other) => other.id === one.parent));
});
/** The function whose graph is on the canvas, shown while nothing is selected. */
const definition = computed(() =>
  props.graph.kind === "function" && props.nodes.length === 0
    ? model.value.function(props.graph.id)
    : undefined,
);
const node = computed(() =>
  props.nodes.length === 1 && props.nodes[0] !== undefined
    ? view.value?.node(props.nodes[0])
    : undefined,
);
/** The name the node has without a title of its own. */
const automaticName = computed(() =>
  view.value === undefined || node.value === undefined
    ? undefined
    : nodeName(view.value, { ...node.value, title: "" }),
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
/** The types a Literal node can have: the ones whose value can be written in a field. */
const literalTypes = scalarTypes.filter((type) => inputEditor(undefined, type) !== undefined);

/** The variables a node of this graph can name: the ones of its function first. */
const variableNames = computed(() => {
  const own =
    props.graph.kind === "function" ? (model.value.function(props.graph.id)?.variables ?? []) : [];
  return [...new Set([...own, ...model.value.testcase.variables].map(({ name }) => name))];
});

/**
 * The editor of a setting that names a function, a variable or a parameter (a list of the ones
 * there are), or that is the type or the value of a Literal. Undefined: the editor of the schema.
 */
function boundEditor(name: string): (ConfigEditor & { readonly help?: string }) | undefined {
  // The setting that gives a node the pins of a function holds its id: the user sees its name.
  const calls = descriptor.value?.dynamic_pins?.some(
    (rule) => rule.from === "function_inputs" && rule.config === name,
  );
  if (calls === true && view.value !== undefined) {
    const functions = callableFunctions(view.value);
    return {
      kind: "enum",
      values: functions.map(({ id }) => id),
      labels: Object.fromEntries(functions.map(({ id, name: label }) => [id, label])),
      help:
        functions.length === 0 ? t("properties.no_function_help") : t("properties.function_help"),
    };
  }
  const binding = Object.values(descriptor.value?.type_bindings ?? {}).find(
    (one) => one.config === name,
  );
  switch (binding?.from) {
    case "variable":
      return { kind: "enum", values: variableNames.value, help: t("properties.variable_help") };
    case "parameter":
      return {
        kind: "enum",
        values: model.value.testcase.parameters.map((parameter) => parameter.name),
        help: t("properties.parameter_help"),
      };
    case "config":
      return { kind: "enum", values: literalTypes };
    default: {
      // The value of a node whose type is one of its settings: the editor of that type.
      const typed = Object.values(descriptor.value?.type_bindings ?? {}).find(
        (one) => one.from === "config",
      );
      const type = typed === undefined ? undefined : node.value?.config?.[typed.config];
      return name === "value" && typeof type === "string"
        ? { kind: inputEditor(undefined, type) ?? "json" }
        : undefined;
    }
  }
}

const config = computed(() =>
  Object.entries(descriptor.value?.config_schema?.properties ?? {}).map(([name, schema]) => {
    const bound = boundEditor(name);
    return {
      name,
      label: name.replaceAll("_", " "),
      editor: bound ?? configEditor(schema),
      description:
        bound?.help ??
        (typeof schema === "object" && schema !== null && "description" in schema
          ? String(schema.description)
          : undefined),
    };
  }),
);

/** The value a Literal starts with when its type changes. */
function firstValueOf(type: unknown): unknown {
  switch (type) {
    case "boolean":
      return false;
    case "integer":
    case "float":
    case "duration":
      return 0;
    default:
      return "";
  }
}
const canFail = computed(() => descriptor.value?.exec?.outputs.includes("on_failure") === true);
const isCode = computed(() => node.value?.type.startsWith("code.") === true);
/** The pins of the code of the node, when they differ from the ones of its config. */
const pinsOfCode = computed(() => changedPins(props.codePins, props.graph.id, node.value));

function takePinsOfCode(): void {
  if (node.value === undefined || pinsOfCode.value === undefined) return;
  const result = props.editor.execute(updatePins(props.graph, node.value, pinsOfCode.value));
  errors.value = { ...errors.value, pins: result.ok ? undefined : result.message };
}
const shots = inject(TESTCASE_SCREENSHOTS, undefined);
/** The definition screenshot of the node, when the test case has it. */
const preview = computed(() =>
  model.value.screenshots.find((screenshot) => screenshot.id === node.value?.screenshot_id),
);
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
  const literal = Object.values(descriptor.value?.type_bindings ?? {}).some(
    (binding) => binding.from === "config" && binding.config === name,
  );
  const changed =
    value === undefined
      ? // An emptied value of a Literal is the first value of its type again.
        name === "value" && boundEditor(name) !== undefined
        ? { ...rest, value: firstValueOf(rest["type"]) }
        : rest
      : // A value of the old type does not fit the new one: the Literal starts again.
        { ...rest, [name]: value, ...(literal ? { value: firstValueOf(value) } : {}) };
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
  // The command checks the measure against its schema.
  update(`measure.${field}`, { measure: measureWith(measure.value, field, value) });
}

/** The choices of a screenshot of the node; "inherit" says what the test case has now. */
function screenshotChoices(field: "on_success" | "on_failure"): { id: string; label: string }[] {
  const inherited = model.value.testcase.settings.screenshots[field];
  return [
    {
      id: "inherit",
      label: inherited ? t("properties.testcase.inherit_yes") : t("properties.testcase.inherit_no"),
    },
    { id: "yes", label: t("properties.screenshots.yes") },
    { id: "no", label: t("properties.screenshots.no") },
  ];
}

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
    <header class="properties__header">
      <h2 class="properties__title">{{ t("properties.title") }}</h2>
      <!-- Outside the inert part, so that a screen reader announces it. -->
      <div role="status">
        <p v-if="locked !== undefined" class="properties__locked" data-test="properties-locked">
          {{ locked === "run" ? t("properties.locked_run") : t("properties.locked_review") }}
        </p>
      </div>
    </header>
    <div class="properties__body" :inert="locked !== undefined">
      <GroupProperties v-if="group !== undefined" :editor="editor" :graph="graph" :group="group" />
      <FunctionProperties
        v-else-if="definition !== undefined"
        :id="graph.id"
        :editor="editor"
        :definition="definition"
      />
      <TestcaseSettings
        v-else-if="nodes.length === 0"
        :editor="editor"
        :testcase="model.testcase"
      />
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
          :placeholder="automaticName"
          :value="node.title ?? ''"
          :error="errors['title']"
          @commit="
            (text: unknown) =>
              withName('title', text, (title) => update('title', { title: title ?? null }))
          "
        />

        <section v-if="isCode" class="properties__section">
          <cv-button
            kind="secondary"
            size="sm"
            data-test="edit-code"
            @click="emit('edit-code', node.id)"
          >
            {{ t("code.edit") }}
          </cv-button>
          <template v-if="pinsOfCode !== undefined">
            <p class="properties__note" data-test="properties-pins-changed">
              {{ t("code.pins_changed") }}
            </p>
            <cv-button
              kind="secondary"
              size="sm"
              data-test="properties-update-pins"
              @click="takePinsOfCode"
            >
              {{ t("code.update_pins") }}
            </cv-button>
          </template>
          <p v-if="errors['pins'] !== undefined" class="properties__error">{{ errors["pins"] }}</p>
        </section>
        <!-- What belongs to the code of the whole test case, shown with every code node. -->
        <slot v-if="isCode" name="code" />

        <section v-if="node.type === VISION_OBJECT" class="properties__section">
          <cv-button
            kind="secondary"
            size="sm"
            data-test="edit-picture"
            @click="emit('edit-picture', node.id)"
          >
            {{ t("vision.edit") }}
          </cv-button>
        </section>

        <section v-if="preview !== undefined" class="properties__section">
          <h3 class="properties__heading">{{ t("screenshots.preview") }}</h3>
          <ScreenshotPicture
            data-test="screenshot-preview"
            :screenshot="preview"
            :src="shots?.pictureOf(preview)"
            :label="t('screenshots.picture', { id: preview.id })"
            :max-height="240"
            mark
          />
        </section>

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
              :labels="setting.editor.labels"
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

          <MeasureFields
            v-if="descriptor.measurable === true"
            :measure="measure"
            :testcase-detail="model.testcase.settings.measures.default_detail"
            :errors="errors"
            @change="setMeasure"
          />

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
                v-for="choice in screenshotChoices(field)"
                :key="choice.id"
                :value="choice.id"
              >
                {{ choice.label }}
              </cv-select-option>
            </cv-select>
          </section>
        </template>
      </template>
    </div>
  </aside>
</template>
