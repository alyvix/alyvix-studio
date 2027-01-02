// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { InputSource } from "@alyvix/graph-model";
import type { InjectionKey, Ref } from "vue";
import { SETTINGS } from "../host/settings.js";
import type { CanvasPin } from "./adapter.js";
import type { NodeRunStatus } from "./run-status.js";

/**
 * How the canvas draws a graph, above all a large one, with its far view. The values come from
 * the settings of the user.
 */
export interface CanvasRendering {
  /**
   * The small map of the graph in a corner. The far view never has it: the whole graph is on
   * screen there, and drawing it twice costs the most.
   */
  readonly minimap: boolean;
  /**
   * Below `farViewZoom` a graph of more than `farViewNodes` boxes keeps the size of its nodes and
   * leaves out what costs frames: texts, small editors, pictures and data edges.
   */
  readonly farView: boolean;
  readonly farViewNodes: number;
  readonly farViewZoom: number;
  /** At a working zoom, only the nodes on screen are in the page. */
  readonly onlyVisibleNodes: boolean;
  /** In the far view, every node stays in the page. */
  readonly farViewKeepsAllNodes: boolean;
}

export const DEFAULT_RENDERING: CanvasRendering = {
  minimap: SETTINGS.editor.minimap.default,
  farView: SETTINGS.advanced.far_view.default,
  farViewNodes: SETTINGS.advanced.far_view_nodes.default,
  farViewZoom: SETTINGS.advanced.far_view_zoom.default,
  onlyVisibleNodes: SETTINGS.advanced.only_visible_nodes.default,
  farViewKeepsAllNodes: SETTINGS.advanced.far_view_keeps_all_nodes.default,
};

/** What a node needs to know about the canvas it is drawn in. */
export interface CanvasView {
  readonly far: Readonly<Ref<boolean>>;
  /**
   * While the user drags an edge: whether this pin can take it. Undefined when no edge is being
   * dragged.
   */
  accepts(node: string, pin: CanvasPin): boolean | undefined;
  /** Writes where a data input of a node takes its value, as one step that can be undone. */
  setInput(node: string, input: string, source: InputSource | null): void;
  /** Writes the settings of a node, as one step that can be undone. */
  setConfig(node: string, config: Readonly<Record<string, unknown>>): void;
  /** Says why a value typed into a node was not written. */
  refuse(message: string): void;
  /** Gives a node the place and size the user dragged its border to, as one step. */
  resize(node: string, box: { x: number; y: number; width: number; height: number }): void;
}

export const CANVAS_VIEW: InjectionKey<CanvasView> = Symbol("canvas view");

/**
 * The state of each node of the graph on the canvas in the run that is going on, or in the last
 * one, by its id on the canvas. The window provides it and each node reads its own, so a new state
 * neither goes through the list of every node nor draws the whole canvas again.
 */
export const RUN_STATUSES: InjectionKey<Readonly<Ref<ReadonlyMap<string, NodeRunStatus>>>> =
  Symbol("run statuses");

/**
 * A sentence under a node of the graph on the canvas, by node id: why the node failed in the run
 * that is replayed. Provided by the view of a report; each node reads its own.
 */
export const RUN_NOTES: InjectionKey<Readonly<Ref<ReadonlyMap<string, string>>>> =
  Symbol("run notes");

/**
 * The warnings of the capture context of the vision nodes of the graph on the canvas, by node id:
 * the sentences of the differences between their picture and a run. Provided by the window; each
 * node reads its own, as it does its run state.
 */
export const CAPTURE_WARNINGS: InjectionKey<Readonly<Ref<ReadonlyMap<string, readonly string[]>>>> =
  Symbol("capture warnings");

/** The node breakpoints of the graph on the canvas, by the id of the box on the canvas. */
export interface CanvasBreakpoints {
  readonly boxes: Readonly<Ref<ReadonlySet<string>>>;
  /** Sets the breakpoint of a node or of a group (`groupNodeId`), or takes it away. */
  toggle(box: string): void;
}

/** Provided by the window; without it the nodes offer no breakpoints. */
export const CANVAS_BREAKPOINTS: InjectionKey<CanvasBreakpoints | undefined> =
  Symbol("breakpoints");

/** How a node differs from the other revision in a compare of two revisions. */
export type NodeDifference = "added" | "removed" | "changed";

/**
 * The difference of each node of the graph on the canvas, by the id of its box. Provided by the
 * compare of two revisions; each node reads its own.
 */
export const NODE_DIFFERENCES: InjectionKey<Readonly<Ref<ReadonlyMap<string, NodeDifference>>>> =
  Symbol("node differences");
