<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import {
  literalProblem,
  parameterReadType,
  typeFits,
  type DataPin,
  type GraphView,
  type InputSource,
  type LiteralProblem,
  type TestcaseEditor,
} from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, ref, watch } from "vue";
import {
  inputEditor,
  literalType,
  sourceChoices,
  sourceKindOf,
  type SourceKind,
} from "./editors.js";
import { LOCATOR_DRAG_TYPE, parsedLocator } from "../app/inspector.js";
import ValueEditor from "./ValueEditor.vue";

// One data input of a node: where its value comes from, and the editor of that source. Every
// change is a set_input command.

const props = defineProps<{
  editor: TestcaseEditor;
  graph: GraphView;
  node: string;
  /** The input as the node has it. */
  pin: { readonly id: string; readonly type: string; readonly label: string };
  /** The input as the descriptor lists it; missing for a pin that a rule of the descriptor gives. */
  listed: DataPin | undefined;
  /** The type variables of the descriptor and the types they may take. */
  limits: Readonly<Record<string, readonly string[]>> | undefined;
}>();

const { t } = useTranslation();

const source = computed(
  (): InputSource | undefined => props.graph.node(props.node)?.inputs?.[props.pin.id],
);
const edge = computed(
  () => props.graph.edgesOf({ node: props.node, pin: props.pin.id, side: "input" })[0],
);
const type = computed(() => literalType(props.pin.type, props.limits));
const kind = computed(() => inputEditor(props.listed, type.value));

/** The source the user chose; a literal or a name is written only once it is given. */
const chosen = ref<SourceKind>("pin");
const error = ref<string>();
watch(
  source,
  (current) => {
    chosen.value = sourceKindOf(current);
    error.value = undefined;
  },
  { immediate: true },
);

const choices = computed(() => sourceChoices(type.value, sourceKindOf(source.value)));
const sourceLabels = computed((): Readonly<Record<SourceKind, string>> => ({
  value: t("properties.source.value"),
  param: t("properties.source.param"),
  var: t("properties.source.var"),
  expr: t("properties.source.expr"),
  pin: t("properties.source.pin"),
}));

const parameters = computed(() =>
  props.editor.model.testcase.parameters
    .filter((parameter) => typeFits(parameterReadType(parameter.type), props.pin.type))
    .map((parameter) => parameter.name),
);
/** The variables of the function of the graph first: they hide those of the test case. */
const variables = computed(() => {
  const names = [
    ...(props.graph.definition?.variables ?? []),
    ...props.editor.model.testcase.variables,
  ]
    .filter((variable) => typeFits(variable.type, props.pin.type))
    .map((variable) => variable.name);
  return [...new Set(names)];
});

const literal = computed(() => {
  const current = source.value;
  return current !== undefined && "value" in current ? current.value : props.listed?.default;
});
const named = computed(() => {
  const current = source.value;
  if (current === undefined) return undefined;
  if ("param" in current) return current.param;
  if ("var" in current) return current.var;
  return "expr" in current ? current.expr : undefined;
});

const from = computed(() => {
  const found = edge.value;
  if (found === undefined) return undefined;
  const [nodeId, pinId] = found.from;
  const node = props.graph.node(nodeId);
  const pins = props.graph.pins(nodeId);
  const title = node?.title ?? (pins.found ? pins.descriptor.title : nodeId);
  return t("properties.source.connected", { node: title, pin: pinId.replaceAll("_", " ") });
});

function write(next: InputSource | null): void {
  const result = props.editor.execute({
    type: "set_input",
    graph: props.graph.ref,
    node: props.node,
    input: props.pin.id,
    source: next,
  });
  error.value = result.ok ? undefined : result.message;
}

/** No source: the input takes its edge, or else its default. */
function clear(): void {
  if (source.value !== undefined) write(null);
}

function choose(kind: SourceKind): void {
  chosen.value = kind;
  error.value = undefined;
  if (kind === "pin") clear();
  // A value starts as the default of the input, when it has one.
  else if (kind === "value" && props.listed?.default !== undefined)
    commitValue(props.listed.default);
}

const problems = computed((): Readonly<Record<LiteralProblem, string>> => ({
  secret: t("properties.invalid.secret"),
  not_listed: t("properties.invalid.not_listed"),
  wrong_type:
    kind.value === "datetime"
      ? t("properties.invalid.datetime")
      : t("properties.invalid.type", { type: type.value }),
}));

function commitValue(value: unknown): void {
  if (value === undefined) {
    // An emptied field: the input goes back to its default.
    clear();
    return;
  }
  const problem = literalProblem(type.value, value, props.listed?.values);
  if (problem !== undefined) {
    error.value = problems.value[problem];
    return;
  }
  write({ value });
}

/** A locator of the inspector dropped on a locator input becomes its value. */
function draggedOver(event: DragEvent): void {
  if (type.value !== "locator" || event.dataTransfer?.types.includes(LOCATOR_DRAG_TYPE) !== true) {
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
}

function dropped(event: DragEvent): void {
  const locator = parsedLocator(event.dataTransfer?.getData(LOCATOR_DRAG_TYPE) ?? "");
  if (type.value !== "locator" || locator === undefined) return;
  event.preventDefault();
  chosen.value = "value";
  commitValue(locator);
}

function commitName(kind: "param" | "var" | "expr", name: string): void {
  if (kind === "param") write({ param: name });
  else if (kind === "var") write({ var: name });
  else write({ expr: name });
}
</script>

<template>
  <fieldset
    class="input-field"
    :data-test="`input-${pin.id}`"
    @dragover="draggedOver"
    @drop="dropped"
  >
    <legend class="input-field__legend">
      {{ pin.label }} <span class="input-field__type">{{ pin.type }}</span>
    </legend>
    <p v-if="from !== undefined" class="input-field__connected">{{ from }}</p>
    <template v-else>
      <cv-select
        data-test="source"
        :label="t('properties.source.label')"
        :model-value="chosen"
        @change="choose"
      >
        <cv-select-option v-for="choice in choices" :key="choice" :value="choice">
          {{ sourceLabels[choice] }}
        </cv-select-option>
      </cv-select>

      <ValueEditor
        v-if="chosen === 'value' && kind !== undefined"
        :kind="kind"
        :label="t('properties.source.value')"
        :value="literal"
        :values="listed?.values"
        :helper="listed?.description"
        :error="error"
        @commit="commitValue"
      />
      <template v-else-if="chosen === 'param' || chosen === 'var'">
        <cv-select
          data-test="name"
          :label="chosen === 'param' ? t('properties.source.param') : t('properties.source.var')"
          :model-value="named"
          @change="(name: string) => commitName(chosen === 'param' ? 'param' : 'var', name)"
        >
          <cv-select-option
            v-if="
              named === undefined || !(chosen === 'param' ? parameters : variables).includes(named)
            "
            value=""
            disabled
            selected
          >
            {{
              chosen === "param"
                ? t("properties.source.choose_param")
                : t("properties.source.choose_var")
            }}
          </cv-select-option>
          <cv-select-option
            v-for="name in chosen === 'param' ? parameters : variables"
            :key="name"
            :value="name"
          >
            {{ name }}
          </cv-select-option>
          <template v-if="error !== undefined" #invalid-message>
            <span role="alert">{{ error }}</span>
          </template>
        </cv-select>
        <p
          v-if="(chosen === 'param' ? parameters : variables).length === 0"
          class="bx--form__helper-text"
        >
          {{ chosen === "param" ? t("properties.source.no_param") : t("properties.source.no_var") }}
        </p>
      </template>
      <ValueEditor
        v-else-if="chosen === 'expr'"
        kind="text"
        :label="t('properties.source.expr')"
        :value="named"
        :helper="t('properties.source.expr_help')"
        :error="error"
        @commit="(text: unknown) => commitName('expr', String(text))"
      />
      <p v-else-if="chosen === 'pin'" class="bx--form__helper-text">
        {{ t("properties.source.pin_help") }}
      </p>
      <p v-if="chosen === 'pin' && error !== undefined" role="alert" class="input-field__error">
        {{ error }}
      </p>
    </template>
  </fieldset>
</template>

<style scoped>
.input-field {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-03);
  padding-bottom: var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
}

.input-field__legend {
  margin-bottom: var(--cds-spacing-03);
  font-weight: 600;
}

.input-field__type {
  color: var(--cds-text-02);
  font-family: "IBM Plex Mono", monospace;
  font-size: 0.75rem;
  font-weight: 400;
}

.input-field__connected {
  color: var(--cds-text-02);
}

.input-field__error {
  color: var(--cds-text-error);
  font-size: 0.75rem;
}
</style>
