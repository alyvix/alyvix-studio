<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, onMounted, ref, shallowRef, useTemplateRef } from "vue";
import { HostError, type ServerExecution, type ServerProfile } from "../host/index.js";
import { useHost } from "./host.js";
import type { TestcaseFile } from "./testcase-file.js";

// "Save to server": the first save of a test case on a server asks for its name; a test case that
// is on a server already is saved there as a new revision. Both have the switch "enabled for
// execution" with its interval.

const props = defineProps<{ file: TestcaseFile }>();
const emit = defineEmits<{ close: [] }>();
const host = useHost();
const { t } = useTranslation();

/** The longest interval that Studio sends: one year. */
const MAX_INTERVAL_MINUTES = 366 * 24 * 60;
/** What the server does with a test case that has no schedule; 5 minutes when it is turned on. */
const NOT_RUN: ServerExecution = { enabled: false, intervalMinutes: 5 };

const copy = props.file.server.value;
/** The test case is open for edit on a server: the save is a new revision of it. */
const updating = copy?.editing === true;
/** How the server runs the test case now; undefined when the role of the user does not show it. */
const before = updating ? copy.testcase.execution : NOT_RUN;

const profiles = shallowRef<readonly ServerProfile[]>([]);
const profile = ref(copy?.profile ?? "");
const name = ref(copy?.testcase.name ?? props.file.name.value);
/** A test case of a server opened read-only goes there again only as a test case of its own. */
const newIdentity = ref(copy !== undefined);
/** The server has a test case with the identity of the file. */
const exists = ref(false);
const enabled = ref(before?.enabled ?? false);
const interval = ref(before?.intervalMinutes ?? NOT_RUN.intervalMinutes);
const intervalValid = computed(
  () =>
    !enabled.value ||
    (Number.isInteger(interval.value) &&
      interval.value >= 1 &&
      interval.value <= MAX_INTERVAL_MINUTES),
);
const busy = ref(false);
const refusal = ref("");
/** Said after a save whose runs did not change as asked: the dialog then only closes. */
const notice = ref("");

/** Sends the test case; true once the server has it. */
async function send(): Promise<boolean> {
  const file = props.file;
  if (updating) {
    await file.save();
    // A conflict has its own question, which takes the place of this dialog.
    if (file.conflict.value !== undefined) emit("close");
    else if (file.failure.value !== "") refusal.value = file.failure.value;
    return !file.modified.value && file.failure.value === "" && file.conflict.value === undefined;
  }
  const typed = name.value.trim();
  try {
    return await file.saveToServer(profile.value, typed, newIdentity.value);
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    exists.value = error.code === "testcase_exists";
    if (error.code === "name_taken") refusal.value = t("server.save.name_taken", { name: typed });
    else if (exists.value) refusal.value = t("server.save.exists");
    else refusal.value = t("server.save.failed", { reason: error.message });
    return false;
  }
}

/** Turns the runs on or off as the switch says; the text for the user when that did not go well. */
async function changeRuns(): Promise<string> {
  const wanted: ServerExecution = { enabled: enabled.value, intervalMinutes: interval.value };
  const same =
    before !== undefined &&
    wanted.enabled === before.enabled &&
    (!wanted.enabled || wanted.intervalMinutes === before.intervalMinutes);
  if (before === undefined || same) return "";
  try {
    const warnings = await props.file.setExecution(wanted);
    return warnings.length === 0 ? "" : t("server.save.warnings", { warnings: warnings.join(" ") });
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    return t("server.save.runs_failed", { reason: error.message });
  }
}

async function save(asNew = false): Promise<void> {
  refusal.value = "";
  if (!updating && name.value.trim() === "") {
    refusal.value = t("server.save.name_missing");
    return;
  }
  if (!intervalValid.value || busy.value) return;
  if (asNew) newIdentity.value = true;
  busy.value = true;
  try {
    if (!(await send())) return;
    notice.value = await changeRuns();
    if (notice.value === "") emit("close");
  } finally {
    busy.value = false;
  }
}

const dialog = useTemplateRef("dialog");
onMounted(async () => {
  dialog.value?.querySelector<HTMLElement>("input, select")?.focus();
  if (updating) return;
  try {
    profiles.value = await host.servers.profiles();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    refusal.value = error.message;
  }
  if (profile.value === "") {
    profile.value =
      (profiles.value.find(({ signedIn }) => signedIn) ?? profiles.value[0])?.name ?? "";
  }
});
</script>

<template>
  <div
    ref="dialog"
    class="server-dialog"
    role="dialog"
    data-test="server-save"
    :aria-label="t('server.save.title')"
    @keydown.esc="emit('close')"
  >
    <h2 class="server-dialog__title">{{ t("server.save.title") }}</h2>
    <p v-if="updating && copy !== undefined" data-test="server-save-update">
      {{ t("server.save.update", { name: copy.testcase.name, profile: copy.profile }) }}
    </p>
    <template v-else>
      <p v-if="copy !== undefined" data-test="server-save-copy">
        {{ t("server.save.copy_of_server", { name: copy.testcase.name }) }}
      </p>
      <p v-if="profiles.length === 0" class="bx--form__helper-text">
        {{ t("server.no_profiles") }}
      </p>
      <cv-select
        v-else
        data-test="server-save-profile"
        :label="t('server.profile')"
        :model-value="profile"
        @change="(chosen: string) => (profile = chosen)"
      >
        <cv-select-option v-for="each in profiles" :key="each.name" :value="each.name">
          {{ each.name }}
        </cv-select-option>
      </cv-select>
      <cv-text-input
        v-model="name"
        data-test="server-save-name"
        maxlength="100"
        :label="t('server.save.name')"
        :helper-text="t('server.save.name_help')"
      />
    </template>
    <p
      v-if="before === undefined"
      class="bx--form__helper-text"
      data-test="server-save-runs-hidden"
    >
      {{ t("server.save.runs_hidden") }}
    </p>
    <template v-else>
      <cv-toggle
        value="enabled"
        data-test="server-save-enabled"
        :label="t('server.save.enabled')"
        :model-value="enabled"
        @update:model-value="(on: boolean) => (enabled = on)"
      />
      <cv-number-input
        v-if="enabled"
        v-model="interval"
        data-test="server-save-interval"
        :min="1"
        :max="MAX_INTERVAL_MINUTES"
        :label="t('server.save.interval')"
        :helper-text="t('server.save.enabled_help')"
        :invalid-message="intervalValid ? undefined : t('server.save.interval_invalid')"
        :aria-label-for-up-button="t('server.save.increase')"
        :aria-label-for-down-button="t('server.save.decrease')"
      />
    </template>
    <p
      v-if="refusal !== ''"
      role="alert"
      class="server-dialog__refusal"
      data-test="server-save-refusal"
    >
      {{ refusal }}
    </p>
    <p v-if="notice !== ''" role="alert" data-test="server-save-notice">{{ notice }}</p>
    <div class="server-dialog__buttons">
      <template v-if="notice === ''">
        <cv-button kind="secondary" size="sm" data-test="server-save-cancel" @click="emit('close')">
          {{ t("server.cancel") }}
        </cv-button>
        <cv-button
          v-if="exists"
          kind="primary"
          size="sm"
          data-test="server-save-as-new"
          :disabled="busy"
          @click="save(true)"
        >
          {{ t("server.save.as_new") }}
        </cv-button>
        <cv-button
          v-else
          kind="primary"
          size="sm"
          data-test="server-save-confirm"
          :disabled="busy || (!updating && profile === '')"
          @click="save()"
        >
          {{ t("server.save.save") }}
        </cv-button>
      </template>
      <cv-button
        v-else
        kind="primary"
        size="sm"
        data-test="server-save-close"
        @click="emit('close')"
      >
        {{ t("server.close") }}
      </cv-button>
    </div>
  </div>
</template>

<style scoped>
.server-dialog {
  position: absolute;
  z-index: 20;
  top: 3rem;
  left: 50%;
  display: grid;
  gap: var(--cds-spacing-05);
  width: min(28rem, 90vw);
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-03);
  background: var(--cds-ui-01);
  transform: translateX(-50%);
}

.server-dialog__title {
  font-size: 1rem;
  font-weight: 600;
}

.server-dialog__refusal {
  color: var(--cds-text-error);
}

.server-dialog__buttons {
  display: flex;
  justify-content: flex-end;
  gap: var(--cds-spacing-03);
}
</style>
