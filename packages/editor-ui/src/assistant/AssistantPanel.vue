<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { toolDefinitions, type AssistantHost } from "@alyvix/assistant-tools";
import type { GraphRef, TestcaseEditor } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from "vue";
import {
  HostError,
  type AssistantAccess,
  type AssistantFailure,
  type AssistantModel,
  type Disposable,
  type JsonValue,
} from "../host/index.js";
import type { Translate } from "../app/testcase-file.js";
import {
  Conversation,
  MAX_TOOL_CALLS,
  MAX_USER_TEXT,
  selectionNote,
  type ConversationState,
  type Entry,
  type Outcome,
} from "./conversation.js";
import SwitchToggle from "../app/SwitchToggle.vue";
import AssistantAnswer from "./AssistantAnswer.vue";
import { toolTitle } from "./tool-title.js";

// The panel of the assistant: the conversation with the assistant that the user chose, the three
// switches of the conversation, and what leaves this computer. The review of the
// changes is shown by the window, over the canvas.

const props = defineProps<{
  /** The panel is on screen: it may be kept, hidden, with its conversation. */
  open: boolean;
  editor: TestcaseEditor;
  access: AssistantAccess;
  /** The host of the tools on the test case of the window. */
  host: AssistantHost;
  /** The window shows the changes of the assistant for review. */
  reviewing: boolean;
  /** The window has the settings of a Studio on a computer, where an assistant is set up. */
  hasSettings: boolean;
  /** The graph the user looks at, and the nodes selected on it: they go with each message. */
  graph: GraphRef;
  selection: readonly string[];
  /** The assistants of the settings, as they are kept: when they change, the panel reads again. */
  setups: JsonValue | undefined;
}>();
/** `settings`: the user wants to set up an assistant. */
const emit = defineEmits<{ close: []; settings: [] }>();
const { t, i18next } = useTranslation();
const translate: Translate = (key, values = {}) => i18next.t(key, values);
const titleId = useId();

/** The models the user set up; undefined while they are read. */
const models = shallowRef<readonly AssistantModel[]>();
const modelsFailure = ref("");
const modelId = ref("");
const model = computed(() => models.value?.find(({ id }) => id === modelId.value));

const conversation = shallowRef<Conversation>();
const state = shallowRef<ConversationState>({ entries: [], phase: "idle" });
const autoApply = ref(false);
const pageContent = ref(false);
const startWithoutAsking = ref(false);
/** The three switches are shown; closed, one sentence says how they are. */
const permissionsOpen = ref(false);
const permissionsState = computed(() =>
  t("assistant.permissions.state", {
    changes: autoApply.value
      ? t("assistant.permissions.changes_applied")
      : t("assistant.permissions.changes_reviewed"),
    page: pageContent.value
      ? t("assistant.permissions.page_allowed")
      : t("assistant.permissions.page_not_allowed"),
    start: startWithoutAsking.value
      ? t("assistant.permissions.start_allowed")
      : t("assistant.permissions.start_asked"),
  }),
);
/** An assistant is kept in the settings, but none has a model yet. */
const unfinished = computed(() => Array.isArray(props.setups) && props.setups.length > 0);
/** A new conversation started because another test case was opened. */
const restarted = ref(false);
const text = ref("");
/** The settled entry whose code was edited since, while the panel asks what to do with it. */
const asking = ref<number>();
/** The settled entry whose old code has no node to go back to, as the user just found out. */
const gone = ref<number>();
let listening: Disposable | undefined;

const answering = computed(() => state.value.phase === "answering");
/** Said before sending, so a long text is never lost in a failed request. */
const tooLong = computed(() =>
  text.value.length > MAX_USER_TEXT
    ? t("assistant.message_too_long", {
        length: text.value.length.toLocaleString(i18next.language),
        max: MAX_USER_TEXT.toLocaleString(i18next.language),
      })
    : "",
);

/** A new conversation on the test case of the editor, with every switch off. */
function startConversation(): void {
  conversation.value?.stop();
  listening?.dispose();
  const next = new Conversation(
    props.access,
    props.editor,
    props.host,
    toolDefinitions(props.editor.model.catalog),
    modelId.value,
  );
  conversation.value = next;
  state.value = next.state;
  autoApply.value = false;
  pageContent.value = false;
  startWithoutAsking.value = false;
  asking.value = undefined;
  gone.value = undefined;
  listening = next.onChange((changed) => (state.value = changed));
}

async function readModels(): Promise<void> {
  models.value = undefined;
  modelsFailure.value = "";
  try {
    models.value = await props.access.models();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    modelsFailure.value = t("assistant.models_failed", { reason: error.message });
    return;
  }
  if (model.value === undefined) modelId.value = models.value[0]?.id ?? "";
}

watch(
  () => props.setups,
  () => void readModels(),
);
watch(modelId, (id) => {
  if (conversation.value !== undefined) conversation.value.model = id;
});
watch(autoApply, (on) => {
  if (conversation.value !== undefined) conversation.value.autoApply = on;
});
watch(pageContent, (on) => {
  if (conversation.value !== undefined) conversation.value.pageContentAllowed = on;
});
watch(startWithoutAsking, (on) => {
  if (conversation.value !== undefined) conversation.value.startWithoutAsking = on;
});

/** The question before a run or a recording, with what will start. */
const question = computed(() => {
  const asked = state.value.question;
  if (asked === undefined) return "";
  return asked.tool === "run"
    ? t("assistant.start_question.run")
    : asked.url === undefined
      ? t("assistant.start_question.record")
      : t("assistant.start_question.record_at", { url: asked.url });
});

// The tools work on one test case: another one starts another conversation.
watch(
  () => props.editor,
  () => {
    const said = state.value.entries.length > 0;
    startConversation();
    restarted.value = said;
  },
);

const input = useTemplateRef("input");
const log = useTemplateRef("log");

// The newest entry is the one to see, as in any chat.
watch(state, async () => {
  await nextTick();
  if (log.value !== null) log.value.scrollTop = log.value.scrollHeight;
});

function focusInput(): void {
  input.value?.querySelector("textarea")?.focus();
}

// Back from the review, the keyboard goes on in the conversation.
watch(
  () => props.reviewing,
  async (open) => {
    if (open) return;
    await nextTick();
    focusInput();
  },
);

async function send(): Promise<void> {
  const sent = text.value;
  if (
    answering.value ||
    sent.trim() === "" ||
    tooLong.value !== "" ||
    conversation.value === undefined
  ) {
    return;
  }
  text.value = "";
  restarted.value = false;
  await conversation.value.send(
    sent,
    selectionNote(props.editor.model, props.graph, props.selection),
  );
}

/** Enter sends; Shift and Enter is a new line. */
function keyPressed(event: KeyboardEvent): void {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  void send();
}

/** The button of the entry at `index` with this `data-test`, to keep the keyboard there. */
function entryButton(index: number, test: string): HTMLElement | null | undefined {
  const entry = log.value?.querySelectorAll('[data-test="assistant-entry"]').item(index);
  return entry?.querySelector<HTMLElement>(`[data-test="${test}"]`);
}

/** Puts the old code back; when the code was edited since, the entry asks first. */
async function restoreCode(index: number, overwrite: boolean): Promise<void> {
  const done = conversation.value?.restoreCode(index, overwrite);
  asking.value = done === "edited" ? index : undefined;
  gone.value = done === "gone" ? index : undefined;
  await nextTick();
  if (done !== "edited") {
    focusInput();
    return;
  }
  // The question may be above what the log shows: the whole entry comes into view.
  const keep = entryButton(index, "assistant-code-keep");
  keep?.closest("li")?.scrollIntoView({ block: "nearest" });
  keep?.focus({ preventScroll: true });
}

async function keepCode(index: number): Promise<void> {
  asking.value = undefined;
  await nextTick();
  entryButton(index, "assistant-code-restore")?.focus();
}

function newConversation(): void {
  restarted.value = false;
  startConversation();
  void nextTick(focusInput);
}

const SETTLED: Readonly<Record<Outcome, string>> = {
  applied: t("assistant.settled.applied"),
  accepted: t("assistant.settled.accepted"),
  rejected: t("assistant.settled.rejected"),
  testcase_changed: t("assistant.settled.testcase_changed"),
};

const FAILURES: Readonly<Record<AssistantFailure, string>> = {
  offline: t("assistant.failure.offline"),
  key_refused: t("assistant.failure.key_refused"),
  model_unavailable: t("assistant.failure.model_unavailable"),
  rate_limited: t("assistant.failure.rate_limited"),
  no_credit: t("assistant.failure.no_credit"),
  refused: t("assistant.failure.refused"),
  not_set_up: t("assistant.failure.not_set_up"),
  too_long: t("assistant.failure.too_long"),
  failed: t("assistant.failure.failed"),
};

/** The sentence of an entry that Studio writes. */
function notice(entry: Entry): string {
  switch (entry.kind) {
    case "settled":
      return SETTLED[entry.outcome];
    case "stopped":
      return t("assistant.stopped");
    case "limit":
      return t("assistant.limit", { count: String(MAX_TOOL_CALLS) });
    case "cut":
      return t("assistant.cut");
    case "failure":
      // The sentence of the host names the provider and what to do; the panel has one for a
      // host that says nothing more.
      return entry.message ?? FAILURES[entry.code];
    default:
      return "";
  }
}

/**
 * The last entry offers its way on: Continue after the limit, Try again after a failure, and a new
 * conversation when this one is too long.
 */
function isLast(index: number): boolean {
  return !answering.value && index === state.value.entries.length - 1;
}

// The keyboard starts in the conversation when the panel opens. Without an assistant yet, the
// panel looks again: the user may have set one up meanwhile.
watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    if (models.value?.length === 0 || modelsFailure.value !== "") await readModels();
    await nextTick();
    focusInput();
  },
);

onMounted(async () => {
  startConversation();
  await readModels();
  if (props.open) {
    await nextTick();
    focusInput();
  }
});

onBeforeUnmount(() => {
  conversation.value?.stop();
  listening?.dispose();
});
</script>

<template>
  <aside class="assistant" data-test="assistant-panel" :aria-labelledby="titleId">
    <header class="assistant__bar">
      <h2 :id="titleId" class="assistant__title">{{ t("assistant.title") }}</h2>
      <cv-button
        v-if="models !== undefined && models.length > 0"
        kind="ghost"
        size="sm"
        data-test="assistant-new"
        :disabled="answering"
        @click="newConversation"
      >
        {{ t("assistant.new") }}
      </cv-button>
      <button
        type="button"
        class="assistant__close"
        data-test="assistant-close"
        :aria-label="t('assistant.close')"
        :title="t('assistant.close')"
        @click="emit('close')"
      >
        ×
      </button>
    </header>

    <p v-if="models === undefined && modelsFailure === ''" class="assistant__note" role="status">
      {{ t("assistant.reading") }}
    </p>
    <div
      v-else-if="modelsFailure !== ''"
      class="assistant__empty"
      data-test="assistant-models-failed"
    >
      <p role="alert">{{ modelsFailure }}</p>
      <cv-button kind="secondary" size="sm" @click="readModels">{{
        t("assistant.retry")
      }}</cv-button>
    </div>
    <div
      v-else-if="models === undefined || models.length === 0"
      class="assistant__empty"
      data-test="assistant-none"
    >
      <p>
        {{
          !hasSettings
            ? t("assistant.none_here")
            : unfinished
              ? t("assistant.none_with_model")
              : t("assistant.none")
        }}
      </p>
      <cv-button
        v-if="hasSettings"
        kind="primary"
        size="sm"
        data-test="assistant-set-up"
        @click="emit('settings')"
      >
        {{ unfinished ? t("assistant.open_settings") : t("assistant.set_up") }}
      </cv-button>
    </div>
    <template v-else>
      <p class="assistant__privacy" data-test="assistant-privacy">
        {{ t("assistant.privacy", { name: model?.name ?? "" }) }}
      </p>
      <cv-select
        v-if="models.length > 1"
        v-model="modelId"
        class="assistant__model"
        data-test="assistant-model"
        :label="t('assistant.model')"
        :disabled="answering"
      >
        <cv-select-option v-for="each in models" :key="each.id" :value="each.id">
          {{ each.name }}
        </cv-select-option>
      </cv-select>
      <div class="assistant__permissions">
        <div class="assistant__permissions-bar">
          <p data-test="assistant-permissions-state">{{ permissionsState }}</p>
          <button
            type="button"
            class="assistant__expand"
            data-test="assistant-permissions"
            :aria-expanded="permissionsOpen"
            :aria-controls="`${titleId}-permissions`"
            @click="permissionsOpen = !permissionsOpen"
          >
            {{
              permissionsOpen ? t("assistant.permissions.hide") : t("assistant.permissions.show")
            }}
          </button>
        </div>
        <div v-show="permissionsOpen" :id="`${titleId}-permissions`" class="assistant__switches">
          <SwitchToggle
            v-model="autoApply"
            :label="t('assistant.auto_apply')"
            data-test="assistant-auto-apply"
            :aria-describedby="`${titleId}-auto-apply-help`"
          />
          <p :id="`${titleId}-auto-apply-help`" class="bx--form__helper-text">
            {{ t("assistant.auto_apply_help") }}
          </p>
          <SwitchToggle
            v-model="pageContent"
            :label="t('assistant.page_content')"
            data-test="assistant-page-content"
            :aria-describedby="`${titleId}-page-content-help`"
          />
          <p :id="`${titleId}-page-content-help`" class="bx--form__helper-text">
            {{ t("assistant.page_content_help") }}
          </p>
          <SwitchToggle
            v-model="startWithoutAsking"
            :label="t('assistant.start_without_asking')"
            data-test="assistant-start-without-asking"
            :aria-describedby="`${titleId}-start-help`"
          />
          <p :id="`${titleId}-start-help`" class="bx--form__helper-text">
            {{ t("assistant.start_without_asking_help") }}
          </p>
        </div>
      </div>

      <!-- The log scrolls, so the keyboard can reach it too. -->
      <div
        ref="log"
        class="assistant__log"
        role="log"
        tabindex="0"
        data-test="assistant-log"
        :aria-label="t('assistant.log')"
      >
        <ol class="assistant__entries">
          <li v-if="restarted" class="assistant__notice" data-test="assistant-restarted">
            {{ t("assistant.restarted") }}
          </li>
          <li v-if="state.entries.length === 0 && !restarted" class="assistant__notice">
            {{ t("assistant.start") }}
          </li>
          <li
            v-for="(entry, index) in state.entries"
            :key="index"
            class="assistant__entry"
            :class="`assistant__entry--${entry.kind}`"
            data-test="assistant-entry"
            :data-kind="entry.kind"
          >
            <template v-if="entry.kind === 'user' || entry.kind === 'assistant'">
              <span class="assistant__who">
                {{ entry.kind === "user" ? t("assistant.you") : model?.name }}
              </span>
              <AssistantAnswer v-if="entry.kind === 'assistant'" :text="entry.text" />
              <p v-else class="assistant__text">{{ entry.text }}</p>
            </template>
            <template v-else-if="entry.kind === 'tool'">
              <p class="assistant__tool" :data-state="entry.state">
                {{
                  entry.state === "running"
                    ? t("assistant.tool.running", { title: toolTitle(entry.name, translate) })
                    : entry.state === "done"
                      ? t("assistant.tool.done", { title: toolTitle(entry.name, translate) })
                      : entry.reason === "page_content_not_allowed"
                        ? t("assistant.tool.page_not_allowed", {
                            title: toolTitle(entry.name, translate),
                          })
                        : t("assistant.tool.refused", { title: toolTitle(entry.name, translate) })
                }}
              </p>
              <!-- The words of a refusal are written for the assistant, so they are not the
                   sentence of the user: who wants to know them opens this. -->
              <details
                v-if="
                  entry.state === 'refused' &&
                  entry.message !== undefined &&
                  entry.reason !== 'page_content_not_allowed'
                "
                class="assistant__tool"
                data-test="assistant-tool-told"
              >
                <summary>{{ t("assistant.tool.told") }}</summary>
                <p>{{ entry.message }}</p>
              </details>
            </template>
            <template v-else>
              <p :role="entry.kind === 'failure' ? 'alert' : undefined">{{ notice(entry) }}</p>
              <cv-button
                v-if="entry.kind === 'limit' && isLast(index)"
                kind="secondary"
                size="sm"
                data-test="assistant-continue"
                @click="conversation?.continueTurn()"
              >
                {{ t("assistant.continue") }}
              </cv-button>
              <template v-if="entry.kind === 'failure' && isLast(index)">
                <cv-button
                  v-if="entry.code === 'too_long'"
                  kind="secondary"
                  size="sm"
                  data-test="assistant-restart"
                  @click="newConversation"
                >
                  {{ t("assistant.new") }}
                </cv-button>
                <cv-button
                  v-else
                  kind="secondary"
                  size="sm"
                  data-test="assistant-retry"
                  @click="conversation?.retry()"
                >
                  {{ t("assistant.retry") }}
                </cv-button>
              </template>
              <template v-if="entry.kind === 'settled' && entry.code !== undefined">
                <p v-if="entry.code.restored" data-test="assistant-code-restored">
                  {{ t("assistant.old_code.restored") }}
                </p>
                <template v-else-if="asking === index">
                  <p role="alert" data-test="assistant-code-question">
                    {{ t("assistant.old_code.edited") }}
                  </p>
                  <div class="assistant__choices">
                    <cv-button
                      kind="danger"
                      size="sm"
                      data-test="assistant-code-overwrite"
                      :disabled="answering"
                      @click="restoreCode(index, true)"
                    >
                      {{ t("assistant.old_code.overwrite") }}
                    </cv-button>
                    <cv-button
                      kind="secondary"
                      size="sm"
                      data-test="assistant-code-keep"
                      @click="keepCode(index)"
                    >
                      {{ t("assistant.old_code.keep") }}
                    </cv-button>
                  </div>
                </template>
                <template v-else>
                  <p>{{ t("assistant.old_code.kept") }}</p>
                  <cv-button
                    kind="secondary"
                    size="sm"
                    data-test="assistant-code-restore"
                    :disabled="answering"
                    @click="restoreCode(index, false)"
                  >
                    {{ t("assistant.old_code.restore") }}
                  </cv-button>
                </template>
              </template>
              <p v-if="gone === index" role="status" data-test="assistant-code-gone">
                {{ t("assistant.old_code.gone") }}
              </p>
            </template>
          </li>
          <li
            v-if="state.question !== undefined"
            class="assistant__entry"
            data-test="assistant-start-question"
          >
            <p role="alert">{{ question }}</p>
            <div class="assistant__choices">
              <cv-button
                kind="primary"
                size="sm"
                data-test="assistant-start-yes"
                @click="conversation?.answerStart(true)"
              >
                {{
                  state.question.tool === "run"
                    ? t("assistant.start_question.run_yes")
                    : t("assistant.start_question.record_yes")
                }}
              </cv-button>
              <cv-button
                kind="secondary"
                size="sm"
                data-test="assistant-start-no"
                @click="conversation?.answerStart(false)"
              >
                {{ t("assistant.start_question.no") }}
              </cv-button>
            </div>
          </li>
          <li
            v-else-if="answering && !reviewing"
            class="assistant__notice"
            data-test="assistant-working"
          >
            {{ t("assistant.working") }}
          </li>
          <li v-if="reviewing" class="assistant__notice" data-test="assistant-reviewing">
            {{ t("assistant.reviewing") }}
          </li>
        </ol>
      </div>

      <form ref="input" class="assistant__input" @submit.prevent="send">
        <cv-text-area
          v-model="text"
          data-test="assistant-text"
          :label="t('assistant.message')"
          :helper-text="t('assistant.message_help')"
          :invalid-message="tooLong"
          :rows="2"
          @keydown="keyPressed"
        />
        <cv-button
          v-if="!answering"
          kind="primary"
          size="sm"
          type="submit"
          data-test="assistant-send"
          :disabled="text.trim() === '' || tooLong !== ''"
        >
          {{ t("assistant.send") }}
        </cv-button>
        <cv-button
          v-else-if="!reviewing"
          kind="danger"
          size="sm"
          type="button"
          data-test="assistant-stop"
          @click="conversation?.stop()"
        >
          {{ t("assistant.stop") }}
        </cv-button>
      </form>
    </template>
  </aside>
</template>

<style scoped>
.assistant {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--cds-ui-01);
  color: var(--cds-text-01);
}

.assistant__bar {
  display: flex;
  align-items: center;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-02) var(--cds-spacing-03) var(--cds-spacing-02) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
}

.assistant__title {
  margin-right: auto;
  font-size: 0.875rem;
  font-weight: 600;
}

.assistant__close {
  padding: var(--cds-spacing-02) var(--cds-spacing-03);
  border: 0;
  background: none;
  color: var(--cds-text-02);
  font: inherit;
  font-size: 1.25rem;
  cursor: pointer;
}

.assistant__close:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.assistant__note,
.assistant__empty,
.assistant__privacy,
.assistant__switches,
.assistant__model {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
}

.assistant__empty {
  display: grid;
  justify-items: start;
  gap: var(--cds-spacing-05);
  /* In a low panel the text scrolls here: it must not make the whole window scroll. */
  overflow-y: auto;
}

/* A form item of Carbon grows in a column; the choice of assistant leaves the room to the log. */
.assistant__model {
  flex: none;
}

.assistant__privacy {
  border-bottom: 1px solid var(--cds-ui-03);
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.assistant__permissions {
  border-bottom: 1px solid var(--cds-ui-03);
}

.assistant__permissions-bar {
  display: flex;
  align-items: center;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-02) var(--cds-spacing-03) var(--cds-spacing-02) var(--cds-spacing-05);
  font-size: 0.75rem;
}

.assistant__permissions-bar p {
  flex: 1;
  font-size: inherit;
}

.assistant__expand {
  flex: none;
  padding: var(--cds-spacing-03);
  border: 1px solid var(--cds-ui-04);
  background: none;
  color: var(--cds-text-01);
  font: inherit;
  cursor: pointer;
}

.assistant__expand:hover {
  background: var(--cds-hover-ui);
}

.assistant__expand:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.assistant__switches {
  display: grid;
  gap: var(--cds-spacing-02);
}

.assistant__log {
  flex: 1 1 0;
  min-height: 0;
  overflow: auto;
  padding: var(--cds-spacing-05);
}

.assistant__log:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.assistant__entries {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-04);
  margin: 0;
  padding: 0;
  list-style: none;
}

.assistant__notice,
.assistant__tool {
  color: var(--cds-text-02);
  font-size: 0.875rem;
}

/* One column as wide as the log: a long line of code scrolls in its block, not the log. */
.assistant__entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: start;
  gap: var(--cds-spacing-02);
  font-size: 0.875rem;
}

.assistant__entry p {
  font-size: inherit;
}

.assistant__entry--user {
  padding: var(--cds-spacing-03);
  background: var(--cds-ui-03);
}

.assistant__choices {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cds-spacing-03);
}

.assistant__entry--failure {
  color: var(--cds-text-error);
}

.assistant__who {
  color: var(--cds-text-02);
  font-size: 0.75rem;
  font-weight: 600;
}

.assistant__text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.assistant__entry .assistant__tool {
  font-size: 0.75rem;
  overflow-wrap: anywhere;
}

.assistant__entry details.assistant__tool summary {
  cursor: pointer;
}

.assistant__entry details.assistant__tool p {
  margin-top: var(--cds-spacing-02);
  font-size: inherit;
  line-height: 1.4;
}

.assistant__input {
  display: grid;
  justify-items: end;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border-top: 1px solid var(--cds-ui-03);
}

.assistant__input :deep(.bx--form-item) {
  width: 100%;
}

/* Two lines at the start; the input grows with its text, then scrolls. Only its height grows: a
   long word wraps instead of widening the panel. */
.assistant__input :deep(textarea) {
  field-sizing: content;
  width: 100%;
  overflow-wrap: anywhere;
  min-height: calc(2lh + 2 * var(--cds-spacing-03));
  max-height: calc(10lh + 2 * var(--cds-spacing-03));
}
</style>
