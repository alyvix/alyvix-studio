<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import { HostError, type ServerRun, type ServerRunRequest } from "../host/index.js";
import { useHost } from "./host.js";
import type { TestcaseFile } from "./testcase-file.js";

// "Runs on the server": the runs that the server of the open test case stored, the newest first,
// each one opened in the report player; "Run once", which asks the server to run its revision now
// and follows the request until the run is stored; and "Verify", a run once whose run opens by
// itself in the report player, with the list of its vision nodes in front.

const props = defineProps<{ file: TestcaseFile }>();
const emit = defineEmits<{ close: [] }>();
const host = useHost();
const { t } = useTranslation();

/** How long the dialog waits before it asks again where a run once is. */
const FOLLOW_MS = 3000;

const copy = props.file.server.value;

const runs = shallowRef<readonly ServerRun[]>([]);
const nextOffset = ref<number>();
const loading = ref(true);
const listRefusal = ref("");

/**
 * Where "Run once" is: nothing asked; the question about changes that are not on the server; the
 * choice of the place; a request to the server; following the request of the run.
 */
type Phase = "idle" | "unsaved" | "choosing" | "asking" | "following";
const phase = ref<Phase>("idle");
/** "Run once" or "Verify": a verification opens its run once it is stored. */
const verify = ref(false);
const locations = shallowRef<readonly string[]>([]);
const location = ref("");
const request = shallowRef<ServerRunRequest>();
const onceRefusal = ref("");
const opening = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
let left = false;

const seconds = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

async function readRuns(offset: number): Promise<void> {
  loading.value = true;
  listRefusal.value = "";
  try {
    const page = await host.servers.runs(offset);
    runs.value = offset === 0 ? page.runs : [...runs.value, ...page.runs];
    nextOffset.value = page.nextOffset;
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    listRefusal.value = error.message;
  } finally {
    loading.value = false;
  }
}

/**
 * Opens a run in the report player, a verified one with its vision nodes in front; a refusal is
 * shown next to the list or to "Run once".
 */
async function openRun(runId: string, from: "list" | "once"): Promise<void> {
  if (opening.value) return;
  const shown = from === "list" ? listRefusal : onceRefusal;
  opening.value = true;
  shown.value = "";
  try {
    await props.file.openServerRun(runId, from === "once" && verify.value ? "vision" : undefined);
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    shown.value = t("server.runs.not_opened", { reason: error.message });
  } finally {
    opening.value = false;
  }
}

/** Opens the run that "Run once" stored. */
function openRequested(): Promise<void> {
  const runId = request.value?.runId;
  return runId === undefined ? Promise.resolve() : openRun(runId, "once");
}

function startText(run: ServerRun): string {
  return new Date(run.startedAt).toLocaleString();
}

function exitText({ exit }: ServerRun): string {
  const texts: Record<ServerRun["exit"], string> = {
    ok: t("server.runs.exit_ok"),
    warning: t("server.runs.exit_warning"),
    critical: t("server.runs.exit_critical"),
    failed: t("server.runs.exit_failed"),
  };
  return texts[exit];
}

function aboutText(run: ServerRun): string {
  const triggers: Record<ServerRun["trigger"], string> = {
    schedule: t("server.runs.trigger_schedule"),
    manual: t("server.runs.trigger_manual"),
    upload: t("server.runs.trigger_upload"),
  };
  return t("server.runs.about", {
    trigger: triggers[run.trigger],
    seconds: seconds.format(run.durationUs / 1_000_000),
  });
}

/** Runs one step of "Run once"; a refusal is said next to its button. */
async function act(step: () => Promise<void>): Promise<void> {
  onceRefusal.value = "";
  try {
    await step();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    onceRefusal.value = error.message;
    phase.value = "idle";
  }
}

function runOnce(verifying: boolean): Promise<void> {
  verify.value = verifying;
  request.value = undefined;
  onceRefusal.value = "";
  if (props.file.modified.value) {
    phase.value = "unsaved";
    return Promise.resolve();
  }
  return askWhere();
}

/** Saves the changes to the server, then runs the revision that has them. */
async function saveAndRun(): Promise<void> {
  phase.value = "asking";
  const file = props.file;
  await file.save();
  // A conflict has its own question, which takes the place of this dialog.
  if (file.conflict.value !== undefined) {
    emit("close");
    return;
  }
  if (file.failure.value !== "" || file.modified.value) {
    onceRefusal.value = t("server.runs.not_saved", { reason: file.failure.value });
    phase.value = "idle";
    return;
  }
  await askWhere();
}

/** With more than one place the user chooses where the run goes; otherwise it goes at once. */
function askWhere(): Promise<void> {
  return act(async () => {
    phase.value = "asking";
    const found = await host.servers.locations();
    if (found.length > 1) {
      locations.value = found;
      location.value = found[0] ?? "";
      phase.value = "choosing";
      return;
    }
    await start(undefined);
  });
}

async function start(where: string | undefined): Promise<void> {
  phase.value = "asking";
  const id = await host.servers.runOnce(where);
  phase.value = "following";
  await follow(id);
}

/** Asks where the run is, and again a few seconds later until it ended. */
async function follow(id: string): Promise<void> {
  try {
    const now = await host.servers.runRequest(id);
    if (left) return;
    request.value = now;
    onceRefusal.value = "";
    if (now.state === "queued" || now.state === "running") {
      timer = setTimeout(() => void follow(id), FOLLOW_MS);
      return;
    }
    phase.value = "idle";
    // The run is in the list now, or the list shows that it is not.
    await readRuns(0);
    if (!verify.value || now.state !== "finished" || left) return;
    if (now.runId === undefined) onceRefusal.value = t("server.runs.verify_no_run");
    else await openRun(now.runId, "once");
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    if (left) return;
    if (error.code === "server_unreachable" || error.code === "server_failed") {
      // The request goes on on the server: only the answer did not come.
      onceRefusal.value = t("server.runs.state_unknown", { reason: error.message });
      timer = setTimeout(() => void follow(id), FOLLOW_MS);
      return;
    }
    onceRefusal.value = error.message;
    request.value = undefined;
    phase.value = "idle";
    if (error.code === "request_unknown") await readRuns(0);
  }
}

function stateText({ state, reason = t("server.runs.no_reason") }: ServerRunRequest): string {
  const texts: Record<ServerRunRequest["state"], string> = {
    queued: t("server.runs.state_queued"),
    running: t("server.runs.state_running"),
    finished: t("server.runs.state_finished"),
    not_started: t("server.runs.state_not_started", { reason }),
    not_stored: t("server.runs.state_not_stored", { reason }),
  };
  return texts[state];
}

const dialog = useTemplateRef("dialog");
// The dialog lies under the report of a run: the keyboard comes back to it when the report closes.
watch(props.file.report, (shown) => {
  if (shown === undefined) dialog.value?.focus();
});
// A refusal of the list shows above a list that can be long: the buttons under it stay in view.
const listAlert = useTemplateRef("listAlert");
watch(listAlert, (shown) => shown?.scrollIntoView({ block: "nearest" }), { flush: "post" });
onMounted(async () => {
  dialog.value?.focus();
  await readRuns(0);
});
onBeforeUnmount(() => {
  left = true;
  clearTimeout(timer);
});
</script>

<template>
  <div
    ref="dialog"
    class="server-dialog"
    role="dialog"
    tabindex="-1"
    data-test="server-runs"
    :aria-label="t('server.runs.title')"
    @keydown.esc="emit('close')"
  >
    <h2 class="server-dialog__title">{{ t("server.runs.title") }}</h2>
    <p v-if="copy !== undefined" class="bx--form__helper-text">
      {{ t("server.runs.of", { name: copy.testcase.name, profile: copy.profile }) }}
    </p>

    <section class="server-dialog__once" :aria-label="t('server.runs.once')">
      <template v-if="phase === 'unsaved'">
        <p data-test="server-run-unsaved">
          {{
            copy?.editing === false ? t("server.runs.unsaved_read_only") : t("server.runs.unsaved")
          }}
        </p>
        <div class="server-dialog__buttons">
          <cv-button
            v-if="copy?.editing !== false"
            kind="primary"
            size="sm"
            data-test="server-run-save-and-run"
            @click="saveAndRun"
          >
            {{ verify ? t("server.runs.save_and_verify") : t("server.runs.save_and_run") }}
          </cv-button>
          <cv-button kind="secondary" size="sm" data-test="server-run-as-is" @click="askWhere">
            {{ verify ? t("server.runs.verify_as_is") : t("server.runs.run_as_is") }}
          </cv-button>
          <cv-button
            kind="secondary"
            size="sm"
            data-test="server-run-cancel"
            @click="phase = 'idle'"
          >
            {{ t("server.cancel") }}
          </cv-button>
        </div>
      </template>
      <template v-else-if="phase === 'choosing'">
        <cv-select
          data-test="server-run-location"
          :label="t('server.runs.location')"
          :helper-text="t('server.runs.location_help')"
          :model-value="location"
          @change="(chosen: string) => (location = chosen)"
        >
          <cv-select-option v-for="each in locations" :key="each" :value="each">
            {{ each }}
          </cv-select-option>
        </cv-select>
        <div class="server-dialog__buttons">
          <cv-button
            kind="primary"
            size="sm"
            data-test="server-run-start"
            @click="act(() => start(location))"
          >
            {{ verify ? t("server.runs.verify_here") : t("server.runs.run_here") }}
          </cv-button>
          <cv-button
            kind="secondary"
            size="sm"
            data-test="server-run-cancel"
            @click="phase = 'idle'"
          >
            {{ t("server.cancel") }}
          </cv-button>
        </div>
      </template>
      <div v-else class="server-dialog__run-once">
        <cv-button
          kind="primary"
          size="sm"
          data-test="server-run-once"
          :disabled="phase !== 'idle'"
          @click="runOnce(false)"
        >
          {{ t("server.runs.run_once") }}
        </cv-button>
        <span class="bx--form__helper-text">{{ t("server.runs.run_once_help") }}</span>
        <cv-button
          kind="secondary"
          size="sm"
          data-test="server-verify"
          :disabled="phase !== 'idle'"
          @click="runOnce(true)"
        >
          {{ t("server.runs.verify") }}
        </cv-button>
        <span class="bx--form__helper-text">{{ t("server.runs.verify_help") }}</span>
      </div>
      <p
        role="status"
        data-test="server-run-state"
        :data-state="
          request?.state ?? (phase === 'asking' || phase === 'following' ? 'asking' : '')
        "
      >
        <template v-if="request !== undefined">{{ stateText(request) }}</template>
        <template v-else-if="phase === 'asking' || phase === 'following'">
          {{ t("server.runs.state_asking") }}
        </template>
      </p>
      <cv-button
        v-if="request?.state === 'finished' && request.runId !== undefined && phase === 'idle'"
        kind="secondary"
        size="sm"
        data-test="server-run-open"
        :disabled="opening"
        @click="openRequested"
      >
        {{ t("server.runs.open_run") }}
      </cv-button>
      <p
        v-if="onceRefusal !== ''"
        role="alert"
        class="server-dialog__refusal"
        data-test="server-run-refusal"
      >
        {{ onceRefusal }}
      </p>
    </section>

    <section class="server-dialog__runs" :aria-label="t('server.runs.list')">
      <h3 class="server-dialog__subtitle">{{ t("server.runs.list") }}</h3>
      <p
        v-if="listRefusal !== ''"
        ref="listAlert"
        role="alert"
        class="server-dialog__refusal"
        data-test="server-runs-refusal"
      >
        {{ listRefusal }}
      </p>
      <p
        v-if="!loading && listRefusal === '' && runs.length === 0"
        class="bx--form__helper-text"
        data-test="server-runs-empty"
      >
        {{ t("server.runs.empty") }}
      </p>
      <ul class="server-dialog__list">
        <li
          v-for="run in runs"
          :key="run.id"
          class="server-dialog__run"
          data-test="server-run"
          :data-run-id="run.id"
        >
          <div class="server-dialog__about">
            <span>
              <strong>{{ startText(run) }}</strong>
              <span
                class="server-dialog__exit"
                :class="{
                  'server-dialog__exit--bad': run.exit === 'failed' || run.exit === 'critical',
                }"
                data-test="server-run-exit"
              >
                {{ exitText(run) }}
              </span>
            </span>
            <span class="bx--form__helper-text">{{ aboutText(run) }}</span>
            <span v-if="run.error !== undefined" data-test="server-run-error">{{ run.error }}</span>
            <span
              v-if="!run.hasReport"
              class="bx--form__helper-text"
              data-test="server-run-no-report"
            >
              {{ t("server.runs.no_report") }}
            </span>
          </div>
          <cv-button
            v-if="run.hasReport"
            kind="secondary"
            size="sm"
            data-test="server-run-report"
            :aria-label="t('server.runs.open_run_at', { when: startText(run) })"
            :disabled="opening"
            @click="openRun(run.id, 'list')"
          >
            {{ t("server.runs.open") }}
          </cv-button>
        </li>
      </ul>
      <p v-if="loading" class="bx--form__helper-text" data-test="server-runs-loading">
        {{ t("server.runs.loading") }}
      </p>
      <div class="server-dialog__buttons">
        <cv-button
          v-if="nextOffset !== undefined"
          kind="secondary"
          size="sm"
          data-test="server-runs-more"
          :disabled="loading"
          @click="readRuns(nextOffset)"
        >
          {{ t("server.runs.more") }}
        </cv-button>
        <cv-button
          kind="secondary"
          size="sm"
          data-test="server-runs-refresh"
          :disabled="loading"
          @click="readRuns(0)"
        >
          {{ t("server.runs.refresh") }}
        </cv-button>
      </div>
    </section>

    <div class="server-dialog__buttons server-dialog__end">
      <cv-button kind="secondary" size="sm" data-test="server-runs-close" @click="emit('close')">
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
  width: min(44rem, 90vw);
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

.server-dialog__subtitle {
  font-size: 0.875rem;
  font-weight: 600;
}

.server-dialog__refusal,
.server-dialog__exit--bad {
  color: var(--cds-text-error);
}

.server-dialog__once,
.server-dialog__runs {
  display: grid;
  gap: var(--cds-spacing-03);
}

/* Each button with what it does next to it. */
.server-dialog__run-once {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--cds-spacing-03) var(--cds-spacing-05);
}

.server-dialog__run-once > .bx--btn {
  justify-self: stretch;
}

.server-dialog__list {
  display: grid;
  gap: var(--cds-spacing-03);
}

.server-dialog__run {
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

.server-dialog__exit {
  margin-left: var(--cds-spacing-03);
  font-weight: 600;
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
