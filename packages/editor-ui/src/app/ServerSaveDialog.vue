<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import {
  HostError,
  type ServerExecution,
  type ServerProfile,
  type ServerTestcase,
} from "../host/index.js";
import { useHost } from "./host.js";
import type { TestcaseFile } from "./testcase-file.js";
import SwitchToggle from "./SwitchToggle.vue";

// "Save to server": the first save of a test case on a server asks for its name; a test case that
// is on a server already is saved there as a new revision. Both have the switch "enabled for
// execution" with its interval. When the server has the test case of the file under another
// name, the user chooses: rename it there, save the file as a new test case, or keep the name of
// the server.

const props = defineProps<{ file: TestcaseFile }>();
const emit = defineEmits<{ close: [] }>();
const host = useHost();
const { t } = useTranslation();

/** The longest interval that Studio sends: one year. */
const MAX_INTERVAL_MINUTES = 366 * 24 * 60;
/** What the server does with a test case that has no schedule; 5 minutes when it is turned on. */
const NOT_RUN: ServerExecution = { enabled: false, intervalMinutes: 5 };

/**
 * How the file goes to the server: as a new test case, as a new test case with an identity of its
 * own, or as the newest revision of the test case of the server that has its identity, renamed
 * to the typed name or with the name it has there.
 */
type Choice = "create" | "as_new" | "rename" | "keep";

const copy = props.file.server.value;
/** The test case is open for edit on a server: the save is a new revision of it. */
const updating = copy?.editing === true;

const profiles = shallowRef<readonly ServerProfile[]>([]);
const profile = ref(copy?.profile ?? "");
const name = ref(copy?.testcase.name ?? props.file.name.value);
/** A test case of a server opened read-only goes there again only as a test case of its own. */
const newIdentity = ref(copy !== undefined);
/** The server has a test case with the identity of the file. */
const exists = ref(false);
/** That test case, when the user may see it; undefined when it is of another tenant. */
const existing = shallowRef<ServerTestcase>();
/**
 * How the server runs the test case that the switch is about now; undefined when the role of the
 * user does not show it. Once the server has the test case of the file, the switch is about it.
 */
const before = computed(() =>
  existing.value !== undefined
    ? existing.value.execution
    : updating
      ? copy.testcase.execution
      : NOT_RUN,
);
const enabled = ref(before.value?.enabled ?? false);
const interval = ref(before.value?.intervalMinutes ?? NOT_RUN.intervalMinutes);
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

const typed = computed(() => name.value.trim());
/** Renaming is a choice only for a name that the test case of the server does not have. */
const canRename = computed(() => typed.value !== "" && typed.value !== existing.value?.name);

/** What the user puts the file on top of: who saved the head of the test case, and when. */
const existsText = computed(() => {
  const head = existing.value?.head;
  if (existing.value === undefined || head === undefined) return "";
  return t("server.save.exists_found", {
    server: existing.value.name,
    when: new Date(head.savedAt).toLocaleString(),
    who: head.savedBy ?? t("server.someone"),
  });
});

// Another server has its own test cases.
watch(profile, () => {
  exists.value = false;
  existing.value = undefined;
  refusal.value = "";
});

/** Reads the test case of the server with this identity again, and shows its runs. */
async function findExisting(id: string | undefined): Promise<void> {
  existing.value = undefined;
  if (id === undefined) return;
  existing.value = (await host.servers.testcases(profile.value)).find((each) => each.id === id);
  enabled.value = before.value?.enabled ?? false;
  interval.value = before.value?.intervalMinutes ?? NOT_RUN.intervalMinutes;
}

/** Shows why the server did not take the file, with what to do. */
async function refused(error: HostError): Promise<void> {
  const existingId = existing.value?.id;
  if (error.code === "name_taken") {
    refusal.value = t("server.save.name_taken", { name: typed.value });
  } else if (error.code === "testcase_exists") {
    exists.value = true;
    const id = error.data?.["testcaseId"];
    await findExisting(typeof id === "string" ? id : undefined);
  } else if (error.code === "lease_held") {
    // The list says who took the lease since it was read.
    await findExisting(existingId);
    refusal.value = t("server.save.lease_held", {
      holder: existing.value?.editedBy ?? t("server.someone"),
      server: existing.value?.name ?? "",
    });
  } else if (error.code === "head_changed") {
    await findExisting(existingId);
    refusal.value = t("server.save.head_changed");
  } else {
    refusal.value = t("server.save.failed", { reason: error.message });
  }
}

/** Sends the test case; true once the server has it. */
async function send(choice: Choice): Promise<boolean> {
  const file = props.file;
  if (updating) {
    await file.save();
    // A conflict has its own question, which takes the place of this dialog.
    if (file.conflict.value !== undefined) emit("close");
    else if (file.failure.value !== "") refusal.value = file.failure.value;
    return !file.modified.value && file.failure.value === "" && file.conflict.value === undefined;
  }
  try {
    const found = existing.value;
    if ((choice === "rename" || choice === "keep") && found?.head !== undefined) {
      const renamed = choice === "rename" ? typed.value : undefined;
      return await file.saveAsRevision(profile.value, found.id, found.head.id, renamed);
    }
    return await file.saveToServer(
      profile.value,
      typed.value,
      newIdentity.value || choice === "as_new",
    );
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    try {
      await refused(error);
    } catch (again) {
      if (!(again instanceof HostError)) throw again;
      refusal.value = t("server.save.failed", { reason: again.message });
    }
    return false;
  }
}

/** Turns the runs on or off as the switch says; the text for the user when that did not go well. */
async function changeRuns(choice: Choice): Promise<string> {
  // A new test case has no schedule yet; the switch was about the one of the server.
  const was = choice === "as_new" ? NOT_RUN : before.value;
  const wanted: ServerExecution = { enabled: enabled.value, intervalMinutes: interval.value };
  const same =
    was !== undefined &&
    wanted.enabled === was.enabled &&
    (!wanted.enabled || wanted.intervalMinutes === was.intervalMinutes);
  if (was === undefined || same) return "";
  try {
    await props.file.setExecution(wanted);
    return "";
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    return t("server.save.runs_failed", { reason: error.message });
  }
}

async function save(choice: Choice): Promise<void> {
  refusal.value = "";
  if (!updating && typed.value === "") {
    refusal.value = t("server.save.name_missing");
    return;
  }
  if (!intervalValid.value || busy.value) return;
  busy.value = true;
  try {
    if (!(await send(choice))) return;
    const runs = await changeRuns(choice);
    // What the server said about the runs, at the save or at their change.
    notice.value = runs !== "" ? runs : props.file.serverNotice.value;
    if (notice.value === "") emit("close");
  } finally {
    busy.value = false;
  }
}

/** The choices when the server has the test case of the file, each with what it does. */
const choices = computed(() => {
  const server = existing.value?.name ?? "";
  const all: { choice: Choice; label: string; help: string }[] = [];
  const onTop = existing.value?.head !== undefined;
  if (onTop && canRename.value) {
    all.push({
      choice: "rename",
      label: t("server.save.rename"),
      help: t("server.save.rename_help", { server, name: typed.value }),
    });
  }
  all.push({
    choice: "as_new",
    label: t("server.save.as_new"),
    help:
      existing.value === undefined
        ? t("server.save.as_new_hidden_help", { name: typed.value })
        : t("server.save.as_new_help", { server, name: typed.value }),
  });
  if (onTop) {
    all.push({
      choice: "keep",
      label: t("server.save.keep"),
      help: t("server.save.keep_help", { server }),
    });
  }
  return all;
});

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
      <SwitchToggle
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
    <section
      v-if="exists && notice === ''"
      class="server-dialog__exists"
      data-test="server-save-exists"
      :aria-label="t('server.save.exists_title')"
    >
      <p v-if="existing === undefined" data-test="server-save-exists-text">
        {{ t("server.save.exists_hidden") }}
      </p>
      <template v-else>
        <p data-test="server-save-exists-text">{{ existsText }}</p>
        <p v-if="existing.editedBy !== undefined" data-test="server-save-exists-edited">
          {{ t("server.save.exists_edited", { holder: existing.editedBy }) }}
        </p>
      </template>
      <ul class="server-dialog__choices">
        <li v-for="each in choices" :key="each.choice">
          <cv-button
            :kind="each.choice === 'as_new' ? 'secondary' : 'primary'"
            size="sm"
            :data-test="`server-save-${each.choice}`"
            :disabled="busy"
            @click="save(each.choice)"
          >
            {{ each.label }}
          </cv-button>
          <span class="bx--form__helper-text">{{ each.help }}</span>
        </li>
      </ul>
    </section>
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
          v-if="!exists"
          kind="primary"
          size="sm"
          data-test="server-save-confirm"
          :disabled="busy || (!updating && profile === '')"
          @click="save('create')"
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
  width: min(32rem, 90vw);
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

.server-dialog__exists {
  display: grid;
  gap: var(--cds-spacing-03);
  padding-left: var(--cds-spacing-05);
  border-left: 4px solid var(--cds-support-03);
}

.server-dialog__choices {
  display: grid;
  gap: var(--cds-spacing-03);
}

.server-dialog__choices li {
  display: grid;
  grid-template-columns: 13rem 1fr;
  align-items: center;
  gap: var(--cds-spacing-05);
}

.server-dialog__buttons {
  display: flex;
  justify-content: flex-end;
  gap: var(--cds-spacing-03);
}
</style>
