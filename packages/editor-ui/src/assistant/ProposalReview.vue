<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { CodeFiles, Proposal } from "@alyvix/assistant-tools";
import type { GraphRef } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, onMounted, ref, useId, useTemplateRef } from "vue";
import CompareCanvas from "../app/CompareCanvas.vue";
import { differencesOf, type GraphDifferences } from "../app/revision-compare.js";
import type { Translate } from "../app/testcase-file.js";
import { viewportKey } from "../app/views.js";
import type { CanvasRendering } from "../canvas/view.js";
import type { ClipboardAccess } from "../host/index.js";
import { changedGraphs, changeSentences, codeNodeName } from "./changes.js";

// The changes of the assistant before anything changes: a sentence for each change, the graphs
// that change as they are now and as they would be, side by side with the changed nodes marked,
// the code that changes as its old and its new text, and the answer of the user.

const props = defineProps<{
  proposal: Proposal;
  /** The code files of the test case as they are now. */
  code: CodeFiles;
  rendering: CanvasRendering;
  clipboard: ClipboardAccess;
}>();
const emit = defineEmits<{ answer: [accepted: boolean] }>();
const { t, i18next } = useTranslation();
const translate: Translate = (key, values = {}) => i18next.t(key, values);
const titleId = useId();

const sentences = computed(() => changeSentences(props.proposal, translate));
const differences = computed(() => differencesOf(props.proposal.before, props.proposal.after));
const graphs = computed(() => {
  const changed = new Set(
    [...differences.value]
      .filter(([, marks]) => marks.theirs.size + marks.yours.size > 0)
      .map(([key]) => key),
  );
  return changedGraphs(props.proposal, changed, translate);
});
/** The graph on the two canvases: the first one that changes, until the user picks another. */
const picked = ref<GraphRef>();
const graph = computed(() => picked.value ?? graphs.value[0]?.ref);
const graphLabel = computed(
  () =>
    graphs.value.find(
      (tab) => graph.value !== undefined && viewportKey(tab.ref) === viewportKey(graph.value),
    )?.label ?? "",
);
const NONE: GraphDifferences = { theirs: new Map(), yours: new Map() };
const marks = computed(() =>
  graph.value === undefined ? NONE : (differences.value.get(viewportKey(graph.value)) ?? NONE),
);

const codeChanges = computed(() =>
  Object.entries(props.proposal.code).map(([file, text]) => ({
    file,
    title: t("assistant.change.code", {
      node: t("assistant.change.quoted", { name: codeNodeName(props.proposal, file, translate) }),
    }),
    before: props.code[file] ?? "",
    after: text,
  })),
);

/**
 * What one undo takes back: the commands are one step, code is not part of it. The code of a new
 * node goes with its node.
 */
const undoNote = computed(() => {
  const graphsChange = props.proposal.commands.length > 0;
  const codeChanges = Object.keys(props.proposal.code).some(
    (file) => props.code[file] !== undefined,
  );
  if (!codeChanges) return t("assistant.review.undo_all");
  return graphsChange ? t("assistant.review.undo_graphs") : t("assistant.review.undo_code");
});

const view = useTemplateRef("view");
// The review waits for an answer: the keyboard and a screen reader start on it.
onMounted(() => view.value?.focus());
</script>

<template>
  <section
    ref="view"
    class="proposal-review"
    role="region"
    tabindex="-1"
    data-test="assistant-review"
    :aria-labelledby="titleId"
  >
    <header class="proposal-review__bar">
      <h2 :id="titleId" class="proposal-review__title">{{ t("assistant.review.title") }}</h2>
      <p class="proposal-review__help">{{ t("assistant.review.help") }}</p>
    </header>
    <ul class="proposal-review__changes" data-test="assistant-review-changes">
      <li v-for="(each, index) in sentences" :key="index">{{ each }}</li>
    </ul>
    <template v-if="graph !== undefined">
      <div
        v-if="graphs.length > 1"
        class="proposal-review__tabs"
        role="tablist"
        :aria-label="t('assistant.review.graphs')"
      >
        <button
          v-for="tab in graphs"
          :key="viewportKey(tab.ref)"
          type="button"
          role="tab"
          class="proposal-review__tab"
          :data-test="`assistant-review-graph-${tab.ref.id}`"
          :aria-selected="viewportKey(tab.ref) === viewportKey(graph)"
          @click="picked = tab.ref"
        >
          {{ tab.label }}
        </button>
      </div>
      <div class="proposal-review__sides">
        <CompareCanvas
          :key="`before-${viewportKey(graph)}`"
          data-test="assistant-review-before"
          :title="t('assistant.review.before', { graph: graphLabel })"
          :model="proposal.before"
          :graph="graph"
          :differences="marks.theirs"
          :rendering="rendering"
          :clipboard="clipboard"
        />
        <CompareCanvas
          :key="`after-${viewportKey(graph)}`"
          data-test="assistant-review-after"
          :title="t('assistant.review.after', { graph: graphLabel })"
          :model="proposal.after"
          :graph="graph"
          :differences="marks.yours"
          :rendering="rendering"
          :clipboard="clipboard"
        />
      </div>
    </template>
    <section
      v-for="change in codeChanges"
      :key="change.file"
      class="proposal-review__code"
      data-test="assistant-review-code"
    >
      <h3 class="proposal-review__code-title">{{ change.title }}</h3>
      <div class="proposal-review__texts">
        <figure>
          <figcaption>{{ t("assistant.review.code_before") }}</figcaption>
          <pre v-if="change.before !== ''" tabindex="0" data-test="assistant-review-code-before">{{
            change.before
          }}</pre>
          <p v-else class="proposal-review__new" data-test="assistant-review-code-new">
            {{ t("assistant.review.code_new") }}
          </p>
        </figure>
        <figure>
          <figcaption>{{ t("assistant.review.code_after") }}</figcaption>
          <pre tabindex="0" data-test="assistant-review-code-after">{{ change.after }}</pre>
        </figure>
      </div>
    </section>
    <footer class="proposal-review__answer">
      <p class="proposal-review__undo" data-test="assistant-review-undo">{{ undoNote }}</p>
      <cv-button
        kind="secondary"
        size="sm"
        data-test="assistant-reject"
        @click="emit('answer', false)"
      >
        {{ t("assistant.review.reject") }}
      </cv-button>
      <cv-button
        kind="primary"
        size="sm"
        data-test="assistant-accept"
        @click="emit('answer', true)"
      >
        {{ t("assistant.review.accept") }}
      </cv-button>
    </footer>
  </section>
</template>

<style scoped>
.proposal-review {
  display: flex;
  flex-direction: column;
  overflow: auto;
  background: var(--cds-ui-background);
  color: var(--cds-text-01);
}

.proposal-review:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.proposal-review__bar {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
}

.proposal-review__title {
  font-size: 1rem;
  font-weight: 600;
}

.proposal-review__help,
.proposal-review__undo {
  color: var(--cds-text-02);
  font-size: 0.875rem;
}

.proposal-review__changes {
  margin: 0;
  padding: var(--cds-spacing-03) var(--cds-spacing-05) var(--cds-spacing-03) var(--cds-spacing-07);
  border-bottom: 1px solid var(--cds-ui-03);
  list-style: disc;
  font-size: 0.875rem;
}

.proposal-review__tabs {
  display: flex;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--cds-ui-03);
}

.proposal-review__tab {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--cds-text-02);
  font: inherit;
  cursor: pointer;
}

.proposal-review__tab[aria-selected="true"] {
  border-bottom-color: var(--cds-interactive-01);
  color: var(--cds-text-01);
}

.proposal-review__tab:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

/* The canvases take the room that is left, and never less than their own: then the review
   scrolls as a whole. */
.proposal-review__sides {
  display: grid;
  flex: 1 0 16rem;
  grid-template-columns: 1fr 1fr;
  border-bottom: 1px solid var(--cds-ui-03);
}

.proposal-review__sides > :first-child {
  border-right: 1px solid var(--cds-ui-03);
}

.proposal-review__code {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
}

.proposal-review__code-title {
  margin-bottom: var(--cds-spacing-03);
  font-size: 0.875rem;
  font-weight: 600;
}

.proposal-review__texts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--cds-spacing-05);
}

.proposal-review__texts figcaption {
  margin-bottom: var(--cds-spacing-02);
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.proposal-review__texts pre {
  max-height: 20rem;
  overflow: auto;
  margin: 0;
  padding: var(--cds-spacing-03);
  background: var(--cds-field-01);
  font-family: var(--cds-code-01-font-family, monospace);
  font-size: 0.75rem;
  white-space: pre;
}

.proposal-review__new {
  color: var(--cds-text-02);
  font-size: 0.875rem;
}

.proposal-review__texts pre:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.proposal-review__answer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
}

.proposal-review__undo {
  margin-right: auto;
}
</style>
