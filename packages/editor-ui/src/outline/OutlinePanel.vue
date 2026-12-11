<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type {
  Command,
  GraphRef,
  Parameter,
  TestcaseEditor,
  TestcaseModel,
  Variable,
} from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, nextTick, ref, shallowRef, useId, watch } from "vue";
import type { NewNode } from "../canvas/adapter.js";
import { movedActive, optionId } from "../palette/palette.js";
import { inputEditor } from "../properties/editors.js";
import { nameProblem } from "../properties/fields.js";
import ValueEditor from "../properties/ValueEditor.vue";
import {
  codeFilesNaming,
  dropOf,
  freeName,
  isName,
  itemKey,
  OUTLINE_DRAG_TYPE,
  outlineSections,
  parameterTypes,
  typeChanges,
  variableTypes,
  type OutlineItem,
  type OutlineSection,
} from "./outline.js";

// The outline of a test case: its event graphs, functions, variables and parameters. A click
// shows a graph or opens a function; a variable, a parameter or a function is dragged to the
// canvas to read, write or call it. The fields under the list change the chosen item, each
// with one command, so Undo takes it back.

const props = withDefaults(
  defineProps<{
    editor: TestcaseEditor;
    /** The graph on the canvas: its function, if it is one, lists its own variables too. */
    graph: GraphRef;
    /** The code files of the test case, by their path in the archive. */
    code?: Readonly<Record<string, string>>;
  }>(),
  { code: () => ({}) },
);

const emit = defineEmits<{
  /** Show an event graph on the canvas. */
  show: [graph: GraphRef];
  openFunction: [id: string];
  /** Add a node where the user looks on the canvas. */
  add: [node: NewNode];
}>();

const { t } = useTranslation();
const prefix = useId();
const root = ref<HTMLElement>();

const model = shallowRef<TestcaseModel>(props.editor.model);
watch(
  () => props.editor,
  (editor, _before, onCleanup) => {
    model.value = editor.model;
    onCleanup(editor.onChange((changed) => (model.value = changed)));
  },
  { immediate: true },
);

const sections = computed(() => outlineSections(model.value, props.graph));
const items = computed(() => sections.value.flatMap((section) => section.items));
const keys = computed(() => items.value.map(itemKey));
const chosen = ref<string>();
// The active item is the one the user chose, while the outline still has it.
const active = computed(() =>
  chosen.value !== undefined && keys.value.includes(chosen.value) ? chosen.value : keys.value[0],
);
/** The item whose fields are shown: a function, a variable or a parameter. */
const detail = computed(() => {
  const item = items.value.find((other) => itemKey(other) === active.value);
  return item?.kind === "graph" ? undefined : item;
});
const definition = computed((): Variable | Parameter | undefined => {
  const item = detail.value;
  if (item?.kind === "variable") {
    const list =
      item.scope === undefined
        ? model.value.testcase.variables
        : model.value.function(item.scope)?.variables;
    return list?.find((variable) => variable.name === item.name);
  }
  if (item?.kind === "parameter") {
    return model.value.testcase.parameters.find((parameter) => parameter.name === item.name);
  }
  return undefined;
});
// A file has no default: it is chosen when the test case runs.
const defaultEditor = computed(() =>
  definition.value === undefined || definition.value.type === "file"
    ? undefined
    : inputEditor(undefined, definition.value.type),
);

/** Why the last change of a field was not written, by field. */
const errors = ref<{
  [Field in "name" | "type" | "default" | "remove" | "add"]?: string | undefined;
}>({});
/** The code files that name the item the user wants to remove, until the user decides. */
const namedIn = ref<readonly string[]>([]);
watch(active, () => {
  errors.value = {};
  namedIn.value = [];
});

const sectionTitles = computed((): Readonly<Record<OutlineSection["id"], string>> => ({
  graphs: t("outline.graphs"),
  functions: t("outline.functions"),
  variables: t("outline.variables"),
  function_variables: t("outline.function_variables", {
    name: props.graph.kind === "function" ? model.value.function(props.graph.id)?.name : "",
  }),
  parameters: t("outline.parameters"),
}));
const graphTitles = computed(() => ({
  main: t("graphs.main"),
  fail: t("graphs.fail"),
  exit: t("graphs.exit"),
}));

function label(item: OutlineItem): string {
  return item.kind === "graph" ? graphTitles.value[item.id] : item.name;
}

/** Runs a command; a refusal is shown next to the field. */
function run(field: keyof typeof errors.value, command: Command): boolean {
  const result = props.editor.execute(command);
  errors.value = { ...errors.value, [field]: result.ok ? undefined : result.message };
  return result.ok;
}

function focusName(): void {
  void nextTick(() => {
    const input = root.value?.querySelector<HTMLInputElement>('input[data-test="outline-name"]');
    input?.focus();
    input?.select();
  });
}

/** What a click does: a graph is shown, a function opened, and the item becomes the chosen one. */
function choose(item: OutlineItem): void {
  chosen.value = itemKey(item);
  if (item.kind === "graph") emit("show", { kind: "event", id: item.id });
  else if (item.kind === "function") emit("openFunction", item.id);
}

function listKey(event: KeyboardEvent): void {
  const item = items.value.find((other) => itemKey(other) === active.value);
  if (item !== undefined && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    const drop = event.key === "Enter" ? dropOf(item) : undefined;
    if (drop === undefined) choose(item);
    else emit("add", event.altKey && drop.withAlt !== undefined ? drop.withAlt : drop.node);
    return;
  }
  if (item !== undefined && event.key === "F2" && item.kind !== "graph") {
    event.preventDefault();
    focusName();
    return;
  }
  // The large delete key of a Mac keyboard is Backspace.
  if (item !== undefined && (event.key === "Delete" || event.key === "Backspace")) {
    event.preventDefault();
    remove();
    return;
  }
  const next = movedActive(keys.value, active.value, event.key);
  if (next === undefined) return;
  event.preventDefault();
  chosen.value = next;
}

// The active item stays in sight while the arrows move it.
watch(
  active,
  (key) =>
    void nextTick(() => {
      if (key !== undefined) {
        document.getElementById(optionId(prefix, key))?.scrollIntoView({ block: "nearest" });
      }
    }),
);

function dragStarted(event: DragEvent, item: OutlineItem): void {
  const drop = dropOf(item);
  if (event.dataTransfer === null || drop === undefined) return;
  event.dataTransfer.setData(OUTLINE_DRAG_TYPE, JSON.stringify(drop));
  event.dataTransfer.effectAllowed = "copy";
}

/** The function of a variable, as a command names it. */
function scopeOf(item: OutlineItem): { function?: string } {
  return item.kind === "variable" && item.scope !== undefined ? { function: item.scope } : {};
}

function addFunction(): void {
  const result = props.editor.execute({
    type: "add_function",
    function: { name: t("canvas.new_function") },
  });
  errors.value = { ...errors.value, add: result.ok ? undefined : result.message };
  const id = result.ok ? result.created[0] : undefined;
  if (id === undefined) return;
  chosen.value = itemKey({ kind: "function", id, name: "" });
  focusName();
}

function addVariable(scope: string | undefined): void {
  const list =
    scope === undefined ? model.value.testcase.variables : model.value.function(scope)?.variables;
  const name = freeName(
    "variable",
    (list ?? []).map((variable) => variable.name),
  );
  const variable = { name, type: "string" };
  const where = scope === undefined ? {} : { function: scope };
  if (!run("add", { type: "add_variable", ...where, variable })) return;
  chosen.value = itemKey({
    kind: "variable",
    ...(scope === undefined ? {} : { scope }),
    ...variable,
  });
  focusName();
}

function addParameter(): void {
  const name = freeName(
    "parameter",
    model.value.testcase.parameters.map((parameter) => parameter.name),
  );
  if (!run("add", { type: "add_parameter", parameter: { name, type: "string" } })) return;
  chosen.value = itemKey({ kind: "parameter", name, type: "string" });
  focusName();
}

function rename(value: unknown): void {
  const item = detail.value;
  const name = typeof value === "string" ? value.trim() : "";
  if (item === undefined) return;
  if (item.kind === "function") {
    if (nameProblem(name) !== undefined) {
      errors.value = { ...errors.value, name: t("outline.invalid_function_name") };
      return;
    }
    run("name", { type: "update_function", function: item.id, changes: { name } });
    return;
  }
  if (!isName(name)) {
    errors.value = { ...errors.value, name: t("outline.invalid_name") };
    return;
  }
  if (name === item.name) return;
  const renamed =
    item.kind === "variable"
      ? run("name", {
          type: "update_variable",
          ...scopeOf(item),
          variable: item.name,
          changes: { name },
        })
      : run("name", { type: "update_parameter", parameter: item.name, changes: { name } });
  if (renamed) chosen.value = itemKey({ ...item, name });
}

function setType(value: unknown): void {
  const item = detail.value;
  const current = definition.value?.default;
  if (item?.kind === "variable" && typeof value === "string") {
    run("type", {
      type: "update_variable",
      ...scopeOf(item),
      variable: item.name,
      changes: typeChanges(value, current),
    });
  }
  const type = parameterTypes.find((known) => known === value);
  if (item?.kind === "parameter" && type !== undefined) {
    run("type", {
      type: "update_parameter",
      parameter: item.name,
      changes: typeChanges(type, current),
    });
  }
}

/** A new default; an emptied field takes the default away. */
function setDefault(value: unknown): void {
  const item = detail.value;
  const changes = { default: value === undefined ? null : value };
  if (item?.kind === "variable") {
    run("default", { type: "update_variable", ...scopeOf(item), variable: item.name, changes });
  } else if (item?.kind === "parameter") {
    run("default", { type: "update_parameter", parameter: item.name, changes });
  }
}

/**
 * Removes the chosen item. Code can read a variable or a parameter by its name, and the editor
 * does not read code: when a code file names it, the user is asked first (`confirmed`).
 */
function remove(confirmed = false): void {
  const item = detail.value;
  if (item === undefined) return;
  if (item.kind !== "function" && !confirmed) {
    namedIn.value = codeFilesNaming(props.code, item.name);
    if (namedIn.value.length > 0) return;
  }
  namedIn.value = [];
  const command: Command =
    item.kind === "function"
      ? { type: "remove_function", function: item.id }
      : item.kind === "variable"
        ? { type: "remove_variable", ...scopeOf(item), variable: item.name }
        : { type: "remove_parameter", parameter: item.name };
  run("remove", command);
}
</script>

<template>
  <div ref="root" class="outline" data-test="outline">
    <div class="outline__add" role="toolbar" :aria-label="$t('outline.add')">
      <button type="button" data-test="outline-add-function" @click="addFunction">
        + {{ $t("outline.function") }}
      </button>
      <button type="button" data-test="outline-add-variable" @click="addVariable(undefined)">
        + {{ $t("outline.variable") }}
      </button>
      <button
        v-if="graph.kind === 'function'"
        type="button"
        data-test="outline-add-function-variable"
        @click="addVariable(graph.id)"
      >
        + {{ $t("outline.function_variable") }}
      </button>
      <button type="button" data-test="outline-add-parameter" @click="addParameter">
        + {{ $t("outline.parameter") }}
      </button>
    </div>
    <p v-if="errors.add !== undefined" role="alert" class="outline__error">{{ errors.add }}</p>
    <div
      role="listbox"
      tabindex="0"
      class="outline__list"
      data-test="outline-list"
      :aria-label="$t('outline.list')"
      :aria-activedescendant="active === undefined ? undefined : optionId(prefix, active)"
      @keydown="listKey"
    >
      <div
        v-for="section in sections"
        :key="section.id"
        role="group"
        :aria-labelledby="`${prefix}-section-${section.id}`"
      >
        <div :id="`${prefix}-section-${section.id}`" role="presentation" class="outline__section">
          {{ sectionTitles[section.id] }}
        </div>
        <div
          v-for="item in section.items"
          :id="optionId(prefix, itemKey(item))"
          :key="itemKey(item)"
          role="option"
          class="outline__item"
          :aria-selected="itemKey(item) === active"
          :data-key="itemKey(item)"
          :draggable="dropOf(item) !== undefined"
          @dragstart="dragStarted($event, item)"
          @click="choose(item)"
        >
          <span class="outline__name">{{ label(item) }}</span>
          <span v-if="item.kind === 'variable' || item.kind === 'parameter'" class="outline__type">
            {{ item.type }}
          </span>
        </div>
      </div>
    </div>
    <p class="outline__hint">{{ $t("outline.hint") }}</p>

    <section v-if="detail !== undefined" class="outline__details" data-test="outline-details">
      <ValueEditor
        data-test="outline-name"
        kind="text"
        :label="$t('outline.name')"
        :value="label(detail)"
        :error="errors.name"
        @commit="rename"
      />
      <template v-if="definition !== undefined">
        <ValueEditor
          data-test="outline-type"
          kind="enum"
          :label="$t('outline.type')"
          :value="definition.type"
          :values="detail.kind === 'parameter' ? parameterTypes : variableTypes"
          :error="errors.type"
          @commit="setType"
        />
        <ValueEditor
          v-if="defaultEditor !== undefined"
          data-test="outline-default"
          :kind="defaultEditor"
          :label="$t('outline.default')"
          :helper="$t('outline.default_help')"
          :value="definition.default"
          :error="errors.default"
          @commit="setDefault"
        />
        <p v-else-if="definition.type === 'secret'" class="outline__note">
          {{ $t("outline.secret") }}
        </p>
        <p v-else-if="definition.type === 'file'" class="outline__note">
          {{ $t("outline.file") }}
        </p>
        <p v-else class="outline__note">{{ $t("outline.no_default") }}</p>
      </template>
      <div>
        <cv-button kind="danger--ghost" size="sm" data-test="outline-remove" @click="remove()">
          {{ $t("outline.remove") }}
        </cv-button>
        <div v-if="namedIn.length > 0" data-test="outline-named-in-code">
          <p role="alert" class="outline__error">
            {{ $t("outline.named_in_code", { files: namedIn.join(", ") }) }}
          </p>
          <cv-button
            kind="danger"
            size="sm"
            data-test="outline-remove-anyway"
            @click="remove(true)"
          >
            {{ $t("outline.remove_anyway") }}
          </cv-button>
          <cv-button kind="ghost" size="sm" data-test="outline-keep" @click="namedIn = []">
            {{ $t("outline.keep") }}
          </cv-button>
        </div>
        <p v-if="errors.remove !== undefined" role="alert" class="outline__error">
          {{ errors.remove }}
        </p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.outline {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
}

.outline__add {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cds-spacing-02);
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
}

.outline__add button {
  padding: var(--cds-spacing-02) var(--cds-spacing-03);
  border: 1px solid var(--cds-ui-03);
  background: none;
  color: var(--cds-text-01);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}

.outline__add button:hover {
  background: var(--cds-hover-ui);
}

.outline__list {
  flex: 1 1 auto;
  min-height: 6rem;
  overflow-y: auto;
}

.outline__add button:focus-visible,
.outline__list:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.outline__section {
  padding: var(--cds-spacing-03) var(--cds-spacing-05) var(--cds-spacing-02);
  color: var(--cds-text-02);
  font-size: 0.75rem;
  font-weight: 600;
}

.outline__item {
  display: flex;
  justify-content: space-between;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  border-left: 3px solid transparent;
  cursor: pointer;
  user-select: none;
}

.outline__item:hover {
  background: var(--cds-hover-ui);
}

.outline__item[aria-selected="true"] {
  border-left-color: var(--cds-interactive-01);
  background: var(--cds-selected-ui);
}

.outline__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.outline__type,
.outline__hint,
.outline__note {
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.outline__hint {
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
}

.outline__details {
  display: grid;
  gap: var(--cds-spacing-05);
  max-height: 50%;
  overflow-y: auto;
  padding: var(--cds-spacing-05);
  border-top: 1px solid var(--cds-ui-03);
}

.outline__error {
  padding: 0 var(--cds-spacing-05);
  color: var(--cds-text-error);
  font-size: 0.75rem;
}
</style>
