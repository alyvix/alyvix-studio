<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { onMounted, ref, shallowRef, useTemplateRef } from "vue";
import { HostError, type ServerProfile, type ServerTestcase } from "../host/index.js";
import { useHost } from "./host.js";

// "Open from server": the test cases of the tenant of a profile, with their last revision, who
// edits them and whether the server runs them. A test case that somebody else edits opens
// read-only.

const props = defineProps<{
  /** Opens a test case; false when the user kept the open one. Rejects with a HostError. */
  open: (profile: string, testcaseId: string, edit: boolean) => Promise<boolean>;
}>();
const emit = defineEmits<{ close: [] }>();
const host = useHost();
const { t } = useTranslation();

const profiles = shallowRef<readonly ServerProfile[]>([]);
const profile = ref("");
const testcases = shallowRef<readonly ServerTestcase[]>([]);
/** The profiles, then the test cases of one, are read. */
const loading = ref(true);
const busy = ref(false);
const refusal = ref("");
/** The test case whose lease another user holds: it can still be opened read-only. */
const held = shallowRef<ServerTestcase>();

/** Runs an action of the host; a refusal is shown with the message of the host. */
async function act(action: () => Promise<void>): Promise<void> {
  refusal.value = "";
  held.value = undefined;
  try {
    await action();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    refusal.value = error.message;
  }
}

async function list(name: string): Promise<void> {
  profile.value = name;
  testcases.value = [];
  loading.value = true;
  await act(async () => {
    testcases.value = await host.servers.testcases(name);
  });
  loading.value = false;
}

async function choose(testcase: ServerTestcase, edit: boolean): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  let leaseHeld = false;
  await act(async () => {
    try {
      if (await props.open(profile.value, testcase.id, edit)) emit("close");
    } catch (error) {
      if (!(error instanceof HostError) || error.code !== "lease_held") throw error;
      leaseHeld = true;
    }
  });
  busy.value = false;
  if (!leaseHeld) return;
  // The list tells who took the lease since it was read.
  await list(profile.value);
  const now = testcases.value.find(({ id }) => id === testcase.id) ?? testcase;
  held.value = now;
  refusal.value = t("server.open.lease_held", {
    holder: now.editedBy ?? t("server.someone"),
    name: now.name,
  });
}

function revisionText(testcase: ServerTestcase): string {
  const head = testcase.head;
  if (head === undefined) return t("server.open.no_revision");
  const when = new Date(head.savedAt).toLocaleString();
  return head.savedBy === undefined
    ? t("server.open.saved", { when })
    : t("server.open.saved_by", { when, who: head.savedBy });
}

function executionText({ execution }: ServerTestcase): string {
  if (execution === undefined) return "";
  return execution.enabled
    ? t("server.open.runs_every", { minutes: String(execution.intervalMinutes) })
    : t("server.open.not_run");
}

const dialog = useTemplateRef("dialog");
onMounted(async () => {
  dialog.value?.focus();
  await act(async () => {
    profiles.value = await host.servers.profiles();
  });
  const first = profiles.value.find(({ signedIn }) => signedIn) ?? profiles.value[0];
  if (first === undefined) loading.value = false;
  else await list(first.name);
});
</script>

<template>
  <div
    ref="dialog"
    class="server-dialog"
    role="dialog"
    tabindex="-1"
    data-test="server-open"
    :aria-label="t('server.open.title')"
    @keydown.esc="emit('close')"
  >
    <h2 class="server-dialog__title">{{ t("server.open.title") }}</h2>
    <p v-if="profiles.length === 0 && !loading" class="bx--form__helper-text">
      {{ t("server.no_profiles") }}
    </p>
    <cv-select
      v-else
      data-test="server-open-profile"
      :label="t('server.profile')"
      :model-value="profile"
      @change="list"
    >
      <cv-select-option v-for="each in profiles" :key="each.name" :value="each.name">
        {{ each.name }}
      </cv-select-option>
    </cv-select>
    <p
      v-if="refusal !== ''"
      role="alert"
      class="server-dialog__refusal"
      data-test="server-open-refusal"
    >
      {{ refusal }}
    </p>
    <cv-button
      v-if="held !== undefined"
      kind="primary"
      size="sm"
      data-test="server-open-held-read-only"
      :disabled="busy"
      @click="choose(held, false)"
    >
      {{ t("server.open.read_only") }}
    </cv-button>
    <p v-if="loading" class="bx--form__helper-text" data-test="server-open-loading">
      {{ t("server.open.loading") }}
    </p>
    <p
      v-else-if="profile !== '' && refusal === '' && testcases.length === 0"
      class="bx--form__helper-text"
      data-test="server-open-empty"
    >
      {{ t("server.open.empty") }}
    </p>
    <ul class="server-dialog__list">
      <li
        v-for="testcase in testcases"
        :key="testcase.id"
        class="server-dialog__testcase"
        data-test="server-testcase"
        :data-name="testcase.name"
      >
        <div class="server-dialog__about">
          <strong>{{ testcase.name }}</strong>
          <span class="bx--form__helper-text">{{ revisionText(testcase) }}</span>
          <span v-if="testcase.editedBy !== undefined" data-test="server-testcase-edited-by">
            {{ t("server.open.edited_by", { holder: testcase.editedBy }) }}
          </span>
          <span class="bx--form__helper-text" data-test="server-testcase-execution">
            {{ executionText(testcase) }}
          </span>
        </div>
        <div class="server-dialog__buttons">
          <cv-button
            kind="primary"
            size="sm"
            data-test="server-testcase-open"
            :disabled="busy || testcase.head === undefined"
            @click="choose(testcase, true)"
          >
            {{ t("server.open.edit") }}
          </cv-button>
          <cv-button
            kind="ghost"
            size="sm"
            data-test="server-testcase-read-only"
            :disabled="busy || testcase.head === undefined"
            @click="choose(testcase, false)"
          >
            {{ t("server.open.read_only") }}
          </cv-button>
        </div>
      </li>
    </ul>
    <div class="server-dialog__buttons server-dialog__end">
      <cv-button kind="secondary" size="sm" data-test="server-open-cancel" @click="emit('close')">
        {{ t("server.cancel") }}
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
  width: min(40rem, 90vw);
  max-height: calc(100vh - 6rem);
  overflow: auto;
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

.server-dialog__list {
  display: grid;
  gap: var(--cds-spacing-03);
}

.server-dialog__testcase {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cds-spacing-05);
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-03);
}

.server-dialog__about {
  display: grid;
  gap: var(--cds-spacing-02);
  overflow-wrap: anywhere;
}

.server-dialog__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cds-spacing-03);
}

.server-dialog__end {
  justify-content: flex-end;
}
</style>
