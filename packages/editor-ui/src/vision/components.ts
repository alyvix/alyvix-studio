// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The components of a `vision.object` node as its config holds them, for the drawing surface.

import type { Node } from "@alyvix/graph-model";
import type { Rect, Region, SurfaceComponent } from "./surface.js";

export const VISION_OBJECT = "vision.object";

/** What a new image component starts with, as in the designer of Alyvix 4. */
const IMAGE_DEFAULTS = { threshold: 0.9, colors: true };

function isRect(value: unknown): value is Rect {
  if (typeof value !== "object" || value === null) return false;
  const rect = value as Record<string, unknown>;
  return ["x", "y", "width", "height"].every((side) => Number.isInteger(rect[side]));
}

/** Enough of a component for the surface to draw it; the runtime checks the whole config. */
function isComponent(value: unknown): value is SurfaceComponent {
  if (typeof value !== "object" || value === null) return false;
  const component = value as Record<string, unknown>;
  const region = component["region"] as { rect?: unknown; unlimited?: unknown } | undefined;
  return (
    typeof component["id"] === "string" &&
    typeof component["type"] === "string" &&
    isRect(component["rect"]) &&
    (region === undefined ||
      (typeof region === "object" && isRect(region.rect) && typeof region.unlimited === "object"))
  );
}

/**
 * The components of a vision node: none when it has none yet, null when its config cannot be
 * read as components (the surface then shows nothing to change).
 */
export function componentsOf(node: Node): readonly SurfaceComponent[] | null {
  const components: unknown = node.config?.["components"];
  if (components === undefined) return [];
  return Array.isArray(components) && components.every(isComponent) ? components : null;
}

/**
 * A new component of a node: an image, whose template is a file of the test case named by the
 * node and the component.
 */
export function newImageComponent(
  node: string,
): (id: string, rect: Rect, region: Region | undefined) => SurfaceComponent {
  return (id, rect, region) => ({
    id,
    type: "image",
    rect,
    ...(region !== undefined && { region }),
    image: { template: `${node}_${id}.png`, ...IMAGE_DEFAULTS },
  });
}
