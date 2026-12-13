<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { Testcase } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, onMounted, ref, shallowRef, useTemplateRef } from "vue";
import {
  HostError,
  parameterScope,
  type JsonObject,
  type RunFile,
  type RunSecret,
  type SecretAccess,
} from "../host/index.js";
import { inputEditor } from "../properties/editors.js";
import ValueEditor from "../properties/ValueEditor.vue";
import type { RunRequest } from "./testcase-run.js";

// What the user chooses before a run: the values of the parameters of the test case, with their
// defaults, and whether the browser shows its window (always, for "record from here"). A secret
// is typed into a password field; it leaves this form only in the request of the run, or into
// the vault of the host when the user keeps it there, and the form forgets it at once. A secret
// that the vault keeps is sent as its key: the form never sees its value. The file of a file
// parameter is chosen in a dialog of the host: the form gets its name and an id, never its path.
// A debug run may also wait before its first node.

type Parameter = NonNullable<Testcase["parameters"]>[number];

const props = defineProps<{
  parameters: readonly Parameter[];
  /** The run goes up to a node and the recording starts there: the browser needs its window. */
  recording?: boolean;
  /** The run is a debug run: it waits at the breakpoints. */
  debug?: boolean;
  /** Lets the user choose the file of a file parameter; null when the user cancels. */
  pickFile: () => Promise<RunFile | null>;
  /** The vault of the host, for the secret parameters. */
  vault: SecretAccess;
  /** The identity of the test case; without one the vault keeps nothing for it. */
  testcaseId: string | undefined;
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
/** The secret parameters for which the vault keeps a value. */
const kept = ref<Record<string, boolean>>({});
/** The secret parameters whose typed value goes into the vault. */
const keep = ref<Record<string, boolean>>({});
/** Why the vault cannot be used now, as the host says it; empty when it can. */
const vaultProblem = ref("");
const scope = computed(() =>
  props.testcaseId === undefined ? undefined : parameterScope(props.testcaseId),
);
const vaultOffered = computed(() => scope.value !== undefined && vaultProblem.value === "");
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

/** Asks the vault which secrets it keeps; a vault that cannot be used says why. */
async function findKept(): Promise<void> {
  const current = scope.value;
  if (current === undefined) return;
  try {
    for (const { name } of secret.value) {
      kept.value = { ...kept.value, [name]: await props.vault.has({ scope: current, name }) };
    }
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    vaultProblem.value = error.message;
  }
}

async function forget(name: string): Promise<void> {
  const current = scope.value;
  if (current === undefined) return;
  try {
    await props.vault.remove({ scope: current, name });
    kept.value = { ...kept.value, [name]: false };
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    vaultProblem.value = error.message;
  }
}

/**
 * The secrets of the run: what the user typed, kept in the vault first when asked; else the
 * value that the vault keeps. Undefined when the vault refused to keep a value.
 */
async function runSecrets(): Promise<Record<string, RunSecret> | undefined> {
  const typed = { ...secrets.value };
  secrets.value = {};
  const current = scope.value;
  const chosen: Record<string, RunSecret> = {};
  for (const { name } of secret.value) {
    const value = typed[name];
    const key = current === undefined ? undefined : { scope: current, name };
    if (key !== undefined && (value === undefined || value === "") && kept.value[name] === true) {
      chosen[name] = key;
    } else if (
      key !== undefined &&
      value !== undefined &&
      value !== "" &&
      keep.value[name] === true
    ) {
      try {
        await props.vault.store(key, value);
      } catch (error) {
        if (!(error instanceof HostError)) throw error;
        vaultProblem.value = error.message;
        return undefined;
      }
      chosen[name] = key;
    } else if (value !== undefined) {
      chosen[name] = { value };
    }
  }
  return chosen;
}

async function run(): Promise<void> {
  const chosen = await runSecrets();
  if (chosen === undefined) return;
  emit("run", {
    // The values come from the defaults of the test case and from the editors: JSON values.
    arguments: values.value as JsonObject,
    secrets: chosen,
    files: Object.fromEntries(Object.entries(files.value).map(([name, file]) => [name, file.id])),
    headed: props.recording || headed.value,
    ...(props.debug ? { debug: { stopOnEntry: stopOnEntry.value } } : {}),
  });
}

const form = useTemplateRef("form");
onMounted(() => {
  form.value?.querySelector<HTMLElement>("input")?.focus();
  void findKept();
});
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
      <div class="bx--form__helper-text" :data-test="`run-secret-help-${parameter.name}`">
        {{
          kept[parameter.name]
            ? t("run.form.secret_kept")
            : vaultOffered
              ? t("run.form.secret_help_vault")
              : t("run.form.secret_help")
        }}
      </div>
      <div v-if="vaultOffered" class="run-form__vault">
        <cv-checkbox
          :value="`keep-${parameter.name}`"
          :data-test="`run-secret-keep-${parameter.name}`"
          :label="t('run.form.secret_keep')"
          :model-value="keep[parameter.name] === true"
          @update:model-value="(on: boolean) => (keep = { ...keep, [parameter.name]: on })"
        />
        <cv-button
          v-if="kept[parameter.name]"
          kind="ghost"
          size="sm"
          :data-test="`run-secret-forget-${parameter.name}`"
          @click="forget(parameter.name)"
        >
          {{ t("run.form.secret_forget") }}
        </cv-button>
      </div>
    </div>
    <p v-if="secret.length > 0 && vaultProblem !== ''" role="alert" class="run-form__problem">
      {{ t("run.form.vault_problem", { reason: vaultProblem }) }}
    </p>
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

.run-form__vault {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cds-spacing-03);
}

.run-form__problem {
  color: var(--cds-text-error);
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
