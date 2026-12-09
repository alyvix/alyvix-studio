// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { builtinCatalog } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import {
  actionsOf,
  asMain,
  duplicated,
  presetOf,
  rectangleSettings,
  reordered,
  withPins,
  withPreset,
  withPresetsAgain,
  withType,
} from "./component-list.js";
import {
  newImageComponent,
  TEXT_EXTRACTS,
  TEXT_LANGUAGES,
  TEXT_MODES,
  type VisionComponent,
} from "./components.js";
import { defaultRegion, moved, resized, withDrawn, without } from "./surface.js";

const picture = { width: 800, height: 500 };
const create = newImageComponent("n2");

/** A main and `subs` subs, each 50 by 30, in a row. */
function drawn(subs: number): readonly VisionComponent[] {
  let components = withDrawn([], { x: 20, y: 20, width: 120, height: 60 }, picture, create);
  for (let index = 0; index < subs; index++) {
    const rect = { x: 30 + index * 75, y: 140, width: 50, height: 30 };
    components = withDrawn(components, rect, picture, create);
  }
  return components;
}

const ids = (components: readonly VisionComponent[]): string[] => components.map(({ id }) => id);

test("a sub goes to another place of the list, and the main stays first", () => {
  const components = drawn(3);
  expect(ids(reordered(components, 3, 1))).toEqual(["c1", "c4", "c2", "c3"]);
  expect(ids(reordered(components, 1, 3))).toEqual(["c1", "c3", "c4", "c2"]);
  // Nothing goes before the main, the main does not move, and a place out of the list is none.
  expect(reordered(components, 2, 0)).toBe(components);
  expect(reordered(components, 0, 2)).toBe(components);
  expect(reordered(components, 1, 4)).toBe(components);
  expect(reordered(components, 2, 2)).toBe(components);
});

test("a row offers what fits its component, and the main only what a main can do", () => {
  const components = withType(drawn(2), 2, "text", "n2", picture);
  expect(actionsOf(components, 0)).toEqual([
    "new",
    "duplicate",
    "rectangle",
    "point",
    "click",
    "type",
    "remove_all",
  ]);
  expect(actionsOf(components, 1)).toEqual([
    "new",
    "remove",
    "duplicate",
    "rectangle",
    "text",
    "main",
    "point",
    "pins",
    "click",
    "type",
    "remove_all",
  ]);
  // A text is not offered as the main.
  expect(actionsOf(components, 2)).toEqual([
    "new",
    "remove",
    "duplicate",
    "image",
    "rectangle",
    "point",
    "pins",
    "click",
    "type",
    "remove_all",
  ]);
  // A main that is alone can be removed.
  expect(actionsOf(drawn(0), 0)).toContain("remove");
  expect(actionsOf(components, 3)).toEqual([]);
});

test("remove takes a sub away, and the main only when it is alone", () => {
  const components = drawn(2);
  expect(ids(without(components, 1))).toEqual(["c1", "c3"]);
  expect(without(components, 0)).toBe(components);
  expect(without(drawn(0), 0)).toEqual([]);
});

test("a copy comes right after its original, with a new id and a template of its own", () => {
  const components = withPins(drawn(2), 1, true);
  const copied = duplicated(components, 1, "n2", picture);
  expect(ids(copied)).toEqual(["c1", "c2", "c4", "c3"]);
  const [, original, copy] = copied;
  expect(copy).toEqual({
    ...original,
    id: "c4",
    image: { template: "n2_c4.png", threshold: 0.9, colors: true },
  });

  // A copy of the main is a sub, right after the main, with the default region.
  const ofMain = duplicated(components, 0, "n2", picture);
  expect(ids(ofMain)).toEqual(["c1", "c4", "c2", "c3"]);
  expect(ofMain[1]?.region).toEqual(
    defaultRegion({ x: 20, y: 20, width: 120, height: 60 }, picture),
  );
  expect(duplicated(components, 5, "n2", picture)).toBe(components);
});

test("set as main: the sub and the main change places, and only the sub keeps a region", () => {
  const components = drawn(2);
  const swapped = asMain(components, 2, picture);
  expect(ids(swapped)).toEqual(["c3", "c2", "c1"]);
  expect(swapped[0]).not.toHaveProperty("region");
  expect(swapped[0]?.rect).toEqual(components[2]?.rect);
  expect(swapped[2]?.region).toEqual(
    defaultRegion({ x: 20, y: 20, width: 120, height: 60 }, picture),
  );
  // Not for the main itself, nor for a text.
  expect(asMain(components, 0, picture)).toBe(components);
  const text = withType(components, 1, "text", "n2", picture);
  expect(asMain(text, 1, picture)).toBe(text);
});

test("detect as: the settings of the old type go away, the new type gets its first settings", () => {
  const components = drawn(1);
  const text = withType(components, 1, "text", "n2", picture);
  expect(text[1]).toEqual({
    id: "c2",
    type: "text",
    rect: components[1]?.rect,
    region: components[1]?.region,
    text: { mode: "read", language: "eng" },
  });
  // A rectangle gets the preset of its shape, its largest size cut at its region.
  const rectangle = withType(text, 1, "rectangle", "n2", picture);
  expect(rectangle[1]).not.toHaveProperty("text");
  expect(rectangle[1]?.rectangle).toEqual({
    width: { min: 41, max: 59 },
    height: { min: 21, max: 39 },
    preset: "button",
  });
  const image = withType(rectangle, 1, "image", "n2", picture);
  expect(image).toEqual(components);
  // The main is no text; the same type changes nothing.
  expect(withType(components, 0, "text", "n2", picture)).toBe(components);
  expect(withType(components, 1, "image", "n2", picture)).toBe(components);
});

test("the text settings use the first language of the schema", () => {
  const schema = JSON.stringify(builtinCatalog.get("vision.object")?.config_schema);
  expect(schema).toContain('"language":{"enum":["eng"');
});

test.each([
  ["a long and low box", { width: 400, height: 30 }, "box"],
  ["too low for a box", { width: 400, height: 14 }, "button"],
  ["too high for a box", { width: 450, height: 51 }, "button"],
  ["a large window", { width: 120, height: 120 }, "window"],
  ["anything else", { width: 119, height: 300 }, "button"],
] as const)("the shape says the preset of a rectangle: %s", (_what, size, preset) => {
  expect(presetOf(size)).toBe(preset);
});

test("each preset gives the sizes of the designer of Alyvix 4", () => {
  const limit = { width: 300, height: 200 };
  expect(rectangleSettings({ width: 10, height: 11 }, limit)).toEqual({
    width: { min: 4, max: 19 },
    height: { min: 4, max: 20 },
    preset: "button",
  });
  expect(rectangleSettings({ width: 241, height: 30 }, limit)).toEqual({
    width: { min: 121, max: 300 },
    height: { min: 20, max: 40 },
    preset: "box",
  });
  expect(rectangleSettings({ width: 121, height: 151 }, limit)).toEqual({
    width: { min: 61, max: 300 },
    height: { min: 76, max: 200 },
    preset: "window",
  });
  // A preset chosen by the user, not by the shape.
  expect(rectangleSettings({ width: 10, height: 11 }, limit, "box").height).toEqual({
    min: 4,
    max: 21,
  });
});

test("show as pins sets the flag of a sub, never of the main", () => {
  const components = drawn(1);
  expect(withPins(components, 1, true)[1]?.expose_pins).toBe(true);
  expect(withPins(components, 1, false)[1]?.expose_pins).toBe(false);
  expect(withPins(components, 0, true)).toBe(components);
});

test("a preset button gives a rectangle the sizes of that preset, and nothing to another type", () => {
  const components = withType(drawn(1), 1, "rectangle", "n2", picture);
  const region = components[1]?.region?.rect;
  const boxed = withPreset(components, 1, "box", picture);
  expect(boxed[1]?.rectangle).toEqual({
    width: { min: 25, max: region?.width },
    height: { min: 20, max: 40 },
    preset: "box",
  });
  // The main reaches the edge of the picture.
  const main = withType(components, 0, "rectangle", "n2", picture);
  expect(withPreset(main, 0, "window", picture)[0]?.rectangle?.width.max).toBe(800);
  expect(withPreset(components, 0, "box", picture)).toBe(components);
});

test("a gesture that changes the box of a rectangle with a preset applies the preset again", () => {
  const components = withType(drawn(2), 1, "rectangle", "n2", picture);
  const larger = resized(components, 1, "right", { x: 110, y: 150 }, picture);
  expect(larger[1]?.rect.width).toBe(80);
  expect(withPresetsAgain(components, larger, picture)[1]?.rectangle).toEqual({
    width: { min: 71, max: 89 },
    height: { min: 21, max: 39 },
    preset: "button",
  });
  // An image, a rectangle whose box did not change, and one without a preset stay as they are.
  const image = moved(components, 2, { x: 5, y: 0 }, picture);
  expect(withPresetsAgain(components, image, picture)).toBe(image);
  const typed = larger.map((component, index) =>
    index === 1 && component.rectangle !== undefined
      ? {
          ...component,
          rectangle: { width: component.rectangle.width, height: component.rectangle.height },
        }
      : component,
  );
  expect(withPresetsAgain(components, typed, picture)).toBe(typed);
});

test("the settings of a text offer the values of the schema", () => {
  const schema = builtinCatalog.get("vision.object")?.config_schema as unknown as {
    properties: { components: { items: { properties: { text: { properties: object } } } } };
  };
  const text = schema.properties.components.items.properties.text.properties;
  expect(text).toMatchObject({
    mode: { enum: [...TEXT_MODES] },
    language: { enum: [...TEXT_LANGUAGES] },
    extract: { enum: [...TEXT_EXTRACTS] },
  });
});
