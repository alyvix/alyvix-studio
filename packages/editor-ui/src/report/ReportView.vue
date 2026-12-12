<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { TestcaseEditor, type EventGraphId, type GraphRef } from "@alyvix/graph-model";
import { useReplay, type ReplayStep } from "@alyvix/report-player";
import { useTranslation } from "i18next-vue";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  useTemplateRef,
  watch,
} from "vue";
import { titleOf } from "../app/find.js";
import { edgeId, groupNodeId } from "../canvas/adapter.js";
import EdgeMarker from "../canvas/EdgeMarker.vue";
import GraphCanvas from "../canvas/GraphCanvas.vue";
import { statusLabel, withGroups, type NodeRunStatus } from "../canvas/run-status.js";
import { RUN_NOTES, RUN_STATUSES, type CanvasRendering } from "../canvas/view.js";
import { DEFAULT_PANEL_SIZES } from "../app/panel-size.js";
import PanelBorder from "../app/PanelBorder.vue";
import type { ClipboardAccess, RuntimeSession } from "../host/index.js";
import PlayerBar from "./PlayerBar.vue";
import type { OpenedReport } from "./report.js";
import ReportPanels from "./ReportPanels.vue";

// The report of a run: the test case as it was when it ran, on a canvas that takes no changes,
// and the replay of the run on it. A marker travels along the edge into the next node, a node is
// marked while it runs and then keeps the state it ended with. The view opens at the end of the
// run, so the result is there at once: the node that failed with its reason, in the middle.

const props = defineProps<{
  /** The report to show. The view is made for one report: another report is another view. */
  report: OpenedReport;
  rendering: CanvasRendering;
  clipboard: ClipboardAccess;
  /** The runtime that loaded the report: the panels ask it for the pictures and the media. */
  session: RuntimeSession | undefined;
}>();
const emit = defineEmits<{ close: [] }>();
const { t } = useTranslation();

const EVENT_GRAPHS: readonly EventGraphId[] = ["main", "fail", "exit"];
const model = props.report.model;
const run = props.report.content.run;
const editor = new TestcaseEditor(model);
const replay = useReplay(props.report.content);
const { timeline, moment, current, travel, statuses, groups, failure } = replay;

function refOf(graph: string): GraphRef | undefined {
  const event = EVENT_GRAPHS.find((id) => id === graph);
  if (event !== undefined) return { kind: "event", id: event };
  return model.function(graph) === undefined ? undefined : { kind: "function", id: graph };
}

const graph = ref<GraphRef>({ kind: "event", id: "main" });
const canvas = useTemplateRef("canvas");

/** The functions that the run went into, in the order it did: each has a tab. */
const functionTabs = computed(() => {
  const ids = new Set(props.report.content.flow.map((line) => line.ref.graph));
  for (const span of props.report.content.spans) {
    if (span.ref.graph !== undefined) ids.add(span.ref.graph);
  }
  return [...ids].flatMap((id) => {
    const found = model.function(id);
    return found === undefined ? [] : [{ id, label: found.name }];
  });
});

// A group opens and closes in a report too: the model says when, so that the groups are read again.
const drawn = ref(0);
onBeforeUnmount(editor.onChange(() => (drawn.value += 1)));

/** The collapsed groups of the graph on the canvas: each is one box for its nodes. */
const collapsed = computed(() => {
  void drawn.value;
  const view = model.graph(graph.value);
  return (view?.groups ?? []).filter(
    (group) => view?.layout?.groups?.[group.id]?.collapsed === true,
  );
});

const NO_STATUSES: ReadonlyMap<string, NodeRunStatus> = new Map();

provide(
  RUN_STATUSES,
  computed(() => {
    const boxes = new Map(collapsed.value.map((group) => [groupNodeId(group.id), group.nodes]));
    const shown = withGroups(statuses.value.get(graph.value.id) ?? NO_STATUSES, boxes);
    const measured = groups.value.get(graph.value.id);
    if (measured === undefined) return shown;
    // At the end of the replay a measured group has the status of its own span.
    const all = new Map(shown);
    for (const [group, status] of measured) all.set(groupNodeId(group), status);
    return all;
  }),
);

// Why a node failed, under the node, from the moment the replay shows it as failed.
provide(
  RUN_NOTES,
  computed(() => {
    const shown = statuses.value.get(graph.value.id);
    const notes = new Map<string, string>();
    for (const step of timeline.value.steps) {
      if (step.graph !== graph.value.id || step.message === undefined) continue;
      if (shown?.get(step.node) === "failed") notes.set(step.node, step.message);
    }
    return notes;
  }),
);

function nameOf(step: ReplayStep): string {
  const target = refOf(step.graph);
  const view = target === undefined ? undefined : model.graph(target);
  const node = view?.node(step.node);
  return view === undefined || node === undefined ? step.node : titleOf(view, node);
}

function definitionOf(step: ReplayStep): string | undefined {
  const target = refOf(step.graph);
  return target === undefined ? undefined : model.graph(target)?.node(step.node)?.screenshot_id;
}

/** The height of the panels under the graph, at first as under the editor; 0: hidden. */
const panelsHeight = ref(DEFAULT_PANEL_SIZES.bottom);

/** The step the marker travels to: a number, so that what follows is made once for a travel. */
const target = computed(() => (moment.value.travel === undefined ? -1 : moment.value.step + 1));

// How many steps back the node that leads to the next one is looked for: after a function or
// the body of a loop the flow comes back to a node that began long before.
const LOOK_BACK = 200;

/** The edge the marker travels on: from the last node of the same graph that leads to the step. */
const way = computed(() => {
  const steps = timeline.value.steps;
  const to = steps[target.value];
  const view = model.graph(graph.value);
  if (to === undefined || view === undefined || to.graph !== graph.value.id) return undefined;
  for (let index = target.value - 1; index >= Math.max(0, target.value - LOOK_BACK); index -= 1) {
    const from = steps[index];
    if (from === undefined || from.graph !== to.graph) continue;
    if (from.callStack.length !== to.callStack.length) continue;
    const edge = view.edges.find(
      (each) => each.kind === "exec" && each.from[0] === from.node && each.to[0] === to.node,
    );
    if (edge !== undefined) return edgeId(edge);
  }
  return undefined;
});

/** The box of a node on the canvas: its collapsed group, when it is inside one. */
function boxOf(node: string): string {
  const group = collapsed.value.find((each) => each.nodes.includes(node));
  return group === undefined ? node : groupNodeId(group.id);
}

/** Shows the graph of a step, with its node in view. `centered`: selected, in the middle. */
async function show(step: ReplayStep, centered: boolean): Promise<void> {
  const place = refOf(step.graph);
  if (place === undefined) return;
  if (place.kind !== graph.value.kind || place.id !== graph.value.id) graph.value = place;
  // The canvas takes the graph first.
  await nextTick();
  if (centered) canvas.value?.focusNode(boxOf(step.node));
  else canvas.value?.revealNode(boxOf(step.node));
}

/** What the canvas refused last, for example a node that the user tried to delete. */
const refusal = ref<string>();

// The view follows the replay to the step that runs, or that the marker goes to: into its graph,
// and to its node when that is outside the window. The step that fails comes to the middle.
watch(
  () => travel.value?.to ?? current.value,
  (step) => {
    refusal.value = undefined;
    if (step !== undefined) void show(step, step.status === "failed" && travel.value === undefined);
  },
);

/** Goes to the moment the run failed, and shows the node. */
function showFailure(): void {
  replay.toFailure();
  if (failure.value !== undefined) void show(failure.value, true);
}

// A report opens at its end. A run that failed shows where; any other shows its main graph.
onMounted(() => {
  if (failure.value !== undefined) void show(failure.value, true);
});

const seconds = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const started = computed(() =>
  t("report.started", {
    date: new Date(run.started_at).toLocaleString(),
    seconds: seconds.format(run.duration_us / 1_000_000),
  }),
);
</script>

<template>
  <section class="report-view" data-test="report-view" :aria-label="t('report.title')">
    <header class="report-view__bar">
      <h2 class="report-view__title">{{ t("report.title") }}</h2>
      <span class="report-view__name" data-test="report-name">{{ run.testcase_name }}</span>
      <span class="report-view__when">{{ started }}</span>
      <span class="report-view__exit" role="status" data-test="report-exit" :data-exit="run.exit">
        {{ statusLabel(run.exit, t) }}
      </span>
      <cv-button
        class="report-view__close"
        kind="secondary"
        size="sm"
        data-test="report-close"
        @click="emit('close')"
      >
        {{ t("report.close") }}
      </cv-button>
    </header>
    <!-- A report without the way of the run can have no failed step: it still says why. -->
    <p
      v-if="failure !== undefined || run.error_message !== undefined"
      class="report-view__failure"
      data-test="report-failure"
    >
      <span role="alert">
        <template v-if="failure !== undefined">
          {{ t("report.failed_at", { node: nameOf(failure) }) }}
        </template>
        {{ failure?.message ?? run.error_message ?? "" }}
      </span>
      <button
        v-if="failure !== undefined"
        type="button"
        class="report-view__link"
        data-test="report-show-failure"
        @click="showFailure"
      >
        {{ t("report.show_failure") }}
      </button>
    </p>
    <p v-if="report.content.flow.length === 0" class="report-view__note" data-test="report-no-flow">
      {{ t("report.no_flow") }}
    </p>
    <p
      v-if="refusal !== undefined"
      class="report-view__note"
      role="status"
      data-test="report-refused"
    >
      {{ refusal }}
    </p>
    <div class="report-view__tabs" role="tablist" :aria-label="t('report.graphs')">
      <button
        v-for="id in EVENT_GRAPHS"
        :key="id"
        type="button"
        role="tab"
        class="report-view__tab"
        :data-test="`report-graph-${id}`"
        :aria-selected="graph.kind === 'event' && graph.id === id"
        @click="graph = { kind: 'event', id }"
      >
        {{ id === "main" ? t("graphs.main") : id === "fail" ? t("graphs.fail") : t("graphs.exit") }}
      </button>
      <button
        v-for="tab in functionTabs"
        :key="tab.id"
        type="button"
        role="tab"
        class="report-view__tab"
        :data-test="`report-function-${tab.id}`"
        :aria-selected="graph.kind === 'function' && graph.id === tab.id"
        @click="graph = { kind: 'function', id: tab.id }"
      >
        {{ tab.label }}
      </button>
    </div>
    <GraphCanvas
      ref="canvas"
      class="report-view__canvas"
      role="tabpanel"
      running
      replay
      :editor="editor"
      :graph="graph"
      :rendering="rendering"
      :clipboard="clipboard"
      @open-function="graph = refOf($event) ?? graph"
      @refused="refusal = $event"
    >
      <EdgeMarker
        v-if="way !== undefined && travel !== undefined"
        :edge="way"
        :part="travel.part"
      />
    </GraphCanvas>
    <PanelBorder
      panel="bottom"
      :size="panelsHeight"
      :label="t('report.panels.border')"
      @resize="panelsHeight = $event"
      @settle="panelsHeight = $event"
    />
    <ReportPanels
      v-show="panelsHeight > 0"
      class="report-view__panels"
      :style="{ height: `${panelsHeight}px` }"
      :report="report.content"
      :replay="replay"
      :name="nameOf"
      :definition="definitionOf"
      :session="session"
    />
    <PlayerBar :replay="replay" :name="nameOf" />
  </section>
</template>

<style scoped>
.report-view {
  display: flex;
  flex-direction: column;
  background: var(--cds-ui-background);
  color: var(--cds-text-01);
}

.report-view__bar {
  display: flex;
  align-items: center;
  gap: var(--cds-spacing-05);
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
}

.report-view__title {
  font-size: 1rem;
  font-weight: 600;
}

.report-view__name {
  font-weight: 600;
}

.report-view__when {
  color: var(--cds-text-02);
  font-size: 0.875rem;
}

.report-view__exit {
  padding: var(--cds-spacing-01) var(--cds-spacing-04);
  background: var(--canvas-status-ok);
  color: var(--canvas-status-text);
  font-weight: 600;
}

.report-view__exit[data-exit="warning"] {
  background: var(--canvas-status-warning);
}

.report-view__exit[data-exit="critical"] {
  background: var(--canvas-status-critical);
}

.report-view__exit[data-exit="failed"] {
  background: var(--canvas-status-failed);
}

.report-view__close {
  margin-left: auto;
}

.report-view__failure,
.report-view__note {
  display: flex;
  align-items: baseline;
  gap: var(--cds-spacing-05);
  margin: 0;
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border-bottom: 1px solid var(--cds-ui-03);
}

.report-view__failure {
  border-left: 4px solid var(--canvas-status-failed);
}

.report-view__note {
  color: var(--cds-text-02);
  font-size: 0.875rem;
}

.report-view__link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--cds-link-01);
  font: inherit;
  text-decoration: underline;
  white-space: nowrap;
  cursor: pointer;
}

.report-view__tabs {
  display: flex;
  border-bottom: 1px solid var(--cds-ui-03);
}

.report-view__tab {
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--cds-text-02);
  font: inherit;
  cursor: pointer;
}

.report-view__tab[aria-selected="true"] {
  border-bottom-color: var(--cds-interactive-01);
  color: var(--cds-text-01);
}

.report-view__tab:focus-visible,
.report-view__link:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.report-view__canvas {
  flex: 1 1 0;
  min-height: 0;
}

.report-view__panels {
  flex: none;
}
</style>
