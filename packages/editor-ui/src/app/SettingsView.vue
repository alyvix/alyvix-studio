<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import { useTranslation } from "i18next-vue";
import { HostError, SETTINGS, type JsonObject, type RuntimeInterpreter } from "../host/index.js";
import { useHost } from "./host.js";
import AssistantSettings from "./AssistantSettings.vue";
import ServerSettings from "./ServerSettings.vue";
import ShortcutSettings from "./ShortcutSettings.vue";
import VaultSettings from "./VaultSettings.vue";
import SwitchToggle from "./SwitchToggle.vue";

const props = defineProps<{ settings: JsonObject }>();
const host = useHost();
const { t } = useTranslation();

const failure = ref("");
const servers = useTemplateRef("servers");
const assistants = useTemplateRef("assistants");

/** Writes changes; a refusal of the host is shown above the settings. True when written. */
async function save(changes: JsonObject): Promise<boolean> {
  failure.value = "";
  try {
    await host.settings.write(changes);
    return true;
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    failure.value = error.message;
    return false;
  }
}

// The two fields keep what the user types; only a valid value is written.
const python = ref(String(props.settings["runtime.python"]));
const pythonValid = ref(true);
/** The Python that the host starts now; undefined on a host without a local runtime. */
const interpreter = ref<RuntimeInterpreter>();
async function readInterpreter(): Promise<void> {
  if (host.capabilities.runtime !== "local") return;
  try {
    interpreter.value = await host.runtime.interpreter();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    interpreter.value = undefined;
  }
}
watch(
  () => props.settings["runtime.python"],
  (value) => {
    python.value = String(value);
    void readInterpreter();
  },
  { immediate: true },
);
const interpreterInUse = computed(() => {
  const path = interpreter.value?.path ?? "";
  switch (interpreter.value?.source) {
    case "setting":
      return t("settings.runtime.in_use_setting");
    case "variable":
      return t("settings.runtime.in_use_variable", { path });
    case "bundled":
      return t("settings.runtime.in_use_bundled", { path });
    case "none":
      return t("settings.runtime.in_use_none");
    default:
      return "";
  }
});
async function savePython(): Promise<void> {
  pythonValid.value = new RegExp(SETTINGS.runtime.python.schema.pattern).test(python.value);
  if (!pythonValid.value || python.value === props.settings["runtime.python"]) return;
  // The host asks the user before it takes another interpreter: without a yes the old one stays.
  if (!(await save({ "runtime.python": python.value }))) {
    python.value = String(props.settings["runtime.python"]);
  }
}

const ideCommand = ref(String(props.settings["debug.ide_command"]));
watch(
  () => props.settings["debug.ide_command"],
  (value) => (ideCommand.value = String(value)),
);
async function saveIdeCommand(): Promise<void> {
  if (ideCommand.value === props.settings["debug.ide_command"]) return;
  // The host asks the user before it takes a command to start: without a yes the old one stays.
  if (!(await save({ "debug.ide_command": ideCommand.value }))) {
    ideCommand.value = String(props.settings["debug.ide_command"]);
  }
}

/** The IDEs whose program the host finds and the user may choose. */
const KNOWN_IDES = ["vscode", "cursor", "pycharm"];
/** The IDE of the settings when it is such an IDE, on a host that starts one. */
const knownIde = computed(() => {
  const ide = props.settings["debug.ide"];
  return host.settings.foundIdeProgram !== undefined &&
    typeof ide === "string" &&
    KNOWN_IDES.includes(ide)
    ? ide
    : undefined;
});
/** The program that the user chose for that IDE; empty when the one of the host is used. */
const chosenProgram = computed(() => {
  const chosen =
    knownIde.value === undefined ? "" : props.settings[`debug.${knownIde.value}_program`];
  return typeof chosen === "string" ? chosen : "";
});
/** The program that the host finds for that IDE; empty when it finds none, undefined while it looks. */
const foundProgram = ref<string>();
// The field shows the program that is started: the one of the user, or else the found one.
const ideProgram = ref(chosenProgram.value);
/** What is wrong with the path in the field, shown under it; empty for nothing. */
const ideProgramProblem = ref("");
async function lookForProgram(ide: string | undefined): Promise<void> {
  foundProgram.value = undefined;
  if (ide === undefined) return;
  let found = "";
  try {
    found = (await host.settings.foundIdeProgram?.(ide)) ?? "";
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
  }
  // The user may have chosen another IDE meanwhile.
  if (knownIde.value !== ide) return;
  foundProgram.value = found;
  if (chosenProgram.value === "") ideProgram.value = found;
}
/** The search of the host for the program of the chosen IDE: a change of the field waits for it. */
let looking = Promise.resolve();
watch(knownIde, (ide) => (looking = lookForProgram(ide)), { immediate: true });
watch([knownIde, chosenProgram], ([, chosen]) => {
  ideProgramProblem.value = "";
  ideProgram.value = chosen === "" ? (foundProgram.value ?? "") : chosen;
});
const ideProgramNote = computed(() => {
  if (chosenProgram.value !== "") return t("settings.debug.program_chosen");
  // Nothing is said about the program before the host has looked for it.
  if (foundProgram.value === undefined) return "";
  return foundProgram.value === ""
    ? t("settings.debug.program_missing")
    : t("settings.debug.program_found");
});
async function saveIdeProgram(): Promise<void> {
  const ide = knownIde.value;
  await looking;
  const found = foundProgram.value;
  // Without a found program here, the user chose another IDE meanwhile.
  if (ide === undefined || found === undefined || knownIde.value !== ide) return;
  // An empty field, or the path that the host found, is no choice of the user.
  const typed = ideProgram.value.trim();
  const wanted = typed === found ? "" : typed;
  ideProgramProblem.value = new RegExp(SETTINGS.debug.vscode_program.schema.pattern).test(wanted)
    ? ""
    : t("settings.debug.program_invalid");
  if (ideProgramProblem.value !== "") return;
  if (wanted !== chosenProgram.value) {
    failure.value = "";
    try {
      await host.settings.write({ [`debug.${ide}_program`]: wanted });
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      if (error.code !== "cancelled") {
        // The path stays in the field, with what is wrong with it right under it.
        ideProgramProblem.value = error.message;
        return;
      }
      // The user said no to the question of the host: the old program stays.
      failure.value = error.message;
      ideProgram.value = chosenProgram.value === "" ? found : chosenProgram.value;
      return;
    }
  }
  ideProgram.value = wanted === "" ? found : wanted;
}
function restoreIdeProgram(): Promise<void> {
  ideProgram.value = "";
  return saveIdeProgram();
}

const zoom = ref(Number(props.settings["advanced.far_view_zoom"]));
const zoomValid = ref(true);
watch(
  () => props.settings["advanced.far_view_zoom"],
  (value) => (zoom.value = Number(value)),
);
watch(zoom, (value) => {
  const { exclusiveMinimum, maximum } = SETTINGS.advanced.far_view_zoom.schema;
  zoomValid.value = Number.isFinite(value) && value > exclusiveMinimum && value <= maximum;
  if (zoomValid.value && value !== props.settings["advanced.far_view_zoom"]) {
    void save({ "advanced.far_view_zoom": value });
  }
});

const farNodes = ref(Number(props.settings["advanced.far_view_nodes"]));
const farNodesValid = ref(true);
watch(
  () => props.settings["advanced.far_view_nodes"],
  (value) => (farNodes.value = Number(value)),
);
watch(farNodes, (value) => {
  const { minimum } = SETTINGS.advanced.far_view_nodes.schema;
  farNodesValid.value = Number.isSafeInteger(value) && value >= minimum;
  if (farNodesValid.value && value !== props.settings["advanced.far_view_nodes"]) {
    void save({ "advanced.far_view_nodes": value });
  }
});

/** Why the log folder could not be shown; empty when nothing failed. */
const logFailure = ref("");
async function openLogFolder(): Promise<void> {
  logFailure.value = "";
  try {
    await host.logs?.openFolder();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    logFailure.value = error.message;
  }
}

/** Brings every setting of the Advanced section back to its default. */
function restoreAdvanced(): void {
  const names = Object.keys(props.settings).filter((name) => name.startsWith("advanced."));
  void save(Object.fromEntries(names.map((name) => [name, null])));
}
</script>

<template>
  <section class="settings" data-test="settings">
    <h2>{{ $t("settings.title") }}</h2>
    <p v-if="failure !== ''" role="alert" class="settings__failure">
      {{ $t("settings.not_saved", { reason: failure }) }}
    </p>

    <h3>{{ $t("settings.appearance.title") }}</h3>
    <cv-radio-group
      :legend-text="$t('settings.appearance.theme')"
      @change="(theme: string) => save({ 'appearance.theme': theme })"
    >
      <cv-radio-button
        name="theme"
        value="light"
        data-test="theme-light"
        :label="$t('settings.appearance.theme_light')"
        :model-value="settings['appearance.theme']"
      />
      <cv-radio-button
        name="theme"
        value="dark"
        data-test="theme-dark"
        :label="$t('settings.appearance.theme_dark')"
        :model-value="settings['appearance.theme']"
      />
      <cv-radio-button
        name="theme"
        value="system"
        data-test="theme-system"
        :label="$t('settings.appearance.theme_system')"
        :model-value="settings['appearance.theme']"
      />
    </cv-radio-group>

    <h3>{{ $t("settings.runtime.title") }}</h3>
    <cv-text-input
      v-model="python"
      data-test="runtime-python"
      :label="$t('settings.runtime.python')"
      :helper-text="$t('settings.runtime.python_help')"
      :invalid-message="pythonValid ? undefined : $t('settings.runtime.python_invalid')"
      @change="savePython"
    />
    <p
      v-if="interpreterInUse !== ''"
      class="bx--form__helper-text settings__note"
      data-test="runtime-in-use"
    >
      {{ interpreterInUse }}
    </p>

    <h3>{{ $t("settings.debug.title") }}</h3>
    <cv-radio-group
      :legend-text="$t('settings.debug.ide')"
      @change="(ide: string) => save({ 'debug.ide': ide })"
    >
      <cv-radio-button
        name="debug-ide"
        value="folder"
        data-test="debug-ide-folder"
        :label="$t('settings.debug.ide_folder')"
        :model-value="settings['debug.ide']"
      />
      <cv-radio-button
        name="debug-ide"
        value="vscode"
        data-test="debug-ide-vscode"
        :label="$t('settings.debug.ide_vscode')"
        :model-value="settings['debug.ide']"
      />
      <cv-radio-button
        name="debug-ide"
        value="cursor"
        data-test="debug-ide-cursor"
        :label="$t('settings.debug.ide_cursor')"
        :model-value="settings['debug.ide']"
      />
      <cv-radio-button
        name="debug-ide"
        value="pycharm"
        data-test="debug-ide-pycharm"
        :label="$t('settings.debug.ide_pycharm')"
        :model-value="settings['debug.ide']"
      />
      <cv-radio-button
        name="debug-ide"
        value="other"
        data-test="debug-ide-other"
        :label="$t('settings.debug.ide_other')"
        :model-value="settings['debug.ide']"
      />
    </cv-radio-group>
    <p class="bx--form__helper-text">{{ $t("settings.debug.ide_help") }}</p>
    <cv-text-input
      v-if="knownIde !== undefined"
      v-model="ideProgram"
      data-test="debug-ide-program"
      :label="$t('settings.debug.ide_program')"
      :helper-text="ideProgramNote"
      :invalid-message="ideProgramProblem === '' ? undefined : ideProgramProblem"
      @change="saveIdeProgram"
    />
    <cv-button
      v-if="knownIde !== undefined && chosenProgram !== ''"
      kind="tertiary"
      size="sm"
      data-test="debug-ide-program-restore"
      @click="restoreIdeProgram"
    >
      {{ $t("settings.debug.program_restore") }}
    </cv-button>
    <cv-text-input
      v-if="settings['debug.ide'] === 'other'"
      v-model="ideCommand"
      data-test="debug-ide-command"
      :label="$t('settings.debug.ide_command')"
      :helper-text="$t('settings.debug.ide_command_help')"
      @change="saveIdeCommand"
    />

    <h3>{{ $t("settings.editor.title") }}</h3>
    <SwitchToggle
      data-test="minimap-setting"
      :label="$t('settings.editor.minimap')"
      :model-value="settings['editor.minimap'] === true"
      @update:model-value="(on: boolean) => save({ 'editor.minimap': on })"
    />
    <p class="bx--form__helper-text">{{ $t("settings.editor.minimap_help") }}</p>

    <ShortcutSettings :settings="settings" @save="save" />

    <h3>{{ $t("settings.recorder.title") }}</h3>
    <SwitchToggle
      data-test="recorder-group-by-page"
      :label="$t('settings.recorder.group_by_page')"
      :model-value="settings['recorder.group_by_page'] === true"
      @update:model-value="(on: boolean) => save({ 'recorder.group_by_page': on })"
    />
    <p class="bx--form__helper-text">{{ $t("settings.recorder.group_by_page_help") }}</p>
    <SwitchToggle
      data-test="recorder-screenshots"
      :label="$t('settings.recorder.screenshots')"
      :model-value="settings['recorder.screenshots'] === true"
      @update:model-value="(on: boolean) => save({ 'recorder.screenshots': on })"
    />
    <p class="bx--form__helper-text">{{ $t("settings.recorder.screenshots_help") }}</p>

    <template v-if="host.updates !== undefined">
      <h3>{{ $t("updates.setting.title") }}</h3>
      <SwitchToggle
        data-test="updates-check"
        :label="$t('updates.setting.check')"
        :model-value="settings['updates.check'] === true"
        @update:model-value="(on: boolean) => save({ 'updates.check': on })"
      />
      <p class="bx--form__helper-text">{{ $t("updates.setting.check_help") }}</p>
    </template>

    <template v-if="host.logs !== undefined">
      <h3>{{ $t("logs.title") }}</h3>
      <p class="bx--form__helper-text">{{ $t("logs.help") }}</p>
      <cv-button kind="tertiary" data-test="open-log-folder" @click="openLogFolder">
        {{ $t("logs.open_folder") }}
      </cv-button>
      <p
        v-if="logFailure !== ''"
        role="alert"
        class="settings__failure settings__note"
        data-test="log-folder-failure"
      >
        {{ logFailure }}
      </p>
    </template>

    <ServerSettings ref="servers" />
    <AssistantSettings
      v-if="host.capabilities.assistant"
      id="assistant-settings"
      ref="assistants"
    />
    <VaultSettings
      @changed="
        servers?.refresh();
        assistants?.refresh();
      "
    />

    <h3>{{ $t("settings.advanced.title") }}</h3>
    <p class="bx--form__helper-text">{{ $t("settings.advanced.help") }}</p>
    <SwitchToggle
      data-test="far-view"
      :label="$t('settings.advanced.far_view')"
      :model-value="settings['advanced.far_view'] === true"
      @update:model-value="(on: boolean) => save({ 'advanced.far_view': on })"
    />
    <p class="bx--form__helper-text">{{ $t("settings.advanced.far_view_help") }}</p>
    <cv-number-input
      v-model="farNodes"
      data-test="far-view-nodes"
      step="50"
      :label="$t('settings.advanced.far_view_nodes')"
      :helper-text="$t('settings.advanced.far_view_nodes_help')"
      :invalid-message="farNodesValid ? undefined : $t('settings.advanced.far_view_nodes_invalid')"
      :aria-label-for-up-button="$t('settings.advanced.increase')"
      :aria-label-for-down-button="$t('settings.advanced.decrease')"
    />
    <cv-number-input
      v-model="zoom"
      data-test="far-view-zoom"
      step="0.05"
      :label="$t('settings.advanced.far_view_zoom')"
      :helper-text="$t('settings.advanced.far_view_zoom_help')"
      :invalid-message="zoomValid ? undefined : $t('settings.advanced.far_view_zoom_invalid')"
      :aria-label-for-up-button="$t('settings.advanced.increase')"
      :aria-label-for-down-button="$t('settings.advanced.decrease')"
    />
    <SwitchToggle
      data-test="only-visible-nodes"
      :label="$t('settings.advanced.only_visible_nodes')"
      :model-value="settings['advanced.only_visible_nodes'] === true"
      @update:model-value="(on: boolean) => save({ 'advanced.only_visible_nodes': on })"
    />
    <p class="bx--form__helper-text">{{ $t("settings.advanced.only_visible_nodes_help") }}</p>
    <SwitchToggle
      data-test="far-view-keeps-all-nodes"
      :label="$t('settings.advanced.far_view_keeps_all_nodes')"
      :model-value="settings['advanced.far_view_keeps_all_nodes'] === true"
      @update:model-value="(on: boolean) => save({ 'advanced.far_view_keeps_all_nodes': on })"
    />
    <p class="bx--form__helper-text">{{ $t("settings.advanced.far_view_keeps_all_nodes_help") }}</p>
    <cv-button kind="tertiary" data-test="restore-advanced" @click="restoreAdvanced">
      {{ $t("settings.advanced.restore_defaults") }}
    </cv-button>
  </section>
</template>

<style scoped>
.settings {
  max-width: 40rem;
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
}

.settings__failure {
  color: var(--cds-text-error);
}

/* A path has no spaces: it breaks anywhere instead of leaving the column. */
.settings__note {
  overflow-wrap: anywhere;
}
</style>
