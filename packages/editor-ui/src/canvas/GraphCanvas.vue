<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import "@xyflow/vue/dist/base.css";
import "./canvas.css";
import type { Command, GraphRef, GraphView, TestcaseEditor } from "@alyvix/graph-model";
import {
  Background,
  VueFlow,
  type Connection,
  type IsValidConnection,
  type NodeDragEvent,
  type OnBeforeDelete,
  type OnConnectStartParams,
  type Viewport,
  type VueFlowInstance,
  type VueFlowProps,
} from "@xyflow/vue";
import { computed, markRaw, onBeforeUnmount, provide, ref, shallowRef, watch } from "vue";
import {
  canConnect,
  canvasEdges,
  canvasNodes,
  connectCommands,
  handleId,
  moveCommand,
  NODE_TYPE,
  removeCommands,
  turnCommand,
  type CanvasPin,
  type TestcaseCanvasEdge,
  type TestcaseCanvasNode,
} from "./adapter.js";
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
  /** The place or zoom of the canvas changed, by the user or by the program. */
  viewport: [graph: GraphRef, viewport: Viewport];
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
/** The library of the graph on screen, once it is ready; a new graph starts without one. */
let flow: VueFlowInstance<TestcaseCanvasNode, TestcaseCanvasEdge> | undefined;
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
    flow = undefined;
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

function keyPressed(event: KeyboardEvent): void {
  if (event.key.toLowerCase() !== "o" || event.ctrlKey || event.metaKey || event.altKey) return;
  // A letter typed into a field of a node is text, not a shortcut.
  if (event.target instanceof Element && event.target.closest("input, textarea, select")) return;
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
  emit("viewport", props.graph, viewport);
}

function ready(instance: VueFlowInstance<TestcaseCanvasNode, TestcaseCanvasEdge>): void {
  flow = instance;
  zoomOf(instance.getViewport());
  if (focusLater !== undefined) focusNode(focusLater);
}

/** Selects one node of the graph and brings it to the middle of the canvas, at a working zoom. */
function focusNode(id: string): void {
  if (flow === undefined) {
    focusLater = id;
    return;
  }
  focusLater = undefined;
  const node = flow.getInternalNode(id);
  if (node === undefined) return;
  nodes.value = nodes.value.map((item) =>
    (item.selected === true) === (item.id === id) ? item : { ...item, selected: item.id === id },
  );
  const { x, y } = node.internals.positionAbsolute;
  const { width = 0, height = 0 } = node.measured;
  void flow.setCenter(x + width / 2, y + height / 2, { zoom: Math.max(zoom.value, 1) });
}

defineExpose({ focusNode });
</script>

<template>
  <div ref="root" class="graph-canvas" :class="{ 'graph-canvas--far': far }" @keydown="keyPressed">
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
      @connect-end="dragged = undefined"
      @node-drag-stop="dropped"
      @selection-drag-stop="dropped"
    >
      <Background />
      <!-- What is drawn over the graph, for example a minimap. -->
      <slot />
    </VueFlow>
  </div>
</template>
