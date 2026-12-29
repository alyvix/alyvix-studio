<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import {
  nodeName,
  TestcaseEditor,
  closedGroups,
  isCollapsed,
  type EventGraphId,
  type GraphRef,
  type Group,
  type Node,
  type TestcaseModel,
} from "@alyvix/graph-model";
import {
  TRAVEL_MS,
  useReplay,
  wasStopped,
  type NodeRef,
  type ReplayStep,
} from "@alyvix/report-player";
import { useTranslation } from "i18next-vue";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";
import { edgeId, groupNodeId } from "../canvas/adapter.js";
import EdgeMarker from "../canvas/EdgeMarker.vue";
import GraphCanvas from "../canvas/GraphCanvas.vue";
import { statusLabel, withGroups, type NodeRunStatus } from "../canvas/run-status.js";
import { RUN_NOTES, RUN_STATUSES, type CanvasRendering } from "../canvas/view.js";
import { chainName, groupChain, placeKey } from "../app/names.js";
import { DEFAULT_PANEL_SIZES } from "../app/panel-size.js";
import PanelBorder from "../app/PanelBorder.vue";
import { HostError, type ClipboardAccess, type RuntimeSession } from "../host/index.js";
import { useHost } from "../app/host.js";
import { VISION_OBJECT } from "../vision/components.js";
import {
  reportPictureOf,
  type CapturedPicture,
  type ReportPicture,
} from "../vision/vision-session.js";
import CaptureQuestion from "./CaptureQuestion.vue";
import type { GroupPlace } from "./group-runs.js";
import PlayerBar from "./PlayerBar.vue";
import type { OpenedReport } from "./report.js";
import ReportPanels from "./ReportPanels.vue";
import {
  pictureTargetOf,
  proposedContext,
  type PictureUse,
  type RunPictureRole,
} from "./vision-report.js";

// The report of a run: the test case as it was when it ran, on a canvas that takes no changes,
// and the replay of the run on it. A marker travels along the edge into the next node, a node is
// marked while it runs and then keeps the state it ended with. The view opens at the end of the
// run, so the result is there at once: the node that failed with its reason, in the middle.
// A closed group opens while the replay is inside it, and closes again when the replay leaves.
// A picture of a step of a vision object can become the screenshot of that node in the test case
// open in the editor under the report.

const props = defineProps<{
  /** The report to show. The view is made for one report: another report is another view. */
  report: OpenedReport;
  rendering: CanvasRendering;
  clipboard: ClipboardAccess;
  /** The runtime that loaded the report: the panels ask it for the pictures and the media. */
  session: RuntimeSession | undefined;
  /** The test case open in the editor under the report, with its identity and its name. */
  open: { readonly model: TestcaseModel; readonly id: string | undefined; readonly name: string };
  /**
   * Gives a picture of the run, with a whole capture context, to a vision object of the open test
   * case. The answer is why the editor did not take it, or "" when it did.
   */
  givePicture: (target: { graph: GraphRef; node: string }, picture: CapturedPicture) => string;
}>();
const emit = defineEmits<{ close: [] }>();
const { t } = useTranslation();
const host = useHost();

const EVENT_GRAPHS: readonly EventGraphId[] = ["main", "fail", "exit"];
const model = props.report.model;
const run = props.report.content.run;
/** How the run ended: a run that was stopped did not fail. */
const exit = wasStopped(run) ? "stopped" : run.exit;
const editor = new TestcaseEditor(model);
const replay = useReplay(props.report.content);
const { timeline, moment, current, travel, statuses, groups, failure, speed } = replay;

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

/** The closed groups of the graph on the canvas: each is one box for every node inside it. */
const collapsed = computed(() => {
  void drawn.value;
  // How a graph is drawn is in the model that the editor has now, not in the one it began with.
  const view = editor.model.graph(graph.value);
  return view === undefined ? [] : closedGroups(view);
});

const NO_STATUSES: ReadonlyMap<string, NodeRunStatus> = new Map();

provide(
  RUN_STATUSES,
  computed(() => {
    const boxes = new Map(
      collapsed.value.map(({ group, nodes }) => [groupNodeId(group.id), nodes]),
    );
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

function nameOf(step: NodeRef): string {
  const target = refOf(step.graph);
  const view = target === undefined ? undefined : model.graph(target);
  const node = view?.node(step.node);
  return view === undefined || node === undefined ? step.node : nodeName(view, node);
}

interface RunPlace {
  graph?: string;
  node?: string;
  group?: string;
}

/**
 * The groups around a node of the run, or a measured group with the groups around it, from the
 * outermost one. A report changes how its groups are drawn, never what is in them.
 */
function groupsOf({ graph: id, node, group }: RunPlace): Group[] {
  const target = id === undefined ? undefined : refOf(id);
  const view = target === undefined ? undefined : model.graph(target);
  const home = node === undefined ? view?.group(group ?? "") : view?.groupOfNode(node);
  return view === undefined || home === undefined ? [] : groupChain(view, home);
}

/** The group of a node or of a measure of the run, named with the groups around it. */
function groupOf(place: RunPlace): GroupPlace | undefined {
  const groups = groupsOf(place);
  const home = groups.at(-1);
  return home === undefined || place.graph === undefined
    ? undefined
    : { key: placeKey(place.graph, home.id), name: chainName(groups.map(({ name }) => name)) };
}

/** The outermost group around a node of the run: the line of the player shows no group in a group. */
function outermostOf(place: NodeRef): GroupPlace | undefined {
  const [outer] = groupsOf(place);
  return outer === undefined
    ? undefined
    : { key: placeKey(place.graph, outer.id), name: outer.name };
}

function nodeOf(step: NodeRef): Node | undefined {
  const target = refOf(step.graph);
  return target === undefined ? undefined : model.graph(target)?.node(step.node);
}

function definitionOf(step: NodeRef): string | undefined {
  return nodeOf(step)?.screenshot_id;
}

/** The picture of a step that is being taken, and why the last one was not. */
const taking = ref(false);
const pictureRefusal = ref("");
/** A picture whose capture context the user completes, with the node it goes to. */
const asking = shallowRef<{ picture: ReportPicture; graph: GraphRef; node: string }>();

/** What the picture of the step on screen can become: only a vision object takes one. */
const pictureUse = computed((): PictureUse | undefined => {
  const step = current.value;
  const shots = step?.span?.screenshots;
  if (step === undefined || nodeOf(step)?.type !== VISION_OBJECT) return undefined;
  if (shots?.on_success === undefined && shots?.on_failure === undefined) return undefined;
  const { model: open, id, name } = props.open;
  return {
    target: pictureTargetOf(step, props.report.testcaseId, open, id).kind,
    ran: run.testcase_name,
    open: name,
    node: nameOf(step),
    busy: taking.value,
    refusal: pictureRefusal.value,
  };
});
// A refusal belongs to the step it was said for.
watch(current, () => (pictureRefusal.value = ""));

/**
 * Takes the picture of the step on screen into the session, then gives it to the editor; when the
 * report does not tell all of its capture context, the user is asked first.
 */
async function usePicture(role: RunPictureRole): Promise<void> {
  const step = current.value;
  const span = step?.span;
  const runtime = props.session;
  if (step === undefined || span === undefined || runtime === undefined || taking.value) return;
  const target = pictureTargetOf(step, props.report.testcaseId, props.open.model, props.open.id);
  if (target.kind !== "node") return;
  taking.value = true;
  pictureRefusal.value = "";
  try {
    const answer = await runtime.request("capture.report", {
      path: props.report.path,
      span_id: span.span_id,
      role,
    });
    const picture = reportPictureOf(answer);
    if (picture === undefined) {
      pictureRefusal.value = t("report.panels.use.failed", { reason: t("vision.unreadable") });
    } else if (picture.missing.length > 0) {
      asking.value = { picture, graph: target.graph, node: step.node };
    } else {
      // Without missing members the report told the whole capture context.
      const { path, width, height, context } = picture;
      pictureRefusal.value = props.givePicture(
        { graph: target.graph, node: step.node },
        { path, width, height, context: context as CapturedPicture["context"] },
      );
    }
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    pictureRefusal.value = t("report.panels.use.failed", { reason: error.message });
  } finally {
    taking.value = false;
  }
}

/** The user completed the capture context: the picture goes to the editor. */
function answered(picture: CapturedPicture): void {
  const question = asking.value;
  asking.value = undefined;
  if (question !== undefined)
    pictureRefusal.value = props.givePicture(
      { graph: question.graph, node: question.node },
      picture,
    );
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
  const closed = collapsed.value.find((each) => each.nodes.includes(node));
  return closed === undefined ? node : groupNodeId(closed.group.id);
}

/** A closed group opens while the replay is inside it; the user can turn that off. */
const openGroups = ref(true);
/** The groups that the replay opened, by graph: it closes them again when it leaves them. */
const unfolded = new Map<string, Set<string>>();
/** The longest time a group takes to open or close, in milliseconds, also in a slow replay. */
const LONGEST_UNFOLD_MS = 600;

/**
 * On the graph of the canvas: opens the closed groups around the node of a step, and closes the
 * groups that the replay opened and is no longer in. A group that the user opened stays open.
 */
async function unfold(step: ReplayStep | undefined): Promise<void> {
  const id = graph.value.id;
  const opened = unfolded.get(id) ?? new Set<string>();
  unfolded.set(id, opened);
  const view = editor.model.graph(graph.value);
  if (view === undefined) return;
  const home = openGroups.value && step?.graph === id ? view.groupOfNode(step.node) : undefined;
  const inside = home === undefined ? [] : groupChain(view, home).map((group) => group.id);
  // A group closes before the group around it.
  const left = [...opened]
    .filter((group) => !inside.includes(group))
    .sort((one, other) => view.groupsAround(other).length - view.groupsAround(one).length);
  for (const group of left) opened.delete(group);
  const entered = inside.filter((group) => isCollapsed(view, group));
  for (const group of entered) opened.add(group);
  if (left.length === 0 && entered.length === 0) return;
  // As long as the marker travels to the next node: the group is open when the marker arrives.
  const ms = Math.min(TRAVEL_MS / speed.value, LONGEST_UNFOLD_MS);
  await canvas.value?.unfold(left, entered, ms);
}

/**
 * Shows the graph of a step, with its node in view. `centered`: selected, in the middle. Without
 * a step (the replay is before the first one) the groups that the replay opened close.
 */
async function show(step: ReplayStep | undefined, centered: boolean): Promise<void> {
  const place = step === undefined ? undefined : refOf(step.graph);
  if (step !== undefined && place === undefined) return;
  if (place !== undefined && (place.kind !== graph.value.kind || place.id !== graph.value.id)) {
    graph.value = place;
  }
  // The canvas takes the graph first.
  await nextTick();
  await unfold(step);
  if (step === undefined) return;
  if (centered) canvas.value?.focusNode(boxOf(step.node));
  else canvas.value?.revealNode(boxOf(step.node));
}

/** What the view was last asked to show, while it still shows something else. */
let wanted: { step: ReplayStep | undefined; centered: boolean } | undefined;
let showing = false;

/**
 * Follows the replay to a step. A group takes a moment to open, and the replay may be further
 * by then: the view shows one step at a time and, of those asked meanwhile, only the last.
 */
async function follow(step: ReplayStep | undefined, centered: boolean): Promise<void> {
  wanted = { step, centered };
  if (showing) return;
  showing = true;
  try {
    while (wanted !== undefined) {
      const { step: next, centered: inMiddle } = wanted;
      wanted = undefined;
      await show(next, inMiddle);
    }
  } finally {
    showing = false;
  }
}

/** What the canvas refused last, for example a node that the user tried to delete. */
const refusal = ref<string>();

/** What the report of the last run says about its file: kept until the next run, or saved. */
const keeping = ref<{ text: string; failed: boolean }>({
  text: t("report.save.note"),
  failed: false,
});
/** The refusals of `saveReportAs` that have a sentence of their own. */
const saveRefusals: Readonly<Record<string, () => string>> = {
  report_gone: () => t("report.save.report_gone"),
  no_rights: () => t("report.save.no_rights"),
  disk_full: () => t("report.save.disk_full"),
};
const savingReport = ref(false);

async function saveReport(): Promise<void> {
  savingReport.value = true;
  try {
    if (await host.testCases.saveReportAs(props.report.path)) {
      keeping.value = { text: t("report.save.saved"), failed: false };
    }
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    const said = saveRefusals[error.code]?.() ?? t("report.save.not_written");
    keeping.value = { text: said, failed: true };
  } finally {
    savingReport.value = false;
  }
}

// The view follows the replay to the step that runs, or that the marker goes to: into its graph,
// and to its node when that is outside the window. The step that fails comes to the middle.
watch(
  () => travel.value?.to ?? current.value,
  (step) => {
    refusal.value = undefined;
    void follow(step, step?.status === "failed" && travel.value === undefined);
  },
);
// The groups follow the choice of the user at once, where the replay is.
watch(openGroups, () => void follow(travel.value?.to ?? current.value, false));

/** Goes to the moment the run failed, and shows the node. */
function showFailure(): void {
  replay.toFailure();
  if (failure.value !== undefined) void follow(failure.value, true);
}

// A report of a run that failed opens where it failed, as "Show where it failed" does, with the
// step and its picture in the panels. Any other opens at its end, on the result.
onMounted(() => {
  if (failure.value !== undefined) showFailure();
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
      <span class="report-view__exit" role="status" data-test="report-exit" :data-exit="exit">
        {{ statusLabel(exit, t) }}
      </span>
      <cv-button
        v-if="report.lastRun === true"
        class="report-view__save"
        kind="ghost"
        size="sm"
        data-test="report-save"
        :disabled="savingReport"
        @click="saveReport"
      >
        {{ t("report.save.button") }}
      </cv-button>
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
      v-if="failure !== undefined || (exit !== 'stopped' && run.error_message !== undefined)"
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
    <p v-if="report.lastRun === true" class="report-view__note" data-test="report-keep">
      <span :role="keeping.failed ? 'alert' : 'status'">{{ keeping.text }}</span>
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
      :node-of="nodeOf"
      :group="groupOf"
      :session="session"
      :first="report.panel"
      :picture-use="pictureUse"
      @use-picture="usePicture"
    />
    <PlayerBar
      v-model:open-groups="openGroups"
      :replay="replay"
      :name="nameOf"
      :group="outermostOf"
    />
    <CaptureQuestion
      v-if="asking !== undefined"
      :picture="asking.picture"
      :proposed="proposedContext(asking.picture, open.model.testcase.settings.browser)"
      :node="nameOf({ graph: asking.graph.id, node: asking.node })"
      @use="answered"
      @cancel="asking = undefined"
    />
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

.report-view__exit[data-exit="stopped"] {
  background: var(--canvas-status-stopped);
}

.report-view__save {
  margin-left: auto;
}

.report-view__close {
  margin-left: auto;
}

.report-view__save + .report-view__close {
  margin-left: 0;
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
  color: inherit;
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
