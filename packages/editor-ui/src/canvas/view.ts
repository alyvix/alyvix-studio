// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { InjectionKey, Ref } from "vue";
import type { CanvasPin } from "./adapter.js";

/**
 * How the canvas draws a large graph, with its far view.
 * The values come from the advanced settings of the user.
 */
export interface CanvasRendering {
  /** Below `farViewZoom` the nodes are plain boxes: a title, no pins, no data edges. */
  readonly farView: boolean;
  readonly farViewZoom: number;
  /** At a working zoom, only the nodes on screen are in the page. */
  readonly onlyVisibleNodes: boolean;
  /** In the far view, every node stays in the page. */
  readonly farViewKeepsAllNodes: boolean;
}

export const DEFAULT_RENDERING: CanvasRendering = {
  farView: true,
  farViewZoom: 0.35,
  onlyVisibleNodes: true,
  farViewKeepsAllNodes: true,
};

/** What a node needs to know about the canvas it is drawn in. */
export interface CanvasView {
  readonly far: Readonly<Ref<boolean>>;
  /**
   * While the user drags an edge: whether this pin can take it. Undefined when no edge is being
   * dragged.
   */
  accepts(node: string, pin: CanvasPin): boolean | undefined;
}

export const CANVAS_VIEW: InjectionKey<CanvasView> = Symbol("canvas view");
