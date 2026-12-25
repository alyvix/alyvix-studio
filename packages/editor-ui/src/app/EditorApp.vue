<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { CodeFiles, Proposal } from "@alyvix/assistant-tools";
import { nodeName, type EventGraphId, type GraphRef } from "@alyvix/graph-model";
import { applyTheme } from "@alyvix/theme";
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
import { editorAssistantHost } from "../assistant/assistant-host.js";
import AssistantPanel from "../assistant/AssistantPanel.vue";
import ProposalReview from "../assistant/ProposalReview.vue";
import GraphCanvas from "../canvas/GraphCanvas.vue";
import { groupNodeId } from "../canvas/adapter.js";
import { withGroups } from "../canvas/run-status.js";
import { CANVAS_BREAKPOINTS, CAPTURE_WARNINGS, RUN_STATUSES } from "../canvas/view.js";
import PropertiesPanel from "../properties/PropertiesPanel.vue";
import ReportView from "../report/ReportView.vue";
import { TESTCASE_SCREENSHOTS, useTestcaseScreenshots } from "../screenshots/screenshots.js";
import VisionEditor from "../vision/VisionEditor.vue";
import {
  captureWarnings,
  differenceText,
  type OperatingSystem,
} from "../vision/capture-context.js";
import { capturedOf, pictureCommands, type CapturedPicture } from "../vision/vision-session.js";
import {
  HostError,
  type Disposable,
  type FoundRecoveryCopy,
  type JsonObject,
  type JsonValue,
  type RuntimeSession,
  type TestCaseLocation,
} from "../host/index.js";
import { useBreakpoints } from "./breakpoints.js";
import { changedPins, updatePins } from "./code-pins.js";
import CodeView from "./CodeView.vue";
import { fileKind, type ConversionNote, type ScriptImport } from "./conversion.js";
import ConversionPanel from "./ConversionPanel.vue";
import { useHost } from "./host.js";
import LeftPanel from "./LeftPanel.vue";
import NodeFinder from "./NodeFinder.vue";
import { usePackageInstall } from "./packages.js";
import PackagesField from "./PackagesField.vue";
import PackagesInstall from "./PackagesInstall.vue";
import { canvasRendering } from "./rendering.js";
import ProblemsPanel from "./ProblemsPanel.vue";
import BottomPanel from "./BottomPanel.vue";
import MeasuresPanel from "./MeasuresPanel.vue";
import PanelBorder from "./PanelBorder.vue";
import {
  bottomPanelFits,
  DEFAULT_PANEL_SIZES,
  leftPanelFits,
  leftPanelLeavesRoom,
  panelSizesOf,
  rightPanelFits,
  type PanelName,
} from "./panel-size.js";
import InspectorPanel from "./InspectorPanel.vue";
import { inspectorAvailability } from "./inspector.js";
import RecordForm from "./RecordForm.vue";
import { browserSettings, startAddress } from "./record-nodes.js";
import RecoveryNotice from "./RecoveryNotice.vue";
import { isWaiting, statusesOf, type RunSpan } from "./run-record.js";
import RunForm from "./RunForm.vue";
import RunPanel from "./RunPanel.vue";
import { useRunVariables } from "./run-variables.js";
import { openRuntime } from "./runtime.js";
import BrowserDialog from "./BrowserDialog.vue";
import { needsBrowser, useBrowserReady } from "./browser-ready.js";
import { isTestFile, PYTEST_SETTINGS, STARTER_SETTINGS } from "./pytest-settings.js";
import GivenFileRefusal from "./GivenFileRefusal.vue";
import ScriptChoice from "./ScriptChoice.vue";
import ServerCompare from "./ServerCompare.vue";
import UpdateNotice from "./UpdateNotice.vue";
import ServerConflictNotice from "./ServerConflictNotice.vue";
import ServerOpenDialog from "./ServerOpenDialog.vue";
import ServerRunsDialog from "./ServerRunsDialog.vue";
import ServerSaveDialog from "./ServerSaveDialog.vue";
import SettingsView from "./SettingsView.vue";
import { actionOf, shortcutsOf, type ShortcutAction } from "./shortcuts.js";
import { withStarterCode, type Problem } from "./testcase-documents.js";
import { graphOfProblem, useTestcaseFile } from "./testcase-file.js";
import { pictureKey } from "./views.js";
import { useTestcaseInspector } from "./testcase-inspector.js";
import { useTestcaseRecorder, type RecordRequest } from "./testcase-record.js";
import { useTestcaseRun, type GoOnCommand, type RunRequest } from "./testcase-run.js";
import VariablesPanel from "./VariablesPanel.vue";

const host = useHost();
const { t, i18next } = useTranslation();
const status = ref(t("runtime.starting"));
const settings = ref<JsonObject | null>(null);
const settingsOpen = ref(false);
const rendering = computed(() => canvasRendering(settings.value));
const shortcuts = computed(() => shortcutsOf(settings.value?.["editor.shortcuts"]));

/** The panel of the assistant is open; it is made the first time it opens, and then kept. */
const assistantOpen = ref(false);
const assistantMade = ref(false);

function openAssistant(): void {
  if (panels.value.assistant === 0) resizePanel("assistant", DEFAULT_PANEL_SIZES.assistant);
  assistantMade.value = true;
  assistantOpen.value = true;
}

function closeAssistant(): void {
  assistantOpen.value = false;
  // The keyboard goes back to the button that opens the panel.
  void nextTick(() =>
    document.querySelector<HTMLElement>('[data-test="assistant-button"]')?.focus(),
  );
}

/** The settings open at the section of the assistants, with the keyboard there. */
async function openAssistantSettings(): Promise<void> {
  settingsOpen.value = true;
  await nextTick();
  const section = document.getElementById("assistant-settings");
  section?.scrollIntoView({ block: "start" });
  section?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
}

/** The sizes of the panels around the canvas; the user changes them at their borders. */
const panels = ref(DEFAULT_PANEL_SIZES);
/** The writes of the sizes that have no answer yet. */
let panelWrites = 0;
watch(
  () => settings.value?.["editor.panels"],
  (sizes) => {
    // The news of an own write comes back late: it must not undo a size changed after it.
    if (panelWrites === 0) panels.value = panelSizesOf(sizes);
  },
);
const windowWidth = ref(window.innerWidth);
// In a window too narrow for every panel the left one is hidden, and in a still narrower one the
// Properties panel too. They come back with the room.
const rightFits = computed(() => rightPanelFits(windowWidth.value, assistantOpen.value));
const rightSize = computed(() => (rightFits.value ? panels.value.right : 0));
const besideCanvas = computed(() => ({
  right: rightSize.value > 0,
  assistant: assistantOpen.value,
}));
const leftFits = computed(() => leftPanelFits(windowWidth.value, besideCanvas.value));
// A panel that has room, but would leave the canvas too little of it, is hidden as well. That one
// the user brings back at its border, and it then stays until the editor closes.
const leftLeavesRoom = computed(() => leftPanelLeavesRoom(windowWidth.value, besideCanvas.value));
const leftByHand = ref(false);
const leftSize = computed(() =>
  leftFits.value && (leftLeavesRoom.value || leftByHand.value) ? panels.value.left : 0,
);
/** The height that the window has for the graphs and for what the bottom panel shows. */
const bottomFree = ref(Number.POSITIVE_INFINITY);
const bottomFits = computed(() => bottomPanelFits(bottomFree.value, panels.value.bottom));
const bottomByHand = ref(false);
const bottomSize = computed(() =>
  bottomFits.value || bottomByHand.value ? panels.value.bottom : 0,
);
const barElement = useTemplateRef<HTMLElement>("bar");
const statusElement = useTemplateRef<HTMLElement>("status");
const bottomPanel = useTemplateRef("bottomPanel");

function bottomElement(): HTMLElement | undefined {
  const element: unknown = bottomPanel.value?.$el;
  return element instanceof HTMLElement ? element : undefined;
}

/** Reads what the rules of the panels need. The bar and the status bar wrap, so they are measured. */
function measureWindow(): void {
  windowWidth.value = window.innerWidth;
  const bottom = bottomElement();
  // Behind the settings the bottom panel has no place: the last measure stays.
  if (barElement.value === null || bottom === undefined || bottom.getClientRects().length === 0) {
    return;
  }
  bottomFree.value =
    bottom.getBoundingClientRect().top -
    barElement.value.getBoundingClientRect().bottom +
    bottomSize.value;
}
const rowsObserver = new ResizeObserver(measureWindow);
// The style sheet reads the sizes; the settings view takes the place of the left panel.
const panelStyle = computed(() => ({
  "--left-panel": `${settingsOpen.value ? 0 : leftSize.value}px`,
  "--right-panel": `${rightSize.value}px`,
  "--bottom-panel": `${bottomSize.value}px`,
  "--assistant-panel": `${assistantOpen.value ? panels.value.assistant : 0}px`,
}));

function resizePanel(panel: PanelName, size: number): void {
  // The border of the assistant closes its panel, which opens again as wide as it was.
  if (panel === "assistant" && size === 0) {
    closeAssistant();
    return;
  }
  panels.value = { ...panels.value, [panel]: size };
}

/**
 * The border of a left panel that has no room shows it in the place of a panel at the right. One
 * that was hidden for the room of the canvas is shown and hidden beside them, and keeps its size.
 */
function resizeLeft(size: number): void {
  if (!leftFits.value) {
    if (size === 0) return;
    assistantOpen.value = false;
    if (!leftFits.value) resizePanel("right", 0);
  } else if (!leftLeavesRoom.value) {
    leftByHand.value = size > 0;
    if (size === 0) return;
  }
  resizePanel("left", size);
}

/** The border of a Properties panel that has no room shows it in the place of the assistant. */
function resizeRight(size: number): void {
  if (!rightFits.value) {
    if (size === 0) return;
    assistantOpen.value = false;
  }
  resizePanel("right", size);
}

/** In a page too low for it, the border of the bottom panel shows and hides it, and it keeps its size. */
function resizeBottom(size: number): void {
  if (!bottomFits.value || !bottomPanelFits(bottomFree.value, size)) {
    bottomByHand.value = size > 0;
    if (size === 0) return;
  }
  resizePanel("bottom", size);
}

/** A tab of a bottom panel that was hidden for the room of the canvas shows the panel. */
function bottomClicked(event: MouseEvent): void {
  if (
    panels.value.bottom > 0 &&
    bottomSize.value === 0 &&
    event.target instanceof Element &&
    event.target.closest('[role="tab"]') !== null
  ) {
    bottomByHand.value = true;
  }
}

/** Remembers the sizes. A host without settings keeps them until the editor closes. */
function keepPanels(): void {
  panelWrites += 1;
  host.settings
    .write({ "editor.panels": { ...panels.value } })
    .catch(() => undefined)
    .finally(() => (panelWrites -= 1));
}

// The open test case; opening a file or a new one replaces its editor.
const file = useTestcaseFile(host, (key, values = {}) => i18next.t(key, values));
const {
  editor,
  name,
  modified,
  hasFile,
  testcaseId,
  hasRuntime,
  busy,
  failure,
  report,
  code,
  requirements,
  problems,
  codePins,
  validationFailure,
  server,
  conflict,
  serverNotice,
  conversion,
} = file;
/** The dialog of a server that is open: "Open from server", "Save to server" or its runs. */
const serverDialog = ref<"open" | "save" | "runs">();
/** The newer revision of a conflict is shown next to the user's version. */
const comparing = ref(false);
watch(conflict, () => (comparing.value = false));
// The Python packages of the test case: installed by the host after it asked its user.
const packages = usePackageInstall(file);
const { phase: installPhase, failure: installFailure, output: installOutput } = packages;
// The runs of the test case. While one goes on, the test case takes no changes.
const run = useTestcaseRun(editor);
const browser = useBrowserReady(host);
const { state: runState, active: running, parameters: runParameters } = run;
const runFormOpen = ref(false);
/** The run form starts a debug run. */
const runFormDebug = ref(false);
// A run that waits at a node: it takes Continue and the steps, and shows its values.
const paused = computed(
  () =>
    runState.value?.phase === "running" &&
    runState.value.paused !== undefined &&
    runState.value.paused.reason !== "code_breakpoint",
);
const waiting = computed(() => isWaiting(runState.value));
/** The run waits on a line of code in the IDE: only Stop is offered. */
const inIde = computed(() => runState.value?.paused?.reason === "code_breakpoint");
const variables = useRunVariables(editor, runState);
// The breakpoints of the nodes: not part of the test case, and no step of undo.
const breakpoints = useBreakpoints(editor);
// Recordings put nodes into the test case. While the browser records, the user may change the test
// case too, also when the recording is in the browser of a run that waits after a node.
const recorder = useTestcaseRecorder(
  editor,
  (key, values = {}) => i18next.t(key, values),
  // The canvas measures the nodes of the graph it shows.
  (added) =>
    added.graph.kind === graph.value.kind && added.graph.id === graph.value.id
      ? (canvas.value?.sizeOf(added.node) ?? "pending")
      : undefined,
);
const {
  phase: recordPhase,
  live: recordingLive,
  notice: recordNotice,
  note: recordNote,
} = recorder;
// The inspector works on the browser of a recording, of a run that waits at a node, or of its own
// "Inspect at URL", which is a recording that puts nothing into the test case.
const inspector = useTestcaseInspector(
  (key, values = {}) => i18next.t(key, values),
  () => browserSettings(editor.value.model),
);
const { browser: inspectBrowser } = inspector;
// The pictures of the definition screenshots, for the nodes of the canvas and the panels.
const screenshots = useTestcaseScreenshots(editor);
provide(TESTCASE_SCREENSHOTS, screenshots);
const recording = computed(() => recordPhase.value !== undefined || inspectBrowser.value);
const inspectable = computed(() =>
  inspectorAvailability(hasRuntime.value, recordPhase.value, inspectBrowser.value, runState.value),
);
// The runtime ends the picking when a recording starts.
watch(recordPhase, (phase) => {
  if (phase === "starting") inspector.picking.value = false;
});
/** The changes of the assistant that the user reviews now, with the way to answer. */
const review = shallowRef<{
  readonly proposal: Proposal;
  /** The code files as they are before the changes. */
  readonly code: CodeFiles;
  readonly answer: (accepted: boolean) => void;
}>();
/**
 * The user cannot change the test case: a run goes on and no recording takes changes, or the
 * changes of the assistant wait for the review.
 */
const locked = computed(
  () => (running.value && !recordingLive.value) || review.value !== undefined,
);
/** A browser is open and its page can be looked at: a run that waits, a recording. */
const pageOpen = computed(() => waiting.value || recordingLive.value || inspectBrowser.value);
/** A browser whose page can become the picture of a vision node: the user moves in it freely. */
const pageForPicture = computed(() => recordingLive.value || inspectBrowser.value);
/**
 * A vision node can get a new picture: from the page of a recording, or from a run to the node
 * when no browser is open. Never while a run runs or waits without a recording.
 */
const canTakePicture = computed(
  () =>
    hasRuntime.value &&
    !busy.value &&
    !takingPicture.value &&
    pictureRun.value === undefined &&
    (recording.value ? !locked.value : !running.value),
);
const recordFormOpen = ref(false);
/** "Record from here" on this node, once the run form is filled in. */
const recordFrom = shallowRef<{ node: string; replaceRest: boolean }>();
const bottomTab = ref<"problems" | "run" | "variables" | "measures" | "inspector" | "conversion">(
  "problems",
);
const graphTabs: readonly { id: EventGraphId; label: string }[] = [
  { id: "main", label: t("graphs.main") },
  { id: "fail", label: t("graphs.fail") },
  { id: "exit", label: t("graphs.exit") },
];
const graph = ref<GraphRef>({ kind: "event", id: "main" });
/** The functions that have a tab, in the order the user opened them. */
const functionTabs = ref<{ id: string; label: string }[]>([]);

function openFunction(id: string): void {
  const opened = editor.value.model.function(id);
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

/** The test case as it is now: each step of the editor gives a new one. */
const model = shallowRef(editor.value.model);
/**
 * The code files that have a tab, each with the code node it belongs to; the settings of pytest
 * belong to no node (`node` null).
 */
const codeTabs = ref<{ file: string; graph: GraphRef; node: string | null; label: string }[]>([]);
/** The code file whose tab is shown in the place of the canvas. */
const codeFile = ref<string>();
/** The user asked to remove the settings of pytest, and has not answered the question yet. */
const removingSettings = ref(false);
const codeTab = computed(() => codeTabs.value.find((tab) => tab.file === codeFile.value));
const NO_LINES: ReadonlySet<number> = new Set();
/** The text of the code tab: the starter file while the node has none. */
const codeText = computed(() =>
  codeTab.value === undefined
    ? ""
    : (withStarterCode(model.value.testcase, code.value)[codeTab.value.file] ?? ""),
);
/** The node of the code tab, when the tab is the code of a node. */
const codeTabNode = computed(() => {
  const tab = codeTab.value;
  return tab === undefined || tab.node === null
    ? undefined
    : model.value.graph(tab.graph)?.node(tab.node);
});
/** The pins of the function in the code of the tab, when its node has other ones. */
const codeTabPins = computed(() => {
  const tab = codeTab.value;
  return tab === undefined || tab.node === null
    ? undefined
    : changedPins(codePins.value, tab.graph.id, codeTabNode.value);
});
const openCodeInIde = computed(() => {
  const tab = codeTab.value;
  return host.capabilities.externalIde && hasRuntime.value && tab !== undefined && tab.node !== null
    ? (line: number) => file.openInIde(tab.file, line)
    : undefined;
});
/** The code of the tab is a test file that pytest runs: its settings can be opened from there. */
const codeTabTests = computed(
  () => codeTabNode.value?.type === "code.script" && isTestFile(codeText.value),
);

function nodeNameIn(target: GraphRef, node: string): string {
  const graph = editor.value.model.graph(target);
  const found = graph?.node(node);
  return graph === undefined || found === undefined ? node : nodeName(graph, found);
}

function codeTabLabel(node: string | null, target: GraphRef): string {
  if (node === null) return t("pytest.tab", { file: PYTEST_SETTINGS });
  return t("code.tab", { node: nodeNameIn(target, node), file: `code/${node}.py` });
}

function codeChanged(text: string): void {
  if (codeTab.value !== undefined) file.changeCode(codeTab.value.file, text);
}

function codeLinesChanged(lines: ReadonlySet<number>): void {
  if (codeTab.value !== undefined) breakpoints.setLines(codeTab.value.file, lines);
}

/** Opens the code of a node of the graph on the canvas in a tab of its own. */
function openCode(node: string): void {
  const codeOf = `code/${node}.py`;
  if (!codeTabs.value.some((tab) => tab.file === codeOf)) {
    codeTabs.value.push({
      file: codeOf,
      graph: graph.value,
      node,
      label: codeTabLabel(node, graph.value),
    });
  }
  codeFile.value = codeOf;
}

function closeCode(closed: string): void {
  codeTabs.value = codeTabs.value.filter((tab) => tab.file !== closed);
  if (codeFile.value === closed) codeFile.value = undefined;
  if (closed === PYTEST_SETTINGS) removingSettings.value = false;
}

/**
 * Opens the settings of pytest in a tab of their own. A test case without them gets the first
 * settings now: a change, as a typed one.
 */
function openPytestSettings(): void {
  if (code.value[PYTEST_SETTINGS] === undefined) {
    if (locked.value) return;
    file.changeCode(PYTEST_SETTINGS, STARTER_SETTINGS);
  }
  if (!codeTabs.value.some((tab) => tab.file === PYTEST_SETTINGS)) {
    codeTabs.value.push({
      file: PYTEST_SETTINGS,
      graph: graph.value,
      node: null,
      label: codeTabLabel(null, graph.value),
    });
  }
  codeFile.value = PYTEST_SETTINGS;
}

/** Takes the settings out of the test case, once the user said yes. */
function removePytestSettings(): void {
  file.removeCode(PYTEST_SETTINGS);
  closeCode(PYTEST_SETTINGS);
}

/** The vision node whose picture has a tab: one picture at a time. */
const picture = ref<{ graph: GraphRef; node: string; label: string }>();
/** The picture is shown in the place of the canvas. */
const pictureShown = ref(false);
/** A quiet line of the picture tab for the status bar: no proposals, for example. */
const visionNotice = ref("");
/** The vision node whose picture a run to it takes: "Take picture" without an open browser. */
const pictureRun = shallowRef<{ graph: GraphRef; node: string }>();
const takingPicture = ref(false);
/** The canvas is what the tabs show: neither a code file nor the picture is in its place. */
const onCanvas = computed(() => codeTab.value === undefined && !pictureShown.value);

function pictureLabel(node: string, target: GraphRef): string {
  return t("vision.tab", { node: nodeNameIn(target, node) });
}

function showPicture(): void {
  codeFile.value = undefined;
  pictureShown.value = true;
}

/** Opens the picture of a vision node of the graph on the canvas, to draw its components. */
function openPicture(node: string): void {
  picture.value = { graph: graph.value, node, label: pictureLabel(node, graph.value) };
  showPicture();
}

function closePicture(): void {
  picture.value = undefined;
  pictureShown.value = false;
}

// Any graph that is shown takes the place of the code and of the picture, and so does a code
// file the place of the picture.
watch(graph, () => {
  codeFile.value = undefined;
  pictureShown.value = false;
});
watch(codeFile, (shown) => {
  if (shown !== undefined) pictureShown.value = false;
});

/** "Update the pins" in the code view: the pins of the function become the pins of its node. */
function takePinsOfCode(): void {
  const tab = codeTab.value;
  const node = codeTabNode.value;
  const pins = codeTabPins.value;
  if (tab === undefined || node === undefined || pins === undefined) return;
  const result = editor.value.execute(updatePins(tab.graph, node, pins));
  refusal.value = result.ok ? "" : result.message;
}
const canvas = useTemplateRef("canvas");
/** The nodes selected on the canvas, whose properties the right panel shows. */
const selection = ref<readonly string[]>([]);
const canUndo = ref(false);
const canRedo = ref(false);
/** Why the last thing the user did on the canvas was not accepted. */
const refusal = ref("");

/** The locator of the inspector becomes the `locator` input of the selected node. */
function useLocator(locator: JsonObject): void {
  const node = selection.value.length === 1 ? selection.value[0] : undefined;
  if (node === undefined) {
    refusal.value = t("inspector.select_node");
    return;
  }
  const result = locked.value
    ? { ok: false as const, message: t("run.no_changes") }
    : editor.value.execute({
        type: "set_input",
        graph: graph.value,
        node,
        input: "locator",
        source: { value: locator },
      });
  refusal.value = result.ok ? "" : result.message;
}
watch(
  editor,
  (current, before, onCleanup) => {
    const follow = (changed = current.model, adjusted = false): void => {
      model.value = changed;
      canUndo.value = current.canUndo;
      canRedo.value = current.canRedo;
      // A graph that gets its places when it opens did not answer the user: the message stays.
      if (!adjusted) refusal.value = "";
      // A function can get another name, and it can go away: with an undo, for example.
      for (const { id } of functionTabs.value) {
        if (current.model.function(id) === undefined) closeFunction(id);
      }
      functionTabs.value = functionTabs.value.map(({ id }) => ({
        id,
        label: current.model.function(id)?.name ?? id,
      }));
      // The code of a node goes away with the node, and has the title of the node.
      for (const tab of codeTabs.value) {
        if (tab.node !== null && current.model.graph(tab.graph)?.node(tab.node) === undefined) {
          closeCode(tab.file);
        }
      }
      codeTabs.value = codeTabs.value.map((tab) => ({
        ...tab,
        label: codeTabLabel(tab.node, tab.graph),
      }));
      // So does its picture.
      const drawn = picture.value;
      if (drawn !== undefined) {
        if (current.model.graph(drawn.graph)?.node(drawn.node) === undefined) closePicture();
        else picture.value = { ...drawn, label: pictureLabel(drawn.node, drawn.graph) };
      }
    };
    // Another test case starts on its main graph, without the tabs of the one before, and
    // without the run that waited for the packages of the one before.
    if (before !== undefined) {
      // The changes of the assistant were made for the test case before.
      review.value?.answer(false);
      functionTabs.value = [];
      codeTabs.value = [];
      closePicture();
      graph.value = { kind: "event", id: "main" };
      waitingRun.value = undefined;
    }
    follow();
    onCleanup(current.onChange(follow));
  },
  { immediate: true },
);

// The nodes of the canvas read their state in the run from here. The test case does not change
// during a run, and a change of what it does clears the states, so the groups are read when they
// do.
provide(
  RUN_STATUSES,
  computed(() => {
    const view = editor.value.model.graph(graph.value);
    const collapsed = (view?.groups ?? [])
      .filter((group) => view?.layout?.groups?.[group.id]?.collapsed === true)
      .map((group) => [groupNodeId(group.id), group.nodes] as const);
    return withGroups(statusesOf(runState.value, graph.value.id), new Map(collapsed));
  }),
);

// The nodes and the frames of the groups set their breakpoints here, in the graph on the canvas.
provide(CANVAS_BREAKPOINTS, {
  boxes: computed(() => breakpoints.all.value.get(graph.value.id) ?? new Set<string>()),
  toggle: (box) => breakpoints.toggle(graph.value.id, box),
});

/** The operating system of the runtime session, as `initialize` named it. */
const runtimeSystem = ref<OperatingSystem>();
/**
 * Where a run will differ from the pictures of the vision nodes. These are warnings of Studio, apart
 * from the problems of the validation: they never stop a save or a run.
 */
const captureProblems = computed(() =>
  captureWarnings(model.value, runtimeSystem.value).flatMap(({ graph: at, node, differences }) =>
    differences.map((difference): Problem => ({
      severity: "warning",
      code: `capture_${difference.kind}`,
      message: differenceText(difference, (key, values = {}) => i18next.t(key, values)),
      graph: at.id,
      node,
    })),
  ),
);
/** The sentences of the warnings of a node of a graph. */
function captureSentences(at: GraphRef, node: string): string[] {
  return captureProblems.value
    .filter((problem) => problem.graph === at.id && problem.node === node)
    .map((problem) => problem.message);
}
// The vision nodes of the canvas show a mark with their warnings.
provide(
  CAPTURE_WARNINGS,
  computed(() => {
    const marks = new Map<string, string[]>();
    for (const { graph: at, node, message } of captureProblems.value) {
      if (at === graph.value.id && node !== undefined)
        marks.set(node, [...(marks.get(node) ?? []), message]);
    }
    return marks;
  }),
);

// The canvas goes to the node where the run waits, also inside a function or a collapsed group.
watch(
  () => runState.value?.paused,
  (at) => {
    if (at === undefined || at.reason === "until") return;
    const target = graphOfProblem(at, editor.value.model);
    const view = target === undefined ? undefined : editor.value.model.graph(target);
    if (target === undefined || view === undefined) return;
    const group = view.groups.find(
      (each) => each.nodes.includes(at.node) && view.layout?.groups?.[each.id]?.collapsed === true,
    );
    void showNode(target, group === undefined ? at.node : groupNodeId(group.id));
  },
);

/**
 * The runtime runs the file it loaded or saved last, so a test case with changes, or one that
 * has no file yet, is saved before the run. A save that is cancelled or fails means no run.
 */
async function askToRun(debug: boolean): Promise<void> {
  if (modified.value || !hasFile.value) await file.save();
  if (modified.value || !hasFile.value) return;
  runFormDebug.value = debug;
  runFormOpen.value = true;
}

/** The keys of a run that waits, and the command each one sends. */
const GO_ON_KEYS: Partial<Record<ShortcutAction, GoOnCommand>> = {
  debug_continue: "resume",
  debug_step_over: "step_over",
  debug_step_into: "step_into",
  debug_step_out: "step_out",
};

/** A run as the user asked for it, with the recording that follows it ("record from here"). */
interface RunStart {
  readonly request: RunRequest;
  readonly record?: RecordRequest | undefined;
}

/** The run that was refused because the packages are not installed: it starts after the install. */
const waitingRun = shallowRef<RunStart>();

async function startRun(request: RunRequest): Promise<void> {
  runFormOpen.value = false;
  bottomTab.value = "run";
  // A run is followed in the bottom panel: a hidden one comes back.
  if (panels.value.bottom === 0) resizePanel("bottom", DEFAULT_PANEL_SIZES.bottom);
  const from = recordFrom.value;
  const shot = pictureRun.value;
  recordFrom.value = undefined;
  if (from !== undefined) {
    await launch({
      request: { ...request, until: { graph: graph.value.id, node: from.node } },
      record: recordRequest(from.node, from.replaceRest),
    });
  } else if (shot !== undefined) {
    // The run waits before the node, which has no picture yet and may have nothing to look for.
    const refused = await launch({
      request: {
        ...request,
        until: { graph: shot.graph.id, node: shot.node },
        untilBefore: true,
      },
    });
    // A run that did not start takes no picture.
    if (!running.value) pictureRun.value = undefined;
    if (refused === "testcase_invalid") {
      // A problem of the test case itself, not of a node: the Problems panel lists it.
      refusal.value = t("vision.picture_run_refused");
      bottomTab.value = "problems";
    }
  } else {
    await launch({ request });
  }
}

/**
 * Starts a run. The runtime keeps the packages that the code imported: when the list of the test
 * case changed since, the run is refused, and it starts again once in a new runtime.
 */
async function launch(start: RunStart, again = false): Promise<string | undefined> {
  if (start.record !== undefined) recorder.awaitRun(start.record);
  const refused = await run.start(name.value, start.request);
  if (start.record !== undefined && !running.value) recorder.cancel();
  waitingRun.value = refused === "packages_missing" ? start : undefined;
  if (refused !== "packages_changed" || again) return refused;
  await startRuntime();
  return runtime === undefined ? refused : await launch(start, true);
}

/** Installs the packages; a run that waited for them starts. */
async function installPackages(): Promise<void> {
  const waiting = waitingRun.value;
  if (!(await packages.install()) || waiting === undefined) return;
  waitingRun.value = undefined;
  await launch(waiting);
}

function closeRunForm(): void {
  runFormOpen.value = false;
  recordFrom.value = undefined;
  pictureRun.value = undefined;
}

/**
 * A picture for the vision node of the open tab, from what the user chose: the page of the open
 * browser, or a run of the saved test case up to the node, which ends once the picture is taken.
 */
async function takePicture(from: "page" | "run"): Promise<void> {
  const target = picture.value;
  if (target === undefined || !canTakePicture.value) return;
  if (from === "page") {
    if (pageForPicture.value) await capturePicture(target);
    return;
  }
  if (pageForPicture.value) return;
  if (modified.value || !hasFile.value) await file.save();
  if (modified.value || !hasFile.value) return;
  pictureRun.value = { graph: target.graph, node: target.node };
  runFormDebug.value = false;
  if ((editor.value.model.testcase.parameters ?? []).length > 0) runFormOpen.value = true;
  else await startRun({ arguments: {}, secrets: {}, files: {}, headed: false });
}

/** A browser at an address, for the picture of a vision node; a refusal is shown with its reason. */
async function openPicturePage(url: string): Promise<void> {
  if (!canTakePicture.value || pageForPicture.value) return;
  await inspector.open(url);
  refusal.value = inspectBrowser.value ? "" : inspector.message.value;
}

/** A picture of the page of the open browser; undefined, with the reason shown, when there is none. */
async function capturedPage(): Promise<CapturedPicture | undefined> {
  const runtime = session.value;
  if (runtime === undefined) return undefined;
  takingPicture.value = true;
  try {
    const captured = capturedOf(await runtime.request("capture.screenshot", {}));
    if (captured === undefined) refusal.value = t("vision.unreadable");
    return captured;
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    refusal.value = error.message;
    return undefined;
  } finally {
    takingPicture.value = false;
  }
}

/** The page of the open browser becomes the definition screenshot of the node, in one step. */
async function capturePicture(target: { graph: GraphRef; node: string }): Promise<void> {
  const captured = await capturedPage();
  if (captured === undefined) return;
  const result = editor.value.execute(
    ...pictureCommands(editor.value.model, target.graph, target.node, captured),
  );
  refusal.value = result.ok ? "" : result.message;
}

/**
 * "Use as the screenshot of this node" in a report: the picture of a step of the run becomes the
 * definition screenshot of the node, the report closes and the drawing opens on the picture, as
 * after a capture of the page. The answer is why the editor refused it, in the words of the user;
 * the report stays open to say it.
 */
function pictureFromReport(
  target: { graph: GraphRef; node: string },
  captured: CapturedPicture,
): string {
  const label = pictureLabel(target.node, target.graph);
  const result = editor.value.execute(
    ...pictureCommands(editor.value.model, target.graph, target.node, captured),
  );
  if (!result.ok) {
    // The message of the editor names the schema of the test case: the user gets plain words.
    console.warn(result.message);
    return t("report.panels.use.refused", { node: label });
  }
  file.closeReport();
  serverDialog.value = undefined;
  settingsOpen.value = false;
  picture.value = { ...target, label };
  showPicture();
  return "";
}

/**
 * "Add vision step" while recording: a vision node with the picture of the page goes after the
 * last recorded node, and its picture opens so the user draws at once. The recording goes on.
 */
async function addVisionStep(): Promise<void> {
  if (recordPhase.value !== "recording" || takingPicture.value) return;
  const captured = await capturedPage();
  const added = captured === undefined ? undefined : recorder.addVisionStep(captured);
  if (added === undefined) return;
  picture.value = { ...added, label: pictureLabel(added.node, added.graph) };
  showPicture();
}

/** The code of a run that reached a node with a problem, which cannot run. */
const NODE_INVALID = "node_invalid";

// The run for a picture waits before the node: the picture is taken there, then the run ends.
watch(
  () => runState.value?.paused,
  async (at) => {
    const target = pictureRun.value;
    if (
      target === undefined ||
      at?.reason !== "until" ||
      at.graph !== target.graph.id ||
      at.node !== target.node
    ) {
      return;
    }
    await capturePicture(target);
    pictureRun.value = undefined;
    await run.stop();
  },
);
watch(running, (active) => {
  if (active || pictureRun.value === undefined) return;
  // The run ended before it waited at the node: another node failed, or it was never reached.
  pictureRun.value = undefined;
  if (runState.value?.phase === "refused") return;
  const end = runState.value?.end;
  if (end?.errorCode !== NODE_INVALID || end.errorMessage === undefined) {
    refusal.value = t("vision.picture_not_reached");
    return;
  }
  const { errorMessage } = end;
  refusal.value = t("vision.picture_run_node", { reason: errorMessage });
  bottomTab.value = "problems";
  // The sentence of the runtime ends with the one of the problem, and the node failed in this run.
  const problem = problems.value.find(
    ({ graph: at, node, message }) =>
      at !== undefined &&
      node !== undefined &&
      runState.value?.nodes.get(at)?.get(node) === "failed" &&
      errorMessage.endsWith(message),
  );
  if (problem !== undefined) showProblem(problem);
});

/** Where the nodes of a recording go, with the settings of the recorder. */
function recordRequest(anchor?: string, replaceRest = false): RecordRequest {
  return {
    graph: graph.value,
    anchor,
    replaceRest,
    groupByPage: settings.value?.["recorder.group_by_page"] === true,
    screenshots: settings.value?.["recorder.screenshots"] !== false,
  };
}

/** A new recording; when it starts from the page, its nodes go after the selected node. */
async function startRecording(url: string, waitForUser: boolean): Promise<void> {
  recordFormOpen.value = false;
  const anchor = waitForUser && selection.value.length === 1 ? selection.value[0] : undefined;
  await recorder.start(recordRequest(anchor), url, waitForUser);
}

/** The tools of the assistant work on what the window has: its test case, run and recorder. */
const assistantHost = editorAssistantHost({
  model: () => editor.value.model,
  code: () => withStarterCode(editor.value.model.testcase, code.value),
  writeCode: (files) => {
    for (const [path, text] of Object.entries(files)) file.changeCode(path, text);
  },
  review: (proposal) =>
    new Promise((resolve) => {
      review.value = {
        proposal,
        code: withStarterCode(proposal.before.testcase, code.value),
        answer: (accepted) => {
          review.value = undefined;
          resolve(accepted);
        },
      };
    }),
  session: () => session.value,
  requirements: () => requirements.value,
  run: () => runState.value,
  recording: () => recordPhase.value !== undefined,
  pageOpen: () => pageOpen.value,
  askToRun: async () => {
    if (!runFormOpen.value) await askToRun(false);
    return runFormOpen.value;
  },
  record: async (target, after, url) => {
    recordFormOpen.value = false;
    await recorder.start(
      { ...recordRequest(after), graph: target },
      url ?? startAddress(editor.value.model.graph(target)),
      false,
    );
    return recordPhase.value === undefined ? recordNotice.value : undefined;
  },
});

/**
 * "Record from here": a run up to the node, then a recording in its browser. The run uses the
 * saved file, as any run does; the run form asks for the values of the parameters.
 */
async function askToRecordFrom(node: string, replaceRest: boolean): Promise<void> {
  if (modified.value || !hasFile.value) await file.save();
  if (modified.value || !hasFile.value) return;
  recordFrom.value = { node, replaceRest };
  runFormDebug.value = false;
  if ((editor.value.model.testcase.parameters ?? []).length > 0) runFormOpen.value = true;
  else await startRun({ arguments: {}, secrets: {}, files: {}, headed: true });
}

/** Shows a graph, and one of its nodes in the middle of the canvas. */
async function showNode(target: GraphRef, node: string): Promise<void> {
  settingsOpen.value = false;
  if (target.kind === "function") openFunction(target.id);
  else graph.value = target;
  // The canvas takes the new graph first.
  await nextTick();
  canvas.value?.focusNode(node);
}

// The canvas follows a recording: the node it added last is selected, in the middle.
watch(recorder.added, async (added) => {
  if (added?.graph.kind !== graph.value.kind || added.graph.id !== graph.value.id) return;
  // The canvas takes the new node first.
  await nextTick();
  canvas.value?.focusNode(added.node);
});

/** Shows the node of a problem, or of a step of a run. */
function showProblem(problem: Pick<Problem, "graph" | "node">): void {
  const target = graphOfProblem(problem, editor.value.model);
  if (target !== undefined && problem.node !== undefined) void showNode(target, problem.node);
}

/**
 * The setting that keeps the node of a failed span from taking a picture of the page, as the
 * runtime reads them: the one of the node comes before the one of the test case.
 */
function pictureOff(span: RunSpan): "testcase" | "node" | undefined {
  const model = editor.value.model;
  const graph = graphOfProblem(span, model);
  const node =
    graph === undefined || span.node === undefined
      ? undefined
      : model.graph(graph)?.node(span.node);
  if (node === undefined || model.catalog.get(node.type)?.screenshot !== true) return undefined;
  const own = node.screenshots?.on_failure;
  if (own === false) return "node";
  return own === undefined && !model.testcase.settings.screenshots.on_failure
    ? "testcase"
    : undefined;
}

/** Shows the node that a note of the conversion is about, in the graph that has it. */
function showNote(note: ConversionNote): void {
  const node = note.node;
  if (node === undefined) return;
  const found = editor.value.model.graphs.find((each) => each.node(node) !== undefined);
  if (found !== undefined) void showNode(found.ref, node);
}

// The notes of an imported script come to the front; they go away with their test case.
watch(conversion, (notes) => {
  if (notes !== undefined) {
    bottomTab.value = "conversion";
    if (panels.value.bottom === 0) resizePanel("bottom", DEFAULT_PANEL_SIZES.bottom);
  } else if (bottomTab.value === "conversion") {
    bottomTab.value = "problems";
  }
});

/** A Python file that waits for the choice: convert it into nodes, or run it as it is. */
const scriptChoice = shallowRef<TestCaseLocation & { kind: "file" }>();

/** The file that this window was opened for, which could not be opened, and why. */
const givenRefusal = shallowRef<{ name: string; code: string }>();

/** A file can be opened or imported now. */
const canImport = computed(
  () => hasRuntime.value && !busy.value && !running.value && !recording.value,
);

/** The name of a file with its ending, as the user knows it. */
function fileName(location: { path: string }): string {
  return location.path.split(/[\\/]/).pop() ?? location.path;
}

/** Imports a script, or opens a test case or a report, by the ending of the name of the file. */
async function importFile(location: TestCaseLocation | null): Promise<void> {
  if (location?.kind !== "file") return;
  const kind = fileKind(location.path);
  if (kind === "python") scriptChoice.value = location;
  else if (kind === "script") await file.importScript(location, false);
  else if (kind === "testcase") await file.open(location);
  else failure.value = t("import.unknown_file", { name: fileName(location) });
}

async function scriptChosen(choice: ScriptImport): Promise<void> {
  const script = scriptChoice.value;
  scriptChoice.value = undefined;
  if (script !== undefined && choice !== "cancel") {
    await file.importScript(script, choice === "script");
  }
}

/** "Import a script": the host lets the user choose the file. */
async function pickScript(): Promise<void> {
  try {
    await importFile(await host.testCases.pickScript());
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    failure.value = t("import.failed", { reason: error.message });
  }
}

function draggedOver(event: DragEvent): void {
  const transfer = event.dataTransfer;
  if (transfer === null || !transfer.types.includes("Files")) return;
  event.preventDefault();
  transfer.dropEffect = "copy";
}

/** A file dropped anywhere on the window is imported, or opened. */
async function droppedFile(event: DragEvent): Promise<void> {
  const dropped = event.dataTransfer?.files[0];
  if (dropped === undefined) return;
  event.preventDefault();
  if (!canImport.value) {
    refusal.value = hasRuntime.value ? t("import.not_now") : t("file.needs_runtime");
    return;
  }
  // The file is what the user wants to see now: what lies over the editor goes away.
  file.closeReport();
  settingsOpen.value = false;
  serverDialog.value = undefined;
  try {
    const location = await host.testCases.droppedFile(dropped);
    if (location === null) failure.value = t("import.not_a_file");
    else await importFile(location);
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    failure.value = t("file.open_failed", { reason: error.message });
  }
}

const finder = useTemplateRef("finder");

/** The keys of the window; the canvas has its own, and a field keeps its own undo. */
function keyPressed(event: KeyboardEvent): void {
  // A report lies over the editor: its keys are not for the test case under it.
  if (event.defaultPrevented || report.value !== undefined) return;
  const typing =
    event.target instanceof Element &&
    event.target.closest("input, textarea, select, [contenteditable]") !== null;
  const action = actionOf(shortcuts.value, event);
  const goOn = action === undefined ? undefined : GO_ON_KEYS[action];
  if (action === "assistant" && host.capabilities.assistant) {
    if (assistantOpen.value) closeAssistant();
    else openAssistant();
  } else if (action === "find") finder.value?.focus();
  // The test case does not change while it runs.
  else if (action === "undo" && !typing && !locked.value) editor.value.undo();
  else if (action === "redo" && !typing && !locked.value) editor.value.redo();
  else if (goOn !== undefined && waiting.value) void run.goOn(goOn);
  else if (action === "debug_pause" && running.value && !paused.value) void run.pause();
  // A recording in the browser of the run has its own Stop.
  else if (action === "debug_stop" && running.value && !recordingLive.value) void run.stop();
  else return;
  event.preventDefault();
}

/** Changes that an earlier session did not save, until the user restores or discards them. */
const recovered = shallowRef<FoundRecoveryCopy | null>(null);
const recoveryFailed = ref(false);

async function restoreRecovered(copy: FoundRecoveryCopy): Promise<void> {
  const outcome = await file.restore(copy);
  if (outcome === "restored") recovered.value = null;
  recoveryFailed.value = outcome === "not_valid";
}

async function discardRecovered(): Promise<void> {
  recovered.value = null;
  try {
    await host.recovery.discard();
  } catch (error) {
    // The copy stays and is offered again at the next start.
    if (!(error instanceof HostError)) throw error;
  }
}

let stopTheme = applyTheme(document.body, "system");
function showTheme(choice: JsonValue | undefined): void {
  if (choice !== "light" && choice !== "dark" && choice !== "system") return;
  stopTheme();
  stopTheme = applyTheme(document.body, choice);
}

let runtime: { session: RuntimeSession; closed: Disposable } | undefined;
let attempt = 0;
/** The session of the runtime, for the picture tab; undefined while there is none. */
const session = shallowRef<RuntimeSession>();

/**
 * Starts the runtime, or starts it again: after its setting changed, or for the packages of the
 * test case. Resolves once the new runtime has the file of the test case and the breakpoints.
 */
async function startRuntime(): Promise<void> {
  const mine = ++attempt;
  const previous = runtime;
  runtime = undefined;
  session.value = undefined;
  runtimeSystem.value = undefined;
  file.useSession(undefined);
  run.useSession(undefined);
  recorder.useSession(undefined);
  inspector.useSession(undefined);
  screenshots.useSession(undefined);
  breakpoints.useSession(undefined);
  variables.useSession(undefined);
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
    const closed = opened.session.onClosed(() => {
      status.value = t("runtime.stopped");
      session.value = undefined;
      runtimeSystem.value = undefined;
      file.useSession(undefined);
      run.useSession(undefined);
      recorder.useSession(undefined);
      inspector.useSession(undefined);
      screenshots.useSession(undefined);
      breakpoints.useSession(undefined);
      variables.useSession(undefined);
    });
    runtime = { session: opened.session, closed };
    session.value = opened.session;
    runtimeSystem.value = opened.platform;
    const loaded = file.useSession(opened.session);
    // A recording, the inspector and a run of web nodes wait until the browser is there.
    const guarded = browser.guard(
      opened.session,
      () => needsBrowser(editor.value.model),
      t("browser.not_started"),
    );
    run.useSession(guarded);
    recorder.useSession(guarded);
    inspector.useSession(guarded);
    screenshots.useSession(opened.session);
    breakpoints.useSession(opened.session);
    variables.useSession(opened.session);
    status.value = t("runtime.version", { version: opened.runtimeVersion });
    await loaded;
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
  window.addEventListener("keydown", keyPressed);
  window.addEventListener("pagehide", file.keepViews);
  window.addEventListener("resize", measureWindow);
  for (const element of [barElement.value, statusElement.value, bottomElement()]) {
    if (element !== null && element !== undefined) rowsObserver.observe(element);
  }
  try {
    settings.value = await host.settings.read();
    showTheme(settings.value["appearance.theme"]);
  } catch (error) {
    // A host without settings: the editor keeps the defaults and shows no settings.
    if (!(error instanceof HostError)) throw error;
  }
  try {
    recovered.value = await host.recovery.find();
  } catch (error) {
    // A host that keeps no copies: there is nothing to offer.
    if (!(error instanceof HostError)) throw error;
  }
  await startRuntime();
  await openGivenFile();
});

/** "Open another file" of the dialog about a given file that was not opened. */
async function openAnother(): Promise<void> {
  givenRefusal.value = undefined;
  await file.open();
}

/** The file that this window was opened for: the user opened it with Studio. */
async function openGivenFile(): Promise<void> {
  try {
    const given = await host.testCases.givenFile();
    if (given?.kind !== "file") return;
    if (!canImport.value) {
      refusal.value = t("file.needs_runtime");
      return;
    }
    const kind = fileKind(given.path);
    if (kind === "python" || kind === "script") {
      await importFile(given);
      return;
    }
    const name = fileName(given);
    if (kind === "other") {
      givenRefusal.value = { name, code: "unknown_file" };
      return;
    }
    try {
      await file.openGiven(given);
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      givenRefusal.value = { name, code: error.code };
    }
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    failure.value = t("file.open_failed", { reason: error.message });
  }
}

onBeforeUnmount(() => {
  window.removeEventListener("keydown", keyPressed);
  window.removeEventListener("pagehide", file.keepViews);
  window.removeEventListener("resize", measureWindow);
  rowsObserver.disconnect();
  file.dispose();
  run.dispose();
  variables.dispose();
  breakpoints.dispose();
  recorder.dispose();
  inspector.dispose();
  settingsListener.dispose();
  stopTheme();
  void runtime?.session.close();
});
</script>

<template>
  <div
    class="editor"
    :class="{ 'editor--report': report !== undefined || comparing }"
    :style="panelStyle"
    @dragover="draggedOver"
    @drop="droppedFile"
  >
    <header ref="bar" class="editor__bar">
      <h1 class="editor__title">{{ $t("app.title") }}</h1>
      <cv-button
        kind="ghost"
        size="sm"
        data-test="file-new"
        :disabled="busy || running || recording"
        @click="file.newTestcase()"
      >
        {{ $t("file.new") }}
      </cv-button>
      <template v-if="hasRuntime">
        <cv-button
          kind="ghost"
          size="sm"
          data-test="file-open"
          :disabled="busy || running || recording"
          @click="file.open()"
        >
          {{ $t("file.open") }}
        </cv-button>
        <cv-button
          kind="ghost"
          size="sm"
          data-test="file-import"
          :disabled="busy || running || recording"
          @click="pickScript"
        >
          {{ $t("import.script") }}
        </cv-button>
        <cv-button
          kind="ghost"
          size="sm"
          data-test="file-save"
          :disabled="busy || running || recording"
          @click="file.save()"
        >
          {{ $t("file.save") }}
        </cv-button>
        <cv-button
          kind="ghost"
          size="sm"
          data-test="file-save-as"
          :disabled="busy || running || recording"
          @click="file.saveAs()"
        >
          {{ $t("file.save_as") }}
        </cv-button>
        <cv-button
          kind="ghost"
          size="sm"
          data-test="file-open-from-server"
          :disabled="busy || running || recording"
          @click="serverDialog = 'open'"
        >
          {{ $t("file.open_from_server") }}
        </cv-button>
        <cv-button
          kind="ghost"
          size="sm"
          data-test="file-save-to-server"
          :disabled="busy || running || recording"
          @click="serverDialog = 'save'"
        >
          {{ $t("file.save_to_server") }}
        </cv-button>
        <cv-button
          v-if="recordingLive"
          kind="secondary"
          size="sm"
          data-test="record-vision"
          :disabled="recordPhase !== 'recording' || takingPicture"
          @click="addVisionStep"
        >
          {{ $t("record.vision_step") }}
        </cv-button>
        <cv-button
          v-if="recordingLive"
          kind="danger"
          size="sm"
          data-test="record-stop"
          :disabled="recordPhase === 'stopping'"
          @click="recorder.stop()"
        >
          {{ $t("record.stop") }}
        </cv-button>
        <template v-else-if="!running">
          <cv-button
            kind="primary"
            size="sm"
            data-test="run-start"
            :disabled="busy || runFormOpen || recordFormOpen || recording"
            @click="askToRun(false)"
          >
            {{ $t("run.start") }}
          </cv-button>
          <cv-button
            kind="secondary"
            size="sm"
            data-test="debug-start"
            :disabled="busy || runFormOpen || recordFormOpen || recording"
            @click="askToRun(true)"
          >
            {{ $t("debug.start") }}
          </cv-button>
          <cv-button
            kind="secondary"
            size="sm"
            data-test="record-start"
            :disabled="busy || runFormOpen || recordFormOpen || recording"
            @click="recordFormOpen = true"
          >
            {{ $t("record.start") }}
          </cv-button>
        </template>
        <template v-else>
          <template v-if="paused">
            <cv-button
              kind="primary"
              size="sm"
              data-test="debug-continue"
              :disabled="!waiting"
              :aria-keyshortcuts="shortcuts.debug_continue"
              @click="run.goOn('resume')"
            >
              {{ $t("debug.continue") }}
            </cv-button>
            <cv-button
              kind="ghost"
              size="sm"
              data-test="debug-step-over"
              :disabled="!waiting"
              :aria-keyshortcuts="shortcuts.debug_step_over"
              @click="run.goOn('step_over')"
            >
              {{ $t("debug.step_over") }}
            </cv-button>
            <cv-button
              kind="ghost"
              size="sm"
              data-test="debug-step-into"
              :disabled="!waiting"
              :aria-keyshortcuts="shortcuts.debug_step_into"
              @click="run.goOn('step_into')"
            >
              {{ $t("debug.step_into") }}
            </cv-button>
            <cv-button
              kind="ghost"
              size="sm"
              data-test="debug-step-out"
              :disabled="!waiting"
              :aria-keyshortcuts="shortcuts.debug_step_out"
              @click="run.goOn('step_out')"
            >
              {{ $t("debug.step_out") }}
            </cv-button>
          </template>
          <cv-button
            v-else-if="!inIde"
            kind="secondary"
            size="sm"
            data-test="debug-pause"
            :disabled="runState?.phase !== 'running'"
            :aria-keyshortcuts="shortcuts.debug_pause"
            @click="run.pause()"
          >
            {{ $t("debug.pause") }}
          </cv-button>
          <cv-button
            kind="danger"
            size="sm"
            data-test="run-stop"
            :disabled="runState?.phase === 'stopping'"
            :aria-keyshortcuts="shortcuts.debug_stop"
            @click="run.stop()"
          >
            {{ $t("run.stop") }}
          </cv-button>
        </template>
      </template>
      <span v-else class="editor__note" data-test="file-needs-runtime">
        {{ $t("file.needs_runtime") }}
      </span>
      <span class="editor__name" data-test="testcase-name">{{ name }}</span>
      <span v-if="server !== undefined" class="editor__note" data-test="server-status">
        {{ $t("server.on_server", { profile: server.profile }) }}
      </span>
      <cv-button
        v-if="server !== undefined && hasRuntime"
        kind="ghost"
        size="sm"
        data-test="file-server-runs"
        :disabled="busy || running || recording"
        @click="serverDialog = 'runs'"
      >
        {{ $t("server.runs.title") }}
      </cv-button>
      <span v-if="server?.editing === false" class="editor__note" data-test="server-read-only">
        {{
          server.testcase.editedBy === undefined
            ? $t("server.read_only")
            : $t("server.read_only_by", { holder: server.testcase.editedBy })
        }}
      </span>
      <NodeFinder
        ref="finder"
        :model="editor.model"
        @choose="(found) => showNode(found.graph, found.node)"
      />
      <span v-if="modified" class="editor__unsaved" data-test="unsaved">
        {{ $t("file.unsaved") }}
      </span>
      <cv-button
        kind="ghost"
        size="sm"
        data-test="undo"
        :disabled="!canUndo || locked"
        @click="editor.undo()"
      >
        {{ $t("edit.undo") }}
      </cv-button>
      <cv-button
        kind="ghost"
        size="sm"
        data-test="redo"
        :disabled="!canRedo || locked"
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
      <cv-button
        v-if="host.capabilities.assistant"
        kind="ghost"
        size="sm"
        data-test="assistant-button"
        :aria-pressed="assistantOpen"
        :aria-keyshortcuts="shortcuts.assistant"
        @click="assistantOpen ? closeAssistant() : openAssistant()"
      >
        {{ $t("assistant.button") }}
      </cv-button>
    </header>

    <LeftPanel
      v-show="!settingsOpen && leftSize > 0"
      class="editor__left"
      :inert="locked"
      :editor="editor"
      :graph="graph"
      :code="code"
      @add="canvas?.addNode($event)"
      @show="graph = $event"
      @open-function="openFunction"
    />
    <PanelBorder
      v-show="!settingsOpen"
      class="editor__left-border"
      panel="left"
      :size="leftSize"
      :label="$t('panels.left')"
      @resize="resizeLeft"
      @settle="keepPanels"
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
          :aria-selected="onCanvas && graph.kind === 'event' && graph.id === tab.id"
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
            :aria-selected="onCanvas && graph.kind === 'function' && graph.id === tab.id"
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
        <span v-for="tab in codeTabs" :key="tab.file" class="editor__closable" role="presentation">
          <button
            type="button"
            role="tab"
            class="editor__tab"
            :data-test="`code-tab-${tab.node ?? 'pytest-settings'}`"
            :aria-selected="codeFile === tab.file"
            @click="codeFile = tab.file"
          >
            {{ tab.label }}
          </button>
          <button
            type="button"
            class="editor__close"
            :data-test="`close-code-${tab.node ?? 'pytest-settings'}`"
            :aria-label="$t('graphs.close', { name: tab.label })"
            @click="closeCode(tab.file)"
          >
            ×
          </button>
        </span>
        <span v-if="picture !== undefined" class="editor__closable" role="presentation">
          <button
            type="button"
            role="tab"
            class="editor__tab"
            data-test="picture-tab"
            :aria-selected="pictureShown"
            @click="showPicture"
          >
            {{ picture.label }}
          </button>
          <button
            type="button"
            class="editor__close"
            data-test="close-picture"
            :aria-label="$t('graphs.close', { name: picture.label })"
            @click="closePicture"
          >
            ×
          </button>
        </span>
      </div>
      <VisionEditor
        v-if="picture !== undefined && pictureShown"
        :key="pictureKey(picture.graph, picture.node)"
        class="editor__canvas"
        role="tabpanel"
        :editor="editor"
        :graph="picture.graph"
        :node="picture.node"
        :read-only="locked"
        :session="session"
        :browser-open="pageOpen"
        :testable="!running || pageOpen"
        :can-take-picture="canTakePicture"
        :page-for-picture="pageForPicture"
        :page-closable="inspectBrowser"
        :address="startAddress(editor.model.graph(picture.graph))"
        :warnings="captureSentences(picture.graph, picture.node)"
        :viewport-of="file.viewportOf"
        @viewport="file.viewportChanged"
        @close="closePicture"
        @refused="refusal = $event"
        @take-picture="takePicture"
        @open-page="openPicturePage"
        @close-page="inspector.close()"
        @notice="visionNotice = $event"
      />
      <CodeView
        v-if="codeTab !== undefined"
        :key="codeTab.file"
        class="editor__canvas"
        role="tabpanel"
        :file="codeTab.file"
        :python="codeTab.node !== null"
        :text="codeText"
        :read-only="locked"
        :lines="breakpoints.lines.value.get(codeTab.file) ?? NO_LINES"
        :shortcuts="shortcuts"
        :pins="codeTabPins"
        :open-in-ide="openCodeInIde"
        :has-file="hasFile"
        @change="codeChanged"
        @lines="codeLinesChanged"
        @update-pins="takePinsOfCode"
      >
        <cv-button
          v-if="codeTabTests"
          kind="ghost"
          size="sm"
          data-test="code-pytest-settings"
          :disabled="locked && code[PYTEST_SETTINGS] === undefined"
          @click="openPytestSettings"
        >
          {{ $t("pytest.settings") }}
        </cv-button>
        <template v-if="codeTab.node === null">
          <cv-button
            v-if="!removingSettings"
            kind="danger--ghost"
            size="sm"
            data-test="pytest-remove"
            :disabled="locked"
            @click="removingSettings = true"
          >
            {{ $t("pytest.remove") }}
          </cv-button>
          <template v-else>
            <span role="alert" data-test="pytest-remove-question">
              {{ $t("pytest.remove_question", { file: PYTEST_SETTINGS }) }}
            </span>
            <cv-button
              kind="danger"
              size="sm"
              data-test="pytest-remove-confirm"
              :disabled="locked"
              @click="removePytestSettings"
            >
              {{ $t("pytest.remove_confirm") }}
            </cv-button>
            <cv-button
              kind="ghost"
              size="sm"
              data-test="pytest-keep"
              @click="removingSettings = false"
            >
              {{ $t("pytest.keep") }}
            </cv-button>
          </template>
        </template>
        <template #note>{{ $t("pytest.owned_by_run") }}</template>
      </CodeView>
      <GraphCanvas
        v-show="onCanvas"
        ref="canvas"
        class="editor__canvas"
        role="tabpanel"
        :editor="editor"
        :graph="graph"
        :rendering="rendering"
        :running="locked"
        :clipboard="host.clipboard"
        :shortcuts="shortcuts"
        :recordable="hasRuntime && !running && !recording && !busy"
        :viewport-of="file.viewportOf"
        @refused="refusal = review === undefined ? $event : $t('assistant.review.locked')"
        @open-function="openFunction"
        @selected="selection = $event"
        @viewport="file.viewportChanged"
        @record-from="askToRecordFrom"
      />
      <PanelBorder
        class="editor__right-border"
        panel="right"
        :size="rightSize"
        :label="$t('panels.right')"
        @resize="resizeRight"
        @settle="keepPanels"
      />
      <PropertiesPanel
        v-show="rightSize > 0"
        class="editor__properties"
        :locked="review !== undefined ? 'review' : locked ? 'run' : undefined"
        :editor="editor"
        :graph="graph"
        :nodes="selection"
        :code-pins="codePins"
        @edit-code="openCode"
        @edit-picture="openPicture"
      >
        <template #code>
          <PackagesField
            :text="requirements"
            :problems="problems"
            :phase="installPhase"
            :failure="installFailure"
            :output="installOutput"
            :disabled="!hasRuntime || busy || running || recording"
            @change="file.changeRequirements"
            @install="installPackages"
            @cancel="packages.cancel"
          />
        </template>
      </PropertiesPanel>
    </main>
    <!-- Over the left panel and the canvas; the panel of the assistant stays beside them. -->
    <ProposalReview
      v-if="review !== undefined"
      class="editor__review"
      :proposal="review.proposal"
      :code="review.code"
      :rendering="rendering"
      :clipboard="host.clipboard"
      @answer="review.answer"
    />
    <template v-if="assistantMade">
      <PanelBorder
        v-show="assistantOpen"
        class="editor__assistant-border"
        panel="assistant"
        :size="panels.assistant"
        :label="$t('panels.assistant')"
        @resize="resizePanel('assistant', $event)"
        @settle="keepPanels"
      />
      <AssistantPanel
        v-show="assistantOpen"
        class="editor__assistant"
        :open="assistantOpen"
        :editor="editor"
        :access="host.assistant"
        :host="assistantHost"
        :reviewing="review !== undefined"
        :has-settings="settings !== null"
        :graph="graph"
        :selection="selection"
        :setups="settings?.['assistant.list']"
        @close="closeAssistant"
        @settings="openAssistantSettings"
      />
    </template>

    <PanelBorder
      v-show="!settingsOpen"
      class="editor__bottom-border"
      panel="bottom"
      :size="bottomSize"
      :label="$t('panels.bottom')"
      @resize="resizeBottom"
      @settle="keepPanels"
    />
    <BottomPanel
      v-show="!settingsOpen"
      ref="bottomPanel"
      v-model="bottomTab"
      class="editor__bottom"
      :conversion="conversion !== undefined"
      @click="bottomClicked"
    >
      <template #conversion>
        <ConversionPanel
          v-if="conversion !== undefined"
          :notes="conversion"
          :model="model"
          @choose="showNote"
        />
      </template>
      <template #problems>
        <ProblemsPanel
          :model="model"
          :problems="problems"
          :warnings="captureProblems"
          :has-runtime="hasRuntime"
          :failure="validationFailure"
          @choose="showProblem"
        />
      </template>
      <template #run>
        <RunPanel
          :model="model"
          :run="runState"
          :replayable="hasRuntime && !running && !recording && !busy"
          :picture-off="pictureOff"
          @choose="showProblem"
          @replay="file.openReport"
          @pytest-settings="openPytestSettings"
        >
          <PackagesInstall
            v-if="waitingRun !== undefined && runState?.phase === 'refused'"
            :phase="installPhase"
            :failure="installFailure"
            :output="installOutput"
            :disabled="!hasRuntime || busy || recording"
            @install="installPackages"
            @cancel="packages.cancel"
          />
        </RunPanel>
      </template>
      <template #variables>
        <VariablesPanel
          :values="variables"
          :paused="runState?.phase === 'running' ? runState.paused : undefined"
          :parameters="runParameters"
          :model="editor.model"
        />
      </template>
      <template #measures>
        <MeasuresPanel :run="runState" @choose="showProblem" />
      </template>
      <template #inspector>
        <InspectorPanel
          :inspector="inspector"
          :availability="inspectable"
          :url="startAddress(editor.model.graph(graph))"
          :clipboard="host.clipboard"
          @use="useLocator"
        />
      </template>
    </BottomPanel>

    <RunForm
      v-if="runFormOpen"
      :parameters="editor.model.testcase.parameters ?? []"
      :recording="recordFrom !== undefined"
      :debug="runFormDebug"
      :pick-file="() => host.runtime.pickRunFile()"
      :vault="host.secrets"
      :testcase-id="testcaseId"
      @run="startRun"
      @cancel="closeRunForm"
    />

    <BrowserDialog
      v-if="browser.shown.value !== undefined"
      :state="browser.shown.value"
      @cancel="browser.cancel"
      @retry="browser.retry"
      @close="browser.close"
    />
    <UpdateNotice v-if="host.updates !== undefined" :updates="host.updates" />
    <GivenFileRefusal
      v-if="givenRefusal !== undefined"
      v-bind="givenRefusal"
      @close="givenRefusal = undefined"
      @open="openAnother"
    />
    <ScriptChoice
      v-if="scriptChoice !== undefined"
      :name="fileName(scriptChoice)"
      @choose="scriptChosen"
    />

    <RecordForm
      v-if="recordFormOpen"
      :url="startAddress(editor.model.graph(graph))"
      @record="startRecording"
      @cancel="recordFormOpen = false"
    />

    <ServerOpenDialog
      v-if="serverDialog === 'open'"
      :open="file.openFromServer"
      @close="serverDialog = undefined"
    />
    <ServerSaveDialog
      v-if="serverDialog === 'save'"
      :file="file"
      @close="serverDialog = undefined"
    />
    <ServerRunsDialog
      v-if="serverDialog === 'runs' && server !== undefined"
      :file="file"
      @close="serverDialog = undefined"
    />
    <ServerConflictNotice
      v-if="conflict !== undefined && !comparing"
      :conflict="conflict"
      :name="name"
      @choose="file.resolveConflict"
      @compare="comparing = true"
    />
    <!-- Over the whole editor, as a report; the choices of the conflict come back when it closes. -->
    <ServerCompare
      v-if="conflict !== undefined && comparing"
      class="editor__report"
      :conflict="conflict"
      :yours="editor.model"
      :theirs="file.newerRevision"
      :rendering="rendering"
      :clipboard="host.clipboard"
      @close="comparing = false"
    />

    <RecoveryNotice
      v-if="recovered !== null"
      :name="recovered.name"
      :saved-at="recovered.savedAt"
      :failed="recoveryFailed"
      @restore="restoreRecovered(recovered)"
      @discard="discardRecovered"
    />

    <!-- Over the whole editor, which keeps its test case and comes back when the report closes. -->
    <ReportView
      v-if="report !== undefined"
      :key="report.content.run.started_at"
      class="editor__report"
      :report="report"
      :rendering="rendering"
      :clipboard="host.clipboard"
      :session="session"
      :open="{ model, id: testcaseId, name }"
      @close="file.closeReport()"
      :give-picture="pictureFromReport"
    />

    <footer ref="status" class="editor__status">
      <span class="editor__runtime" role="status" data-test="runtime-status">{{ status }}</span>
      <span v-if="failure !== ''" role="alert" data-test="file-failure">{{ failure }}</span>
      <span v-if="serverNotice !== ''" role="alert" data-test="server-notice">
        {{ serverNotice }}
      </span>
      <!-- Not while the recording starts: the browser may still be downloading. -->
      <span v-if="recordPhase === 'recording'" data-test="record-status">{{
        $t("record.recording")
      }}</span>
      <span v-if="recordNotice !== ''" role="alert" data-test="record-notice">
        {{ recordNotice }}
      </span>
      <span v-if="recordNote !== ''" role="status" data-test="record-note">{{ recordNote }}</span>
      <span
        v-if="!settingsOpen && !rightFits && panels.right > 0"
        role="status"
        data-test="side-panels-hidden"
        >{{ $t("panels.sides_or_assistant") }}</span
      >
      <span
        v-else-if="!settingsOpen && !leftFits && panels.left > 0"
        role="status"
        data-test="left-panel-hidden"
        >{{
          assistantOpen ? $t("panels.left_or_assistant") : $t("panels.left_or_properties")
        }}</span
      >
      <span
        v-else-if="!settingsOpen && leftSize === 0 && panels.left > 0"
        role="status"
        data-test="left-panel-hidden"
        >{{ $t("panels.left_beside_assistant") }}</span
      >
      <span
        v-if="!settingsOpen && bottomSize === 0 && panels.bottom > 0"
        role="status"
        data-test="bottom-panel-hidden"
        >{{ $t("panels.bottom_low") }}</span
      >
      <span v-if="visionNotice !== ''" data-test="vision-notice">{{ visionNotice }}</span>
      <span v-if="refusal !== ''" role="alert" data-test="refusal">{{ refusal }}</span>
    </footer>
  </div>
</template>

<style scoped>
/* The bar; the left panel, its border and the graphs; the border of the bottom panel; the bottom
   panel; the status bar. The panel of the assistant and its border are at the right of the graphs
   and of the bottom panel. Every part has its place, so a hidden one moves no other. In a window
   too narrow for their sizes the panels are drawn narrower, never below their smallest sizes
   (`MIN_PANEL_SIZES`): the left panel is hidden before that (`leftPanelFits`), and beside the
   assistant the Properties panel too (`rightPanelFits`). The graphs keep their height in the same
   way: the bottom panel is hidden before the canvas gets too low (`bottomPanelFits`). */
.editor {
  --canvas-room: 15rem;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto auto auto;
  grid-template-columns:
    minmax(min(11rem, var(--left-panel)), var(--left-panel)) auto
    minmax(calc(var(--canvas-room) + 5px + min(15rem, var(--right-panel))), 1fr)
    auto minmax(min(18rem, var(--assistant-panel)), var(--assistant-panel));
  height: 100vh;
}

.editor__bar,
.editor__status {
  grid-column: 1 / -1;
}

.editor__bottom-border,
.editor__bottom {
  grid-column: 1 / 4;
}

.editor__report {
  position: fixed;
  z-index: 30;
  inset: 0;
}

/* Under a report the editor is neither seen nor reached by the keyboard. */
.editor--report > :not(.editor__report) {
  visibility: hidden;
}

.editor__bar {
  grid-row: 1;
}

.editor__left,
.editor__left-border,
.editor__page,
.editor__graphs,
.editor__review {
  grid-row: 2;
}

.editor__assistant-border,
.editor__assistant {
  grid-row: 2 / 5;
}

.editor__left {
  grid-column: 1;
}

.editor__left-border {
  grid-column: 2;
}

.editor__page,
.editor__graphs {
  grid-column: 3;
}

/* The review lies over the left panel and the canvas, which keeps its place and zoom under it:
   neither takes a change while the review waits. */
.editor__review {
  grid-column: 1 / 4;
  z-index: 10;
  min-height: 0;
}

.editor__assistant-border {
  grid-column: 4;
}

.editor__assistant {
  grid-column: 5;
}

.editor__bottom-border {
  grid-row: 3;
}

.editor__bottom {
  grid-row: 4;
}

.editor__status {
  grid-row: 5;
}

.editor__bar {
  display: flex;
  /* A narrow window shows the bar on two lines rather than cut it off. */
  flex-wrap: wrap;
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

.editor__note,
.editor__unsaved {
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.editor__name {
  margin-left: var(--cds-spacing-05);
  font-weight: 600;
}

/* Relative: the hidden inputs of the Carbon toggles are placed in the page, not in the
   document, which would then scroll the whole window, top bar and all. */
.editor__page {
  position: relative;
  overflow: auto;
  padding: var(--cds-spacing-07);
}

.editor__graphs {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(var(--canvas-room), 1fr) auto minmax(0, var(--right-panel));
}

/* The right panel and its border go from the tabs down to the bottom panel. */
.editor__right-border {
  grid-row: 1 / 3;
  grid-column: 2;
}

.editor__properties {
  grid-row: 1 / 3;
  grid-column: 3;
}

.editor__tabs {
  display: flex;
  /* As the bar: a tab goes to the next line rather than under the right panel. */
  flex-wrap: wrap;
  grid-row: 1;
  grid-column: 1;
  border-bottom: 1px solid var(--cds-ui-03);
}

.editor__canvas {
  grid-row: 2;
  grid-column: 1;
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

/* Not wider than the window, also when the panels are: a long sentence wraps on more lines and
   stays whole. */
.editor__status {
  display: flex;
  box-sizing: border-box;
  max-width: 100vw;
  justify-content: space-between;
  gap: var(--cds-spacing-05);
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  border-top: 1px solid var(--cds-ui-03);
  font-size: 0.75rem;
}

/* A long message beside it does not squeeze a short state of the runtime into three lines; a long
   state still wraps. */
.editor__runtime {
  min-width: min(11rem, 100%);
}

.editor__status [role="alert"] {
  color: var(--cds-text-error);
}
</style>
