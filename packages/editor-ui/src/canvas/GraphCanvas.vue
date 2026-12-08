<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import "@xyflow/vue/dist/base.css";
import "./canvas.css";
import type {
  Command,
  GraphRef,
  GraphView,
  NodeDescriptor,
  PinAddress,
  TestcaseEditor,
} from "@alyvix/graph-model";
import {
  Background,
  VueFlow,
  type Connection,
  type ConnectEndEvent,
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
import { droppedNode, OUTLINE_DRAG_TYPE } from "../outline/outline.js";
import { NODE_DRAG_TYPE } from "../palette/palette.js";
import {
  actionsOf,
  addConnectedCommands,
  calledFunction,
  canConnect,
  canvasEdges,
  canvasNodes,
  connectCommands,
  dragStart,
  dropCommands,
  GROUP_TYPE,
  groupNodeId,
  groupOf,
  handleId,
  moveCommand,
  NODE_TYPE,
  nodesBehind,
  removeCommands,
  turnCommand,
  type CanvasAction,
  type CanvasBox,
  type CanvasPin,
  type NewNode,
  type TestcaseCanvasEdge,
} from "./adapter.js";
import GroupFrames from "./GroupFrames.vue";
import type { MenuItem } from "./menu.js";
import NodeMenu from "./NodeMenu.vue";
import NodeSearchMenu from "./NodeSearchMenu.vue";
import { withAnimation, type NodeRunStatus } from "./run-status.js";
import TestcaseNode from "./TestcaseNode.vue";
import { CANVAS_VIEW, DEFAULT_RENDERING, RUN_STATUSES, type CanvasRendering } from "./view.js";

// One graph of a test case on the canvas. The canvas draws what the model has, and everything the
// user does here goes to the editor as commands: the canvas never changes a test case by itself.

const props = withDefaults(
  defineProps<{
    editor: TestcaseEditor;
    /** The graph to show: an event graph or a function. */
    graph: GraphRef;
    rendering?: CanvasRendering;
    /** A run is going on: the graph shows it and takes no changes. */
    running?: boolean;
  }>(),
  { rendering: () => DEFAULT_RENDERING, running: false },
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
}>();

const { t } = useTranslation();
const statuses = inject(RUN_STATUSES, ref<ReadonlyMap<string, NodeRunStatus>>(new Map()));

// A collapsed group is drawn like a node: a title and pins.
const nodeTypes = { [NODE_TYPE]: markRaw(TestcaseNode), [GROUP_TYPE]: markRaw(TestcaseNode) };

// Shallow: the library gets plain objects, and a node that did not change is not drawn again.
const view = shallowRef<GraphView>();
const nodes = shallowRef<CanvasBox[]>([]);
const edges = shallowRef<TestcaseCanvasEdge[]>([]);

const zoom = ref(1);
const far = computed(() => props.rendering.farView && zoom.value < props.rendering.farViewZoom);
const onlyVisible = computed(() =>
  far.value ? !props.rendering.farViewKeepsAllNodes : props.rendering.onlyVisibleNodes,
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
 * In the far view every node is in the page (unless the user set otherwise). Creating them all at
 * once stops the page for seconds with a large graph, so the nodes that are not in the page yet
 * start hidden and come in a few per frame.
 */
const everyNode = computed(() => far.value && props.rendering.farViewKeepsAllNodes);
const NODES_PER_FRAME = 50;
const root = ref<HTMLElement>();
let revealing = 0;

function reveal(): void {
  let left = NODES_PER_FRAME;
  let more = false;
  nodes.value = nodes.value.map((node) => {
    if (node.hidden !== true) return node;
    if (left === 0) {
      more = true;
      return node;
    }
    left--;
    return { ...node, hidden: false };
  });
  revealing = more ? requestAnimationFrame(reveal) : 0;
}

/** Hides the nodes that are not in the page and starts bringing them in. */
function stage(inPage: ReadonlySet<string | undefined>): void {
  cancelAnimationFrame(revealing);
  nodes.value = nodes.value.map((node) => (inPage.has(node.id) ? node : { ...node, hidden: true }));
  revealing = requestAnimationFrame(reveal);
}

watch(everyNode, (every) => {
  if (every) {
    const drawn = root.value?.querySelectorAll<HTMLElement>(".vue-flow__node") ?? [];
    stage(new Set(Array.from(drawn, (element) => element.dataset.id)));
    return;
  }
  // Only the nodes on screen are in the page again: the library leaves the others out by itself.
  cancelAnimationFrame(revealing);
  nodes.value = nodes.value.map((node) =>
    node.hidden === true ? { ...node, hidden: false } : node,
  );
});

onBeforeUnmount(() => cancelAnimationFrame(revealing));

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

/** Draws the graph as the model has it now. `keep`: what the canvas knows about it stays. */
function show(keep: boolean): void {
  const graph = props.editor.model.graph(props.graph);
  view.value = graph;
  if (!keep) {
    const remembered = graph?.layout?.viewport;
    start.value =
      remembered === undefined
        ? { fitView: true, fitViewOptions: { maxZoom: 1 } }
        : { defaultViewport: remembered };
    drawing.value++;
    flow.value = undefined;
  }
  nodes.value = graph === undefined ? [] : canvasNodes(graph, keep ? nodes.value : []);
  edges.value =
    graph === undefined
      ? []
      : withAnimation(forView(canvasEdges(graph, keep ? edges.value : [])), statuses.value);
  // Another graph, opened in the far view: none of its nodes is in the page yet.
  if (!keep && everyNode.value) stage(new Set());
  // A new drawing starts with nothing selected.
  if (!keep) emit("selected", []);
}

watch(
  () => [props.editor, props.graph.kind, props.graph.id] as const,
  ([editor], _before, onCleanup) => {
    show(false);
    onCleanup(editor.onChange(() => show(true)));
  },
  { immediate: true },
);

// The nodes read their state in a run themselves; only the edges into them go through the library.
watch(statuses, (states) => (edges.value = withAnimation(edges.value, states)));

function run(commands: readonly Command[]): void {
  if (commands.length === 0) return;
  // The test case does not change while it runs.
  const result = props.running
    ? { ok: false as const, message: t("run.no_changes") }
    : props.editor.execute(...commands);
  if (result.ok) return;
  // The canvas shows the test case as it is again: a dragged node goes back to its place.
  show(true);
  emit("refused", result.message);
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
  refuse: (message) => emit("refused", message),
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
  if (view.value !== undefined) run([moveCommand(view.value, moved)]);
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
 * edge the user dropped, and the node types that can take it), or the context menu of a node or
 * of a group (`target`: its id on the canvas).
 */
type Menu =
  | (Point & {
      readonly kind: "search";
      readonly end?: PinAddress;
      readonly fits?: ReadonlySet<string>;
    })
  | (Point & {
      readonly kind: "node";
      readonly target: string;
      readonly items: readonly (MenuItem & { readonly id: CanvasAction })[];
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

const actionItems: Record<CanvasAction, Omit<MenuItem, "id">> = {
  turn: { label: t("canvas.turn"), key: t("canvas.turn_key") },
  group: { label: t("canvas.group"), key: t("canvas.group_key") },
  ungroup: { label: t("canvas.ungroup") },
  collapse: { label: t("canvas.collapse_group") },
  expand: { label: t("canvas.expand_group") },
  create_function: { label: t("canvas.create_function") },
  open_function: { label: t("canvas.open_function") },
  expand_function: { label: t("canvas.expand_function") },
};

/**
 * What a menu opened on a node acts on: the node, with the other selected nodes when it is one of
 * them. The clicked node comes first: turned together, the others take the direction it gets.
 */
function affected(target: string): CanvasBox[] {
  const clicked = nodes.value.find((node) => node.id === target);
  if (clicked === undefined) return [];
  const others = nodes.value.filter((node) => node.selected === true && node !== clicked);
  return clicked.selected === true ? [clicked, ...others] : [clicked];
}

/** The nodes of the test case behind nodes of the canvas. */
function behind(graph: GraphView, boxes: readonly CanvasBox[]): string[] {
  return nodesBehind(
    graph,
    boxes.map((box) => box.id),
  );
}

/** Opens the context menu of a node of the canvas, or of a group from its frame. */
function openActions(target: string, event: MouseEvent | TouchEvent): void {
  const graph = view.value;
  const at = pointOf(event);
  const point = at === undefined ? undefined : pointAt(at.x, at.y);
  if (graph === undefined || point === undefined) return;
  const items = actionsOf(graph, target, behind(graph, affected(target))).map((id) => ({
    id,
    ...actionItems[id],
  }));
  if (items.length > 0) menu.value = { ...point, kind: "node", target, items };
}

function nodeMenu({ event, node }: NodeMouseEvent<CanvasBox>): void {
  event.preventDefault();
  openActions(node.id, event);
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
  if (open?.kind !== "node" || graph === undefined) return;
  const action = open.items.find((item) => item.id === chosen)?.id;
  closeMenu();
  if (action === undefined) return;
  const boxes = affected(open.target);
  const group = groupOf(open.target) ?? "";
  switch (action) {
    case "turn": {
      const command = turnCommand(graph, boxes);
      if (command !== undefined) run([command]);
      return;
    }
    case "group":
      addGroup(graph, behind(graph, boxes));
      return;
    case "ungroup":
      run([{ type: "remove_group", graph: graph.ref, group }]);
      return;
    case "collapse":
    case "expand":
      collapse(group, action === "collapse");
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
  }
}

function addGroup(graph: GraphView, members: readonly string[]): void {
  run([
    { type: "add_group", graph: graph.ref, group: { name: t("canvas.new_group") }, nodes: members },
  ]);
}

function collapse(group: string, collapsed: boolean): void {
  run([{ type: "collapse_group", graph: props.graph, group, collapsed }]);
}

/** A double click opens: a collapsed group shows its nodes, a calling node its function. */
function nodeOpened({ node }: NodeMouseEvent<CanvasBox>): void {
  const group = groupOf(node.id);
  if (group !== undefined) collapse(group, false);
  else if (view.value !== undefined) openFunction(view.value, node.id);
}

/** The groups that are drawn as a frame around their nodes. */
const frames = computed(() => {
  const places = view.value?.layout?.groups ?? {};
  return view.value?.groups.filter((group) => places[group.id]?.collapsed !== true) ?? [];
});

/** Selects the nodes of a group, and nothing else. */
function selectGroup(id: string): void {
  const members = new Set(view.value?.group(id)?.nodes);
  nodes.value = nodes.value.map((node) =>
    (node.selected === true) === members.has(node.id)
      ? node
      : { ...node, selected: members.has(node.id) },
  );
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
  if (!transfer.types.includes(NODE_DRAG_TYPE) && !transfer.types.includes(OUTLINE_DRAG_TYPE)) {
    return;
  }
  event.preventDefault();
  transfer.dropEffect = "copy";
}

/**
 * A node type dropped from the palette, or an item of the outline (Alt: the node that writes a
 * variable): on an execution edge it goes between its two ends.
 */
function droppedType(event: DragEvent): void {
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
    hit?.classList.contains("vue-flow__edge") === true ? hit.getAttribute("data-id") : null;
  const edge = edges.value.find(({ id }) => id === edgeId);
  run(dropCommands(props.editor.model, props.graph, node, point.at, edge));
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

function keyPressed(event: KeyboardEvent): void {
  // A letter typed into a field of a node is text, not a shortcut.
  if (event.target instanceof Element && event.target.closest("input, textarea, select")) return;
  const graph = view.value;
  if (graph === undefined || event.altKey) return;
  const selected = nodes.value.filter((node) => node.selected === true);
  if (event.ctrlKey || event.metaKey) {
    if (event.key.toLowerCase() !== "g" || event.shiftKey) return;
    event.preventDefault();
    addGroup(graph, behind(graph, selected));
    return;
  }
  if (event.key === "Tab" && !event.shiftKey) {
    event.preventDefault();
    searchHere();
    return;
  }
  if (event.key.toLowerCase() !== "o") return;
  const command = turnCommand(graph, selected);
  if (command !== undefined) run([command]);
}

function zoomOf(viewport: Viewport): void {
  zoom.value = viewport.zoom;
  emit("viewport", props.graph, viewport);
}

function ready(instance: VueFlowInstance<CanvasBox, TestcaseCanvasEdge>): void {
  flow.value = instance;
  zoomOf(instance.getViewport());
  if (focusLater !== undefined) focusNode(focusLater);
}

/** Selects one node of the graph and brings it to the middle of the canvas, at a working zoom. */
function focusNode(id: string): void {
  const library = flow.value;
  if (library === undefined) {
    focusLater = id;
    return;
  }
  focusLater = undefined;
  const node = library.getInternalNode(id);
  if (node === undefined) return;
  nodes.value = nodes.value.map((item) =>
    (item.selected === true) === (item.id === id) ? item : { ...item, selected: item.id === id },
  );
  const { x, y } = node.internals.positionAbsolute;
  const { width = 0, height = 0 } = node.measured;
  void library.setCenter(x + width / 2, y + height / 2, { zoom: Math.max(zoom.value, 1) });
}

defineExpose({ addNode, focusNode });
</script>

<template>
  <div
    ref="root"
    class="graph-canvas"
    :class="{ 'graph-canvas--far': far, 'graph-canvas--running': running }"
    tabindex="0"
    :aria-label="$t('canvas.title')"
    @keydown="keyPressed"
    @contextmenu.self.prevent="searchHere"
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
      :default-marker-color="null"
      :min-zoom="0.02"
      :max-zoom="2"
      @init="ready"
      @viewport-change="zoomOf"
      @connect="connected"
      @connect-start="dragged = $event"
      @connect-end="connectEnded"
      @node-drag-stop="dropped"
      @selection-drag-stop="dropped"
      @pane-context-menu="paneMenu"
      @node-context-menu="nodeMenu"
      @node-double-click="nodeOpened"
      @selection-change="
        emit(
          'selected',
          $event.nodes.map((node: CanvasBox) => node.id),
        )
      "
    >
      <Background />
      <GroupFrames
        :groups="frames"
        @select="selectGroup"
        @collapse="collapse($event, true)"
        @menu="(group, event) => openActions(groupNodeId(group), event)"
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
      v-else-if="menu?.kind === 'node'"
      :x="menu.x"
      :y="menu.y"
      :items="menu.items"
      @choose="act"
      @close="closeMenu"
    />
  </div>
</template>
