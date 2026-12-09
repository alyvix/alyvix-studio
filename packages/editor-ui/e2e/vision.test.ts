// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Looks at the component list of a vision node in the browser of Electron, with the mouse and the
// keyboard of a user. The test page (e2e/canvas/vision.html) holds a test case in memory with the
// vision node n2 on a grey picture of 800 by 500 pixels, shown at its real size 100 pixels from
// the left and 50 from the top, and the list to the right of it.

import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterEach, expect, test } from "vitest";
import type { VisionTest } from "./canvas/vision.js";

const windowProgram = join(import.meta.dirname, "canvas", "window.mjs");
const SURFACE = '[data-test="vision-surface"]';
const LIST = '[data-test="component-list"]';
const MENU = '[data-test="node-menu"]';
const HINT = '[data-test="vision-hint"]';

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
  expect(await page.locator(item("remove")).getAttribute("aria-keyshortcuts")).toBe("Control+X");
  await expect.poll(() => focused(page)).toBe("new");
  // Escape closes it, and the list has the keyboard again.
  await page.keyboard.press("Escape");
  expect(await page.locator(MENU).count()).toBe(0);
  expect(await focused(page)).toBe("component-list");
  expect(await ask(page, (vision) => vision.closes())).toBe(0);

  // Shift+F10 opens the menu of the selected row; the arrows and Enter choose.
  const choose = async (action: string): Promise<void> => {
    await page.locator(LIST).focus();
    await page.keyboard.press("Shift+F10");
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
  expect(await ids(page)).toEqual(["c4", "c2", "c1", "c3"]);
  // The sub is the main now: the edge of its point went away in the same step.
  expect(await ask(page, (vision) => vision.edges())).toEqual(["n2.then>n3.in"]);
  expect(await ask(page, (vision) => vision.undo())).toBe(true);
  expect(await ask(page, (vision) => vision.edges())).toHaveLength(2);
  await choose("main");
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
    await page.keyboard.press("Control+D");
    expect(await ids(page)).toEqual(["c1", "c2", "c4", "c3"]);
    await page.keyboard.press("Control+R");
    expect(await ask(page, (vision) => vision.components()[2]?.type)).toBe("rectangle");
    await page.keyboard.press("Control+T");
    expect(await ask(page, (vision) => vision.components()[2]?.type)).toBe("text");
    // A text is not the main, and the key does nothing.
    await page.keyboard.press("Control+M");
    expect(await ids(page)).toEqual(["c1", "c2", "c4", "c3"]);
    await page.keyboard.press("Control+I");
    expect(await ask(page, (vision) => vision.components()[2]?.type)).toBe("image");
    await page.keyboard.press("Control+M");
    expect(await ids(page)).toEqual(["c4", "c2", "c1", "c3"]);
    // The main is not alone: it stays. A sub goes.
    await page.keyboard.press("Control+X");
    expect(await ids(page)).toEqual(["c4", "c2", "c1", "c3"]);
    await page.click(row("c1"));
    await page.locator(place).focus();
    await page.keyboard.press("Control+X");
    expect(await ids(page)).toEqual(["c4", "c2", "c3"]);
    await page.keyboard.press("Control+N");
    await expect.poll(() => focused(page)).toBe("vision-surface");
    // The undo of the editor is left to the window, where the application takes it.
    await page.keyboard.press("Control+Z");
    for (let step = 0; step < 6; step++) {
      expect(await ask(page, (vision) => vision.undo())).toBe(true);
    }
    expect(await ids(page)).toEqual(["c1", "c2", "c3"]);
  }
  // The page was not loaded again (Ctrl+R) and the window was not made small (Ctrl+M).
  expect(await ask(page, (vision) => [vision.types(), vision.edges()])).toEqual(graphBefore);
  expect(await page.evaluate(() => document.visibilityState)).toBe("visible");
  expect(await ask(page, (vision) => vision.reachedWindow)).toEqual(["Control+Z", "Control+Z"]);
});

test("during a run the list is shown and changes nothing", async () => {
  const page = await start("subs=3");
  await ask(page, (vision) => vision.setReadOnly(true));
  await dragRow(page, "c4", "c2");
  await page.click(row("c3"));
  expect(await selected(page)).toBe("component-c3");
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("Control+X");
  await page.keyboard.press("Control+D");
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
    expect(frames?.medianFrameMs, measured).toBeLessThan(34);
    expect(frames?.worstFrameMs, measured).toBeLessThan(150);
  }
});
