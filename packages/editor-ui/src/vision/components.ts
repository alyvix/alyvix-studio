// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The components of a `vision.object` node as its config holds them, for the drawing surface and
// the component list, and what the node shows of them on the canvas.

import { freeId, type Command, type GraphView, type Node } from "@alyvix/graph-model";
import type { Rect, Region, SurfaceComponent } from "./surface.js";

export const VISION_OBJECT = "vision.object";
const CLICK_AT = "vision.click_at";
const TYPE_KEYS = "vision.type_keys";

/** The values of the settings of a text component, as the config schema of the node lists them. */
export const TEXT_MODES = ["read", "check", "extract"] as const;
export const TEXT_LANGUAGES = ["eng", "deu", "fra", "ita"] as const;
export const TEXT_EXTRACTS = ["number", "date", "time", "pattern_group"] as const;

export type RectanglePreset = "button" | "box" | "window";

/** A component as the list reads and writes it; the runtime checks the whole config. */
export interface VisionComponent extends SurfaceComponent {
  readonly name?: string;
  /** A sub shows its outputs as pins of the node on the canvas. */
  readonly expose_pins?: boolean;
  readonly image?: ImageSettings;
  /** The preset is kept, so it is applied again when the box changes. */
  readonly rectangle?: NonNullable<SurfaceComponent["rectangle"]> & {
    readonly preset?: RectanglePreset;
  };
  readonly text?: TextSettings;
}

interface ImageSettings {
  readonly template: string;
  readonly threshold: number;
  readonly colors: boolean;
}

interface TextSettings {
  readonly mode: (typeof TEXT_MODES)[number];
  readonly language: string;
  readonly pattern?: string;
  readonly extract?: (typeof TEXT_EXTRACTS)[number];
}

/**
 * The outputs that a sub can have, after its id (see the descriptor): `<id>_area` and
 * `<id>_point` for every sub, `<id>_scraped` for a text and `<id>_extracted` for a text in the
 * mode extract.
 */
const SUB_OUTPUTS = ["area", "point", "scraped", "extracted"] as const;
const NO_PINS: ReadonlySet<string> = new Set();

export function isRect(value: unknown): value is Rect {
  if (typeof value !== "object" || value === null) return false;
  const rect = value as Record<string, unknown>;
  return ["x", "y", "width", "height"].every((side) => Number.isInteger(rect[side]));
}

/** Enough of a component for the surface and the list to show it. */
function isComponent(value: unknown): value is VisionComponent {
  if (typeof value !== "object" || value === null) return false;
  const component = value as Record<string, unknown>;
  const region = component["region"] as { rect?: unknown; unlimited?: unknown } | undefined;
  return (
    typeof component["id"] === "string" &&
    typeof component["type"] === "string" &&
    isRect(component["rect"]) &&
    ["undefined", "string"].includes(typeof component["name"]) &&
    ["undefined", "boolean"].includes(typeof component["expose_pins"]) &&
    (region === undefined ||
      (typeof region === "object" && isRect(region.rect) && typeof region.unlimited === "object"))
  );
}

/**
 * The components of a vision node: none when it has none yet, null when its config cannot be
 * read as components (the surface then shows nothing to change).
 */
export function componentsOf(node: Node): readonly VisionComponent[] | null {
  const components: unknown = node.config?.["components"];
  if (components === undefined) return [];
  return Array.isArray(components) && components.every(isComponent) ? components : null;
}

/** The settings of an image component, as in the designer of Alyvix 3: a file of the test case. */
export function imageSettings(node: string, component: string): ImageSettings {
  return { template: `${node}_${component}.png`, threshold: 0.9, colors: true };
}

/** A new component of a node: an image. */
export function newImageComponent(
  node: string,
): (id: string, rect: Rect, region: Region | undefined) => VisionComponent {
  return (id, rect, region) => ({
    id,
    type: "image",
    rect,
    ...(region !== undefined && { region }),
    image: imageSettings(node, id),
  });
}

/**
 * The output pins of a node that the canvas leaves out: those of each sub that is not shown as
 * pins. A pin with an edge is drawn anyway, so that no edge ends at nothing.
 */
export function hiddenPins(node: Node): ReadonlySet<string> {
  if (node.type !== VISION_OBJECT) return NO_PINS;
  const hidden = (componentsOf(node) ?? [])
    .slice(1)
    .filter((sub) => sub.expose_pins !== true)
    .flatMap(({ id }) => SUB_OUTPUTS.map((output) => `${id}_${output}`));
  return new Set(hidden);
}

/** An output of a node that has an edge, and the node the edge goes to. */
export interface Connection {
  readonly pin: string;
  readonly to: string;
}

/**
 * The connections that a change takes away from the outputs of a node: the edges that start at
 * a pin the node has no more in `after`. The model takes such an edge away with its pin, so the
 * editor asks first. A sub that becomes an image, for example, loses the text it read.
 */
export function lostConnections(
  before: GraphView,
  after: GraphView | undefined,
  node: string,
): Connection[] {
  const key = ({ from, to }: { from: readonly string[]; to: readonly string[] }): string =>
    [...from, ...to].join(" ");
  const kept = new Set((after?.edgesOfNode(node) ?? []).map(key));
  return before
    .edgesOfNode(node)
    .filter((edge) => edge.from[0] === node && !kept.has(key(edge)))
    .map(({ from, to }) => ({ pin: from[1], to: to[0] }));
}

/** How far from a vision node a node added from its list goes, to the right of it. */
const BESIDE = 360;

/**
 * "Add click here": a click node next to the vision node, its point taken from a component (the
 * main or a sub), and its execution after the vision node when that output is free. One step.
 */
export function clickHereCommands(graph: GraphView, node: string, index: number): Command[] {
  const found = graph.node(node);
  const component = found === undefined ? undefined : componentsOf(found)?.[index];
  if (component === undefined) return [];
  const id = freeId("n", graph.nodes.length, (taken) => graph.node(taken) !== undefined);
  const place = graph.layout?.nodes[node] ?? { x: 0, y: 0 };
  const commands: Command[] = [
    {
      type: "add_node",
      graph: graph.ref,
      node: { id, type: CLICK_AT },
      position: { x: place.x + BESIDE, y: place.y },
    },
    {
      type: "connect",
      graph: graph.ref,
      from: [node, index === 0 ? "main_point" : `${component.id}_point`],
      to: [id, "point"],
    },
  ];
  if (graph.edgesOf({ node, pin: "then", side: "output" }).length === 0) {
    commands.push({ type: "connect", graph: graph.ref, from: [node, "then"], to: [id, "in"] });
  }
  return commands;
}

/**
 * "Add typing here": the click of `clickHereCommands`, then a node that types. Typing goes where
 * the keyboard focus is, so the click on the component comes first. One step.
 */
export function typeHereCommands(graph: GraphView, node: string, index: number): Command[] {
  const click = clickHereCommands(graph, node, index);
  const added = click[0];
  const clicker = added?.type === "add_node" ? added.node.id : undefined;
  if (clicker === undefined) return [];
  const id = freeId(
    "n",
    graph.nodes.length,
    (taken) => taken === clicker || graph.node(taken) !== undefined,
  );
  const place = graph.layout?.nodes[node] ?? { x: 0, y: 0 };
  return [
    ...click,
    {
      type: "add_node",
      graph: graph.ref,
      node: { id, type: TYPE_KEYS },
      position: { x: place.x + 2 * BESIDE, y: place.y },
    },
    { type: "connect", graph: graph.ref, from: [clicker, "then"], to: [id, "in"] },
  ];
}
