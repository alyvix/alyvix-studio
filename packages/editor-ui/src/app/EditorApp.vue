<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import {
  TestcaseEditor,
  TestcaseModel,
  type EventGraphId,
  type GraphRef,
} from "@alyvix/graph-model";
import { applyTheme } from "@alyvix/theme";
import { useTranslation } from "i18next-vue";
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from "vue";
import GraphCanvas from "../canvas/GraphCanvas.vue";
import PropertiesPanel from "../properties/PropertiesPanel.vue";
import {
  HostError,
  type Disposable,
  type JsonObject,
  type JsonValue,
  type RuntimeSession,
} from "../host/index.js";
import { useHost } from "./host.js";
import LeftPanel from "./LeftPanel.vue";
import { canvasRendering } from "./rendering.js";
import { openRuntime } from "./runtime.js";
import SettingsView from "./SettingsView.vue";

const host = useHost();
const { t } = useTranslation();
const status = ref(t("runtime.starting"));
const settings = ref<JsonObject | null>(null);
const settingsOpen = ref(false);
const rendering = computed(() => canvasRendering(settings.value));

// A new test case: opening and saving a file are not built yet.
const editor = new TestcaseEditor(TestcaseModel.blank());
const graphTabs: readonly { id: EventGraphId; label: string }[] = [
  { id: "main", label: t("graphs.main") },
  { id: "fail", label: t("graphs.fail") },
  { id: "exit", label: t("graphs.exit") },
];
const graph = ref<GraphRef>({ kind: "event", id: "main" });
/** The functions that have a tab, in the order the user opened them. */
const functionTabs = ref<{ id: string; label: string }[]>([]);

function openFunction(id: string): void {
  const opened = editor.model.function(id);
  if (opened === undefined) return;
  if (!functionTabs.value.some((tab) => tab.id === id)) {
    functionTabs.value.push({ id, label: opened.name });
  }
  graph.value = { kind: "function", id };
}

function closeFunction(id: string): void {
  functionTabs.value = functionTabs.value.filter((tab) => tab.id !== id);
  if (graph.value.kind === "function" && graph.value.id === id) {
    graph.value = { kind: "event", id: "main" };
  }
}
const canvas = useTemplateRef("canvas");
/** The nodes selected on the canvas, whose properties the right panel shows. */
const selection = ref<readonly string[]>([]);
const canUndo = ref(false);
const canRedo = ref(false);
/** Why the last thing the user did on the canvas was not accepted. */
const refusal = ref("");
const stopEdits = editor.onChange(() => {
  canUndo.value = editor.canUndo;
  canRedo.value = editor.canRedo;
  refusal.value = "";
  // A function can get another name, and it can go away: with an undo, for example.
  for (const { id } of functionTabs.value) {
    if (editor.model.function(id) === undefined) closeFunction(id);
  }
  functionTabs.value = functionTabs.value.map(({ id }) => ({
    id,
    label: editor.model.function(id)?.name ?? id,
  }));
});

let stopTheme = applyTheme(document.body, "system");
function showTheme(choice: JsonValue | undefined): void {
  if (choice !== "light" && choice !== "dark" && choice !== "system") return;
  stopTheme();
  stopTheme = applyTheme(document.body, choice);
}

let runtime: { session: RuntimeSession; closed: Disposable } | undefined;
let attempt = 0;

/** Starts the runtime, or starts it again after its setting changed. */
async function startRuntime(): Promise<void> {
  const mine = ++attempt;
  const previous = runtime;
  runtime = undefined;
  previous?.closed.dispose();
  await previous?.session.close().catch(() => undefined);
  if (host.capabilities.runtime !== "local") {
    status.value = t("runtime.none");
    return;
  }
  status.value = t("runtime.starting");
  try {
    const opened = await openRuntime(host);
    // A newer start has begun meanwhile: this runtime is not needed any more.
    if (mine !== attempt) {
      await opened.session.close();
      return;
    }
    const closed = opened.session.onClosed(() => (status.value = t("runtime.stopped")));
    runtime = { session: opened.session, closed };
    status.value = t("runtime.version", { version: opened.runtimeVersion });
  } catch (error) {
    if (mine === attempt) {
      status.value = error instanceof HostError ? error.message : t("app.failed");
    }
  }
}

const settingsListener = host.settings.onChanged((changes) => {
  if (settings.value !== null) settings.value = { ...settings.value, ...changes };
  showTheme(changes["appearance.theme"]);
  if ("runtime.python" in changes) void startRuntime();
});

onMounted(async () => {
  try {
    settings.value = await host.settings.read();
    showTheme(settings.value["appearance.theme"]);
  } catch (error) {
    // A host without settings: the editor keeps the defaults and shows no settings.
    if (!(error instanceof HostError)) throw error;
  }
  await startRuntime();
});

onBeforeUnmount(() => {
  stopEdits();
  settingsListener.dispose();
  stopTheme();
  void runtime?.session.close();
});
</script>

<template>
  <div class="editor">
    <header class="editor__bar">
      <h1 class="editor__title">{{ $t("app.title") }}</h1>
      <cv-button
        kind="ghost"
        size="sm"
        data-test="undo"
        :disabled="!canUndo"
        @click="editor.undo()"
      >
        {{ $t("edit.undo") }}
      </cv-button>
      <cv-button
        kind="ghost"
        size="sm"
        data-test="redo"
        :disabled="!canRedo"
        @click="editor.redo()"
      >
        {{ $t("edit.redo") }}
      </cv-button>
      <cv-button
        v-if="settings !== null"
        class="editor__settings-button"
        kind="ghost"
        size="sm"
        data-test="settings-button"
        :aria-pressed="settingsOpen"
        @click="settingsOpen = !settingsOpen"
      >
        {{ $t("settings.title") }}
      </cv-button>
    </header>

    <LeftPanel
      v-show="!settingsOpen"
      :catalog="editor.model.catalog"
      @add="canvas?.addNode($event)"
    />
    <main v-if="settingsOpen && settings !== null" class="editor__page">
      <SettingsView :settings="settings" />
    </main>
    <!-- Hidden, not removed, behind the settings: the canvas keeps its place and zoom. -->
    <main v-show="!settingsOpen" class="editor__graphs">
      <div class="editor__tabs" role="tablist" :aria-label="$t('graphs.title')">
        <button
          v-for="tab in graphTabs"
          :key="tab.id"
          type="button"
          role="tab"
          class="editor__tab"
          :data-test="`graph-${tab.id}`"
          :aria-selected="graph.kind === 'event' && graph.id === tab.id"
          @click="graph = { kind: 'event', id: tab.id }"
        >
          {{ tab.label }}
        </button>
        <span
          v-for="tab in functionTabs"
          :key="tab.id"
          class="editor__closable"
          role="presentation"
        >
          <button
            type="button"
            role="tab"
            class="editor__tab"
            :data-test="`function-${tab.id}`"
            :aria-selected="graph.kind === 'function' && graph.id === tab.id"
            @click="graph = { kind: 'function', id: tab.id }"
          >
            {{ tab.label }}
          </button>
          <button
            type="button"
            class="editor__close"
            :data-test="`close-function-${tab.id}`"
            :aria-label="$t('graphs.close', { name: tab.label })"
            @click="closeFunction(tab.id)"
          >
            ×
          </button>
        </span>
      </div>
      <GraphCanvas
        ref="canvas"
        role="tabpanel"
        :editor="editor"
        :graph="graph"
        :rendering="rendering"
        @refused="refusal = $event"
        @open-function="openFunction"
        @selected="selection = $event"
      />
      <PropertiesPanel
        class="editor__properties"
        :editor="editor"
        :graph="graph"
        :nodes="selection"
      />
    </main>

    <footer class="editor__status">
      <span role="status" data-test="runtime-status">{{ status }}</span>
      <span v-if="refusal !== ''" role="alert" data-test="refusal">{{ refusal }}</span>
    </footer>
  </div>
</template>

<style scoped>
.editor {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  grid-template-columns: auto minmax(0, 1fr);
  height: 100vh;
}

.editor__bar,
.editor__status {
  grid-column: 1 / -1;
}

.editor__page,
.editor__graphs {
  grid-column: 2;
}

.editor__bar {
  display: flex;
  align-items: center;
  gap: var(--cds-spacing-03);
  padding: 0 var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
}

.editor__title {
  margin-right: var(--cds-spacing-05);
  font-size: 1rem;
  font-weight: 600;
}

.editor__settings-button {
  margin-left: auto;
}

.editor__page {
  overflow: auto;
  padding: var(--cds-spacing-07);
}

.editor__graphs {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr) 22rem;
}

/* The right panel goes from the tabs down to the status bar. */
.editor__properties {
  grid-row: 1 / 3;
  grid-column: 2;
}

.editor__tabs {
  display: flex;
  border-bottom: 1px solid var(--cds-ui-03);
}

.editor__tab {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--cds-text-02);
  font: inherit;
  cursor: pointer;
}

.editor__tab[aria-selected="true"] {
  border-bottom-color: var(--cds-interactive-01);
  color: var(--cds-text-01);
}

.editor__tab:focus-visible,
.editor__close:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.editor__closable {
  display: flex;
}

.editor__close {
  padding: 0 var(--cds-spacing-03);
  border: 0;
  background: none;
  color: var(--cds-text-02);
  font: inherit;
  cursor: pointer;
}

.editor__status {
  display: flex;
  justify-content: space-between;
  gap: var(--cds-spacing-05);
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  border-top: 1px solid var(--cds-ui-03);
  font-size: 0.75rem;
}

.editor__status [role="alert"] {
  color: var(--cds-text-error);
}
</style>
