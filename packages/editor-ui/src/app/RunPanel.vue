<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import { statusLabel } from "../canvas/run-status.js";
import { groupNamesOf, placeName, spanName } from "./names.js";
import { failedBySettings } from "./pytest-settings.js";
import {
  displayStatus,
  failedStep,
  type NodeReference,
  type RunSpan,
  type RunState,
} from "./run-record.js";

// The run that is going on, or the last one: its state, its spans with their durations, and its
// log. A span of a node leads to the node. While the run waits inside a function, the calls that
// lead there lead to their nodes too. A span made inside a group has a line at its left and the
// name of the group.

const props = defineProps<{
  run: RunState | undefined;
  /** The test case as it is now: it gives the names of the calls. */
  model: TestcaseModel;
  /** The IDE of the settings (`debug.ide`): it says how the user attaches it to a run that waits. */
  ide?: string | undefined;
  /** The report of the run can be opened now: nothing else is going on. */
  replayable?: boolean;
  /**
   * The setting that keeps the node of a failed span from taking a picture of the page: of the
   * test case, or of the node. Undefined when its type takes none, or the settings ask for one.
   */
  pictureOff?: (span: RunSpan) => "testcase" | "node" | undefined;
}>();
const emit = defineEmits<{
  /** The user chose a span that belongs to a node, or a call of the call stack. */
  choose: [place: RunSpan | NodeReference];
  /** The user wants to see the run again on the graph: `path` is its report file. */
  replay: [path: string];
  /** A node failed because of the settings of pytest: the user wants to see them. */
  "pytest-settings": [];
}>();
const { t } = useTranslation();

const state = computed((): string => {
  const run = props.run;
  switch (run?.phase) {
    case "starting":
      return t("run.panel.starting");
    case "running":
      if (run.attach !== undefined) {
        // The file as the test case names it, without the folder where the IDE has it.
        const file = run.attach.file.replaceAll("\\", "/").replace(/^.*\/(?=code\/)/, "");
        const place = { file, line: String(run.attach.line), port: String(run.attach.port) };
        if (run.attach.notOpened === true) {
          return `${t("run.panel.attach", place)} ${t("run.panel.ide_not_opened")}`;
        }
        switch (props.ide) {
          case "vscode":
            return t("run.panel.attach_code", { ...place, ide: t("settings.debug.ide_vscode") });
          case "cursor":
            return t("run.panel.attach_code", { ...place, ide: t("settings.debug.ide_cursor") });
          case "pycharm":
            return t("run.panel.attach_pycharm", place);
          default:
            return t("run.panel.attach", place);
        }
      }
      if (run.paused === undefined || run.paused.reason === "until") return t("run.panel.running");
      return run.paused.reason === "code_breakpoint"
        ? t("run.panel.in_ide")
        : t("run.panel.paused");
    case "stopping":
      return t("run.panel.stopping");
    case "refused":
      return run.browserStopped === true ? t("browser.stopped.run") : t("run.panel.refused");
    case "lost":
      return t("run.panel.lost");
    case "finished":
      if (run.end?.stopped === true) return t("run.panel.stopped");
      switch (run.end?.exit) {
        case "ok":
          return t("run.panel.passed");
        case "warning":
          return t("run.panel.warning");
        case "critical":
          return t("run.panel.critical");
        default:
          return t("run.panel.failed");
      }
    default:
      return t("run.panel.none");
  }
});

/** The sentence of the runtime about why the run did not start, or why it failed. */
const failure = computed(() =>
  props.run?.end?.stopped === true
    ? undefined
    : (props.run?.refusal ?? props.run?.end?.errorMessage),
);

/**
 * How to see the page at the step that failed: the runtime keeps the texts of the page out of its
 * sentence, and the report keeps the picture of the page when the settings ask for one.
 */
const pageHint = computed(() => {
  const run = props.run;
  if (failure.value === undefined || run?.end?.reportPath === undefined) return undefined;
  // Only when the sentence above is the one of that step.
  const step = failedStep(run);
  if (step === undefined || step.errorMessage !== failure.value) return undefined;
  if (step.picture === true) return t("run.panel.see_page");
  switch (props.pictureOff?.(step)) {
    case "testcase":
      return t("run.panel.no_picture_testcase");
    case "node":
      return t("run.panel.no_picture_node");
    default:
      return undefined;
  }
});

/** For each span of the list, the name of the group it was made in. */
const groups = computed(() => groupNamesOf(props.model, props.run?.spans ?? []));

const milliseconds = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const seconds = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
</script>

<template>
  <section class="run-panel" data-test="run-panel" :aria-label="t('run.panel.title')">
    <p class="run-panel__state">
      <span role="status" data-test="run-state" :data-phase="run?.phase">{{ state }}</span>
      <span v-if="run?.end !== undefined" class="run-panel__exit" data-test="run-exit">
        <!-- The exit state of a stopped run says nothing: nobody asked how the check ended. -->
        {{
          run.end.stopped
            ? t("run.panel.lasted", { seconds: seconds.format(run.end.durationMs / 1000) })
            : t("run.panel.exit", {
                state: run.end.state,
                seconds: seconds.format(run.end.durationMs / 1000),
              })
        }}
      </span>
      <button
        v-if="run?.end?.reportPath !== undefined"
        type="button"
        class="run-panel__call"
        data-test="run-replay"
        :disabled="replayable !== true"
        @click="emit('replay', run.end.reportPath)"
      >
        {{ t("run.panel.replay") }}
      </button>
      <span
        v-if="run?.paused !== undefined && run.paused.callStack.length > 0"
        class="run-panel__calls"
      >
        {{ t("run.panel.call_stack") }}
        <button
          v-for="(call, index) in run.paused.callStack"
          :key="index"
          type="button"
          class="run-panel__call"
          data-test="run-call"
          @click="emit('choose', call)"
        >
          {{ placeName(model, call, t) }}
        </button>
      </span>
    </p>
    <div v-if="failure !== undefined" class="run-panel__ending">
      <p class="run-panel__failure" role="alert" data-test="run-failure">
        {{ failure }}
      </p>
      <p v-if="pageHint !== undefined" class="run-panel__hint" data-test="run-page-hint">
        {{ pageHint }}
      </p>
      <!-- What the window offers after this failure, when it offers something. -->
      <slot />
    </div>
    <div v-if="run !== undefined" class="run-panel__columns">
      <ol class="run-panel__spans" :aria-label="t('run.panel.steps')">
        <li v-for="(span, index) in run.spans" :key="span.id">
          <button
            type="button"
            class="run-panel__span"
            data-test="run-span"
            :data-status="displayStatus(span.status)"
            :data-grouped="groups[index] !== undefined || span.kind === 'group'"
            :disabled="span.node === undefined"
            :style="{ paddingLeft: `${0.5 + span.depth}rem` }"
            @click="emit('choose', span)"
          >
            <span class="run-panel__status">{{ statusLabel(displayStatus(span.status), t) }}</span>
            <span class="run-panel__name">{{ spanName(span, t) }}</span>
            <span
              v-if="groups[index] !== undefined"
              class="run-panel__group"
              data-test="run-span-group"
              :title="t('run.panel.in_group', { group: groups[index] })"
            >
              {{ groups[index] }}
            </span>
            <span v-if="span.durationMs !== undefined" class="run-panel__duration">
              {{ t("run.panel.milliseconds", { value: milliseconds.format(span.durationMs) }) }}
            </span>
          </button>
          <!-- The sentence of a span that the stop ended says only that, and nothing went wrong. -->
          <p
            v-if="span.errorMessage !== undefined && span.status !== 'stopped'"
            class="run-panel__error"
          >
            {{ span.errorMessage }}
            <button
              v-if="failedBySettings(span.errorCode, span.errorMessage)"
              type="button"
              class="run-panel__call"
              data-test="run-pytest-settings"
              @click="emit('pytest-settings')"
            >
              {{ t("pytest.open") }}
            </button>
          </p>
        </li>
      </ol>
      <ol class="run-panel__log" data-test="run-log" :aria-label="t('run.panel.log')">
        <li v-for="(line, index) in run.log" :key="index" :data-level="line.level">
          {{ line.message }}
        </li>
      </ol>
    </div>
  </section>
</template>

<style scoped>
.run-panel {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  height: 100%;
  font-size: 0.875rem;
}

.run-panel__state {
  display: flex;
  gap: var(--cds-spacing-05);
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  font-weight: 600;
}

.run-panel__exit {
  color: var(--cds-text-02);
  font-weight: 400;
}

.run-panel__failure,
.run-panel__error {
  color: var(--cds-text-error);
}

.run-panel__hint {
  color: var(--cds-text-02);
}

.run-panel__ending {
  padding: 0 var(--cds-spacing-05) var(--cds-spacing-02);
}

.run-panel__error {
  padding-left: var(--cds-spacing-09);
}

.run-panel__calls {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cds-spacing-03);
  color: var(--cds-text-02);
  font-weight: 400;
}

.run-panel__call {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}

.run-panel__error .run-panel__call {
  margin-left: var(--cds-spacing-03);
}

.run-panel__call:focus-visible {
  outline: 2px solid var(--cds-focus);
}

.run-panel__columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  min-height: 0;
}

.run-panel__spans,
.run-panel__log {
  overflow: auto;
  margin: 0;
  padding: 0;
  list-style: none;
}

.run-panel__log {
  padding: 0 var(--cds-spacing-05);
  border-left: 1px solid var(--cds-ui-03);
  font-family: "IBM Plex Mono", monospace;
  font-size: 0.75rem;
}

.run-panel__log [data-level="error"] {
  color: var(--cds-text-error);
}

.run-panel__span {
  display: flex;
  gap: var(--cds-spacing-04);
  width: 100%;
  padding: var(--cds-spacing-01) var(--cds-spacing-05);
  border: 0;
  background: none;
  color: var(--cds-text-01);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.run-panel__span:hover:not(:disabled) {
  background: var(--cds-hover-ui);
}

.run-panel__span:disabled {
  cursor: default;
}

.run-panel__span:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.run-panel__status {
  min-width: 5rem;
  font-weight: 600;
}

.run-panel__span[data-status="failed"] .run-panel__status {
  color: var(--cds-text-error);
}

/* The spans of a group: one line down their left side, and the name of the group after theirs. */
.run-panel__span[data-grouped="true"] {
  box-shadow: inset 3px 0 0 var(--canvas-group-line);
}

.run-panel__group {
  align-self: center;
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.run-panel__duration {
  margin-left: auto;
  color: var(--cds-text-02);
}
</style>
