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
import { computed, markRaw, nextTick, onBeforeUnmount, provide, ref, shallowRef, watch } from "vue";
import { NODE_DRAG_TYPE } from "../palette/palette.js";
import {
  addConnectedCommands,
  canConnect,
  canvasEdges,
  canvasNodes,
  connectCommands,
  dragStart,
  dropCommands,
  handleId,
  moveCommand,
  NODE_TYPE,
  removeCommands,
  turnCommand,
  type CanvasPin,
  type TestcaseCanvasEdge,
  type TestcaseCanvasNode,
} from "./adapter.js";
import NodeMenu from "./NodeMenu.vue";
import NodeSearchMenu from "./NodeSearchMenu.vue";
import TestcaseNode from "./TestcaseNode.vue";
import { CANVAS_VIEW, DEFAULT_RENDERING, type CanvasRendering } from "./view.js";

// One graph of a test case on the canvas. The canvas draws what the model has, and everything the
// user does here goes to the editor as commands: the canvas never changes a test case by itself.

const props = withDefaults(
  defineProps<{
    editor: TestcaseEditor;
    /** The graph to show: an event graph or a function. */
    graph: GraphRef;
    rendering?: CanvasRendering;
  }>(),
  { rendering: () => DEFAULT_RENDERING },
);

const emit = defineEmits<{
  /** A command of the user was refused; the message can be shown as it is. */
  refused: [message: string];
}>();

const nodeTypes = { [NODE_TYPE]: markRaw(TestcaseNode) };

// Shallow: the library gets plain objects, and a node that did not change is not drawn again.
const view = shallowRef<GraphView>();
const nodes = shallowRef<TestcaseCanvasNode[]>([]);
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
    VueFlowProps<TestcaseCanvasNode, TestcaseCanvasEdge>,
    "defaultViewport" | "fitView" | "fitViewOptions"
  >
>({});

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
  }
  nodes.value = graph === undefined ? [] : canvasNodes(graph, keep ? nodes.value : []);
  edges.value = graph === undefined ? [] : forView(canvasEdges(graph, keep ? edges.value : []));
  // Another graph, opened in the far view: none of its nodes is in the page yet.
  if (!keep && everyNode.value) stage(new Set());
}

watch(
  () => [props.editor, props.graph.kind, props.graph.id] as const,
  ([editor], _before, onCleanup) => {
    show(false);
    onCleanup(editor.onChange(() => show(true)));
  },
  { immediate: true },
);

function run(commands: readonly Command[]): void {
  if (commands.length === 0) return;
  const result = props.editor.execute(...commands);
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

provide(CANVAS_VIEW, { far, accepts });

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

function dropped({ nodes: moved }: NodeDragEvent<TestcaseCanvasNode>): void {
  run([moveCommand(props.graph, moved)]);
}

// The model decides what goes away, so the library removes nothing by itself.
const beforeDelete: OnBeforeDelete<TestcaseCanvasNode, TestcaseCanvasEdge> = ({
  nodes: removed,
  edges: cut,
}) => {
  run(
    removeCommands(
      props.graph,
      removed.map((node) => node.id),
      cut,
    ),
  );
  return Promise.resolve(false);
};

/** The library, once it is ready: it turns points of the window into points of the graph. */
const flow = shallowRef<VueFlowInstance<TestcaseCanvasNode, TestcaseCanvasEdge>>();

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
 * edge the user dropped, and the node types that can take it), or the context menu of a node.
 */
type Menu =
  | (Point & {
      readonly kind: "search";
      readonly end?: PinAddress;
      readonly fits?: ReadonlySet<string>;
    })
  | (Point & { readonly kind: "node"; readonly node: string });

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

function nodeMenu({ event, node }: NodeMouseEvent<TestcaseCanvasNode>): void {
  event.preventDefault();
  const at = pointOf(event);
  const point = at === undefined ? undefined : pointAt(at.x, at.y);
  if (point !== undefined) menu.value = { ...point, kind: "node", node: node.id };
}

/** Turns the node of the context menu, with the other selected nodes when it is one of them. */
function turnFromMenu(): void {
  const open = menu.value;
  const graph = view.value;
  if (open?.kind !== "node" || graph === undefined) return;
  closeMenu();
  const clicked = nodes.value.find((node) => node.id === open.node);
  if (clicked === undefined) return;
  // The clicked node comes first: the others take the direction it does not have.
  const others = nodes.value.filter((node) => node.selected === true && node !== clicked);
  const turned = clicked.selected === true ? [clicked, ...others] : [clicked];
  const command = turnCommand(graph, turned);
  if (command !== undefined) run([command]);
}

/** An edge dropped on the empty canvas opens the search menu for a node that takes it. */
function connectEnded({ event, connectionState }: ConnectEndEvent<TestcaseCanvasNode>): void {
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
  if (event.dataTransfer?.types.includes(NODE_DRAG_TYPE) !== true) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
}

/** A node type dropped from the palette: on an execution edge it goes between its two ends. */
function droppedType(event: DragEvent): void {
  const type = event.dataTransfer?.getData(NODE_DRAG_TYPE) ?? "";
  const point = pointAt(event.clientX, event.clientY);
  if (type === "" || point === undefined) return;
  event.preventDefault();
  // The edge under the drop, unless a node lies over it.
  const hit = document
    .elementsFromPoint(event.clientX, event.clientY)
    .map((element) => element.closest(".vue-flow__node, .vue-flow__edge"))
    .find((element) => element !== null);
  const edgeId =
    hit?.classList.contains("vue-flow__edge") === true ? hit.getAttribute("data-id") : null;
  const edge = edges.value.find(({ id }) => id === edgeId);
  run(dropCommands(props.editor.model, props.graph, type, point.at, edge));
}

/** Adds a node of a type in the middle of the canvas: the palette does this with the keyboard. */
function addNode(type: string): void {
  const at = middle();
  const point = at === undefined ? undefined : pointAt(at.x, at.y);
  if (point !== undefined) run(dropCommands(props.editor.model, props.graph, type, point.at));
}

defineExpose({ addNode });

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
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "Tab" && !event.shiftKey) {
    event.preventDefault();
    searchHere();
    return;
  }
  if (event.key.toLowerCase() !== "o") return;
  const graph = view.value;
  if (graph === undefined) return;
  const command = turnCommand(
    graph,
    nodes.value.filter((node) => node.selected === true),
  );
  if (command !== undefined) run([command]);
}

function zoomOf(viewport: Viewport): void {
  zoom.value = viewport.zoom;
}

function ready(instance: VueFlowInstance<TestcaseCanvasNode, TestcaseCanvasEdge>): void {
  flow.value = instance;
  zoomOf(instance.getViewport());
}
</script>

<template>
  <div
    ref="root"
    class="graph-canvas"
    :class="{ 'graph-canvas--far': far }"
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
    >
      <Background />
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
      @turn="turnFromMenu"
      @close="closeMenu"
    />
  </div>
</template>
