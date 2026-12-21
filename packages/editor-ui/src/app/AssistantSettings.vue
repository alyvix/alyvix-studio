<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, onMounted, ref, shallowRef, useId } from "vue";
import {
  CUSTOM_PROVIDER,
  HostError,
  PROTOCOL_EFFORT,
  PROVIDER_PRESETS,
  effortLevels,
  presetOf,
  suggestedIn,
  type AssistantEffort,
  type AssistantProtocol,
  type AssistantSetup,
  type VaultState,
} from "../host/index.js";
import { useHost } from "./host.js";

// The assistants of the panel: a provider, its key, a model and the effort. The host keeps the
// keys in the vault; this view sends a typed key once, forgets it, and learns only whether a key
// is kept.

const host = useHost();
const { t } = useTranslation();
const formId = useId();

const setups = shallowRef<readonly AssistantSetup[]>([]);
const vault = ref<VaultState>();
const refusal = ref("");

interface Form {
  /** Missing for an assistant that is not saved yet. */
  id?: string;
  provider: string;
  name: string;
  protocol: AssistantProtocol;
  baseUrl: string;
  model: string;
  effort: AssistantEffort;
}
const form = ref<Form>();
const key = ref("");
const saving = ref(false);
/** Said under the form after a step that needs one more from the user. */
const formNote = ref("");

/** The models the provider lists; null when it has none, undefined while not read. */
const providerModels = shallowRef<readonly string[] | null>();
const modelsFailure = ref("");
const readingModels = ref(false);
/** The user types the name of a model instead of choosing one of the list. */
const typingModel = ref(false);

/** The assistant whose test runs, and what each test said, by id. */
const testing = ref<string>();
const tested = ref<Readonly<Record<string, { works: boolean; message: string }>>>({});

const preset = computed(() => (form.value ? presetOf(form.value.provider) : undefined));
const custom = computed(() => form.value?.provider === CUSTOM_PROVIDER);
const efforts = computed(() =>
  effortLevels(
    custom.value && form.value ? PROTOCOL_EFFORT[form.value.protocol] : preset.value?.effort,
  ),
);
const listed = computed(() =>
  providerModels.value === null || providerModels.value === undefined ? [] : providerModels.value,
);
/** A value of the model list that is no model, as a model has no spaces: the user types one. */
const OTHER_MODEL = " ";
const modelChoice = computed({
  get: () => (typingModel.value ? OTHER_MODEL : (form.value?.model ?? "")),
  set: (value: string) => {
    if (form.value === undefined) return;
    typingModel.value = value === OTHER_MODEL;
    if (!typingModel.value) form.value.model = value;
  },
});

function providerName(setup: Pick<AssistantSetup, "provider" | "name">): string {
  return setup.provider === CUSTOM_PROVIDER
    ? (setup.name ?? "")
    : (presetOf(setup.provider)?.name ?? setup.provider);
}

function needsKey(setup: AssistantSetup): boolean {
  return presetOf(setup.provider)?.needsKey ?? false;
}

function keyState(setup: AssistantSetup): string {
  if (vault.value === "locked") return t("assistant_settings.key_locked");
  if (setup.hasKey) return t("assistant_settings.key_kept");
  return needsKey(setup) ? t("assistant_settings.key_missing") : t("assistant_settings.key_none");
}

const EFFORTS: Readonly<Record<AssistantEffort, string>> = {
  default: t("assistant_settings.effort_default"),
  low: t("assistant_settings.effort_low"),
  medium: t("assistant_settings.effort_medium"),
  high: t("assistant_settings.effort_high"),
};

/** Runs an action of the host; a refusal is shown, and the list is read again. */
async function act(action: () => Promise<void>): Promise<boolean> {
  refusal.value = "";
  let done = true;
  try {
    await action();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    if (error.code !== "cancelled") refusal.value = error.message;
    done = false;
  }
  try {
    [setups.value, vault.value] = await Promise.all([
      host.assistant.setups(),
      host.secrets.state(),
    ]);
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    refusal.value = error.message;
  }
  return done;
}

function add(): void {
  const first = PROVIDER_PRESETS[0];
  if (first === undefined) return;
  form.value = {
    provider: first.id,
    name: "",
    protocol: "openai",
    baseUrl: "https://",
    model: "",
    effort: "default",
  };
  key.value = "";
  formNote.value = "";
  providerModels.value = undefined;
  typingModel.value = false;
}

/** Another provider in the form of a new assistant: no effort yet. */
function chooseProvider(provider: string): void {
  if (form.value === undefined) return;
  form.value.provider = provider;
  form.value.effort = "default";
}

async function readModels(id: string): Promise<void> {
  providerModels.value = undefined;
  modelsFailure.value = "";
  readingModels.value = true;
  try {
    const models = await host.assistant.providerModels(id);
    providerModels.value = models === null ? null : [...models].sort();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    modelsFailure.value = error.message;
  } finally {
    readingModels.value = false;
  }
  const fields = form.value;
  if (fields === undefined) return;
  // Without a model yet, the suggestion of the preset, only when the provider lists it.
  if (fields.model === "") fields.model = suggestedIn(fields.provider, listed.value);
  // A model that is not in the list stays, typed.
  typingModel.value =
    listed.value.length === 0 || (fields.model !== "" && !listed.value.includes(fields.model));
}

function change(setup: AssistantSetup): void {
  form.value = {
    id: setup.id,
    provider: setup.provider,
    name: setup.name ?? "",
    protocol: setup.protocol ?? "openai",
    baseUrl: setup.baseUrl ?? "https://",
    model: setup.model,
    effort: setup.effort,
  };
  key.value = "";
  formNote.value = "";
  void readModels(setup.id);
}

async function save(): Promise<void> {
  const fields = form.value;
  if (fields === undefined || saving.value) return;
  const typed = key.value.trim();
  key.value = "";
  saving.value = true;
  let id = fields.id;
  const done = await act(async () => {
    id = await host.assistant.save(
      {
        ...(fields.id === undefined ? {} : { id: fields.id }),
        provider: fields.provider,
        ...(fields.provider === CUSTOM_PROVIDER
          ? { name: fields.name, protocol: fields.protocol, baseUrl: fields.baseUrl }
          : {}),
        model: fields.model,
        effort: fields.effort,
      },
      typed === "" ? undefined : typed,
    );
  });
  saving.value = false;
  if (!done || id === undefined) return;
  // Without a model, the assistant stays in the form: the provider lists its models now.
  if (fields.model.trim() === "") {
    fields.id = id;
    await readModels(id);
    formNote.value =
      listed.value.length === 0
        ? t("assistant_settings.type_model")
        : fields.model === ""
          ? t("assistant_settings.choose_model")
          : t("assistant_settings.suggested_model", { model: fields.model });
    return;
  }
  form.value = undefined;
}

async function test(setup: AssistantSetup): Promise<void> {
  testing.value = setup.id;
  let result = { works: true, message: t("assistant_settings.works") };
  try {
    await host.assistant.test(setup.id);
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    result = { works: false, message: error.message };
  }
  testing.value = undefined;
  tested.value = { ...tested.value, [setup.id]: result };
}

async function remove(setup: AssistantSetup): Promise<void> {
  if (await act(() => host.assistant.remove(setup.id))) {
    if (form.value?.id === setup.id) form.value = undefined;
  }
}

onMounted(() => act(() => Promise.resolve()));

/** The vault changed (unlocked or deleted): which keys are kept may have changed too. */
defineExpose({ refresh: () => act(() => Promise.resolve()) });
</script>

<template>
  <section class="assistant-settings" data-test="assistant-settings">
    <h3>{{ t("assistant_settings.title") }}</h3>
    <p class="bx--form__helper-text">{{ t("assistant_settings.help") }}</p>
    <p
      v-if="refusal !== ''"
      role="alert"
      class="assistant-settings__refusal"
      data-test="assistant-settings-refusal"
    >
      {{ refusal }}
    </p>
    <p
      v-if="vault === 'locked' && setups.length > 0"
      class="bx--form__helper-text"
      data-test="assistant-settings-locked"
    >
      {{ t("assistant_settings.vault_locked") }}
    </p>
    <p v-if="setups.length === 0 && form === undefined" class="bx--form__helper-text">
      {{ t("assistant_settings.none") }}
    </p>
    <ul class="assistant-settings__list">
      <li
        v-for="setup in setups"
        :key="setup.id"
        class="assistant-settings__item"
        data-test="assistant-setup"
      >
        <strong class="assistant-settings__name">
          {{
            setup.model === ""
              ? t("assistant_settings.name_without_model", { provider: providerName(setup) })
              : t("assistant_settings.name", { provider: providerName(setup), model: setup.model })
          }}
        </strong>
        <div class="bx--form__helper-text assistant-settings__wrap">
          {{
            t("assistant_settings.summary", {
              key: keyState(setup),
              effort: EFFORTS[setup.effort],
            })
          }}
        </div>
        <div
          v-if="setup.baseUrl !== undefined"
          class="bx--form__helper-text assistant-settings__wrap"
        >
          {{ setup.baseUrl }}
        </div>
        <p
          v-if="tested[setup.id] !== undefined"
          :role="tested[setup.id]?.works ? 'status' : 'alert'"
          class="assistant-settings__wrap"
          :class="{ 'assistant-settings__refusal': !tested[setup.id]?.works }"
          data-test="assistant-setup-tested"
          :data-works="tested[setup.id]?.works"
        >
          {{ tested[setup.id]?.message }}
        </p>
        <div class="assistant-settings__buttons">
          <cv-button
            kind="primary"
            size="sm"
            data-test="assistant-setup-test"
            :disabled="testing !== undefined || setup.model === ''"
            @click="test(setup)"
          >
            {{
              testing === setup.id ? t("assistant_settings.testing") : t("assistant_settings.test")
            }}
          </cv-button>
          <cv-button
            kind="ghost"
            size="sm"
            data-test="assistant-setup-change"
            @click="change(setup)"
          >
            {{ t("assistant_settings.change") }}
          </cv-button>
          <cv-button
            kind="danger--ghost"
            size="sm"
            data-test="assistant-setup-remove"
            @click="remove(setup)"
          >
            {{ t("assistant_settings.remove") }}
          </cv-button>
        </div>
      </li>
    </ul>

    <div
      v-if="form !== undefined"
      class="assistant-settings__form"
      data-test="assistant-setup-form"
    >
      <cv-select
        :model-value="form.provider"
        data-test="assistant-setup-provider"
        :label="t('assistant_settings.provider')"
        :disabled="form.id !== undefined"
        @update:model-value="chooseProvider"
      >
        <cv-select-option v-for="each in PROVIDER_PRESETS" :key="each.id" :value="each.id">
          {{ each.name }}
        </cv-select-option>
        <cv-select-option :value="CUSTOM_PROVIDER">
          {{ t("assistant_settings.custom") }}
        </cv-select-option>
      </cv-select>

      <template v-if="custom">
        <cv-text-input
          v-model="form.name"
          data-test="assistant-setup-name"
          :label="t('assistant_settings.custom_name')"
        />
        <cv-radio-group
          :legend-text="t('assistant_settings.protocol')"
          @change="(protocol: AssistantProtocol) => form && (form.protocol = protocol)"
        >
          <cv-radio-button
            name="assistant-protocol"
            value="openai"
            data-test="assistant-setup-protocol-openai"
            :label="t('assistant_settings.protocol_openai')"
            :model-value="form.protocol"
          />
          <cv-radio-button
            name="assistant-protocol"
            value="anthropic"
            data-test="assistant-setup-protocol-anthropic"
            :label="t('assistant_settings.protocol_anthropic')"
            :model-value="form.protocol"
          />
        </cv-radio-group>
        <cv-text-input
          v-model="form.baseUrl"
          data-test="assistant-setup-url"
          :label="t('assistant_settings.address')"
          :helper-text="t('assistant_settings.address_help')"
        />
      </template>

      <div class="bx--form-item">
        <label class="bx--label" :for="`${formId}-key`">{{ t("assistant_settings.key") }}</label>
        <input
          :id="`${formId}-key`"
          v-model="key"
          class="bx--text-input"
          type="password"
          autocomplete="off"
          spellcheck="false"
          data-test="assistant-setup-key"
          :aria-describedby="`${formId}-key-help`"
        />
        <div :id="`${formId}-key-help`" class="bx--form__helper-text">
          {{
            form.id !== undefined
              ? t("assistant_settings.key_help_change")
              : preset !== undefined && !preset.needsKey
                ? t("assistant_settings.key_help_local", { provider: preset.name })
                : t("assistant_settings.key_help")
          }}
        </div>
      </div>
      <cv-button
        v-if="preset?.keyPage !== undefined"
        kind="ghost"
        size="sm"
        class="assistant-settings__link"
        data-test="assistant-setup-key-page"
        @click="act(() => host.assistant.openKeyPage(form?.provider ?? ''))"
      >
        {{ t("assistant_settings.key_page", { provider: preset.name }) }}
      </cv-button>

      <p
        v-if="form.id === undefined"
        class="bx--form__helper-text"
        data-test="assistant-setup-model-later"
      >
        {{ t("assistant_settings.model_after_save") }}
      </p>
      <p v-else-if="readingModels" class="bx--form__helper-text" role="status">
        {{ t("assistant_settings.models_reading") }}
      </p>
      <cv-select
        v-if="form.id !== undefined && listed.length > 0"
        v-model="modelChoice"
        data-test="assistant-setup-model-list"
        :label="t('assistant_settings.model')"
      >
        <cv-select-option v-if="modelChoice === ''" value="" disabled>{{
          t("assistant_settings.model_choose")
        }}</cv-select-option>
        <cv-select-option v-for="each in listed" :key="each" :value="each">{{
          each
        }}</cv-select-option>
        <cv-select-option :value="OTHER_MODEL">{{
          t("assistant_settings.model_other")
        }}</cv-select-option>
      </cv-select>
      <cv-text-input
        v-if="form.id !== undefined && !readingModels && (listed.length === 0 || typingModel)"
        v-model="form.model"
        data-test="assistant-setup-model"
        :label="
          listed.length === 0 ? t('assistant_settings.model') : t('assistant_settings.model_typed')
        "
        :helper-text="
          modelsFailure !== ''
            ? t('assistant_settings.models_failed', { reason: modelsFailure })
            : providerModels === null
              ? t('assistant_settings.models_none')
              : ''
        "
      />

      <template v-if="efforts.length > 0">
        <cv-select
          v-model="form.effort"
          data-test="assistant-setup-effort"
          :label="t('assistant_settings.effort')"
          :helper-text="
            preset?.effort === 'thinking'
              ? t('assistant_settings.effort_help_switch')
              : t('assistant_settings.effort_help')
          "
        >
          <cv-select-option value="default">{{ EFFORTS.default }}</cv-select-option>
          <cv-select-option v-for="each in efforts" :key="each" :value="each">
            {{ EFFORTS[each] }}
          </cv-select-option>
        </cv-select>
      </template>

      <p v-if="formNote !== ''" role="status" data-test="assistant-setup-note">{{ formNote }}</p>
      <div class="assistant-settings__buttons">
        <cv-button
          kind="primary"
          size="sm"
          data-test="assistant-setup-save"
          :disabled="saving"
          @click="save"
        >
          {{ t("assistant_settings.save") }}
        </cv-button>
        <cv-button kind="secondary" size="sm" @click="form = undefined">
          {{ t("assistant_settings.cancel") }}
        </cv-button>
      </div>
    </div>
    <cv-button
      v-else
      kind="tertiary"
      size="sm"
      class="assistant-settings__add"
      data-test="assistant-setup-add"
      @click="add"
    >
      {{ t("assistant_settings.add") }}
    </cv-button>
  </section>
</template>

<style scoped>
.assistant-settings {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
}

.assistant-settings__refusal {
  color: var(--cds-text-error);
}

.assistant-settings__list {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
}

.assistant-settings__item,
.assistant-settings__form {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-03);
}

.assistant-settings__form {
  gap: var(--cds-spacing-05);
}

/* A model or an address has no spaces: it breaks anywhere instead of leaving the column. */
.assistant-settings__name,
.assistant-settings__wrap {
  overflow-wrap: anywhere;
}

.assistant-settings__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cds-spacing-03);
}

.assistant-settings__add,
.assistant-settings__link {
  align-self: flex-start;
}
</style>
