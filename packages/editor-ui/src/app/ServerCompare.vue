<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { GraphRef, TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, onMounted, ref, shallowRef, useTemplateRef } from "vue";
import type { CanvasRendering } from "../canvas/view.js";
import { HostError, type ClipboardAccess } from "../host/index.js";
import CompareCanvas from "./CompareCanvas.vue";
import { differencesOf, type GraphDifferences } from "./revision-compare.js";
import type { ServerConflict } from "./testcase-file.js";
import { viewportKey } from "./views.js";

// Before the user saves on top of a newer revision of the server: that revision next to the
// user's version, graph by graph, both read-only, with the nodes that differ marked.

const props = defineProps<{
  conflict: ServerConflict;
  /** The user's version, as the editor has it now. */
  yours: TestcaseModel;
  /** Reads the newer revision from the server. Rejects with a HostError. */
  theirs: () => Promise<TestcaseModel>;
  rendering: CanvasRendering;
  clipboard: ClipboardAccess;
}>();
const emit = defineEmits<{ close: [] }>();
const { t } = useTranslation();

const newer = shallowRef<TestcaseModel>();
const failure = ref("");
const graph = ref<GraphRef>({ kind: "event", id: "main" });
const differences = computed(() =>
  newer.value === undefined
    ? new Map<string, GraphDifferences>()
    : differencesOf(newer.value, props.yours),
);
const NONE: GraphDifferences = { theirs: new Map(), yours: new Map() };
const current = computed(() => differences.value.get(viewportKey(graph.value)) ?? NONE);

/** How many nodes differ in a graph, of each kind. */
function counts(marks: GraphDifferences): Record<"added" | "removed" | "changed", number> {
  const changed = [...marks.yours.values()].filter((mark) => mark === "changed").length;
  return {
    added: marks.yours.size - changed,
    removed: marks.theirs.size - changed,
    changed,
  };
}

function countOf(ref: GraphRef): number {
  const { added, removed, changed } = counts(differences.value.get(viewportKey(ref)) ?? NONE);
  return added + removed + changed;
}

/** The graphs of both revisions: the event graphs, then the functions of either. */
const tabs = computed((): { ref: GraphRef; label: string }[] => {
  const functions = new Map<string, string>();
  for (const model of [newer.value, props.yours]) {
    for (const [id, definition] of Object.entries(model?.testcase.functions ?? {})) {
      if (!functions.has(id)) functions.set(id, definition.name);
    }
  }
  return [
    { ref: { kind: "event", id: "main" }, label: t("graphs.main") },
    { ref: { kind: "event", id: "fail" }, label: t("graphs.fail") },
    { ref: { kind: "event", id: "exit" }, label: t("graphs.exit") },
    ...[...functions].map(([id, label]) => ({ ref: { kind: "function" as const, id }, label })),
  ];
});

const summary = computed(() => {
  const found = counts(current.value);
  const name = tabs.value.find(({ ref }) => viewportKey(ref) === viewportKey(graph.value))?.label;
  return found.added + found.removed + found.changed === 0
    ? t("compare.same", { graph: name ?? "" })
    : t("compare.summary", {
        graph: name ?? "",
        added: String(found.added),
        removed: String(found.removed),
        changed: String(found.changed),
      });
});

const when = props.conflict.savedAt === "" ? "" : new Date(props.conflict.savedAt).toLocaleString();
const theirsTitle = t("compare.theirs", {
  who: props.conflict.savedBy ?? t("server.someone"),
  when,
});

const view = useTemplateRef("view");
onMounted(async () => {
  view.value?.querySelector("button")?.focus();
  try {
    newer.value = await props.theirs();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    failure.value = t("compare.failed", { reason: error.message });
  }
});
</script>

<template>
  <section
    ref="view"
    class="server-compare"
    role="dialog"
    data-test="server-compare"
    :aria-label="t('compare.title')"
    @keydown.esc="emit('close')"
  >
    <header class="server-compare__bar">
      <h2 class="server-compare__title">{{ t("compare.title") }}</h2>
      <p class="server-compare__help">{{ t("compare.help") }}</p>
      <cv-button
        class="server-compare__close"
        kind="secondary"
        size="sm"
        data-test="server-compare-close"
        @click="emit('close')"
      >
        {{ t("compare.close") }}
      </cv-button>
    </header>
    <p v-if="failure !== ''" role="alert" class="server-compare__note" data-test="compare-failure">
      {{ failure }}
    </p>
    <p v-else-if="newer === undefined" class="server-compare__note" data-test="compare-loading">
      {{ t("compare.loading") }}
    </p>
    <template v-else>
      <div class="server-compare__tabs" role="tablist" :aria-label="t('compare.graphs')">
        <button
          v-for="tab in tabs"
          :key="viewportKey(tab.ref)"
          type="button"
          role="tab"
          class="server-compare__tab"
          :data-test="`compare-graph-${tab.ref.id}`"
          :aria-selected="viewportKey(tab.ref) === viewportKey(graph)"
          @click="graph = tab.ref"
        >
          {{ tab.label }}
          <span v-if="countOf(tab.ref) > 0" class="server-compare__count">
            {{ t("compare.count", { count: countOf(tab.ref) }) }}
          </span>
        </button>
      </div>
      <p class="server-compare__note" role="status" data-test="compare-summary">{{ summary }}</p>
      <div class="server-compare__sides" role="tabpanel">
        <CompareCanvas
          :key="`theirs-${viewportKey(graph)}`"
          data-test="compare-theirs"
          :title="theirsTitle"
          :model="newer"
          :graph="graph"
          :differences="current.theirs"
          :rendering="rendering"
          :clipboard="clipboard"
        />
        <CompareCanvas
          :key="`yours-${viewportKey(graph)}`"
          data-test="compare-yours"
          :title="t('compare.yours')"
          :model="yours"
          :graph="graph"
          :differences="current.yours"
          :rendering="rendering"
          :clipboard="clipboard"
        />
      </div>
    </template>
  </section>
</template>

<style scoped>
.server-compare {
  display: flex;
  flex-direction: column;
  background: var(--cds-ui-background);
  color: var(--cds-text-01);
}

.server-compare__bar {
  display: flex;
  align-items: center;
  gap: var(--cds-spacing-05);
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
}

.server-compare__title {
  font-size: 1rem;
  font-weight: 600;
  white-space: nowrap;
}

.server-compare__help {
  color: var(--cds-text-02);
  font-size: 0.875rem;
}

.server-compare__close {
  margin-left: auto;
  flex: none;
}

.server-compare__note {
  margin: 0;
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
  font-size: 0.875rem;
}

.server-compare__tabs {
  display: flex;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--cds-ui-03);
}

.server-compare__tab {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--cds-text-02);
  font: inherit;
  cursor: pointer;
}

.server-compare__tab[aria-selected="true"] {
  border-bottom-color: var(--cds-interactive-01);
  color: var(--cds-text-01);
}

.server-compare__tab:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.server-compare__count {
  margin-left: var(--cds-spacing-02);
  color: var(--cds-text-02);
}

.server-compare__sides {
  display: grid;
  flex: 1 1 0;
  grid-template-columns: 1fr 1fr;
  min-height: 0;
}

.server-compare__sides > :first-child {
  border-right: 1px solid var(--cds-ui-03);
}
</style>
