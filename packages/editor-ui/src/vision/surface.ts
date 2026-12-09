// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The geometry of the drawing surface of a `vision.object` node: what is under the pointer, and
// what each gesture of the user makes of the components. No canvas and no user interface: every
// function takes the components as they are and gives new ones. All coordinates are whole pixels
// of the picture; only `hitTest` knows the zoom, because its zones are measured on the screen.

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Point, Size {}

export const SIDES = ["left", "up", "right", "down"] as const;
export type Side = (typeof SIDES)[number];

/** The sides of a region that reach the edge of the picture, whatever its size is. */
export type Unlimited = Readonly<Record<Side, boolean>>;

/** The region of interest of a sub: where it is looked for, around the place it was drawn at. */
export interface Region {
  readonly rect: Rect;
  readonly unlimited: Unlimited;
}

interface Range {
  readonly min: number;
  readonly max: number;
}

/**
 * What the surface reads and changes of a component of a `vision.object` node. The first
 * component of a node is the main, the others are subs; only a sub has a region. The other
 * properties of a component (its name, the settings of its type) pass through unchanged.
 */
export interface SurfaceComponent {
  readonly id: string;
  readonly type: "image" | "rectangle" | "text";
  readonly rect: Rect;
  /** The interaction point, from the top left corner of the rectangle. Missing: the center. */
  readonly point?: { readonly dx: number; readonly dy: number };
  readonly region?: Region;
  /** The sizes that a rectangle component accepts. */
  readonly rectangle?: { readonly width: Range; readonly height: Range };
}

/** The smallest width and height of a component, and so of a region. */
export const MIN_SIZE = 4;

/** The sides that each of the eight handles of a rectangle moves: four borders, four corners. */
export const HANDLES = {
  left: ["left"],
  up: ["up"],
  right: ["right"],
  down: ["down"],
  "left-up": ["left", "up"],
  "right-up": ["right", "up"],
  "right-down": ["right", "down"],
  "left-down": ["left", "down"],
} as const satisfies Record<string, readonly Side[]>;
export type Handle = keyof typeof HANDLES;

/** What is under the pointer. A region is found by its borders only. */
export type Hit =
  | { readonly kind: "inside"; readonly index: number }
  | { readonly kind: "border" | "region"; readonly index: number; readonly handle: Handle };

/** A rectangle by the place of its four sides. */
type Edges = Record<Side, number>;

const OPPOSITE: Readonly<Record<Side, Side>> = {
  left: "right",
  up: "down",
  right: "left",
  down: "up",
};

/** Over this size on both sides, on the screen: the border zone, then the inner margin. */
const ZONES = [
  [16, 8, 6],
  [12, 6, 4],
  [8, 4, 2],
  [4, 2, 1],
] as const;

const NOT_UNLIMITED: Unlimited = { left: false, up: false, right: false, down: false };

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

function edgesOf(rect: Rect): Edges {
  return { left: rect.x, up: rect.y, right: rect.x + rect.width, down: rect.y + rect.height };
}

function rectOf(edges: Edges): Rect {
  return {
    x: edges.left,
    y: edges.up,
    width: edges.right - edges.left,
    height: edges.down - edges.up,
  };
}

/** Left and up are the low sides of their axis. */
function isLow(side: Side): boolean {
  return side === "left" || side === "up";
}

function isUpright(side: Side): boolean {
  return side === "left" || side === "right";
}

/** The coordinate of a point that a side is compared with. */
function along(side: Side, point: Point): number {
  return Math.round(isUpright(side) ? point.x : point.y);
}

/** Where the picture ends on a side. */
function edgeOfPicture(side: Side, picture: Size): number {
  if (isLow(side)) return 0;
  return side === "right" ? picture.width : picture.height;
}

/** The part of a rectangle that is on the picture. */
function onPicture(rect: Rect, picture: Size): Rect {
  const edges = edgesOf(rect);
  for (const side of SIDES) {
    edges[side] = clamp(edges[side], 0, isUpright(side) ? picture.width : picture.height);
  }
  return rectOf(edges);
}

/** The components with another one at `index`. */
function replaced<C>(components: readonly C[], index: number, component: C): C[] {
  return components.map((old, at) => (at === index ? component : old));
}

/**
 * A component at another place or with another size, and its region with it. The interaction
 * point stays where it is on the picture.
 */
function withGeometry<C extends SurfaceComponent>(component: C, rect: Rect, region?: Rect): C {
  const { point } = component;
  return {
    ...component,
    rect,
    ...(point !== undefined && {
      point: {
        dx: point.dx - (rect.x - component.rect.x),
        dy: point.dy - (rect.y - component.rect.y),
      },
    }),
    ...(component.region !== undefined &&
      region !== undefined && { region: { ...component.region, rect: region } }),
  };
}

/** The rectangle of a region on a picture: an unlimited side is at the edge of the picture. */
export function regionRect(region: Region, picture: Size): Rect {
  const edges = edgesOf(region.rect);
  for (const side of SIDES) {
    if (region.unlimited[side]) edges[side] = edgeOfPicture(side, picture);
  }
  return rectOf(edges);
}

/**
 * The region that a new sub gets: its rectangle with a margin on each side, cut at the picture.
 * The margin grows with the picture and with the component.
 */
export function defaultRegion(rect: Rect, picture: Size): Region {
  const ofPicture = Math.ceil(0.0125 * Math.min(picture.width, picture.height));
  const ofComponent = Math.ceil(0.2 * Math.min(rect.width, rect.height));
  const margin = Math.ceil((ofPicture + ofComponent) / 2);
  const around = {
    x: rect.x - margin,
    y: rect.y - margin,
    width: rect.width + 2 * margin,
    height: rect.height + 2 * margin,
  };
  return { rect: onPicture(around, picture), unlimited: NOT_UNLIMITED };
}

/** The border zone and the inner margin of a rectangle, in pixels of the picture. */
function zones(size: Size, zoom: number): { border: number; inner: number } {
  const small = Math.min(size.width, size.height) * zoom;
  const [, border, inner] = ZONES.find(([over]) => small > over) ?? [0, 1, 0];
  return { border: border / zoom, inner: inner / zoom };
}

/** The sides of a rectangle that a point is near, within `zone`. */
function sidesNear(edges: Edges, point: Point, zone: number, skip: Unlimited): Side[] {
  const acrossX = point.x > edges.left - zone && point.x < edges.right + zone;
  const acrossY = point.y > edges.up - zone && point.y < edges.down + zone;
  return SIDES.filter((side) => {
    const distance = Math.abs((isUpright(side) ? point.x : point.y) - edges[side]);
    return !skip[side] && distance < zone && (isUpright(side) ? acrossY : acrossX);
  });
}

/** The handle that moves the sides a point is near: a corner when it is near two. */
function handleOf(sides: readonly Side[]): Handle | null {
  const upright = sides.includes("left") ? "left" : sides.includes("right") ? "right" : null;
  const level = sides.includes("up") ? "up" : sides.includes("down") ? "down" : null;
  if (upright !== null && level !== null) return `${upright}-${level}`;
  return upright ?? level;
}

/**
 * What is at a point of the picture. The zones have a size on the screen, so `zoom` (screen
 * pixels for one pixel of the picture) makes them smaller on the picture. Inside a component
 * wins over its own borders; a border of any component wins over the inside of another one;
 * among several, the component that comes last in the list.
 */
export function hitTest(
  components: readonly SurfaceComponent[],
  point: Point,
  zoom: number,
  picture: Size,
): Hit | null {
  let inside: Hit | null = null;
  let edge: Hit | null = null;
  for (const [index, component] of components.entries()) {
    const rect = edgesOf(component.rect);
    const { border, inner } = zones(component.rect, zoom);
    if (
      point.x > rect.left + inner &&
      point.x < rect.right - inner &&
      point.y > rect.up + inner &&
      point.y < rect.down - inner
    ) {
      inside = { kind: "inside", index };
      continue;
    }
    if (index > 0 && component.region !== undefined) {
      const region = regionRect(component.region, picture);
      const near = sidesNear(
        edgesOf(region),
        point,
        zones(region, zoom).border,
        component.region.unlimited,
      );
      const handle = handleOf(near);
      if (handle !== null) {
        edge = { kind: "region", index, handle };
        continue;
      }
    }
    const handle = handleOf(sidesNear(rect, point, border, NOT_UNLIMITED));
    if (handle !== null) edge = { kind: "border", index, handle };
  }
  return edge ?? inside;
}

/** The pointer that says what a press would do there. */
export function cursorOf(hit: Hit | null): string {
  if (hit === null) return "crosshair";
  if (hit.kind === "inside") return "move";
  const [side, second]: readonly Side[] = HANDLES[hit.handle];
  if (side !== undefined && second === undefined) {
    return isUpright(side) ? "ew-resize" : "ns-resize";
  }
  return hit.handle === "left-up" || hit.handle === "right-down" ? "nwse-resize" : "nesw-resize";
}

/**
 * The rectangle of a drag from one point to another, in any direction, cut at the picture. Null
 * when it is smaller than a component can be: such a drag draws nothing.
 */
export function drawnRect(from: Point, to: Point, picture: Size): Rect | null {
  const rect = onPicture(
    {
      x: Math.round(Math.min(from.x, to.x)),
      y: Math.round(Math.min(from.y, to.y)),
      width: Math.round(Math.abs(to.x - from.x)),
      height: Math.round(Math.abs(to.y - from.y)),
    },
    picture,
  );
  return rect.width < MIN_SIZE || rect.height < MIN_SIZE ? null : rect;
}

/** An id that no component has yet: `c1`, `c2` and so on. */
export function freshId(components: readonly SurfaceComponent[]): string {
  const used = new Set(components.map((component) => component.id));
  let number = 1;
  while (used.has(`c${number}`)) number += 1;
  return `c${number}`;
}

/**
 * The components with a new one at the end, for a rectangle that was drawn. The first component
 * is the main; each next one is a sub and gets its default region. `create` gives the new
 * component its type and the settings of the type.
 */
export function withDrawn<C extends SurfaceComponent>(
  components: readonly C[],
  rect: Rect,
  picture: Size,
  create: (id: string, rect: Rect, region: Region | undefined) => C,
): C[] {
  const region = components.length === 0 ? undefined : defaultRegion(rect, picture);
  return [...components, create(freshId(components), rect, region)];
}

/**
 * A component moved by `delta` from where it is. It stays inside the picture; its region moves
 * with it and is cut at the picture.
 */
export function moved<C extends SurfaceComponent>(
  components: readonly C[],
  index: number,
  delta: Point,
  picture: Size,
): readonly C[] {
  const component = components[index];
  if (component === undefined) return components;
  const { rect, region } = component;
  const x = clamp(rect.x + Math.round(delta.x), 0, picture.width - rect.width);
  const y = clamp(rect.y + Math.round(delta.y), 0, picture.height - rect.height);
  const carried =
    region === undefined
      ? undefined
      : onPicture(
          { ...region.rect, x: region.rect.x + x - rect.x, y: region.rect.y + y - rect.y },
          picture,
        );
  return replaced(components, index, withGeometry(component, { ...rect, x, y }, carried));
}

/**
 * A component after a border or a corner of it was dragged to a point. It keeps its smallest
 * size and stays on the picture. A side that is pulled past the region takes the region with it.
 */
export function resized<C extends SurfaceComponent>(
  components: readonly C[],
  index: number,
  handle: Handle,
  to: Point,
  picture: Size,
): readonly C[] {
  const component = components[index];
  if (component === undefined) return components;
  const rect = edgesOf(component.rect);
  const region = component.region === undefined ? undefined : edgesOf(component.region.rect);
  for (const side of HANDLES[handle]) {
    const opposite = rect[OPPOSITE[side]];
    if (isLow(side)) {
      rect[side] = clamp(along(side, to), 0, opposite - MIN_SIZE);
      if (region !== undefined) region[side] = Math.min(region[side], rect[side]);
    } else {
      rect[side] = clamp(along(side, to), opposite + MIN_SIZE, edgeOfPicture(side, picture));
      if (region !== undefined) region[side] = Math.max(region[side], rect[side]);
    }
  }
  return replaced(
    components,
    index,
    withGeometry(component, rectOf(rect), region === undefined ? undefined : rectOf(region)),
  );
}

/**
 * A sub after a border or a corner of its region was dragged to a point. An unlimited side does
 * not move. A side that is pushed past the component makes the component smaller, down to its
 * smallest size; then both stop.
 */
export function regionResized<C extends SurfaceComponent>(
  components: readonly C[],
  index: number,
  handle: Handle,
  to: Point,
  picture: Size,
): readonly C[] {
  const component = components[index];
  if (component?.region === undefined) return components;
  const rect = edgesOf(component.rect);
  const region = edgesOf(component.region.rect);
  for (const side of HANDLES[handle]) {
    if (component.region.unlimited[side]) continue;
    const opposite = rect[OPPOSITE[side]];
    if (isLow(side)) {
      region[side] = clamp(along(side, to), 0, opposite - MIN_SIZE);
      rect[side] = Math.max(rect[side], region[side]);
    } else {
      region[side] = clamp(along(side, to), opposite + MIN_SIZE, edgeOfPicture(side, picture));
      rect[side] = Math.min(rect[side], region[side]);
    }
  }
  return replaced(components, index, withGeometry(component, rectOf(rect), rectOf(region)));
}

/** A sub with one side of its region unlimited, or limited again. */
export function withUnlimited<C extends SurfaceComponent>(
  components: readonly C[],
  index: number,
  side: Side,
  unlimited = true,
): readonly C[] {
  const component = components[index];
  if (component?.region === undefined || component.region.unlimited[side] === unlimited) {
    return components;
  }
  const region = {
    ...component.region,
    unlimited: { ...component.region.unlimited, [side]: unlimited },
  };
  return replaced(components, index, { ...component, region });
}

/** A sub with its default region again, no side unlimited. */
export function withDefaultRegion<C extends SurfaceComponent>(
  components: readonly C[],
  index: number,
  picture: Size,
): readonly C[] {
  const component = components[index];
  if (component?.region === undefined) return components;
  return replaced(components, index, {
    ...component,
    region: defaultRegion(component.rect, picture),
  });
}

/** The components without one. The main goes away only when it is alone. */
export function without<C extends SurfaceComponent>(
  components: readonly C[],
  index: number,
): readonly C[] {
  if (index === 0 && components.length > 1) return components;
  return components.filter((_, at) => at !== index);
}

/** Where the interaction point of a component is on the picture. */
export function pointOf(component: SurfaceComponent): Point {
  const { rect, point } = component;
  return {
    x: rect.x + (point?.dx ?? Math.floor(rect.width / 2)),
    y: rect.y + (point?.dy ?? Math.floor(rect.height / 2)),
  };
}

/** A component with its interaction point at a place of the picture; null: at its center again. */
export function withPoint<C extends SurfaceComponent>(
  components: readonly C[],
  index: number,
  at: Point | null,
): readonly C[] {
  const component = components[index];
  if (component === undefined) return components;
  if (at === null) {
    if (component.point === undefined) return components;
    const others = Object.entries(component).filter(([name]) => name !== "point");
    // Only the optional point was taken away.
    return replaced(components, index, Object.fromEntries(others) as C);
  }
  const point = {
    dx: Math.round(at.x) - component.rect.x,
    dy: Math.round(at.y) - component.rect.y,
  };
  return replaced(components, index, { ...component, point });
}

/**
 * The smallest and the largest size that a rectangle component accepts, as two boxes around its
 * center. The largest one is cut at the region of a sub, at the picture for the main. Null for
 * a component that is no rectangle.
 */
export function sizeRange(
  component: SurfaceComponent,
  picture: Size,
): { readonly smallest: Rect; readonly largest: Rect } | null {
  if (component.type !== "rectangle" || component.rectangle === undefined) return null;
  const { rect, region, rectangle } = component;
  const around = (width: number, height: number): Rect => ({
    x: Math.round(rect.x + (rect.width - width) / 2),
    y: Math.round(rect.y + (rect.height - height) / 2),
    width,
    height,
  });
  const limit = region === undefined ? { x: 0, y: 0, ...picture } : regionRect(region, picture);
  const largest = edgesOf(around(rectangle.width.max, rectangle.height.max));
  const allowed = edgesOf(limit);
  for (const side of SIDES) {
    largest[side] = isLow(side)
      ? Math.max(largest[side], allowed[side])
      : Math.min(largest[side], allowed[side]);
  }
  return {
    smallest: around(rectangle.width.min, rectangle.height.min),
    largest: rectOf(largest),
  };
}

/** The smallest of the proposed boxes that a point is in. */
export function suggestionAt(suggestions: readonly Rect[], point: Point): Rect | null {
  let found: Rect | null = null;
  for (const box of suggestions) {
    const holds =
      point.x >= box.x &&
      point.x < box.x + box.width &&
      point.y >= box.y &&
      point.y < box.y + box.height;
    if (holds && (found === null || box.width * box.height < found.width * found.height)) {
      found = box;
    }
  }
  return found;
}
