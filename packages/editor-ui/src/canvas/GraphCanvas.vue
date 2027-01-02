<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import "@xyflow/vue/dist/base.css";
import "./canvas.css";
import {
  calledFunction,
  canBeAdded,
  copyNodes,
  isCollapsed,
  isHidden,
  pasteCommands,
  type Command,
  type GraphRef,
  type GraphView,
  type NodeDescriptor,
  type PinAddress,
  type TestcaseEditor,
} from "@alyvix/graph-model";
import {
  Background,
  MiniMap,
  Panel,
  SelectionMode,
  VueFlow,
  type Connection,
  type ConnectEndEvent,
  type EdgeMouseEvent,
  type IsValidConnection,
  type NodeDragEvent,
  type NodeMouseEvent,
  type OnBeforeDelete,
  type OnConnectStartParams,
  type Viewport,
  type VueFlowInstance,
  type VueFlowProps,
  type XYPosition,
} from "@xyflow/vue";
import { useTranslation } from "i18next-vue";
import {
  computed,
  inject,
  markRaw,
  nextTick,
  onBeforeUnmount,
  provide,
  ref,
  shallowRef,
  watch,
} from "vue";
import { LOCATOR_DRAG_TYPE, parsedLocator } from "../app/inspector.js";
import { actionOf, DEFAULT_SHORTCUTS, type Shortcuts } from "../app/shortcuts.js";
import type { ClipboardAccess } from "../host/index.js";
import { droppedNode, OUTLINE_DRAG_TYPE } from "../outline/outline.js";
import { NODE_DRAG_TYPE } from "../palette/palette.js";
import {
  actionsOf,
  addConnectedCommands,
  boxesInside,
  canConnect,
  canvasEdges,
  canvasNodes,
  connectCommands,
  dragStart,
  dropCommands,
  frameContents,
  GROUP_TYPE,
  groupNodeId,
  groupOf,
  handleId,
  homeOf,
  moveCommand,
  NODE_TYPE,
  nodesBehind,
  removeCommands,
  rerouteCommands,
  turnCommand,
  type CanvasAction,
  type CanvasBox,
  type CanvasPin,
  type NewNode,
  type TestcaseCanvasEdge,
} from "./adapter.js";
import { arranged, type Arrangement, type Box } from "./arrange.js";
import {
  boxAround,
  centred,
  framesOf,
  roomFor,
  shifts,
  shiftsThrough,
  wayOut,
  type Held,
  type Rect,
} from "./group-box.js";
import {
  groupings,
  leaving,
  planOfKey,
  type Grouping,
  type GroupingPlan,
  type LeavePlan,
} from "./grouping.js";
import GroupFrames from "./GroupFrames.vue";
import type { MenuItem } from "./menu.js";
import NodeMenu from "./NodeMenu.vue";
import NodeSearchMenu from "./NodeSearchMenu.vue";
import { withAnimation, type NodeRunStatus } from "./run-status.js";
import TestcaseNode from "./TestcaseNode.vue";
import { tidied } from "./tidy.js";
import {
  CANVAS_VIEW,
  CAPTURE_WARNINGS,
  DEFAULT_RENDERING,
  RUN_STATUSES,
  type CanvasRendering,
} from "./view.js";

// One graph of a test case on the canvas. The canvas draws what the model has, and everything the
// user does here goes to the editor as commands: the canvas never changes a test case by itself.

const props = withDefaults(
  defineProps<{
    editor: TestcaseEditor;
    /** The graph to show: an event graph or a function. */
    graph: GraphRef;
    rendering?: CanvasRendering;
    /**
     * A run is going on: the graph shows it and takes no changes of the user. Nodes without a place
     * still get one: that changes only where they are drawn.
     */
    running?: boolean;
    /**
     * With `running`: the run is over and the graph is a copy that nobody saves, so how it is
     * drawn may still change (a group opens and closes).
     */
    replay?: boolean;
    /** Where copied nodes go, and where pasted ones come from: also other windows. */
    clipboard: ClipboardAccess;
    shortcuts?: Shortcuts;
    /** The menu of a node offers "record from here". */
    recordable?: boolean;
    /** The graph opens showing all of it, not where the file says it was looked at. */
    whole?: boolean;
    /** Where the user left a graph; the file says it for a graph this gives nothing for. */
    viewportOf?: (graph: GraphRef) => Viewport | undefined;
  }>(),
  {
    rendering: () => DEFAULT_RENDERING,
    running: false,
    replay: false,
    shortcuts: () => DEFAULT_SHORTCUTS,
    recordable: false,
    whole: false,
    viewportOf: () => undefined,
  },
);

const emit = defineEmits<{
  /** A command of the user was refused; the message can be shown as it is. */
  refused: [message: string];
  /** The user wants to see the graph of a function. */
  openFunction: [id: string];
  /** The ids of the selected nodes, after every change of the selection. */
  selected: [nodes: string[]];
  /** The place or zoom of the canvas changed, by the user or by the program. */
  viewport: [graph: GraphRef, viewport: Viewport];
  /** The user wants to record after a node; `replaceRest`: the nodes after it are left unplugged. */
  recordFrom: [node: string, replaceRest: boolean];
}>();

const { t } = useTranslation();
const statuses = inject(RUN_STATUSES, ref<ReadonlyMap<string, NodeRunStatus>>(new Map()));

// The name of the library is not drawn in a corner of the canvas: its license (MIT) does not ask
// for it, and the README names the library with the other parts Studio is built on.
const LIBRARY_OPTIONS = { hideAttribution: true };

// A collapsed group is drawn like a node: a title and pins.
const nodeTypes = { [NODE_TYPE]: markRaw(TestcaseNode), [GROUP_TYPE]: markRaw(TestcaseNode) };

// Shallow: the library gets plain objects, and a node that did not change is not drawn again.
const view = shallowRef<GraphView>();
const nodes = shallowRef<CanvasBox[]>([]);
const edges = shallowRef<TestcaseCanvasEdge[]>([]);

const zoom = ref(1);
/** Only a large graph has a far view. */
const far = computed(
  () =>
    props.rendering.farView &&
    zoom.value < props.rendering.farViewZoom &&
    nodes.value.length > props.rendering.farViewNodes,
);
/** Below this zoom a pin, 12 pixels wide in the graph, is smaller than one pixel of the screen. */
const SMALLEST_PIN_ZOOM = 1 / 12;
/**
 * Nodes of a new drawing are waiting for the places the canvas gives them: until then they lie on
 * each other, so the graph is not shown. All of them are in the page, so that the library measures
 * them all and tells when it did.
 */
const placing = ref(false);
const onlyVisible = computed(
  () =>
    !placing.value &&
    (far.value ? !props.rendering.farViewKeepsAllNodes : props.rendering.onlyVisibleNodes),
);
/**
 * The far view has no data edges: they are hidden, not taken out of the list, because the
 * library keeps this list in step with its own.
 */
function forView(all: TestcaseCanvasEdge[]): TestcaseCanvasEdge[] {
  return all.map((edge) =>
    edge.data?.kind === "data" && (edge.hidden ?? false) !== far.value
      ? { ...edge, hidden: far.value }
      : edge,
  );
}

watch(far, () => (edges.value = forView(edges.value)));

/**
 * The library reads where the pins of a node are when the size of the node changes, and the far
 * view does not change it. So the library is asked to read them once the data pins are back in the
 * page, all in one call: each pin would else ask for its own node.
 */
watch(
  far,
  (isFar) => {
    if (!isFar) flow.value?.updateNodeInternals(nodesInPage());
  },
  { flush: "post" },
);

/**
 * In the far view every node is in the page (unless the user set otherwise). Creating them all at
 * once stops the page for seconds with a large graph, so the nodes that are not in the page yet
 * start hidden and come in a few per frame.
 */
const everyNode = computed(() => far.value && props.rendering.farViewKeepsAllNodes);
const NODES_PER_FRAME = 50;
const root = ref<HTMLElement>();
let revealing = 0;

/** The ids of the nodes that are in the page now. */
function nodesInPage(): string[] {
  const drawn = root.value?.querySelectorAll<HTMLElement>(".vue-flow__node") ?? [];
  return Array.from(drawn, (element) => element.dataset.id ?? "");
}

/** Shows the hidden nodes, at most `most` of them. Tells if some are still hidden. */
function unhide(most: number): boolean {
  const shown: string[] = [];
  let more = false;
  nodes.value = nodes.value.map((node) => {
    if (node.hidden !== true) return node;
    if (shown.length === most) {
      more = true;
      return node;
    }
    shown.push(node.id);
    return { ...node, hidden: false };
  });
  // The library does not measure a node that began hidden, and it draws no node without a size.
  // So it is asked to, once the nodes are in the page.
  const library = flow.value;
  void nextTick(() => {
    const unmeasured = shown.filter(
      (id) => library?.getInternalNode(id)?.measured.width === undefined,
    );
    library?.updateNodeInternals(unmeasured);
  });
  return more;
}

function reveal(): void {
  // Before the library is ready it cannot measure.
  const more = flow.value === undefined || unhide(NODES_PER_FRAME);
  revealing = more ? requestAnimationFrame(reveal) : 0;
}

/** Hides the nodes that are not in the page and starts bringing them in. */
function stage(inPage: ReadonlySet<string>): void {
  cancelAnimationFrame(revealing);
  nodes.value = nodes.value.map((node) => (inPage.has(node.id) ? node : { ...node, hidden: true }));
  revealing = requestAnimationFrame(reveal);
}

watch(everyNode, (every) => {
  if (every) {
    // Nodes that wait for their places are all in the page already, and a hidden one is not measured.
    if (!placing.value) stage(new Set(nodesInPage()));
    return;
  }
  // Only the nodes on screen are in the page again: the library leaves the others out by itself.
  cancelAnimationFrame(revealing);
  unhide(Infinity);
});

/**
 * Nodes that show something else since the library read where their pins are. It reads them by
 * itself only for a node that is in the page and gets another size, and the edges end where it read.
 */
const stale = new Set<string>();
let measuring = 0;

/** These nodes show something else: their edges get their new ends before the page is drawn. */
function contentChanged(ids: readonly string[]): void {
  if (ids.length === 0) return;
  for (const id of ids) stale.add(id);
  void nextTick(measureStale);
}

/**
 * Has the library measure the stale nodes again, a few per frame: first the ones in the page and at
 * the ends of the edges on screen. A node that is not in the page loses its measure: the library
 * then puts it in the page, measures it before the page is drawn, and takes it out again.
 */
function measureStale(): void {
  cancelAnimationFrame(measuring);
  const library = flow.value;
  if (library === undefined) return;
  const inPage = new Set(nodesInPage());
  const ends = library.getEdges.value.flatMap(({ source, target }) => [source, target]);
  const next = [...new Set([...inPage, ...ends, ...stale])]
    .filter((id) => stale.has(id))
    .slice(0, NODES_PER_FRAME);
  for (const id of next) stale.delete(id);
  library.updateNodeInternals(next.filter((id) => inPage.has(id)));
  const away = new Set(next.filter((id) => !inPage.has(id)));
  if (away.size > 0) {
    nodes.value = nodes.value.map((node) => {
      if (!away.has(node.id)) return node;
      // With the old size the library would ask for the node once more for each of its pins.
      const known = library.getInternalNode(node.id);
      if (known !== undefined) known.measured = {};
      const unmeasured = { ...node };
      delete unmeasured.measured;
      return unmeasured;
    });
  }
  if (stale.size > 0) measuring = requestAnimationFrame(measureStale);
}

// The line of the warnings is over the pins of its node, and comes and goes without the graph.
const warnings = inject(CAPTURE_WARNINGS, undefined);
watch(
  () => warnings?.value,
  (now, before) =>
    contentChanged(nodes.value.flatMap(({ id }) => (now?.has(id) === before?.has(id) ? [] : [id]))),
);

onBeforeUnmount(() => {
  cancelAnimationFrame(revealing);
  cancelAnimationFrame(measuring);
  if (gliding !== undefined) cancelAnimationFrame(gliding.frame);
});

/**
 * Where the canvas starts on a graph: the place and zoom the layout remembers, or else the whole
 * graph, not larger than life. Each graph gets a canvas of its own (`drawing` is its key), so
 * these are read once.
 */
const drawing = ref(0);
const start = shallowRef<
  Pick<
    VueFlowProps<CanvasBox, TestcaseCanvasEdge>,
    "defaultViewport" | "fitView" | "fitViewOptions"
  >
>({});
/**
 * The library of the graph on screen, once it is ready; a new graph starts without one. It turns
 * points of the window into points of the graph.
 */
const flow = shallowRef<VueFlowInstance<CanvasBox, TestcaseCanvasEdge>>();
/** A node to show as soon as the library of a new graph is ready. */
let focusLater: string | undefined;
/** The node this drawing was last asked to show. */
let focused: string | undefined;
/** The user left this graph somewhere, and the drawing began there. */
let seen = false;
/**
 * New nodes wait for their places and have no size yet: a canvas behind another tab, such as a
 * picture, measures nothing. They get their places when it is shown.
 */
let waitingForSizes = false;

/**
 * What waits for the box of a group that was just drawn in another way, closed or open: the
 * canvas knows the size of the new box only when the library has measured it.
 */
let awaited:
  { readonly group: string; readonly resolve: (box: Rect | undefined) => void } | undefined;

/**
 * Boxes that are drawn on their way to their places, after a group closed or opened (`fold`):
 * where each one ends, and until when they move. Only the drawing moves: the test case has the
 * last places already.
 */
let gliding:
  | { frame: number; readonly ends: ReadonlyMap<string, XYPosition>; readonly until: number }
  | undefined;

/**
 * While a group closes or opens (`fold`): the boxes that were on the canvas before. One that
 * comes now is drawn unseen until the movement starts, so no frame shows it at a place that it
 * only has until the canvas has measured it.
 */
let present: ReadonlySet<string> | undefined;

/** The canvas itself changes the test case now (`run`), and it draws that change in its own way. */
let ours = false;

/** The nodes of a graph that its layout gives no place. */
function unplacedIn(graph: GraphView): Set<string> {
  const places = graph.layout?.nodes ?? {};
  return new Set(graph.nodes.filter(({ id }) => places[id] === undefined).map(({ id }) => id));
}

/** Draws the graph as the model has it now. `keep`: what the canvas knows about it stays. */
function show(keep: boolean): void {
  const graph = props.editor.model.graph(props.graph);
  view.value = graph;
  if (!keep) {
    const left = props.viewportOf(props.graph);
    const remembered = left ?? (props.whole ? undefined : graph?.layout?.viewport);
    seen = left !== undefined;
    start.value =
      remembered === undefined
        ? { fitView: true, fitViewOptions: { maxZoom: 1 } }
        : { defaultViewport: remembered };
    drawing.value++;
    flow.value = undefined;
    focused = undefined;
    // The zoom of the drawing before says nothing about this one: the far view of this drawing
    // follows its own zoom.
    zoom.value = remembered?.zoom ?? 1;
    placing.value = graph !== undefined && unplacedIn(graph).size > 0;
    waitingForSizes = false;
    awaited = undefined;
    stale.clear();
    if (gliding !== undefined) cancelAnimationFrame(gliding.frame);
    gliding = undefined;
    present = undefined;
  }
  const shown = new Map((keep ? nodes.value : []).map((node) => [node.id, node.data]));
  const known = present;
  const drawn = graph === undefined ? [] : canvasNodes(graph, keep ? nodes.value : []);
  nodes.value =
    known === undefined
      ? drawn
      : drawn.map((node) =>
          known.has(node.id) || node.class !== undefined ? node : { ...node, class: ARRIVING },
        );
  contentChanged(
    nodes.value.flatMap(({ id, data }) => (shown.has(id) && shown.get(id) !== data ? [id] : [])),
  );
  edges.value =
    graph === undefined
      ? []
      : withAnimation(forView(canvasEdges(graph, keep ? edges.value : [])), statuses.value);
  // Another graph, opened in the far view: none of its nodes is in the page yet. Nodes without
  // a place are not held back: they are laid out once the library has measured them all, and it
  // tells that only once.
  if (!keep && everyNode.value && graph !== undefined && unplacedIn(graph).size === 0) {
    stage(new Set());
  }
  // A new drawing starts with nothing selected.
  if (!keep) emit("selected", []);
}

// One source for each value: the graph that is on screen is not drawn again when the window
// names it once more, for example to show one of its nodes.
watch(
  [() => props.editor, () => props.graph.kind, () => props.graph.id] as const,
  ([editor], _before, onCleanup) => {
    show(false);
    onCleanup(editor.onChange(changed));
  },
  { immediate: true },
);

/**
 * The groups that the test case has closed while they are drawn open, or the other way. A group
 * in a collapsed group is not drawn before or not drawn after: the group around it tells.
 */
function foldedElsewhere(): { group: string; collapsed: boolean }[] {
  const drawn = view.value;
  const next = props.editor.model.graph(props.graph);
  if (drawn === undefined || next === undefined) return [];
  return drawn.groups.flatMap(({ id }) => {
    const collapsed = isCollapsed(next, id);
    const seen = next.group(id) !== undefined && !isHidden(drawn, id) && !isHidden(next, id);
    return seen && collapsed !== isCollapsed(drawn, id) ? [{ group: id, collapsed }] : [];
  });
}

/**
 * The test case changed. A change that the canvas did not make and that closed or opened a group
 * (an undo, a redo) is drawn as a movement (`follow`). Any other is drawn at once; when it comes
 * while boxes are on their way, it is not the one that moved them, so they are put down.
 */
function changed(): void {
  const folds = ours || present !== undefined || flow.value === undefined ? [] : foldedElsewhere();
  if (folds.length > 0) void follow(folds);
  else if (gliding === undefined) show(true);
  else land();
}

// The nodes read their state in a run themselves; only the edges into them go through the library.
watch(statuses, (states) => (edges.value = withAnimation(edges.value, states)));

/**
 * Runs commands as one step; the ids of what they created. `layoutOnly`: the step changes only
 * how the graph is drawn, which a replay allows. `byItself`: the canvas gives nodes their first
 * places without the user, so it is no step to undo, no change to save, and no change that a run
 * has to refuse.
 */
function run(
  commands: readonly Command[],
  layoutOnly = false,
  byItself = false,
): readonly string[] {
  if (commands.length === 0) return [];
  let message: string;
  ours = true;
  try {
    // The user does not change the test case while it runs.
    const result = byItself
      ? props.editor.adjust(...commands)
      : props.running && !(layoutOnly && props.replay)
        ? {
            ok: false as const,
            message: props.replay ? t("report.no_changes") : t("run.no_changes"),
          }
        : props.editor.execute(...commands);
    if (result.ok) return result.created;
    message = result.message;
  } finally {
    ours = false;
  }
  // The canvas shows the test case as it is again: a dragged node goes back to its place.
  show(true);
  emit("refused", message);
  return [];
}

/** The end of the edge the user is dragging, while a drag is going on. */
const dragged = shallowRef<OnConnectStartParams>();

function accepts(node: string, pin: CanvasPin): boolean | undefined {
  const graph = view.value;
  const from = dragged.value;
  if (graph === undefined || from === undefined) return undefined;
  if (from.nodeId === null || from.handleId === null) return undefined;
  const handle = handleId(pin.side, pin.id);
  // The pin the edge starts at stays lit.
  if (from.nodeId === node && from.handleId === handle) return true;
  const link: Connection =
    from.handleType === "source"
      ? { source: from.nodeId, sourceHandle: from.handleId, target: node, targetHandle: handle }
      : { source: node, sourceHandle: handle, target: from.nodeId, targetHandle: from.handleId };
  return canConnect(graph, link);
}

provide(CANVAS_VIEW, {
  far,
  accepts,
  setInput: (node, input, source) =>
    run([{ type: "set_input", graph: props.graph, node, input, source }]),
  setConfig: (node, config) =>
    run([{ type: "update_node", graph: props.graph, node, changes: { config } }]),
  refuse: (message) => emit("refused", message),
  resize: (node, { x, y, width, height }) =>
    run([{ type: "resize_node", graph: props.graph, node, position: { x, y }, width, height }]),
});

const isValidConnection: IsValidConnection = ({ source, sourceHandle, target, targetHandle }) =>
  view.value !== undefined &&
  canConnect(view.value, {
    source,
    sourceHandle: sourceHandle ?? null,
    target,
    targetHandle: targetHandle ?? null,
  });

function connected(connection: Connection): void {
  if (view.value !== undefined) run(connectCommands(view.value, connection));
}

function dropped({ nodes: moved }: NodeDragEvent<CanvasBox>): void {
  const graph = view.value;
  if (graph === undefined) return;
  // A closed group that the user moves has other neighbours: it keeps nothing of the old ones.
  const forgotten = moved.flatMap(({ id }): Command[] => {
    const place = graph.layout?.groups?.[groupOf(id) ?? ""];
    return place?.held === undefined && place?.held_around === undefined
      ? []
      : [{ type: "collapse_group", graph: graph.ref, group: groupOf(id) ?? "", collapsed: true }];
  });
  run([moveCommand(graph, moved), ...forgotten]);
}

// The model decides what goes away, so the library removes nothing by itself.
const beforeDelete: OnBeforeDelete<CanvasBox, TestcaseCanvasEdge> = ({
  nodes: removed,
  edges: cut,
}) => {
  if (view.value !== undefined) {
    run(
      removeCommands(
        view.value,
        removed.map((node) => node.id),
        cut,
      ),
    );
  }
  return Promise.resolve(false);
};

interface Point {
  /** In pixels from the top left corner of the canvas. */
  readonly x: number;
  readonly y: number;
  /** The same point in the graph. */
  readonly at: XYPosition;
}

/** A point of the window as a point of the canvas and of the graph. */
function pointAt(clientX: number, clientY: number): Point | undefined {
  const box = root.value?.getBoundingClientRect();
  if (box === undefined || flow.value === undefined) return undefined;
  return {
    x: clientX - box.left,
    y: clientY - box.top,
    at: flow.value.screenToFlowPosition({ x: clientX, y: clientY }),
  };
}

function pointOf(event: MouseEvent | TouchEvent): { x: number; y: number } | undefined {
  const point = "changedTouches" in event ? event.changedTouches[0] : event;
  return point === undefined ? undefined : { x: point.clientX, y: point.clientY };
}

/** The middle of the canvas, in the window. */
function middle(): { x: number; y: number } | undefined {
  const box = root.value?.getBoundingClientRect();
  return box === undefined
    ? undefined
    : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/**
 * The menu that is open on the canvas: the search menu that adds a node (with the end of the
 * edge the user dropped, and the node types that can take it), or the context menu of a node,
 * of a group or of an edge (`target`: its id on the canvas).
 */
type Menu =
  | (Point & {
      readonly kind: "search";
      readonly end?: PinAddress;
      readonly fits?: ReadonlySet<string>;
    })
  | (Point & {
      readonly kind: "node" | "edge";
      readonly target: string;
      readonly items: readonly ActionItem[];
    });

const menu = shallowRef<Menu>();

function openSearch(clientX: number, clientY: number, end?: PinAddress): void {
  const point = pointAt(clientX, clientY);
  if (point === undefined) return;
  if (end === undefined) {
    menu.value = { ...point, kind: "search" };
    return;
  }
  const model = props.editor.model;
  // shortcut: every node type is tried on a copy of the graph, about 0.3 s with 2 000 nodes;
  // compare the pins of the descriptors alone if users notice the wait.
  const fits = model.catalog.descriptors
    .filter(({ id }) => addConnectedCommands(model, props.graph, id, point.at, end) !== undefined)
    .map(({ id }) => id);
  menu.value = { ...point, kind: "search", end, fits: new Set(fits) };
}

function keep(descriptor: NodeDescriptor): boolean {
  if (!canBeAdded(descriptor.id, props.graph)) return false;
  const open = menu.value;
  return open?.kind !== "search" || open.fits === undefined || open.fits.has(descriptor.id);
}

/** Closes the menu. When the focus went away with it, the canvas takes it back. */
function closeMenu(): void {
  menu.value = undefined;
  void nextTick(() => {
    if (document.activeElement === null || document.activeElement === document.body) {
      root.value?.focus();
    }
  });
}

function chosen(type: string): void {
  const open = menu.value;
  if (open?.kind !== "search") return;
  closeMenu();
  const model = props.editor.model;
  run(
    open.end === undefined
      ? dropCommands(model, props.graph, type, open.at)
      : (addConnectedCommands(model, props.graph, type, open.at, open.end) ?? []),
  );
}

function paneMenu(event: MouseEvent): void {
  event.preventDefault();
  openSearch(event.clientX, event.clientY);
}

type MenuAction =
  CanvasAction | Arrangement | "tidy_up" | "record_from_here" | "record_replacing_rest" | "delete";

type ActionItem = MenuItem & { readonly id: MenuAction };

/** The mouse does the same as these entries of the menu of a group. */
const WITH_INSIDE = "Alt+Double-click";

const actionItems = computed((): Record<MenuAction, Omit<MenuItem, "id">> => ({
  turn: { label: t("canvas.turn"), key: props.shortcuts.turn },
  // The entries that group get the name of their group and their key when the menu opens
  // (`groupingItem`).
  group: { label: t("canvas.group") },
  join_group: { label: t("canvas.join_group") },
  merge_groups: { label: t("canvas.merge_groups") },
  subgroup: { label: t("canvas.subgroup") },
  nest_group: { label: t("canvas.nest_group") },
  wrap_groups: { label: t("canvas.wrap_groups") },
  leave_group: { label: t("canvas.leave_group"), key: props.shortcuts.leave_group },
  ungroup: { label: t("canvas.ungroup") },
  collapse: { label: t("canvas.collapse_group"), hint: "Double-click" },
  collapse_all: { label: t("canvas.collapse_all"), hint: WITH_INSIDE },
  expand: { label: t("canvas.expand_group"), hint: "Double-click" },
  expand_all: { label: t("canvas.expand_all"), hint: WITH_INSIDE },
  create_function: { label: t("canvas.create_function") },
  open_function: { label: t("canvas.open_function") },
  expand_function: { label: t("canvas.expand_function") },
  align_left: { label: t("canvas.align_left"), key: props.shortcuts.align_left },
  align_right: { label: t("canvas.align_right"), key: props.shortcuts.align_right },
  align_top: { label: t("canvas.align_top"), key: props.shortcuts.align_top },
  align_bottom: { label: t("canvas.align_bottom"), key: props.shortcuts.align_bottom },
  align_centers: { label: t("canvas.align_centers"), key: props.shortcuts.align_centers },
  align_middles: { label: t("canvas.align_middles"), key: props.shortcuts.align_middles },
  distribute_horizontally: {
    label: t("canvas.distribute_horizontally"),
    key: props.shortcuts.distribute_horizontally,
  },
  distribute_vertically: {
    label: t("canvas.distribute_vertically"),
    key: props.shortcuts.distribute_vertically,
  },
  tidy_up: { label: t("canvas.tidy_up"), key: props.shortcuts.tidy_up },
  record_from_here: { label: t("canvas.record_from_here") },
  record_replacing_rest: { label: t("canvas.record_replacing_rest") },
  delete: { label: t("canvas.delete"), key: "Delete" },
}));

const ALIGNMENTS: readonly Arrangement[] = [
  "align_left",
  "align_right",
  "align_top",
  "align_bottom",
  "align_centers",
  "align_middles",
];

/**
 * The boxes of the canvas inside an open group, also the ones in the groups inside it; none for
 * a collapsed group, which is one box.
 */
function boxesOf(group: string): CanvasBox[] {
  const graph = view.value;
  if (graph === undefined) return [];
  const members = boxesInside(graph, group);
  return nodes.value.filter((node) => members.has(node.id));
}

/** The name of a group in an entry of a menu: a long one is cut. */
const MENU_NAME = 28;

function menuName(group: { readonly name: string } | undefined): string {
  const name = group?.name ?? "";
  return name.length > MENU_NAME ? `${name.slice(0, MENU_NAME)}…` : name;
}

/** What the entry of each way to group says, with the name of the group it is about. */
const groupingLabels: Record<Grouping, (name: string) => string> = {
  group: () => t("canvas.group"),
  join_group: (name) => t("canvas.join_group", { name }),
  merge_groups: () => t("canvas.merge_groups"),
  subgroup: (name) => t("canvas.subgroup", { name }),
  nest_group: (name) => t("canvas.nest_group", { name }),
  wrap_groups: () => t("canvas.wrap_groups"),
};

/**
 * The entry of the menu for one way to group, among the ways the menu offers. It shows a key
 * only when that key does this one: two entries never show the same key.
 */
function groupingItem(plan: GroupingPlan, plans: readonly GroupingPlan[]): ActionItem {
  const key =
    planOfKey(plans, false) === plan
      ? props.shortcuts.group
      : planOfKey(plans, true) === plan
        ? props.shortcuts.group_inside
        : undefined;
  return {
    id: plan.action,
    label: groupingLabels[plan.action](menuName(plan.named)),
    ...(key === undefined ? {} : { key }),
  };
}

/**
 * What a menu opened on a node acts on: the node, with the other selected nodes when it is one of
 * them. The clicked node comes first: turned together, the others take the direction it gets.
 * From its name, an open group stands for its nodes.
 */
function affected(target: string): CanvasBox[] {
  const clicked = nodes.value.filter((node) => node.id === target);
  const pointed = clicked.length > 0 ? clicked : boxesOf(groupOf(target) ?? "");
  if (pointed.length === 0) return [];
  const others = nodes.value.filter((node) => node.selected === true && !pointed.includes(node));
  return pointed.every((node) => node.selected === true) ? [...pointed, ...others] : pointed;
}

/** The nodes of the test case behind nodes of the canvas. */
function behind(graph: GraphView, boxes: readonly CanvasBox[]): string[] {
  return nodesBehind(
    graph,
    boxes.map((box) => box.id),
  );
}

/** Opens the context menu of a node of the canvas, or of a group from its name. */
function openActions(target: string, event: MouseEvent | TouchEvent): void {
  const graph = view.value;
  const at = pointOf(event);
  const point = at === undefined ? undefined : pointAt(at.x, at.y);
  if (graph === undefined || point === undefined) return;
  const boxes = affected(target);
  // Several boxes can be lined up and laid out; three or more can be spread.
  const arrangements: MenuAction[] =
    boxes.length < 2
      ? []
      : boxes.length < 3
        ? [...ALIGNMENTS, "tidy_up"]
        : [...ALIGNMENTS, "distribute_horizontally", "distribute_vertically", "tidy_up"];
  const recording: MenuAction[] =
    props.recordable && graph.node(target) !== undefined
      ? ["record_from_here", "record_replacing_rest"]
      : [];
  const removal: MenuAction[] = boxes.length > 0 ? ["delete"] : [];
  const members = behind(graph, boxes);
  const ways = groupings(graph, members);
  const plans = new Map(ways.map((plan) => [plan.action as string, plan]));
  const left = leaving(graph, members)?.from;
  const items = [
    ...actionsOf(graph, target, members),
    ...recording,
    ...arrangements,
    ...removal,
  ].map((id): ActionItem => {
    const plan = plans.get(id);
    if (plan !== undefined) return groupingItem(plan, ways);
    const item = { id, ...actionItems.value[id] };
    return id === "leave_group"
      ? { ...item, label: t("canvas.leave_group", { name: menuName(left) }) }
      : item;
  });
  if (items.length > 0) menu.value = { ...point, kind: "node", target, items };
}

/** The menu of an open group, from its name: the user sees its nodes selected. */
function groupMenu(group: string, event: MouseEvent): void {
  if (!boxesOf(group).every((node) => node.selected === true)) selectGroup(group, false);
  openActions(groupNodeId(group), event);
}

function nodeMenu({ event, node }: NodeMouseEvent<CanvasBox>): void {
  event.preventDefault();
  openActions(node.id, event);
}

/**
 * After a selection with a rectangle the library lays a box over the selected nodes, and the box
 * takes the mouse: a right click on it opens the menu of the selection, as a right click on one
 * of its nodes does. The node under the mouse is the one the menu is opened on.
 */
function selectionMenu({ event, nodes: boxes }: { event: MouseEvent; nodes: CanvasBox[] }): void {
  event.preventDefault();
  const under = document
    .elementsFromPoint(event.clientX, event.clientY)
    .map((element) => element.closest(".vue-flow__node"))
    .find((element) => element !== null)
    ?.getAttribute("data-id");
  const target = boxes.find(({ id }) => id === under) ?? boxes[0];
  if (target !== undefined) openActions(target.id, event);
}

/** The edges that are selected, with one more that the user points at. */
function selectedEdges(pointed?: string): TestcaseCanvasEdge[] {
  return edges.value.filter((edge) => edge.selected === true || edge.id === pointed);
}

/** A right click on an edge selects it, so the user sees which one the menu is about. */
function edgeMenu({ event, edge }: EdgeMouseEvent<TestcaseCanvasEdge>): void {
  event.preventDefault();
  const at = pointOf(event);
  const point = at === undefined ? undefined : pointAt(at.x, at.y);
  if (point === undefined) return;
  if (edge.selected !== true) flow.value?.addSelectedEdges([edge]);
  const items = [{ id: "delete" as const, ...actionItems.value.delete }];
  menu.value = { ...point, kind: "edge", target: edge.id, items };
}

function openFunction(graph: GraphView, node: string): void {
  const called = graph.node(node);
  const id = called === undefined ? undefined : calledFunction(called);
  if (id !== undefined) emit("openFunction", id);
}

/** Does what the user chose in the context menu. */
function act(chosen: string): void {
  const open = menu.value;
  const graph = view.value;
  if (open === undefined || open.kind === "search" || graph === undefined) return;
  const action = open.items.find((item) => item.id === chosen)?.id;
  closeMenu();
  if (action === undefined) return;
  const boxes = affected(open.target);
  const group = groupOf(open.target) ?? "";
  switch (action) {
    case "align_left":
    case "align_right":
    case "align_top":
    case "align_bottom":
    case "align_centers":
    case "align_middles":
    case "distribute_horizontally":
    case "distribute_vertically":
      arrange(boxes, action);
      return;
    case "tidy_up":
      void layOut(boxes);
      return;
    case "turn": {
      const command = turnCommand(graph, boxes);
      if (command !== undefined) run([command]);
      return;
    }
    case "group":
    case "join_group":
    case "merge_groups":
    case "subgroup":
    case "nest_group":
    case "wrap_groups":
      void grouped(groupings(graph, behind(graph, boxes)).find((plan) => plan.action === action));
      return;
    case "leave_group":
      leave(leaving(graph, behind(graph, boxes)));
      return;
    case "ungroup":
      run([{ type: "remove_group", graph: graph.ref, group }]);
      return;
    case "collapse":
    case "collapse_all":
      collapse(group, true, action === "collapse_all");
      return;
    case "expand":
    case "expand_all":
      collapse(group, false, action === "expand_all");
      return;
    case "create_function":
      run([
        {
          type: "function_from_nodes",
          graph: graph.ref,
          nodes: behind(graph, boxes),
          function: { name: t("canvas.new_function") },
        },
      ]);
      return;
    case "open_function":
      openFunction(graph, open.target);
      return;
    case "expand_function":
      run([{ type: "expand_function", graph: graph.ref, node: open.target }]);
      return;
    case "record_from_here":
    case "record_replacing_rest":
      emit("recordFrom", open.target, action === "record_replacing_rest");
      return;
    case "delete":
      run(
        open.kind === "edge"
          ? removeCommands(graph, [], selectedEdges(open.target))
          : removeCommands(
              graph,
              boxes.map(({ id }) => id),
              [],
            ),
      );
  }
}

/**
 * The box of a group as it is drawn now: the node of a collapsed group, the frame of an open one.
 * Undefined until the library has measured what is drawn.
 */
function boxOfGroup(group: string): Rect | undefined {
  const collapsed = nodes.value.filter((node) => node.id === groupNodeId(group));
  const boxes = measured(collapsed.length > 0 ? collapsed : boxesOf(group));
  if (boxes.some(({ width, height }) => width === 0 || height === 0)) return undefined;
  return collapsed.length > 0 ? boxes[0] : frames().get(group);
}

/** The frame of each group that is drawn open, from the boxes as the library measured them. */
function frames(): Map<string, Rect> {
  const graph = view.value;
  if (graph === undefined) return new Map();
  const boxes = new Map(measured(nodes.value).map((box) => [box.id, box]));
  return framesOf(frameContents(graph, (id) => boxes.get(id)));
}

/** Whether the test case has a group collapsed, as the canvas has it now. */
function folded(group: string): boolean {
  return view.value !== undefined && isCollapsed(view.value, group);
}

/**
 * The box of a group that was just drawn in another way, once the library has measured it.
 * Undefined when the canvas waits for another box in the meantime.
 */
function measuredBox(group: string): Promise<Rect | undefined> {
  awaited?.resolve(undefined);
  return new Promise((resolve) => {
    awaited = { group, resolve };
  });
}

/** `measuredBox`, or undefined when the canvas does not measure the group in time. */
function measuredInTime(group: string): Promise<Rect | undefined> {
  return Promise.race([
    measuredBox(group),
    new Promise<undefined>((resolve) => setTimeout(resolve, MEASURE_WAIT_MS)),
  ]);
}

/** Gives the box that is waited for, when the library has measured it. */
function settle(): void {
  const box = awaited === undefined ? undefined : boxOfGroup(awaited.group);
  if (awaited === undefined || box === undefined) return;
  const { resolve } = awaited;
  awaited = undefined;
  resolve(box);
}

/**
 * The boxes around a group, for `shiftsThrough`, from the inside out: the other boxes that lie
 * where the group lies, then the other boxes that lie where the group around it lies, and so on
 * up to the graph. An open group among them is one box, its frame: `unitOf` names the box that
 * each box inside such a group moves with.
 */
function around(group: string): { levels: Box[][]; unitOf: Map<string, string> } {
  const graph = view.value;
  const unitOf = new Map<string, string>();
  if (graph === undefined) return { levels: [], unitOf };
  const open = frames();
  const drawn = measured(nodes.value);
  const chain = [group, ...graph.groupsAround(group).map(({ id }) => id)];
  const levels = chain.map((subject, index) => {
    const home = chain[index + 1];
    const boxes = drawn.filter(
      ({ id }) => id !== groupNodeId(subject) && homeOf(graph, id) === home,
    );
    for (const other of graph.groups) {
      const frame = open.get(other.id);
      if (other.id === subject || other.parent !== home || frame === undefined) continue;
      boxes.push({ id: groupNodeId(other.id), ...frame });
      for (const id of boxesInside(graph, other.id)) unitOf.set(id, groupNodeId(other.id));
    }
    return boxes;
  });
  return { levels, unitOf };
}

/** How far a box is drawn from where it has to be, in whole pixels. */
function offset(drawn: Rect, wanted: Rect): XYPosition {
  return { x: Math.round(wanted.x - drawn.x), y: Math.round(wanted.y - drawn.y) };
}

/**
 * Closes or opens a group around its middle: the node of the closed group lies in the middle of
 * the frame of the open one. The boxes around it come closer or make room (`shifts`), so that it
 * leaves no hole and lies on none of them. The canvas does this by itself: one undo takes it
 * back with the step that closed or opened the group. `byItself`: the change is a part of the
 * step before it. Tells whether the group changed.
 */
async function toggle(group: string, collapsed: boolean, byItself = false): Promise<boolean> {
  // The places are read from the drawing: boxes on their way are put down first.
  land();
  if (folded(group) === collapsed) return false;
  const before = boxOfGroup(group);
  const place = view.value?.layout?.groups?.[group];
  run([{ type: "collapse_group", graph: props.graph, group, collapsed }], true, byItself);
  if (folded(group) !== collapsed) return false;
  const drawn = before === undefined ? undefined : await measuredBox(group);
  const graph = view.value;
  if (graph === undefined || before === undefined || drawn === undefined) return true;
  const after = centred(before, drawn);
  const { levels, unitOf } = around(group);
  const room = shiftsThrough(before, after, levels, heldOf(place));
  const own = offset(drawn, after);
  const mine = new Set([groupNodeId(group), ...boxesInside(graph, group)]);
  const moved = nodes.value.flatMap(({ id, position }) => {
    const by = mine.has(id) ? own : room.by.get(unitOf.get(id) ?? id);
    return by === undefined
      ? []
      : [{ id, position: { x: position.x + by.x, y: position.y + by.y } }];
  });
  const commands: Command[] = [moveCommand(graph, moved)];
  // How far its neighbours stayed behind, the closed group keeps for the time it opens.
  const [held = {}, ...heldAround] = room.held;
  if (collapsed && room.held.some((each) => Object.keys(each).length > 0)) {
    const kept = { type: "collapse_group", graph: graph.ref, group, collapsed } as const;
    commands.push({ ...kept, held, heldAround });
  }
  run(commands, true, true);
  return true;
}

/** What a collapsed group kept (`held`), for the group itself and then for each group around it. */
function heldOf(
  place: { readonly held?: Held; readonly held_around?: readonly Held[] } | undefined,
): Held[] {
  return [place?.held ?? {}, ...(place?.held_around ?? [])];
}

/**
 * The user closes or opens a group. `deep`: with every group inside it. The groups close from
 * the innermost one outwards and open from the outermost one inwards, so each of them is drawn
 * when its turn comes. A group inside a closed group is not drawn: to close it, that one opens
 * first.
 */
function collapse(group: string, collapsed: boolean, deep = false): void {
  const inside = deep ? (view.value?.groupsInside(group) ?? []).map(({ id }) => id) : [];
  const open = [group, ...inside].map((each) => ({ group: each, collapsed: false }));
  const close = open.map((each) => ({ ...each, collapsed: true })).reverse();
  const changes = collapsed ? [...open.slice(1), ...close] : open;
  void fold(changes, FOLD_MS, false).then(() => showClosed([{ group, collapsed }]));
}

/**
 * The boxes around a group that closes come closer to its middle, which can be outside the
 * canvas: then the canvas goes there with them, so that the user still sees the group. Called
 * when the movement has begun.
 */
async function showClosed(
  changes: readonly { group: string; collapsed: boolean }[],
): Promise<void> {
  // The library takes the new places first.
  await nextTick();
  for (const { group, collapsed } of changes) if (collapsed) revealNode(groupNodeId(group));
}

/** The class of a box that was not on the canvas before a movement: it fades in. */
const APPEARING = "canvas-box--appearing";
/** The class of such a box before the movement starts: it is there to be measured, unseen. */
const ARRIVING = "canvas-box--arriving";
/**
 * shortcut: every moving box is drawn again at each frame, so over this many they go to their
 * places at once. Move them as one layer when a group with more neighbours must glide.
 */
const MAX_GLIDING = 300;
/** How long a movement waits for the canvas to measure a group that it drew, in milliseconds. */
const MEASURE_WAIT_MS = 2000;
/** How long the boxes move when the user closes or opens a group, in milliseconds. */
const FOLD_MS = 300;

/** Draws every box plainly where the test case has it: none fades in or waits to be seen. */
function putDown(): void {
  nodes.value = nodes.value.map((node) => {
    if (node.class !== APPEARING && node.class !== ARRIVING) return node;
    const plain = { ...node };
    delete plain.class;
    return plain;
  });
  show(true);
}

/** Ends a movement at once: every box is drawn where the test case has it. */
function land(): void {
  if (gliding === undefined) return;
  cancelAnimationFrame(gliding.frame);
  gliding = undefined;
  putDown();
}

/**
 * Draws the boxes that have another place than in `from` on their way there, for `ms`
 * milliseconds: they start and stop gently. The boxes named in `fresh` fade in meanwhile.
 */
function glide(
  from: ReadonlyMap<string, XYPosition>,
  fresh: ReadonlySet<string>,
  ms: number,
): void {
  const ends = new Map<string, XYPosition>();
  for (const { id, position } of nodes.value) {
    const start = from.get(id);
    if (start !== undefined && (start.x !== position.x || start.y !== position.y)) {
      ends.set(id, position);
    }
  }
  if (ms <= 0 || ends.size > MAX_GLIDING || (ends.size === 0 && fresh.size === 0)) {
    // No movement: the boxes that waited for it are seen at once.
    if (fresh.size > 0) putDown();
    return;
  }
  root.value?.style.setProperty("--canvas-glide", `${ms}ms`);
  const began = performance.now();
  const draw = (now: number): void => {
    const part = (now - began) / ms;
    if (part >= 1) {
      land();
      return;
    }
    const eased = part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2;
    nodes.value = nodes.value.map((node) => {
      const [start, end] = [from.get(node.id), ends.get(node.id)];
      const appears = fresh.has(node.id) && node.class !== APPEARING;
      if (start === undefined || end === undefined) {
        return appears ? { ...node, class: APPEARING } : node;
      }
      const position = {
        x: start.x + (end.x - start.x) * eased,
        y: start.y + (end.y - start.y) * eased,
      };
      return { ...node, position, ...(fresh.has(node.id) ? { class: APPEARING } : {}) };
    });
    gliding = { frame: requestAnimationFrame(draw), ends, until: began + ms };
  };
  // The first picture is drawn now: no frame shows the boxes at their last places before.
  draw(began);
}

/**
 * Closes or opens groups as one movement of `ms` milliseconds. The boxes around them glide to
 * their new places, the nodes of a group that opens come out of the middle of its closed box,
 * and a box that was not there fades in. `byItself`: the canvas does it without the user (a
 * replay), so it is no step to undo.
 */
async function fold(
  changes: readonly { group: string; collapsed: boolean }[],
  ms: number,
  byItself: boolean,
): Promise<void> {
  land();
  const from = new Map(nodes.value.map(({ id, position }) => [id, position]));
  const known = new Set(from.keys());
  present = known;
  // The first change of the user is a step to undo, and the others are a part of it.
  let joined = byItself;
  for (const { group, collapsed } of changes) {
    if (view.value?.group(group) === undefined || folded(group) === collapsed) continue;
    // A canvas that was just drawn has not measured its boxes yet; one that never does (it is
    // behind another tab) leaves the group as it is in a replay. The user's own change is done
    // at once, with or without a measure.
    const drawn = boxOfGroup(group) ?? (byItself ? await measuredInTime(group) : undefined);
    if (byItself && drawn === undefined) continue;
    const done = await toggle(group, collapsed, joined);
    joined ||= done;
    if (!done || drawn === undefined || collapsed) continue;
    fromMiddle(from, group, { ...drawn, ...from.get(groupNodeId(group)) });
  }
  present = undefined;
  glide(from, new Set(nodes.value.flatMap(({ id }) => (known.has(id) ? [] : [id]))), ms);
}

/** For `glide`: the nodes of a group that opens start in the middle of `box`, its closed box. */
function fromMiddle(from: Map<string, XYPosition>, group: string, box: Rect): void {
  for (const node of measured(boxesOf(group))) {
    from.set(node.id, {
      x: box.x + (box.width - node.width) / 2,
      y: box.y + (box.height - node.height) / 2,
    });
  }
}

/**
 * Draws a change that closed or opened groups and that the canvas did not make (an undo, a redo)
 * as the movement of its own change (`fold`). The test case has the new places already: the
 * canvas only draws the way there.
 */
async function follow(changes: readonly { group: string; collapsed: boolean }[]): Promise<void> {
  // Boxes on their way start again from where they are drawn now.
  if (gliding !== undefined) cancelAnimationFrame(gliding.frame);
  gliding = undefined;
  const from = new Map(nodes.value.map(({ id, position }) => [id, position]));
  const closed = changes.flatMap(({ group, collapsed }) => {
    const box = collapsed ? undefined : boxOfGroup(group);
    return box === undefined ? [] : [{ group, box }];
  });
  const known = new Set(from.keys());
  present = known;
  show(true);
  // Until the canvas has measured the boxes that came, the others stay where they were drawn.
  nodes.value = nodes.value.map((node) => {
    const position = from.get(node.id);
    return position === undefined || position === node.position ? node : { ...node, position };
  });
  for (const { group } of changes) {
    if (boxOfGroup(group) === undefined) await measuredInTime(group);
  }
  // Another movement, or another graph, came in the meantime: that one draws the canvas.
  if (present !== known) return;
  for (const { group, box } of closed) fromMiddle(from, group, box);
  present = undefined;
  show(true);
  glide(from, new Set(nodes.value.flatMap(({ id }) => (known.has(id) ? [] : [id]))), FOLD_MS);
  await showClosed(changes);
}

/**
 * For a replay: closes the groups `left`, from the innermost one outwards, and opens the groups
 * `entered`, from the outermost one inwards, as one movement of `ms` milliseconds (`fold`), as a
 * part of the replay.
 */
function unfold(left: readonly string[], entered: readonly string[], ms: number): Promise<void> {
  return fold(
    [
      ...left.map((group) => ({ group, collapsed: true })),
      ...entered.map((group) => ({ group, collapsed: false })),
    ],
    ms,
    true,
  );
}

/**
 * Groups nodes of the test case in one of the ways `groupings` gives, as one step. The nodes of
 * a closed group have the places that they take when it is open, so a closed group among them is
 * not handled as it is drawn: one that stops being a group opens first, and one that takes nodes
 * in does so with `takeIn`.
 */
async function grouped(plan: GroupingPlan | undefined): Promise<void> {
  if (plan === undefined) return;
  const commands = plan.commands(t("canvas.new_group"));
  const closed = plan.dissolved.filter(folded);
  const into = plan.into !== undefined && folded(plan.into.group) ? plan.into : undefined;
  // While a test case runs it does not change: the refusal says so, and no group opens for it.
  if (props.running) {
    run(commands);
    return;
  }
  let byItself = false;
  for (const other of closed) {
    // One after the other: each group that opens moves the boxes around it.
    if (!(await toggle(other, false, byItself))) return;
    byItself = true;
  }
  if (into !== undefined) {
    await takeIn(into, commands, byItself);
    return;
  }
  const known = new Set(view.value?.groups.map(({ id }) => id));
  run(commands, false, byItself);
  makeRoom(view.value?.groups.find(({ id }) => !known.has(id))?.id ?? plan.into?.group);
}

/**
 * Makes room for the frame of an open group that was just made or that grew: the boxes under
 * its border move away, with the ones behind them, and the groups around it grow with it. So
 * the frame lies on no neighbour, as after the group was closed and opened. A part of the step
 * that made the group.
 */
function makeRoom(group: string | undefined): void {
  const graph = view.value;
  const frame = group === undefined ? undefined : frames().get(group);
  if (graph === undefined || group === undefined || frame === undefined) return;
  const { levels, unitOf } = around(group);
  const from = places();
  shift(roomFor(frame, levels), unitOf);
  glide(from, new Set(), FOLD_MS);
}

/** Where each box of the canvas is now. */
function places(): Map<string, XYPosition> {
  return new Map(nodes.value.map(({ id, position }) => [id, position]));
}

/**
 * Moves boxes as a part of the step before: each one as far as `by` says for it, or for the
 * open group that it moves with (`unitOf`).
 */
function shift(
  by: ReadonlyMap<string, XYPosition>,
  unitOf: ReadonlyMap<string, string> = new Map(),
): void {
  const graph = view.value;
  const moved = nodes.value.flatMap(({ id, position }) => {
    const step = by.get(unitOf.get(id) ?? id);
    return step === undefined
      ? []
      : [{ id, position: { x: position.x + step.x, y: position.y + step.y } }];
  });
  if (graph !== undefined && moved.length > 0) run([moveCommand(graph, moved)], false, true);
}

/**
 * Takes nodes and whole groups out of the group that they lie in, as one step. They move out of
 * its frame as one block, to the nearest free place next to it, so the user sees that they left.
 * The groups around are larger then, and their neighbours make room as when a group opens.
 */
function leave(plan: LeavePlan | undefined): void {
  if (plan === undefined) return;
  const home = plan.from.parent;
  const outer = home === undefined ? undefined : frames().get(home);
  // A closed group that leaves forgets what it held back at the place where it was closed.
  const closed = plan.groups.filter(folded);
  run([
    ...plan.commands,
    ...closed.map((group): Command => ({
      type: "collapse_group",
      graph: props.graph,
      group,
      collapsed: true,
    })),
  ]);
  const graph = view.value;
  if (graph === undefined) return;
  const [node] = plan.nodes;
  const stayed =
    node === undefined
      ? plan.groups.some((group) => graph.group(group)?.parent === plan.from.id)
      : graph.groupOfNode(node)?.id === plan.from.id;
  // Refused, as while the test case runs: everything is where it was.
  if (stayed) return;
  const open = frames();
  const frame = open.get(plan.from.id);
  const inside = new Set([
    ...plan.nodes,
    ...plan.groups.flatMap((group) => [groupNodeId(group), ...boxesInside(graph, group)]),
  ]);
  const moving = nodes.value.filter(({ id }) => inside.has(id));
  const block = boxAround([
    ...measured(moving),
    ...plan.groups.flatMap((group) => open.get(group) ?? []),
  ]);
  if (frame === undefined || block === undefined) return;
  // What lies where the block lies now: the boxes and the open groups of the group around.
  const level = [
    ...measured(nodes.value.filter(({ id }) => !inside.has(id) && homeOf(graph, id) === home)),
    ...graph.groups.flatMap(({ id, parent }) =>
      parent === home && id !== plan.from.id && !plan.groups.includes(id)
        ? (open.get(id) ?? [])
        : [],
    ),
  ];
  const by = wayOut(block, frame, level);
  if (by.x === 0 && by.y === 0) return;
  const from = places();
  shift(new Map(moving.map(({ id }) => [id, by])));
  const grown = home === undefined ? undefined : frames().get(home);
  if (home !== undefined && outer !== undefined && grown !== undefined) {
    const { levels, unitOf } = around(home);
    shift(shiftsThrough(outer, grown, levels).by, unitOf);
  }
  glide(from, new Set(), FOLD_MS);
}

/**
 * A closed group takes nodes in and stays closed where it is; no box around it moves. The
 * canvas opens the group for a moment, to measure it: the new nodes get the places that they
 * would have next to the open group, so they lie on none of its nodes when the user opens it.
 */
async function takeIn(
  { group, nodes: taken }: NonNullable<GroupingPlan["into"]>,
  join: readonly Command[],
  byItself: boolean,
): Promise<void> {
  const closed = boxOfGroup(group);
  const [held, ...heldAround] = heldOf(view.value?.layout?.groups?.[group]);
  run([{ type: "collapse_group", graph: props.graph, group, collapsed: false }], false, byItself);
  if (folded(group)) return;
  const drawn = closed === undefined ? undefined : await measuredBox(group);
  const graph = view.value;
  if (graph === undefined) return;
  if (closed === undefined || drawn === undefined) {
    // Nothing to measure with: the group stays open, and the nodes stay where they are.
    run(join, false, true);
    return;
  }
  const open = centred(closed, drawn);
  const { levels, unitOf } = around(group);
  const { by } = shifts(closed, open, levels[0] ?? [], held);
  const own = offset(drawn, open);
  const inside = boxesInside(graph, group);
  const coming = new Set(taken);
  const places = nodes.value.flatMap(({ id, position }) => {
    const mine = inside.has(id);
    // A closed group among the nodes that come is one box, with all its nodes behind it.
    if (!mine && !nodesBehind(graph, [id]).every((node) => coming.has(node))) return [];
    const shift = mine ? own : (by.get(unitOf.get(id) ?? id) ?? { x: 0, y: 0 });
    return [{ id, x: position.x + shift.x, y: position.y + shift.y }];
  });
  // The node of a closed group is drawn at the corner of its nodes, and that corner stays.
  const corner = {
    x: Math.min(...places.map((place) => place.x)),
    y: Math.min(...places.map((place) => place.y)),
  };
  const moved = places.map(({ id, x, y }) => ({
    id,
    position: { x: x + closed.x - corner.x, y: y + closed.y - corner.y },
  }));
  const again = { type: "collapse_group", graph: graph.ref, group, collapsed: true } as const;
  run([moveCommand(graph, moved), ...join, { ...again, held, heldAround }], false, true);
}

/**
 * A double click opens: a collapsed group shows what is in it, a calling node its function. With
 * Alt, the groups inside the group open too.
 */
function nodeOpened({ node, event }: NodeMouseEvent<CanvasBox>): void {
  const group = groupOf(node.id);
  if (group !== undefined) collapse(group, false, "altKey" in event && event.altKey);
  else if (view.value !== undefined) openFunction(view.value, node.id);
}

/** Selects the boxes that `chosen` names, and no other. */
function select(chosen: (node: CanvasBox) => boolean): void {
  nodes.value = nodes.value.map((node) =>
    (node.selected === true) === chosen(node) ? node : { ...node, selected: chosen(node) },
  );
}

/** Selects what lies in an open group; `add`: with what is selected already. */
function selectGroup(id: string, add: boolean): void {
  const members = new Set(boxesOf(id).map((node) => node.id));
  select((node) => members.has(node.id) || (add && node.selected === true));
}

/** The places of the boxes that a drag of an open group carries along, as they were at its start. */
let carried: ReadonlyMap<string, XYPosition> | undefined;

/**
 * The user drags an open group by its name, `by` pixels of the window so far: its
 * nodes go along. When they are all selected, so does everything else that is selected, as with
 * a drag of a selected node; else the group becomes the selection.
 */
function dragGroup(group: string, by: XYPosition): void {
  if (carried === undefined) {
    if (!boxesOf(group).every((node) => node.selected === true)) selectGroup(group, false);
    carried = new Map(selectedBoxes().map(({ id, position }) => [id, position]));
  }
  const start = carried;
  nodes.value = nodes.value.map((node) => {
    const from = start.get(node.id);
    return from === undefined
      ? node
      : {
          ...node,
          position: { x: from.x + by.x / zoom.value, y: from.y + by.y / zoom.value },
        };
  });
}

/** The user let the group go: the nodes stay where they were dragged, as one step. */
function dropGroup(): void {
  const start = carried;
  carried = undefined;
  if (start === undefined || view.value === undefined) return;
  run([
    moveCommand(
      view.value,
      nodes.value.filter(({ id }) => start.has(id)),
    ),
  ]);
}

/** Where the mouse was pressed last, in the window. */
let pressedAt: { x: number; y: number } | undefined;
/** A press and its release this close together, in pixels of the window, are a click. */
const CLICK_DISTANCE = 4;

/**
 * The mouse is pressed on the canvas. What the user does next starts from the places of the test
 * case, so boxes on their way are put down first; a key does the same.
 */
function pressed(event: PointerEvent): void {
  land();
  pressedAt = { x: event.clientX, y: event.clientY };
}

/**
 * A click on one of several selected nodes leaves only that node selected. The library keeps
 * them all, because a press on one of them can drag them together; here nothing was dragged.
 */
function nodeClicked({ event, node }: NodeMouseEvent<CanvasBox>): void {
  const at = pointOf(event);
  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (at === undefined || pressedAt === undefined) return;
  if (Math.hypot(at.x - pressedAt.x, at.y - pressedAt.y) > CLICK_DISTANCE) return;
  const selected = selectedBoxes();
  if (selected.length < 2 || !selected.some(({ id }) => id === node.id)) return;
  select(({ id }) => id === node.id);
  flow.value?.removeSelectedEdges();
}

/** An edge dropped on the empty canvas opens the search menu for a node that takes it. */
function connectEnded({ event, connectionState }: ConnectEndEvent<CanvasBox>): void {
  const start = dragged.value;
  dragged.value = undefined;
  const end = start === undefined ? undefined : dragStart(start);
  const at = pointOf(event);
  if (end === undefined || at === undefined || connectionState.isValid !== null) return;
  const under = document.elementFromPoint(at.x, at.y);
  if (under === null || !root.value?.contains(under) || under.closest(".vue-flow__node")) return;
  openSearch(at.x, at.y, end);
}

function draggedOver(event: DragEvent): void {
  const transfer = event.dataTransfer;
  if (transfer === null) return;
  if (
    ![NODE_DRAG_TYPE, OUTLINE_DRAG_TYPE, LOCATOR_DRAG_TYPE].some((type) =>
      transfer.types.includes(type),
    )
  ) {
    return;
  }
  event.preventDefault();
  transfer.dropEffect = "copy";
}

/**
 * A node type dropped from the palette, or an item of the outline (Alt: the node that writes a
 * variable): on an execution edge it goes between its two ends. A locator of the inspector goes
 * to the node under it.
 */
function droppedType(event: DragEvent): void {
  if (event.dataTransfer?.types.includes(LOCATOR_DRAG_TYPE) === true) {
    droppedLocator(event);
    return;
  }
  const type = event.dataTransfer?.getData(NODE_DRAG_TYPE) ?? "";
  const node =
    type === ""
      ? droppedNode(event.dataTransfer?.getData(OUTLINE_DRAG_TYPE) ?? "", event.altKey)
      : type;
  const point = pointAt(event.clientX, event.clientY);
  if (node === undefined || point === undefined) return;
  event.preventDefault();
  // The edge under the drop, unless a node lies over it.
  const hit = document
    .elementsFromPoint(event.clientX, event.clientY)
    .map((element) => element.closest(".vue-flow__node, .vue-flow__edge"))
    .find((element) => element !== null);
  const edgeId =
    hit?.classList.contains("vue-flow__edge") === true
      ? (nearestEdge(event.clientX, event.clientY) ?? hit).getAttribute("data-id")
      : null;
  const edge = edges.value.find(({ id }) => id === edgeId);
  run(dropCommands(props.editor.model, props.graph, node, point.at, edge));
}

/** A locator of the inspector dropped on a node becomes its `locator` input. */
function droppedLocator(event: DragEvent): void {
  const locator = parsedLocator(event.dataTransfer?.getData(LOCATOR_DRAG_TYPE) ?? "");
  const node = document
    .elementsFromPoint(event.clientX, event.clientY)
    .map((element) => element.closest(".vue-flow__node"))
    .find((element) => element !== null)
    ?.getAttribute("data-id");
  if (locator === undefined || node === undefined || node === null) return;
  event.preventDefault();
  run([
    { type: "set_input", graph: props.graph, node, input: "locator", source: { value: locator } },
  ]);
}

/**
 * Adds a node of a type, or a node, in the middle of the canvas: the palette and the outline do
 * this with the keyboard.
 */
function addNode(node: string | NewNode): void {
  const at = middle();
  const point = at === undefined ? undefined : pointAt(at.x, at.y);
  if (point !== undefined) run(dropCommands(props.editor.model, props.graph, node, point.at));
}

/** Where the mouse is over the canvas: the keys open the search menu there. */
const pointer = shallowRef<{ x: number; y: number }>();

/**
 * The search menu at the mouse, or in the middle when the mouse is not over the canvas: for Tab,
 * and for the context menu key (or Shift+F10) on the canvas itself.
 */
function searchHere(): void {
  const at = pointer.value ?? middle();
  if (at !== undefined) openSearch(at.x, at.y);
}

/** The nodes of the canvas that are selected. */
function selectedBoxes(): CanvasBox[] {
  return nodes.value.filter((node) => node.selected === true);
}

/** Boxes of the canvas with their sizes as the library measured them; 0 until it did. */
function measured(boxes: readonly CanvasBox[]): Box[] {
  return boxes.map(({ id, position }) => {
    const { width = 0, height = 0 } = flow.value?.getInternalNode(id)?.measured ?? {};
    return { id, ...position, width, height };
  });
}

/** Lines the boxes up, or spreads them. */
function arrange(boxes: readonly CanvasBox[], how: Arrangement): void {
  const graph = view.value;
  if (graph === undefined || flow.value === undefined) return;
  const moved = arranged(measured(boxes), how);
  if (moved.length > 0) run([moveCommand(graph, moved)]);
}

/** The size the layout takes for a box that is not in the page, so that nothing lies on it. */
const UNMEASURED_BOX = { width: 240, height: 120 };

/**
 * Lays boxes out in layers along the direction of the graph, as one step. `corner`: where the
 * box around them goes; without it they stay where they are.
 */
async function layOut(boxes: readonly CanvasBox[], corner?: XYPosition): Promise<void> {
  const graph = view.value;
  if (graph === undefined || flow.value === undefined || boxes.length === 0) return;
  const sized = measured(boxes).map((box) => ({
    ...(box.width > 0 && box.height > 0 ? box : { ...box, ...UNMEASURED_BOX }),
    ...corner,
  }));
  const between = edges.value.map(({ source, target }) => ({ from: source, to: target }));
  let places: Awaited<ReturnType<typeof tidied>>;
  try {
    places = await tidied(sized, between, graph.layout?.orientation ?? "vertical");
  } catch (error) {
    // The details are for the developer tools; the user gets a sentence.
    console.error(error);
    emit("refused", t("canvas.tidy_failed"));
    return;
  }
  // The layout took a moment: places for a graph that changed meanwhile are not used.
  if (view.value !== graph) return;
  const before = new Map(boxes.map(({ id, position }) => [id, position]));
  const moved = places.filter(({ id, position }) => {
    const was = before.get(id);
    return was === undefined || was.x !== position.x || was.y !== position.y;
  });
  // With a corner, the canvas is giving places to nodes that had none.
  if (moved.length > 0) run([moveCommand(graph, moved)], false, corner !== undefined);
}

/** Tidy up: the selected boxes when there are several, else the whole graph. */
function tidy(): void {
  const selected = selectedBoxes();
  void layOut(selected.length > 1 ? selected : nodes.value);
}

/**
 * A file can say nothing about where some nodes are (written by hand, or by another program):
 * they are laid out once the library knows their sizes. With other nodes around, they go after
 * them along the direction of the graph. The graph is shown once they have their places.
 */
async function placeNew(): Promise<void> {
  waitingForSizes = placing.value && !sizesKnown();
  if (waitingForSizes) return;
  const drawn = drawing.value;
  try {
    const graph = view.value;
    if (graph === undefined) return;
    const unplaced = unplacedIn(graph);
    if (unplaced.size === 0) return;
    const fresh = nodes.value.filter(({ id }) => unplaced.has(id));
    const others = measured(nodes.value.filter(({ id }) => !unplaced.has(id)));
    if (others.length === 0) {
      await layOut(fresh, { x: 0, y: 0 });
      if (drawing.value === drawn) await viewPlaced();
      return;
    }
    const left = Math.min(...others.map((box) => box.x));
    const top = Math.min(...others.map((box) => box.y));
    const upright = (graph.layout?.orientation ?? "vertical") === "vertical";
    const end = Math.max(
      ...others.map((box) => (upright ? box.y + box.height : box.x + box.width)),
    );
    await layOut(
      fresh,
      upright ? { x: left, y: end + NEW_NODES_GAP } : { x: end + NEW_NODES_GAP, y: top },
    );
  } finally {
    // Another graph may be on the canvas meanwhile, with places of its own to wait for.
    if (drawing.value === drawn) placing.value = false;
  }
}

function sizesKnown(): boolean {
  return (
    flow.value !== undefined &&
    measured(nodes.value).every(({ width, height }) => width > 0 && height > 0)
  );
}

function sizesChanged(): void {
  if (waitingForSizes && sizesKnown()) void placeNew();
  // The library tells about a new size before it has it.
  if (awaited !== undefined) void nextTick(settle);
}

/**
 * The canvas was fitted to nodes that lay on each other: once they have their places it shows
 * the node it was asked for, or what the user looked at last, or else the whole graph. A graph
 * too long to read as a whole (a converted script, for example) opens on its first nodes, from
 * Start, at a zoom where they can be read.
 */
async function viewPlaced(): Promise<void> {
  // The library takes the new places first.
  await nextTick();
  if (focused !== undefined) {
    focusNode(focused);
    return;
  }
  if (seen) return;
  const library = flow.value;
  const canvas = root.value;
  const boxes = measured(nodes.value);
  if (library === undefined || canvas === undefined) return;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  // The zoom at which the whole graph fits the canvas.
  const whole = Math.min(canvas.clientWidth / (right - left), canvas.clientHeight / (bottom - top));
  if (whole >= props.rendering.farViewZoom) {
    zoomTo(false);
    return;
  }
  // The layout starts the graph with Start: the first nodes along the direction of the graph.
  const along = (view.value?.layout?.orientation ?? "vertical") === "vertical" ? "y" : "x";
  const first = [...boxes].sort((one, other) => one[along] - other[along]).slice(0, FIRST_NODES);
  await library.fitView({ maxZoom: 1, nodes: first.map(({ id }) => ({ id })) });
}

/** How many nodes a graph too long to read as a whole opens on. */
const FIRST_NODES = 3;

/** The room between the nodes a graph had and the ones that got a place by themselves. */
const NEW_NODES_GAP = 80;

/** Puts the selected nodes on the clipboard: the ids of the nodes copied. */
async function copy(): Promise<string[]> {
  const graph = view.value;
  const copied =
    graph === undefined
      ? undefined
      : copyNodes(graph, behind(graph, selectedBoxes()), props.editor.options.codeOf);
  if (copied === undefined) return [];
  try {
    await props.clipboard.writeText(copied.text);
    return [...copied.nodes];
  } catch {
    emit("refused", t("canvas.copy_failed"));
    return [];
  }
}

/**
 * Copies the selected nodes, then takes the copied ones away, as one step. An edge is not copied
 * without its nodes: when only edges are selected, a cut takes them away.
 */
async function cut(): Promise<void> {
  const alone = selectedBoxes().length === 0 ? selectedEdges() : [];
  const copied = alone.length > 0 ? [] : await copy();
  if (view.value === undefined || (copied.length === 0 && alone.length === 0)) return;
  run(removeCommands(view.value, copied, alone));
  // The focused node is gone: the canvas keeps the keyboard, for a paste right after.
  root.value?.focus();
}

/** Pastes the nodes of the clipboard at the mouse, or in the middle, and selects them. */
async function paste(): Promise<void> {
  const at = pointer.value ?? middle();
  const point = at === undefined ? undefined : pointAt(at.x, at.y);
  let text: string;
  try {
    text = await props.clipboard.readText();
  } catch {
    emit("refused", t("canvas.paste_failed"));
    return;
  }
  if (point === undefined) return;
  const commands = pasteCommands(
    props.editor.model,
    props.graph,
    text,
    point.at,
    props.editor.options,
  );
  if (commands === undefined) {
    emit("refused", t("canvas.nothing_to_paste"));
    return;
  }
  const created = new Set(run(commands));
  if (created.size > 0) select(({ id }) => created.has(id));
}

/**
 * The whole graph on screen, not larger than life; or only what is selected: the nodes, and
 * each edge with the two nodes it joins.
 */
function zoomTo(selection: boolean): void {
  const ends = selectedEdges().flatMap(({ source, target }) => [source, target]);
  const ids = [...new Set([...selectedBoxes().map(({ id }) => id), ...ends])];
  if (selection && ids.length === 0) return;
  void flow.value?.fitView({
    maxZoom: 1,
    ...(selection ? { nodes: ids.map((id) => ({ id })) } : {}),
  });
}

/** How far apart the places are where a line is measured: all along it, then around the nearest. */
const COARSE_STEP = 8;
const FINE_STEP = 0.5;

/** How far a point of the window is from the line of an edge, in pixels of the graph. */
function distanceTo(line: SVGGeometryElement, x: number, y: number): number {
  const matrix = line.getScreenCTM();
  if (matrix === null) return Infinity;
  const point = new DOMPoint(x, y).matrixTransform(matrix.inverse());
  const length = line.getTotalLength();
  let nearest = 0;
  let least = Infinity;
  const measure = (from: number, to: number, step: number): void => {
    for (let at = from; at <= to; at += step) {
      const on = line.getPointAtLength(at);
      const distance = Math.hypot(on.x - point.x, on.y - point.y);
      if (distance < least) [nearest, least] = [at, distance];
    }
  };
  measure(0, length, COARSE_STEP);
  measure(Math.max(0, nearest - COARSE_STEP), Math.min(length, nearest + COARSE_STEP), FINE_STEP);
  return least;
}

/**
 * The edge whose line is nearest to a point of the window, among the edges that take the mouse
 * there. An edge takes the mouse in a band much wider than its line: where lines run close
 * together the bands lie over each other, and the browser gives the edge that was drawn last.
 */
function nearestEdge(x: number, y: number): SVGElement | undefined {
  const under = new Set(
    document
      .elementsFromPoint(x, y)
      .map((element) => element.closest<SVGElement>(".vue-flow__edge")),
  );
  let nearest: SVGElement | undefined;
  let least = Infinity;
  for (const edge of under) {
    const line = edge?.querySelector<SVGGeometryElement>(".vue-flow__edge-path");
    if (edge === null || line === null || line === undefined) continue;
    const distance = distanceTo(line, x, y);
    if (distance < least) [nearest, least] = [edge, distance];
  }
  return nearest;
}

/**
 * Gives what the mouse does on an edge to the edge whose line is nearest, when the browser gave
 * it to another one: the click, the double click and the right click. The library then selects,
 * opens and reports that edge as if the browser had chosen it.
 */
function toNearestEdge(event: MouseEvent): void {
  // The event this function sent is already on its edge.
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const hit = event.target.closest(".vue-flow__edge");
  const nearest = hit === null ? undefined : nearestEdge(event.clientX, event.clientY);
  if (nearest === undefined || nearest === hit) return;
  event.stopPropagation();
  event.preventDefault();
  nearest.dispatchEvent(new MouseEvent(event.type, event));
}

/** A double click on an edge puts a reroute point there. */
function edgeOpened({ event, edge }: EdgeMouseEvent<TestcaseCanvasEdge>): void {
  const at = pointOf(event);
  const point = at === undefined ? undefined : pointAt(at.x, at.y);
  if (point === undefined) return;
  // The point is drawn around the place of the click.
  const corner = { x: point.at.x - REROUTE_HALF, y: point.at.y - REROUTE_HALF };
  run(rerouteCommands(props.editor.model, props.graph, edge, corner));
}

/** Half the size of a reroute point in the graph, as `canvas.css` draws it. */
const REROUTE_HALF = 8;

function keyPressed(event: KeyboardEvent): void {
  // A letter typed into a field of a node is text, not a shortcut.
  if (event.target instanceof Element && event.target.closest("input, textarea, select")) return;
  const graph = view.value;
  const action = actionOf(props.shortcuts, event);
  if (graph === undefined || action === undefined) return;
  switch (action) {
    case "add_node":
      searchHere();
      break;
    case "turn": {
      const command = turnCommand(graph, selectedBoxes());
      if (command !== undefined) run([command]);
      break;
    }
    case "group":
    case "group_inside":
      void grouped(
        planOfKey(groupings(graph, behind(graph, selectedBoxes())), action === "group_inside"),
      );
      break;
    case "leave_group":
      leave(leaving(graph, behind(graph, selectedBoxes())));
      break;
    case "copy":
      void copy();
      break;
    case "cut":
      void cut();
      break;
    case "paste":
      void paste();
      break;
    case "zoom_to_fit":
    case "zoom_to_selection":
      zoomTo(action === "zoom_to_selection");
      break;
    case "align_left":
    case "align_right":
    case "align_top":
    case "align_bottom":
    case "align_centers":
    case "align_middles":
    case "distribute_horizontally":
    case "distribute_vertically":
      arrange(selectedBoxes(), action);
      break;
    case "tidy_up":
      tidy();
      break;
    // The window does the others.
    default:
      return;
  }
  event.preventDefault();
}

function zoomOf(viewport: Viewport): void {
  zoom.value = viewport.zoom;
  emit("viewport", props.graph, viewport);
}

function ready(instance: VueFlowInstance<CanvasBox, TestcaseCanvasEdge>): void {
  flow.value = instance;
  zoomOf(instance.getViewport());
  if (focusLater !== undefined) focusNode(focusLater);
  sizesChanged();
}

/** Selects one node of the graph and brings it to the middle of the canvas, at a working zoom. */
function focusNode(id: string): void {
  const library = flow.value;
  if (library === undefined) {
    focusLater = id;
    return;
  }
  focusLater = undefined;
  focused = id;
  const node = library.getInternalNode(id);
  if (node === undefined) return;
  select((item) => item.id === id);
  const { x, y, duration } = goalOf(id, node.internals.positionAbsolute);
  const { width = 0, height = 0 } = node.measured;
  const options = { zoom: Math.max(zoom.value, 1), duration };
  void library.setCenter(x + width / 2, y + height / 2, options);
}

/**
 * Where the canvas looks for a box: at its place, or where it ends while it glides there. While
 * boxes are on their way, the canvas goes there in the time they still take, so that all arrive
 * together.
 */
function goalOf(id: string, place: XYPosition): XYPosition & { duration: number } {
  if (gliding === undefined) return { ...place, duration: 0 };
  const duration = Math.max(0, gliding.until - performance.now());
  return { ...(gliding.ends.get(id) ?? place), duration };
}

/** Brings a node to the middle when part of it is outside the canvas; else nothing moves. */
function revealNode(id: string): void {
  const library = flow.value;
  const node = library?.getInternalNode(id);
  const box = root.value?.getBoundingClientRect();
  if (library === undefined || node === undefined || box === undefined) return;
  const { x, y, duration } = goalOf(id, node.internals.positionAbsolute);
  const { width = 0, height = 0 } = node.measured;
  const from = library.flowToScreenPosition({ x, y });
  const to = library.flowToScreenPosition({ x: x + width, y: y + height });
  if (from.x >= box.left && from.y >= box.top && to.x <= box.right && to.y <= box.bottom) return;
  void library.setCenter(x + width / 2, y + height / 2, { zoom: zoom.value, duration });
}

/** The size of a node as the library measured it; undefined until then. */
function sizeOf(id: string): { width: number; height: number } | undefined {
  const { width, height } = flow.value?.getInternalNode(id)?.measured ?? {};
  return width === undefined || height === undefined ? undefined : { width, height };
}

defineExpose({ addNode, focusNode, revealNode, sizeOf, unfold });
</script>

<template>
  <div
    ref="root"
    class="graph-canvas"
    :class="{
      'graph-canvas--far': far,
      'graph-canvas--pinless': far && zoom < SMALLEST_PIN_ZOOM,
      'graph-canvas--running': running,
      'graph-canvas--placing': placing,
    }"
    :aria-busy="placing"
    tabindex="0"
    :aria-label="
      $t('canvas.title', {
        add: shortcuts.add_node,
        turn: shortcuts.turn,
        group: shortcuts.group,
        copy: shortcuts.copy,
        paste: shortcuts.paste,
      })
    "
    @keydown="keyPressed"
    @click.capture="toNearestEdge"
    @dblclick.capture="toNearestEdge"
    @contextmenu.capture="toNearestEdge"
    @contextmenu.self.prevent="searchHere"
    @keydown.capture="land"
    @pointerdown.capture="pressed"
    @pointermove="pointer = { x: $event.clientX, y: $event.clientY }"
    @pointerleave="pointer = undefined"
    @dragover="draggedOver"
    @drop="droppedType"
  >
    <VueFlow
      :key="drawing"
      v-bind="start"
      v-model:nodes="nodes"
      v-model:edges="edges"
      :node-types="nodeTypes"
      :only-render-visible-elements="onlyVisible"
      :is-valid-connection="isValidConnection"
      :on-before-delete="beforeDelete"
      :delete-key-code="['Backspace', 'Delete']"
      :edges-reconnectable="false"
      :elevate-edges-on-select="false"
      :selection-mode="SelectionMode.Partial"
      pan-on-scroll
      :pan-on-scroll-speed="1"
      :zoom-on-scroll="false"
      :default-marker-color="null"
      :min-zoom="0.02"
      :max-zoom="2"
      :pro-options="LIBRARY_OPTIONS"
      @init="ready"
      @nodes-initialized="placeNew"
      @nodes-change="sizesChanged"
      @viewport-change="zoomOf"
      @connect="connected"
      @connect-start="dragged = $event"
      @connect-end="connectEnded"
      @node-drag-stop="dropped"
      @selection-drag-stop="dropped"
      @pane-context-menu="paneMenu"
      @node-click="nodeClicked"
      @node-context-menu="nodeMenu"
      @selection-context-menu="selectionMenu"
      @edge-context-menu="edgeMenu"
      @node-double-click="nodeOpened"
      @edge-double-click="edgeOpened"
      @selection-change="
        emit(
          'selected',
          $event.nodes.map((node: CanvasBox) => node.id),
        )
      "
    >
      <Background />
      <!-- Small: the map lies over the corner of the graph, and the canvas of a window is not large. -->
      <MiniMap
        v-if="rendering.minimap && !far"
        pannable
        zoomable
        position="bottom-left"
        :width="120"
        :height="80"
        :aria-label="$t('canvas.minimap')"
        data-test="minimap"
      />
      <Panel position="top-right" class="canvas-tools">
        <button
          type="button"
          class="canvas-tools__button"
          data-test="zoom-to-fit"
          :aria-keyshortcuts="shortcuts.zoom_to_fit"
          @click="zoomTo(false)"
        >
          {{ $t("canvas.zoom_to_fit") }}
        </button>
        <button
          type="button"
          class="canvas-tools__button"
          data-test="zoom-to-selection"
          :aria-keyshortcuts="shortcuts.zoom_to_selection"
          @click="zoomTo(true)"
        >
          {{ $t("canvas.zoom_to_selection") }}
        </button>
        <button
          type="button"
          class="canvas-tools__button"
          data-test="tidy-up"
          :disabled="running"
          :aria-keyshortcuts="shortcuts.tidy_up"
          @click="tidy"
        >
          {{ $t("canvas.tidy_up") }}
        </button>
      </Panel>
      <GroupFrames
        :graph="view"
        @select="selectGroup"
        @collapse="(group, deep) => collapse(group, true, deep)"
        @menu="groupMenu"
        @drag="dragGroup"
        @drop="dropGroup"
      />
      <!-- What is drawn over the graph, for example a minimap. -->
      <slot />
    </VueFlow>
    <NodeSearchMenu
      v-if="menu?.kind === 'search'"
      :catalog="editor.model.catalog"
      :x="menu.x"
      :y="menu.y"
      :keep="keep"
      @choose="chosen"
      @close="closeMenu"
    />
    <NodeMenu
      v-else-if="menu !== undefined"
      :x="menu.x"
      :y="menu.y"
      :items="menu.items"
      @choose="act"
      @close="closeMenu"
    />
  </div>
</template>
