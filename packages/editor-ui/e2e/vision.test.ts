// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Looks at the component list of a vision node in the browser of Electron, with the mouse and the
// keyboard of a user. The test page (e2e/canvas/vision.html) holds a test case in memory with the
// vision node n2 on a grey picture of 800 by 500 pixels, shown at its real size 100 pixels from
// the left and 50 from the top, and the list to the right of it.

import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterEach, expect, test } from "vitest";
import { SLACK } from "./budget.js";
import type { VisionTest } from "./canvas/vision.js";

const windowProgram = join(import.meta.dirname, "canvas", "window.mjs");
const SURFACE = '[data-test="vision-surface"]';
const LIST = '[data-test="component-list"]';
const MENU = '[data-test="node-menu"]';
// macOS has Command where the other systems have Control.
const MAIN = process.platform === "darwin" ? "Meta" : "Control";
const HINT = '[data-test="vision-hint"]';
/** The button of the question that makes a change with its connections removed. */
const GO = '[data-test="vision-connections-go"]';

let application: ElectronApplication | undefined;
let errors: string[] = [];

async function start(query = ""): Promise<Page> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) env[name] = value;
  }
  env["CANVAS_TEST_PAGE"] = "vision.html";
  env["CANVAS_TEST_QUERY"] = query;
  application = await electron.launch({ args: [windowProgram], env });
  const page = await application.firstWindow();
  errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.waitForFunction(() => window.visionTest !== undefined);
  await page.waitForSelector(row("c1"));
  return page;
}

afterEach(async () => {
  await application?.close();
  application = undefined;
  // Nothing was refused by the security policy, and nothing failed in the page.
  expect(errors).toEqual([]);
});

const row = (id: string): string => `[data-test="component-${id}"]`;
const item = (id: string): string => `${MENU} [data-test="${id}"]`;

const ask = <T>(page: Page, question: (vision: VisionTest) => T): Promise<T> =>
  page.evaluate(`(${question.toString()})(window.visionTest)`) as Promise<T>;

const ids = (page: Page) =>
  ask(page, (vision) => vision.components().map((component) => component.id));
const selected = (page: Page) =>
  page.locator(`${LIST} [aria-selected="true"]`).getAttribute("data-test");
const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("data-test"));

/** A point of the picture as a point of the page. */
const at = (x: number, y: number): [number, number] => [100 + x, 50 + y];

/** Drags with the mouse on the picture, from one point of the picture to another. */
async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await page.mouse.move(...at(...from));
  await page.mouse.down();
  await page.mouse.move(...at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2), { steps: 4 });
  await page.mouse.move(...at(...to), { steps: 4 });
  await page.mouse.up();
}

async function middleOf(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`${selector} is not on the page`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Drags a row with the mouse to the top border of another one. */
async function dragRow(page: Page, from: string, to: string): Promise<void> {
  const start = await middleOf(page, row(from));
  const box = await page.locator(row(to)).boundingBox();
  if (box === null) throw new Error(`${to} is not on the page`);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y + 6, { steps: 2 });
  await page.mouse.move(start.x, box.y + 4, { steps: 6 });
  await page.mouse.up();
}

test("the list shows the main first, then the subs, and a click selects on the picture too", async () => {
  const page = await start();
  expect(
    await page.locator(`${LIST} [role="option"]`).evaluateAll((rows) =>
      rows.map((option) => ({
        name: option.querySelector(".component-list__name")?.textContent,
        main: option.querySelector(".component-list__main")?.textContent?.trim(),
        type: option.querySelector('[role="img"]')?.getAttribute("aria-label"),
        setsize: option.getAttribute("aria-setsize"),
      })),
    ),
  ).toEqual([
    { name: "c1", main: "Main", type: "Image", setsize: "3" },
    { name: "c2", main: undefined, type: "Image", setsize: "3" },
    { name: "c3", main: undefined, type: "Image", setsize: "3" },
  ]);
  // The thumbnail of the main is cut from the picture: the black block is on its left half.
  const dark = await page.locator(`${row("c1")} canvas`).evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d");
    const [red = 255] =
      context?.getImageData(canvas.width * 0.2, canvas.height / 2, 1, 1).data ?? [];
    return red;
  });
  expect(dark).toBeLessThan(40);

  await page.click(row("c2"));
  expect(await selected(page)).toBe("component-c2");
  expect(await focused(page)).toBe("component-list");
  // The picture acts on the same component: the arrow key sets a side of its region unlimited.
  await page.locator(SURFACE).focus();
  await page.keyboard.press("ArrowUp");
  expect(await ask(page, (vision) => vision.components()[1]?.region?.unlimited.up)).toBe(true);
  // Selected on the picture, selected in the list (away from the region of the sub, which now
  // reaches the top of the picture).
  await page.mouse.click(...at(120, 50));
  expect(await selected(page)).toBe("component-c1");

  // The arrow keys of the list choose a row; the list can be hidden and shown again.
  await page.locator(LIST).focus();
  await page.keyboard.press("End");
  expect(await selected(page)).toBe("component-c3");
  await page.keyboard.press("ArrowUp");
  expect(await selected(page)).toBe("component-c2");
  const toggle = page.locator('[data-test="component-list-toggle"]');
  await toggle.click();
  expect(await toggle.getAttribute("aria-expanded")).toBe("false");
  expect(await page.locator(LIST).count()).toBe(0);
  await toggle.click();
  expect(await selected(page)).toBe("component-c2");
});

test("the order of the subs changes by drag and drop and with Alt and the arrows", async () => {
  const page = await start("subs=3");
  await dragRow(page, "c4", "c2");
  expect(await ids(page)).toEqual(["c1", "c4", "c2", "c3"]);
  // Dropped on the main: the row goes right after it, the main stays first.
  await dragRow(page, "c3", "c1");
  expect(await ids(page)).toEqual(["c1", "c3", "c4", "c2"]);
  // The main is not dragged.
  await dragRow(page, "c1", "c2");
  expect(await ids(page)).toEqual(["c1", "c3", "c4", "c2"]);

  // Alt and the arrows move the selected row, and it stays selected.
  await page.click(row("c4"));
  await page.keyboard.press("Alt+ArrowDown");
  expect(await ids(page)).toEqual(["c1", "c3", "c2", "c4"]);
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("Alt+ArrowUp");
  expect(await ids(page)).toEqual(["c1", "c4", "c3", "c2"]);
  expect(await selected(page)).toBe("component-c4");

  // Each move is one step of the undo list; the last Alt+Up, right under the main, was none.
  for (let step = 0; step < 5; step++) {
    expect(await ask(page, (vision) => vision.undo())).toBe(true);
  }
  expect(await ids(page)).toEqual(["c1", "c2", "c3", "c4"]);
});

test("the menu of a row opens with the right button and with the keyboard, and does what it says", async () => {
  const page = await start();
  await page.click(row("c2"), { button: "right" });
  expect(
    await page
      .locator(`${MENU} [role="menuitem"]`)
      .evaluateAll((items) => items.map((menuItem) => menuItem.getAttribute("data-test"))),
  ).toEqual([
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
  expect(await page.locator(item("remove")).getAttribute("aria-keyshortcuts")).toBe(`${MAIN}+X`);
  await expect.poll(() => focused(page)).toBe("new");
  // Escape closes it, and the list has the keyboard again.
  await page.keyboard.press("Escape");
  expect(await page.locator(MENU).count()).toBe(0);
  expect(await focused(page)).toBe("component-list");
  expect(await ask(page, (vision) => vision.closes())).toBe(0);

  // Shift+F10 opens the menu of the selected row; the arrows and Enter choose.
  const choose = async (action: string): Promise<void> => {
    await page.locator(LIST).focus();
    if (process.platform === "darwin") {
      // macOS has no key for the context menu: the mouse opens it there.
      await page.click(`${LIST} [aria-selected="true"]`, { button: "right" });
    } else {
      await page.keyboard.press("Shift+F10");
    }
    await page.waitForSelector(MENU);
    while ((await focused(page)) !== action) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
  };
  await choose("duplicate");
  expect(await ids(page)).toEqual(["c1", "c2", "c4", "c3"]);
  expect(await selected(page)).toBe("component-c4");
  expect(await ask(page, (vision) => vision.components()[2]?.image?.template)).toBe("n2_c4.png");

  await choose("text");
  expect(await ask(page, (vision) => vision.components()[2])).toMatchObject({
    type: "text",
    text: { mode: "read", language: "eng" },
  });
  await choose("rectangle");
  expect(await ask(page, (vision) => vision.components()[2]?.rectangle)).toEqual({
    width: { min: 41, max: 59 },
    height: { min: 21, max: 39 },
    preset: "button",
  });
  await choose("pins");
  expect(await ask(page, (vision) => vision.components()[2]?.expose_pins)).toBe(true);
  await choose("click");
  expect(await ask(page, (vision) => vision.types())).toEqual({
    n1: "flow.start",
    n2: "vision.object",
    n3: "vision.click_at",
  });
  expect(await ask(page, (vision) => vision.edges())).toEqual([
    "n2.c4_point>n3.point",
    "n2.then>n3.in",
  ]);
  await choose("main");
  // As the main, the sub has no point of its own: the editor asks before that edge goes away.
  await page.click(GO);
  expect(await ids(page)).toEqual(["c4", "c2", "c1", "c3"]);
  // The edge went away in the same step as the change.
  expect(await ask(page, (vision) => vision.edges())).toEqual(["n2.then>n3.in"]);
  expect(await ask(page, (vision) => vision.undo())).toBe(true);
  expect(await ask(page, (vision) => vision.edges())).toHaveLength(2);
  await choose("main");
  await page.click(GO);
  await choose("remove_all");
  expect(await ids(page)).toEqual([]);
  expect(await ask(page, (vision) => vision.undo())).toBe(true);
  expect(await ids(page)).toEqual(["c4", "c2", "c1", "c3"]);

  // Remove, on a sub.
  await page.click(row("c2"), { button: "right" });
  await page.click(item("remove"));
  expect(await ids(page)).toEqual(["c4", "c1", "c3"]);

  // New component: the picture gets the keyboard and draws.
  await page.click(row("c1"), { button: "right" });
  await page.click(item("new"));
  await expect.poll(() => focused(page)).toBe("vision-surface");

  // Set point: the next click on the picture sets the point of the row; Escape ends the mode.
  await page.click(row("c1"), { button: "right" });
  await page.click(item("point"));
  expect(await page.locator(HINT).textContent()).toContain("Click where");
  await page.mouse.click(...at(300, 300));
  // c1 was the main, at (20, 20).
  expect(await ask(page, (vision) => vision.components()[1]?.point)).toEqual({ dx: 280, dy: 280 });
  expect(await page.locator(HINT).textContent()).toContain("Drag to draw");
  await page.click(row("c3"), { button: "right" });
  await page.click(item("point"));
  await page.keyboard.press("Escape");
  expect(await page.locator(HINT).textContent()).toContain("Drag to draw");

  // Add typing here: a click on the component, then a node that types.
  await choose("type");
  expect(await ask(page, (vision) => vision.types())).toMatchObject({
    n4: "vision.click_at",
    n5: "vision.type_keys",
  });
  expect(await ask(page, (vision) => vision.edges())).toEqual(
    expect.arrayContaining(["n2.c3_point>n4.point", "n4.then>n5.in"]),
  );
  expect(await ask(page, (vision) => vision.closes())).toBe(0);
  expect(await ask(page, (vision) => vision.refusals)).toEqual([]);
});

test("the keys work on the picture and on the list, and do not reach the editor behind", async () => {
  const page = await start();
  const graphBefore = await ask(page, (vision) => [vision.types(), vision.edges()]);
  for (const place of [LIST, SURFACE]) {
    await page.click(row("c2"));
    await page.locator(place).focus();
    await page.keyboard.press(`${MAIN}+D`);
    expect(await ids(page)).toEqual(["c1", "c2", "c4", "c3"]);
    await page.keyboard.press(`${MAIN}+R`);
    expect(await ask(page, (vision) => vision.components()[2]?.type)).toBe("rectangle");
    await page.keyboard.press(`${MAIN}+T`);
    expect(await ask(page, (vision) => vision.components()[2]?.type)).toBe("text");
    // A text is not the main, and the key does nothing.
    await page.keyboard.press(`${MAIN}+M`);
    expect(await ids(page)).toEqual(["c1", "c2", "c4", "c3"]);
    await page.keyboard.press(`${MAIN}+I`);
    expect(await ask(page, (vision) => vision.components()[2]?.type)).toBe("image");
    await page.keyboard.press(`${MAIN}+M`);
    expect(await ids(page)).toEqual(["c4", "c2", "c1", "c3"]);
    // The main is not alone: it stays. A sub goes.
    await page.keyboard.press(`${MAIN}+X`);
    expect(await ids(page)).toEqual(["c4", "c2", "c1", "c3"]);
    await page.click(row("c1"));
    await page.locator(place).focus();
    await page.keyboard.press(`${MAIN}+X`);
    expect(await ids(page)).toEqual(["c4", "c2", "c3"]);
    await page.keyboard.press(`${MAIN}+N`);
    await expect.poll(() => focused(page)).toBe("vision-surface");
    // The undo of the editor is left to the window, where the application takes it.
    await page.keyboard.press(`${MAIN}+Z`);
    for (let step = 0; step < 6; step++) {
      expect(await ask(page, (vision) => vision.undo())).toBe(true);
    }
    expect(await ids(page)).toEqual(["c1", "c2", "c3"]);
  }
  // The page was not loaded again (Ctrl+R) and the window was not made small (Ctrl+M).
  expect(await ask(page, (vision) => [vision.types(), vision.edges()])).toEqual(graphBefore);
  expect(await page.evaluate(() => document.visibilityState)).toBe("visible");
  expect(await ask(page, (vision) => vision.reachedWindow)).toEqual([`${MAIN}+Z`, `${MAIN}+Z`]);
});

test("during a run the list is shown and changes nothing", async () => {
  const page = await start("subs=3");
  await ask(page, (vision) => vision.setReadOnly(true));
  await dragRow(page, "c4", "c2");
  await page.click(row("c3"));
  expect(await selected(page)).toBe("component-c3");
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press(`${MAIN}+X`);
  await page.keyboard.press(`${MAIN}+D`);
  await page.click(row("c3"), { button: "right" });
  expect(await page.locator(MENU).count()).toBe(0);
  expect(await ids(page)).toEqual(["c1", "c2", "c3", "c4"]);
});

test("a node with 200 subs: the list builds only the rows on screen, filters, scrolls and reorders without delay", async () => {
  const page = await start("subs=200");
  expect(await page.locator(`${LIST} [role="option"]`).count()).toBeLessThan(40);
  // A filter by name or id over twenty rows.
  await page.fill('[data-test="component-filter"]', "c150");
  expect(
    await page
      .locator(`${LIST} [role="option"]`)
      .evaluateAll((rows) => rows.map((option) => option.getAttribute("data-test"))),
  ).toEqual(["component-c150"]);
  await page.fill('[data-test="component-filter"]', "");

  // End goes to the last row, which is then on screen and read by a screen reader.
  await page.click(row("c1"));
  await page.keyboard.press("End");
  await page.waitForSelector(row("c201"));
  expect(await page.locator(LIST).getAttribute("aria-activedescendant")).toBe(
    await page.locator(row("c201")).getAttribute("id"),
  );
  await page.keyboard.press("Home");

  // The list is scrolled with the wheel for two seconds while the frames are counted.
  const list = await middleOf(page, LIST);
  await page.mouse.move(list.x, list.y);
  const scrolling = page.evaluate(() => window.visionTest?.watch(2));
  for (let step = 0; step < 20; step++) await page.mouse.wheel(0, step < 10 ? 400 : -400);
  const scrolled = await scrolling;

  // A sub is dragged to the bottom of the list, which scrolls under it, while the frames are
  // counted.
  const second = await middleOf(page, row("c2"));
  const box = await page.locator(LIST).boundingBox();
  if (box === null) throw new Error("the list is not on the page");
  const dragging = page.evaluate(() => window.visionTest?.watch(2));
  await page.mouse.move(second.x, second.y);
  await page.mouse.down();
  for (let step = 0; step < 40; step++) {
    await page.mouse.move(second.x, box.y + box.height - 10 + (step % 2), { steps: 2 });
  }
  const dragged = await dragging;
  await page.mouse.up();
  const order = await ids(page);
  expect(order[1]).toBe("c3");
  expect(order.indexOf("c2")).toBeGreaterThan(20);
  expect(await ask(page, (vision) => vision.undo())).toBe(true);
  expect((await ids(page))[1]).toBe("c2");

  // The limits of the test of thirty subs of the surface, on the same machine (2026-12-09:
  // Windows Server 2019, no graphics processor).
  for (const frames of [scrolled, dragged]) {
    const measured = JSON.stringify(frames);
    expect(frames?.medianFrameMs, measured).toBeLessThan(34 * SLACK);
    expect(frames?.worstFrameMs, measured).toBeLessThan(150 * SLACK);
  }
});

const SETTINGS = '[data-test="component-settings"]';
const TEST_RESULT = '[data-test="vision-test-result"]';

/** The input or the select of a setting. */
const setting = (name: string): string =>
  `:is(input, select)[data-test="setting-${name}"], [data-test="setting-${name}"] :is(input, select)`;

/** Types a value in a setting and leaves the field, which writes it. */
async function typeSetting(page: Page, name: string, value: string): Promise<void> {
  await page.fill(setting(name), value);
  await page.press(setting(name), "Tab");
}

/** Switches a toggle of the settings by its label, as a user does. */
async function toggleSetting(page: Page, name: string): Promise<void> {
  const id = await page.locator(setting(name)).getAttribute("id");
  await page.click(`label[for="${id}"]`);
}

const second = (page: Page) => ask(page, (vision) => vision.components()[1]);
const isGreen = ([red, green]: [number, number, number]): boolean => green - red > 60;

test("the settings of the selected component change it one step at a time, and a refused value stays at its field", async () => {
  const page = await start();
  const before = await ask(page, (vision) => vision.components());
  expect(await page.locator(SETTINGS).count()).toBe(0);
  await page.click(row("c2"));
  await page.waitForSelector(SETTINGS);

  await typeSetting(page, "name", "Login");
  expect((await second(page))?.name).toBe("Login");
  expect(await page.locator(`${row("c2")} .component-list__name`).textContent()).toBe("Login");
  await typeSetting(page, "threshold", "0.8");
  expect((await second(page))?.image?.threshold).toBe(0.8);
  // The node takes a threshold from 0 to 1: the field says so, and nothing is written.
  await typeSetting(page, "threshold", "1.5");
  expect(await page.locator(`${SETTINGS} [role="alert"]`).textContent()).toContain(
    "This value is not accepted for this component.",
  );
  expect((await second(page))?.image?.threshold).toBe(0.8);
  const colors = (await second(page))?.image?.colors;
  await toggleSetting(page, "colors");
  expect((await second(page))?.image?.colors).toBe(colors !== true);
  await toggleSetting(page, "unlimited-up");
  expect((await second(page))?.region?.unlimited.up).toBe(true);
  await toggleSetting(page, "pins");
  expect((await second(page))?.expose_pins).toBe(true);

  // Five changes, five steps; the refused value was none.
  for (let step = 0; step < 5; step++) {
    expect(await ask(page, (vision) => vision.undo())).toBe(true);
  }
  expect(await ask(page, (vision) => vision.components())).toEqual(before);

  // A text: its mode, language, pattern and what it extracts.
  await page.click(row("c3"));
  await page.locator(LIST).focus();
  await page.keyboard.press(`${MAIN}+T`);
  await page.selectOption(setting("mode"), "extract");
  await page.selectOption(setting("language"), "ita");
  await typeSetting(page, "pattern", "\\d+");
  await page.selectOption(setting("extract"), "date");
  expect(await ask(page, (vision) => vision.components()[2]?.text)).toEqual({
    mode: "extract",
    language: "ita",
    pattern: "\\d+",
    extract: "date",
  });
  await page.selectOption(setting("extract"), "");
  expect(await ask(page, (vision) => vision.components()[2]?.text)).toEqual({
    mode: "extract",
    language: "ita",
    pattern: "\\d+",
  });

  // The main has no region and no pins.
  await page.click(row("c1"));
  expect(await page.locator('[data-test="setting-region"]').count()).toBe(0);
  expect(await page.locator(setting("pins")).count()).toBe(0);
  // During a run the settings are shown and cannot be used.
  await ask(page, (vision) => vision.setReadOnly(true));
  await expect.poll(() => page.locator(SETTINGS).getAttribute("inert")).not.toBeNull();
});

test("the hidden input of a switch is placed in its own switch, so it scrolls with the settings", async () => {
  const page = await start();
  await page.click(row("c2"));
  await page.waitForSelector(SETTINGS);
  // Placed in the window instead, it would stay where it was while the settings scroll, and the
  // focus of a click would look for it outside the window.
  const placed = await page
    .locator(`${SETTINGS} input[role="switch"]`)
    .evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLElement).offsetParent === input.parentElement),
    );
  expect(placed.length).toBeGreaterThan(0);
  expect(placed).not.toContain(false);
});

test("a change that takes away a connected output asks first, and keeps everything on request", async () => {
  const page = await start();
  const QUESTION = '[data-test="vision-connections"]';
  const third = () => ask(page, (vision) => vision.components()[2]);
  const edges = () => ask(page, (vision) => vision.edges());
  // A text sub, and a node that types the text read there.
  await page.click(row("c3"));
  await page.locator(LIST).focus();
  await page.keyboard.press(`${MAIN}+T`);
  expect(await ask(page, (vision) => vision.feed("c3_scraped", "n8"))).toBe(true);
  const scraped = "n2.c3_scraped>n8.text";
  expect(await edges()).toEqual([scraped]);

  // An image has no text: the editor says what the change removes, and waits.
  await page.locator(LIST).focus();
  await page.keyboard.press(`${MAIN}+I`);
  await page.waitForSelector(QUESTION);
  const listed = await page
    .locator(`${QUESTION} [data-test="vision-connection"]`)
    .allTextContents();
  expect(listed.map((line) => line.trim())).toEqual(["“c3 scraped”, connected to “Type keys 8”"]);
  expect(await focused(page)).toBe("vision-connections-keep");
  expect((await third())?.type).toBe("text");
  // Escape keeps everything, and does not leave the picture of the node.
  await page.keyboard.press("Escape");
  await expect.poll(() => page.locator(QUESTION).count()).toBe(0);
  expect((await third())?.type).toBe("text");
  expect(await edges()).toEqual([scraped]);
  expect(await ask(page, (vision) => vision.closes())).toBe(0);

  // The change with its connections removed is one step: undo brings both back.
  await page.keyboard.press(`${MAIN}+I`);
  await page.click(GO);
  await expect.poll(() => page.locator(QUESTION).count()).toBe(0);
  expect((await third())?.type).toBe("image");
  expect(await edges()).toEqual([]);
  expect(await ask(page, (vision) => vision.undo())).toBe(true);
  expect((await third())?.type).toBe("text");
  expect(await edges()).toEqual([scraped]);

  // The settings ask too: a text that no longer extracts has no extracted value. The field
  // shows the old mode again when everything is kept.
  await page.selectOption(setting("mode"), "extract");
  expect(await ask(page, (vision) => vision.feed("c3_extracted", "n9"))).toBe(true);
  await page.selectOption(setting("mode"), "read");
  await page.waitForSelector(QUESTION);
  expect(await page.locator(`${QUESTION} [data-test="vision-connection"]`).count()).toBe(1);
  await page.click('[data-test="vision-connections-keep"]');
  await expect.poll(() => page.locator(QUESTION).count()).toBe(0);
  expect(await page.locator(setting("mode")).inputValue()).toBe("extract");
  expect((await third())?.text?.mode).toBe("extract");
  expect(await edges()).toEqual([scraped, "n2.c3_extracted>n9.text"]);
  expect(await ask(page, (vision) => vision.refusals)).toEqual([]);
});

test("a rectangle takes a preset, takes it again after a gesture on the picture, and loses it to a size typed by hand", async () => {
  const page = await start();
  await page.click(row("c2"));
  await page.locator(LIST).focus();
  await page.keyboard.press(`${MAIN}+R`);
  // The sub is 50 by 30 in a region of 64 by 44.
  expect((await second(page))?.rectangle).toEqual({
    width: { min: 41, max: 59 },
    height: { min: 21, max: 39 },
    preset: "button",
  });
  expect(await page.getAttribute('[data-test="preset-button"]', "aria-pressed")).toBe("true");
  await page.click('[data-test="preset-box"]');
  expect((await second(page))?.rectangle).toEqual({
    width: { min: 25, max: 64 },
    height: { min: 20, max: 40 },
    preset: "box",
  });
  await page.click('[data-test="preset-window"]');
  expect((await second(page))?.rectangle).toEqual({
    width: { min: 25, max: 64 },
    height: { min: 15, max: 44 },
    preset: "window",
  });
  expect(await page.getAttribute('[data-test="preset-button"]', "aria-pressed")).toBe("false");

  // The main, a rectangle of 120 by 60: its right border 20 pixels to the right. The preset gives
  // the sizes of the new box in the same step.
  const main = () => ask(page, (vision) => vision.components()[0]);
  await page.click(row("c1"));
  await page.locator(LIST).focus();
  await page.keyboard.press(`${MAIN}+R`);
  expect((await main())?.rectangle).toEqual({
    width: { min: 111, max: 129 },
    height: { min: 51, max: 69 },
    preset: "button",
  });
  await drag(page, [140, 50], [160, 50]);
  expect(await main()).toMatchObject({
    rect: { x: 20, y: 20, width: 140, height: 60 },
    rectangle: { width: { min: 131, max: 149 }, height: { min: 51, max: 69 }, preset: "button" },
  });
  expect(await ask(page, (vision) => vision.undo())).toBe(true);
  expect(await main()).toMatchObject({
    rect: { x: 20, y: 20, width: 120, height: 60 },
    rectangle: { width: { min: 111, max: 129 }, preset: "button" },
  });

  // A size typed by hand: the preset goes.
  await typeSetting(page, "width-max", "130");
  expect((await main())?.rectangle).toEqual({
    width: { min: 111, max: 130 },
    height: { min: 51, max: 69 },
  });
  for (const preset of ["button", "box", "window"]) {
    expect(await page.getAttribute(`[data-test="preset-${preset}"]`, "aria-pressed")).toBe("false");
  }
});

test("with a runtime the picture gets proposals, and a test marks what it found until the next change", async () => {
  const page = await start("runtime&browser");
  const requests = () => ask(page, (vision) => vision.requests);
  await expect.poll(async () => (await requests()).length).toBe(1);
  expect(await requests()).toEqual([
    {
      method: "vision.suggest",
      params: { image_path: "C:/session/screenshot-s1.png", scaling_factor: 1 },
    },
  ]);
  expect(await ask(page, (vision) => vision.notices.at(-1))).toBe("");
  // The right button on a proposal makes it a component.
  await page.mouse.click(...at(310, 310), { button: "right" });
  expect(await ids(page)).toEqual(["c1", "c2", "c3", "c4"]);
  expect(await ask(page, (vision) => vision.components()[3]?.rect)).toEqual({
    x: 300,
    y: 300,
    width: 80,
    height: 40,
  });

  // On the picture: the config as the editor has it, and the picture of the node.
  await page.click('[data-test="vision-test"]');
  await expect.poll(() => page.textContent(TEST_RESULT)).toContain("Found, in 12 ms.");
  const config = await ask(page, (vision) => vision.node()?.config);
  expect((await requests())[1]).toEqual({
    method: "vision.test",
    params: {
      config,
      definition_path: "C:/session/screenshot-s1.png",
      image_path: "C:/session/screenshot-s1.png",
      scaling_factor: 1,
    },
  });
  expect(
    await page
      .locator('[data-test="component-result"]')
      .evaluateAll((spans) =>
        spans.map((span) => [span.textContent?.trim(), span.dataset["found"]]),
      ),
  ).toEqual([
    ["Found", "true"],
    ["Found", "true"],
    ["Found", "true"],
    ["Found", "true"],
  ]);
  // The outline of what was found, on the left border of the main.
  await expect
    .poll(async () => isGreen(await ask(page, (vision) => vision.pixel(119, 100))))
    .toBe(true);

  // On the page of the browser: no picture, and no outlines on the picture.
  await page.click('[data-test="vision-test-page"]');
  await expect.poll(async () => (await requests()).length).toBe(3);
  expect((await requests())[2]?.params).toEqual({
    config,
    definition_path: "C:/session/screenshot-s1.png",
  });
  await expect.poll(() => page.textContent(TEST_RESULT)).toContain("Found, in 12 ms.");
  // The sentence is the same as after the test before: the outline goes with the next frame.
  await expect
    .poll(async () => isGreen(await ask(page, (vision) => vision.pixel(119, 100))))
    .toBe(false);
  expect(await page.locator('[data-test="component-result"]').count()).toBe(4);

  // The next change of the node clears what the test found.
  await page.click(row("c2"));
  await page.locator(LIST).focus();
  await page.keyboard.press(`${MAIN}+T`);
  expect(await page.locator('[data-test="component-result"]').count()).toBe(0);
  expect((await page.textContent(TEST_RESULT))?.trim()).toBe("");
  // A text says what it read.
  await page.click('[data-test="vision-test"]');
  await expect
    .poll(() => page.locator(`${row("c2")} [data-test="component-result"]`).textContent())
    .toContain("Read: Sign in");

  // Another picture: a browser is open, so its page is the first way.
  await page.click('[data-test="vision-change-picture"]');
  expect(await page.isDisabled('[data-test="vision-picture-run"]')).toBe(true);
  await page.click('[data-test="vision-take-picture"]');
  expect(await ask(page, (vision) => vision.pictures)).toEqual(["page"]);
  expect(await ask(page, (vision) => vision.refusals)).toEqual([]);
});

test("a test that one component stops says which, and opens the settings of that component", async () => {
  const page = await start("runtime&browser");
  // The last component becomes a text that checks a pattern nobody wrote.
  await page.click(row("c3"));
  await page.locator(LIST).focus();
  await page.keyboard.press(`${MAIN}+T`);
  await page.selectOption(setting("mode"), "check");
  await page.click(row("c1"));
  expect(await page.getAttribute(row("c3"), "aria-selected")).toBe("false");

  await page.click('[data-test="vision-test"]');
  await expect
    .poll(() => page.textContent(TEST_RESULT))
    .toContain("The component 'c3': This text needs a pattern to look for.");
  // The component is selected in the list, and its settings show the field to fill in.
  expect(await page.getAttribute(row("c3"), "aria-selected")).toBe("true");
  expect(await page.getAttribute(row("c1"), "aria-selected")).toBe("false");
  expect(await page.locator(setting("pattern")).count()).toBe(1);

  // With the pattern written, the same test goes through and the selection stays.
  await typeSetting(page, "pattern", "Sign");
  await page.click('[data-test="vision-test"]');
  await expect.poll(() => page.textContent(TEST_RESULT)).toContain("Found, in 12 ms.");
  expect(await page.getAttribute(row("c3"), "aria-selected")).toBe("true");
});

test("without a runtime there are no proposals and no test, and a box past the picture is marked", async () => {
  const page = await start("outside");
  await expect
    .poll(() => ask(page, (vision) => vision.notices.at(-1)))
    .toBe("No boxes are proposed for this picture: drawing by hand works as always.");
  expect(await page.locator('[data-test="vision-test"]').count()).toBe(0);
  expect(await page.locator(`${row("c4")} [data-test="component-not-whole"]`).count()).toBe(1);
  expect(await page.locator(`${row("c2")} [data-test="component-not-whole"]`).count()).toBe(0);
  // During a run no picture is taken.
  await ask(page, (vision) => vision.setReadOnly(true));
  await expect.poll(() => page.isDisabled('[data-test="vision-change-picture"]')).toBe(true);
});

test("Change picture asks where the picture comes from: a page, a run, or a screenshot of the test case", async () => {
  const page = await start();
  const sources = page.locator('[data-test="picture-sources"]');
  await page.click('[data-test="vision-change-picture"]');
  await sources.waitFor();
  // What lies below takes no click and no key meanwhile.
  expect(await page.locator(".vision-surface[inert], .vision-editor__side[inert]").count()).toBe(2);

  // No browser is open: one opens at the address of the test case, or at another one.
  expect(await page.locator('[data-test="vision-take-picture"]').count()).toBe(0);
  expect(await page.inputValue('[data-test="vision-page-address"]')).toBe("https://example.test/");
  await page.fill('[data-test="vision-page-address"]', " https://example.test/shop ");
  await page.click('[data-test="vision-open-page"]');
  expect(await ask(page, (vision) => vision.pagesOpened)).toEqual(["https://example.test/shop"]);
  await page.click('[data-test="vision-picture-run"]');
  expect(await ask(page, (vision) => vision.pictures)).toEqual(["run"]);

  // A screenshot of the test case: the node names it in one step, and the components stay.
  const before = await ask(page, (vision) => vision.components());
  expect(await page.locator('[data-test="vision-reuse-picture"]').count()).toBe(1);
  await page.click('[data-test="vision-reuse-picture"][data-id="s2"]');
  await expect.poll(() => ask(page, (vision) => vision.node()?.screenshot_id)).toBe("s2");
  await expect.poll(() => sources.count()).toBe(0);
  expect(await ask(page, (vision) => vision.components())).toEqual(before);
  await ask(page, (vision) => vision.undo());
  expect(await ask(page, (vision) => vision.node()?.screenshot_id)).toBe("s1");

  // Back leaves the node as it is.
  await page.click('[data-test="vision-change-picture"]');
  await page.click('[data-test="picture-sources-back"]');
  await expect.poll(() => sources.count()).toBe(0);
  expect(await ask(page, (vision) => vision.refusals)).toEqual([]);
});

test("the zoom stays when a component is chosen or changed, and the scroll bars move a picture larger than its room", async () => {
  const page = await start();
  const zoom = (): Promise<string | null> => page.textContent('[data-test="vision-zoom"]');
  await page.click('[data-test="vision-zoom-real"]');
  await page.click('[data-test="vision-zoom-in"]');
  await page.click('[data-test="vision-zoom-in"]');
  expect(await zoom()).toBe("156%");

  await page.click(row("c2"));
  await page.locator(LIST).focus();
  await page.keyboard.press(`${MAIN}+T`);
  await expect.poll(() => ask(page, (vision) => vision.components()[1]?.type)).toBe("text");
  expect(await zoom()).toBe("156%");

  const scroller = page.locator('[data-test="vision-scroller"]');
  const moved = await scroller.evaluate((box) => {
    box.scrollLeft = 80;
    return { wider: box.scrollWidth > box.clientWidth, left: box.scrollLeft };
  });
  expect(moved).toEqual({ wider: true, left: 80 });
  // The whole picture again: nothing to scroll.
  await page.click('[data-test="vision-zoom-fit"]');
  await expect
    .poll(() => scroller.evaluate((box) => box.scrollWidth <= box.clientWidth))
    .toBe(true);
});

test("the list is as high as its components, and the column scrolls when it is higher than the window", async () => {
  const page = await start();
  const rows = page.locator(".component-list__rows");
  // Three components: three whole rows, none hidden.
  expect((await rows.boundingBox())?.height).toBe(3 * 36);
  expect(await rows.evaluate((box) => box.scrollHeight <= box.clientHeight)).toBe(true);
  const side = page.locator(".vision-editor__side");
  expect(await side.evaluate((box) => getComputedStyle(box).overflowY)).toBe("auto");
});
