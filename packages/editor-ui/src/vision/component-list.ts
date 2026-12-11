// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The rules of the component list of a `vision.object` node: what each action of a row makes of
// the components. No user interface: every function takes the components as they are and gives
// new ones, or the same list when the action does not apply.

import { MAIN_MODIFIER } from "../platform.js";
import { imageSettings, type RectanglePreset, type VisionComponent } from "./components.js";
import {
  defaultRegion,
  freshId,
  MIN_SIZE,
  regionRect,
  type Rect,
  type Size,
  type SurfaceComponent,
} from "./surface.js";

/** What a row of the list can do, in the order of its menu. */
export type ListAction =
  | "new"
  | "remove"
  | "duplicate"
  | "image"
  | "rectangle"
  | "text"
  | "main"
  | "point"
  | "pins"
  | "click"
  | "type"
  | "remove_all";

/** The keys of the actions that have one, written as the shortcuts of the editor are. */
export const ACTION_KEYS: Readonly<Partial<Record<ListAction, string>>> = {
  new: `${MAIN_MODIFIER}+N`,
  remove: `${MAIN_MODIFIER}+X`,
  duplicate: `${MAIN_MODIFIER}+D`,
  image: `${MAIN_MODIFIER}+I`,
  rectangle: `${MAIN_MODIFIER}+R`,
  text: `${MAIN_MODIFIER}+T`,
  main: `${MAIN_MODIFIER}+M`,
};

export type ComponentType = SurfaceComponent["type"];

/** The first language of the text components of the schema. */
const TEXT_SETTINGS = { mode: "read", language: "eng" } as const;
/** The settings of each type: a new type takes the place of all of them. */
const TYPE_SETTINGS: ReadonlySet<string> = new Set(["image", "rectangle", "text"]);

/** The actions that a row offers, in the order of its menu. */
export function actionsOf(components: readonly VisionComponent[], index: number): ListAction[] {
  const component = components[index];
  if (component === undefined) return [];
  const isMain = index === 0;
  const actions: ListAction[] = ["new"];
  // The main goes away only when it is alone.
  if (!isMain || components.length === 1) actions.push("remove");
  actions.push("duplicate");
  for (const type of ["image", "rectangle", "text"] as const) {
    if (component.type !== type && !(isMain && type === "text")) actions.push(type);
  }
  if (!isMain && component.type !== "text") actions.push("main");
  actions.push("point");
  if (!isMain) actions.push("pins");
  actions.push("click", "type", "remove_all");
  return actions;
}

/** The components with one at another place. The main stays first: no sub goes before it. */
export function reordered(
  components: readonly VisionComponent[],
  from: number,
  to: number,
): readonly VisionComponent[] {
  const moving = components[from];
  if (moving === undefined || from === 0 || to < 1 || to >= components.length || to === from) {
    return components;
  }
  const others = components.filter((_, at) => at !== from);
  return [...others.slice(0, to), moving, ...others.slice(to)];
}

/** The rectangle that the largest size of a rectangle component is cut at. */
function limitOf(component: SurfaceComponent, isMain: boolean, picture: Size): Size {
  return isMain || component.region === undefined ? picture : regionRect(component.region, picture);
}

/** The preset that the shape of a new rectangle component says it is. */
export function presetOf({ width, height }: Size): RectanglePreset {
  if (width >= 8 * height && height >= 15 && height <= 50) return "box";
  if (width >= 120 && height >= 120) return "window";
  return "button";
}

/**
 * The sizes that a rectangle component accepts with a preset, as the designer of Alyvix 4 gave
 * them. `limit` is the region of a sub, or the picture for the main.
 */
export function rectangleSettings(
  { width, height }: Size,
  limit: Size,
  preset: RectanglePreset = presetOf({ width, height }),
): NonNullable<SurfaceComponent["rectangle"]> & { readonly preset: RectanglePreset } {
  const half = (size: number): number => size - Math.floor(size / 2);
  switch (preset) {
    case "button":
      return {
        width: { min: Math.max(MIN_SIZE, width - 9), max: width + 9 },
        height: { min: Math.max(MIN_SIZE, height - 9), max: height + 9 },
        preset,
      };
    case "box":
      return {
        width: { min: half(width), max: limit.width },
        height: { min: Math.max(MIN_SIZE, height - 10), max: height + 10 },
        preset,
      };
    case "window":
      return {
        width: { min: half(width), max: limit.width },
        height: { min: half(height), max: limit.height },
        preset,
      };
  }
}

/** A rectangle component with the sizes of a preset; any other component stays as it is. */
export function withPreset(
  components: readonly VisionComponent[],
  index: number,
  preset: RectanglePreset,
  picture: Size,
): readonly VisionComponent[] {
  const component = components[index];
  if (component?.type !== "rectangle") return components;
  const rectangle = rectangleSettings(
    component.rect,
    limitOf(component, index === 0, picture),
    preset,
  );
  return components.map((old, at) => (at === index ? { ...component, rectangle } : old));
}

function sameRect(one: Rect, other: Rect): boolean {
  return (
    one.x === other.x &&
    one.y === other.y &&
    one.width === other.width &&
    one.height === other.height
  );
}

/**
 * The components after a gesture on the picture: a rectangle component with a preset whose box
 * changed gets the sizes of its preset again, as the designer of Alyvix 4 did.
 */
export function withPresetsAgain(
  before: readonly VisionComponent[],
  after: readonly VisionComponent[],
  picture: Size,
): readonly VisionComponent[] {
  let result = after;
  for (const [index, component] of after.entries()) {
    const preset = component.rectangle?.preset;
    const old = before.find(({ id }) => id === component.id);
    if (preset !== undefined && old !== undefined && !sameRect(old.rect, component.rect)) {
      result = withPreset(result, index, preset, picture);
    }
  }
  return result;
}

/** A component without the settings of its type. */
function withoutTypeSettings(component: VisionComponent): VisionComponent {
  // Only the optional settings of the types are left out.
  return Object.fromEntries(
    Object.entries(component).filter(([name]) => !TYPE_SETTINGS.has(name)),
  ) as VisionComponent;
}

/** A component of another type, with the first settings of that type ("Detect as"). */
function ofType(
  component: VisionComponent,
  type: ComponentType,
  isMain: boolean,
  node: string,
  picture: Size,
): VisionComponent {
  const base = { ...withoutTypeSettings(component), type };
  switch (type) {
    case "image":
      return { ...base, image: imageSettings(node, component.id) };
    case "rectangle":
      return {
        ...base,
        rectangle: rectangleSettings(component.rect, limitOf(component, isMain, picture)),
      };
    case "text":
      return { ...base, text: TEXT_SETTINGS };
  }
}

/** The components with one of another type. The main cannot be a text. */
export function withType(
  components: readonly VisionComponent[],
  index: number,
  type: ComponentType,
  node: string,
  picture: Size,
): readonly VisionComponent[] {
  const component = components[index];
  if (component === undefined || component.type === type || (index === 0 && type === "text")) {
    return components;
  }
  const changed = ofType(component, type, index === 0, node, picture);
  return components.map((old, at) => (at === index ? changed : old));
}

/**
 * The components with a copy of one right after it: a new id, the same box, region and settings.
 * An image copy has a template file of its own. A copy of the main is a sub with the default
 * region, right after the main.
 */
export function duplicated(
  components: readonly VisionComponent[],
  index: number,
  node: string,
  picture: Size,
): readonly VisionComponent[] {
  const original = components[index];
  if (original === undefined) return components;
  const id = freshId(components);
  const copy: VisionComponent = {
    ...original,
    id,
    ...(original.image !== undefined && {
      image: { ...original.image, template: imageSettings(node, id).template },
    }),
    ...(index === 0 && { region: defaultRegion(original.rect, picture) }),
  };
  return [...components.slice(0, index + 1), copy, ...components.slice(index + 1)];
}

/**
 * The components with a sub as the main and the main in its place. The new main has no region;
 * the old one gets the default region. A text cannot be the main.
 */
export function asMain(
  components: readonly VisionComponent[],
  index: number,
  picture: Size,
): readonly VisionComponent[] {
  const [main] = components;
  const sub = components[index];
  if (main === undefined || sub === undefined || index === 0 || sub.type === "text") {
    return components;
  }
  // Only the optional region is left out.
  const promoted = Object.fromEntries(
    Object.entries(sub).filter(([name]) => name !== "region"),
  ) as VisionComponent;
  const demoted = { ...main, region: defaultRegion(main.rect, picture) };
  return components.map((old, at) => (at === 0 ? promoted : at === index ? demoted : old));
}

/** The components with the outputs of a sub shown as pins of the node, or not. */
export function withPins(
  components: readonly VisionComponent[],
  index: number,
  shown: boolean,
): readonly VisionComponent[] {
  const sub = components[index];
  if (index === 0 || sub === undefined) return components;
  return components.map((old, at) => (at === index ? { ...sub, expose_pins: shown } : old));
}
