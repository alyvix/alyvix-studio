<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { Testcase } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, onMounted, ref, shallowRef, useTemplateRef } from "vue";
import type { JsonObject, RunFile } from "../host/index.js";
import { inputEditor } from "../properties/editors.js";
import ValueEditor from "../properties/ValueEditor.vue";
import type { RunRequest } from "./testcase-run.js";

// What the user chooses before a run: the values of the parameters of the test case, with their
// defaults, and whether the browser shows its window (always, for "record from here"). A secret
// is typed into a password field; it leaves this form only in the request of the run, and the form
// forgets it at once. The file of a file parameter is chosen in a dialog of the host: the form
// gets its name and an id, never its path. A debug run may also wait before its first node.

type Parameter = NonNullable<Testcase["parameters"]>[number];

const props = defineProps<{
  parameters: readonly Parameter[];
  /** The run goes up to a node and the recording starts there: the browser needs its window. */
  recording?: boolean;
  /** The run is a debug run: it waits at the breakpoints. */
  debug?: boolean;
  /** Lets the user choose the file of a file parameter; null when the user cancels. */
  pickFile: () => Promise<RunFile | null>;
}>();
const emit = defineEmits<{ run: [request: RunRequest]; cancel: [] }>();
const { t } = useTranslation();

const plain = computed(() =>
  props.parameters.filter(({ type }) => type !== "secret" && type !== "file"),
);
const secret = computed(() => props.parameters.filter((parameter) => parameter.type === "secret"));
const fileParameters = computed(() => props.parameters.filter(({ type }) => type === "file"));

/**
 * The values of the parameters that are not secrets; a parameter without one is left out. A plain
 * object, replaced at each change, because it goes to the host as it is.
 */
const values = shallowRef<Record<string, unknown>>(
  Object.fromEntries(
    props.parameters.flatMap((parameter) =>
      parameter.default === undefined ? [] : [[parameter.name, parameter.default]],
    ),
  ),
);
const secrets = ref<Record<string, string>>({});
/** The file the user chose for each file parameter: the host knows where it is, the form its name. */
const files = shallowRef<Readonly<Record<string, RunFile>>>({});
const headed = ref(true);
const stopOnEntry = ref(false);

const title = computed(() =>
  props.recording
    ? t("record.form.from_here")
    : props.debug
      ? t("debug.form_title")
      : t("run.form.title"),
);

async function chooseFile(name: string): Promise<void> {
  const chosen = await props.pickFile();
  if (chosen !== null) files.value = { ...files.value, [name]: chosen };
}

function commit(name: string, value: unknown): void {
  const others = Object.entries(values.value).filter(([key]) => key !== name);
  values.value = Object.fromEntries(value === undefined ? others : [...others, [name, value]]);
}

function run(): void {
  const typed = { ...secrets.value };
  secrets.value = {};
  emit("run", {
    // The values come from the defaults of the test case and from the editors: JSON values.
    arguments: values.value as JsonObject,
    secrets: typed,
    files: Object.fromEntries(Object.entries(files.value).map(([name, file]) => [name, file.id])),
    headed: props.recording || headed.value,
    ...(props.debug ? { debug: { stopOnEntry: stopOnEntry.value } } : {}),
  });
}

const form = useTemplateRef("form");
onMounted(() => form.value?.querySelector<HTMLElement>("input")?.focus());
</script>

<template>
  <div
    ref="form"
    class="run-form"
    role="dialog"
    data-test="run-form"
    :aria-label="title"
    @keydown.esc="emit('cancel')"
  >
    <h2 class="run-form__title">{{ title }}</h2>
    <p v-if="parameters.length === 0" class="run-form__note">{{ t("run.form.no_parameters") }}</p>
    <ValueEditor
      v-for="parameter in plain"
      :key="parameter.name"
      :data-test="`run-parameter-${parameter.name}`"
      :kind="inputEditor(undefined, parameter.type) ?? 'text'"
      :label="parameter.name"
      :helper="parameter.description"
      :value="values[parameter.name]"
      @commit="commit(parameter.name, $event)"
    />
    <div v-for="parameter in secret" :key="parameter.name" class="bx--form-item">
      <label class="bx--label" :for="`run-secret-${parameter.name}`">{{ parameter.name }}</label>
      <input
        :id="`run-secret-${parameter.name}`"
        v-model="secrets[parameter.name]"
        class="bx--text-input"
        type="password"
        autocomplete="off"
        :data-test="`run-secret-${parameter.name}`"
      />
      <div class="bx--form__helper-text">{{ t("run.form.secret_help") }}</div>
    </div>
    <div v-for="parameter in fileParameters" :key="parameter.name" class="bx--form-item">
      <span class="bx--label">{{ parameter.name }}</span>
      <div class="run-form__file">
        <cv-button
          kind="tertiary"
          size="sm"
          :data-test="`run-file-${parameter.name}`"
          :aria-label="`${t('run.form.file_choose')}: ${parameter.name}`"
          @click="chooseFile(parameter.name)"
        >
          {{ t("run.form.file_choose") }}
        </cv-button>
        <span :data-test="`run-file-name-${parameter.name}`">
          {{ files[parameter.name]?.name ?? t("run.form.file_none") }}
        </span>
      </div>
      <div class="bx--form__helper-text">
        {{ parameter.description ?? t("run.form.file_help") }}
      </div>
    </div>
    <cv-checkbox
      v-if="!recording"
      value="headed"
      data-test="run-headed"
      :label="t('run.form.headed')"
      :model-value="headed"
      @update:model-value="(on: boolean) => (headed = on)"
    />
    <cv-checkbox
      v-if="debug"
      value="stop_on_entry"
      data-test="run-stop-on-entry"
      :label="t('debug.stop_on_entry')"
      :model-value="stopOnEntry"
      @update:model-value="(on: boolean) => (stopOnEntry = on)"
    />
    <div class="run-form__buttons">
      <cv-button kind="secondary" size="sm" data-test="run-cancel" @click="emit('cancel')">
        {{ t("run.form.cancel") }}
      </cv-button>
      <cv-button kind="primary" size="sm" data-test="run-confirm" @click="run">
        {{ recording ? t("record.start") : debug ? t("debug.start") : t("run.start") }}
      </cv-button>
    </div>
  </div>
</template>

<style scoped>
.run-form {
  position: absolute;
  z-index: 20;
  top: 3rem;
  right: var(--cds-spacing-05);
  display: grid;
  gap: var(--cds-spacing-05);
  width: 24rem;
  max-height: calc(100vh - 6rem);
  overflow: auto;
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-03);
  background: var(--cds-ui-01);
}

.run-form__title {
  font-size: 1rem;
  font-weight: 600;
}

.run-form__note {
  color: var(--cds-text-02);
}

.run-form__file {
  display: flex;
  align-items: center;
  gap: var(--cds-spacing-03);
}

.run-form__buttons {
  display: flex;
  justify-content: flex-end;
  gap: var(--cds-spacing-03);
}
</style>
