// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Looks at the drawing surface of a vision node in the browser of Electron, with the mouse and
// the keyboard of a user. The test page (e2e/canvas/surface.html) shows a grey picture of 800 by
// 500 pixels at its real size, 100 pixels from the left and 50 from the top of the page.

import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterEach, expect, test } from "vitest";
import { SLACK } from "./budget.js";
import type { SurfaceTest } from "./canvas/surface.js";

const windowProgram = join(import.meta.dirname, "canvas", "window.mjs");
const SURFACE = '[data-test="vision-surface"]';
// macOS has Command where the other systems have Control.
const MAIN_KEY = process.platform === "darwin" ? "Meta" : "Control";

/** How far the line of help is under the box of the picture, and whether it is painted. */
const hintUnderPicture = (page: Page) =>
  page.evaluate(() => {
    const picture = document.querySelector('[data-test="vision-scroller"]');
    const hint = document.querySelector('[data-test="vision-hint"]');
    if (picture === null || hint === null) throw new Error("the surface is not on the page");
    const { opacity, visibility } = getComputedStyle(hint);
    return {
      gap: hint.getBoundingClientRect().top - picture.getBoundingClientRect().bottom,
      painted: opacity === "1" && visibility === "visible",
      describes: document.querySelector("canvas")?.getAttribute("aria-describedby") === hint.id,
    };
  });

/** The colors that the fills of the designer give on the grey of the test picture. */
const GREY = [128, 128, 128];
const BORDER = [255, 0, 0];
const MAIN = [192, 64, 192];
const REGION = [153, 102, 153];
const SUB_ON_ITS_REGION = [184, 72, 184];
const CROSSHAIR = [217, 38, 217];
const PROPOSAL = [114, 114, 130];

let application: ElectronApplication | undefined;
let errors: string[] = [];

async function start(query = ""): Promise<Page> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) env[name] = value;
  }
  env["CANVAS_TEST_PAGE"] = "surface.html";
  env["CANVAS_TEST_QUERY"] = query;
  application = await electron.launch({ args: [windowProgram], env });
  const page = await application.firstWindow();
  errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.waitForFunction(() => window.surfaceTest !== undefined);
  // The picture is there once the surface drew it.
  await expect.poll(() => pixel(page, 790, 490)).toEqual(GREY);
  return page;
}

afterEach(async () => {
  await application?.close();
  application = undefined;
  // Nothing was refused by the security policy, and nothing failed in the page.
  expect(errors).toEqual([]);
});

/** A point of the picture as a point of the page. */
const at = (x: number, y: number): [number, number] => [100 + x, 50 + y];

const ask = <T>(page: Page, question: (surface: SurfaceTest) => T): Promise<T> =>
  page.evaluate(`(${question.toString()})(window.surfaceTest)`) as Promise<T>;

const components = (page: Page) => ask(page, (surface) => surface.components());

/** The color at a point of the picture, after the page drew what it has to draw. */
async function pixel(page: Page, x: number, y: number): Promise<number[]> {
  const [left, top] = at(x, y);
  return page.evaluate(
    ([px, py]) =>
      new Promise<number[]>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolve(window.surfaceTest?.pixel(px ?? 0, py ?? 0) ?? [])),
        ),
      ),
    [left, top],
  );
}

/** A color within three steps of what the fill gives: the browser rounds as it likes. */
function near(color: readonly number[]): number[] {
  return color.map((part) => expect.closeTo(part, -0.8) as number);
}

async function drag(
  page: Page,
  from: [number, number],
  to: [number, number],
  button: "left" | "middle" = "left",
): Promise<void> {
  await page.mouse.move(...at(...from));
  await page.mouse.down({ button });
  await page.mouse.move(...at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2), { steps: 4 });
  await page.mouse.move(...at(...to), { steps: 4 });
  await page.mouse.up({ button });
}

const cursor = (page: Page) => page.locator(SURFACE).getAttribute("data-cursor");

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const limited = { left: false, up: false, right: false, down: false };

test("a drag draws the main, the next one a sub with its region, in the colors of the designer", async () => {
  const page = await start();
  await drag(page, [200, 100], [360, 180]);
  // Backwards: the rectangle is the same.
  await drag(page, [500, 300], [440, 260]);
  // Too short on one axis: nothing.
  await drag(page, [600, 400], [602, 470]);
  expect(await components(page)).toEqual([
    { id: "c1", type: "image", rect: rect(200, 100, 160, 80) },
    {
      id: "c2",
      type: "image",
      rect: rect(440, 260, 60, 40),
      region: { rect: rect(432, 252, 76, 56), unlimited: limited },
    },
  ]);
  expect(await ask(page, (surface) => surface.changes())).toBe(2);
  expect(await ask(page, (surface) => surface.selected())).toBe("c2");

  // The pointer rests inside the main, so no crosshair lies over the picture.
  await page.mouse.move(...at(280, 140));
  expect(await pixel(page, 280, 160)).toEqual(near(MAIN));
  expect(await pixel(page, 200, 140)).toEqual(BORDER);
  expect(await pixel(page, 470, 280)).toEqual(near(SUB_ON_ITS_REGION));
  expect(await pixel(page, 436, 256)).toEqual(near(REGION));
  expect(await pixel(page, 432, 270)).toEqual(BORDER);
  expect(await pixel(page, 700, 450)).toEqual(GREY);
});

test("the pointer says what a press would do, and the crosshair lies on free space only", async () => {
  const page = await start("subs=1");
  await page.mouse.move(...at(650, 420));
  expect(await cursor(page)).toBe("crosshair");
  expect(await pixel(page, 650, 100)).toEqual(near(CROSSHAIR));
  expect(await pixel(page, 300, 420)).toEqual(near(CROSSHAIR));
  // Inside the main, on its right border, on its corner, on the border of the region of the sub.
  await page.mouse.move(...at(80, 50));
  expect(await cursor(page)).toBe("move");
  expect(await pixel(page, 650, 100)).toEqual(GREY);
  await page.mouse.move(...at(141, 50));
  expect(await cursor(page)).toBe("ew-resize");
  await page.mouse.move(...at(141, 81));
  expect(await cursor(page)).toBe("nwse-resize");
  await page.mouse.move(...at(55, 133));
  expect(await cursor(page)).toBe("ns-resize");
});

test("a component is moved and resized with the mouse, one change for each gesture", async () => {
  const page = await start("subs=1");
  // The sub is at (30, 140), 50 by 30, with the region (23, 133), 64 by 44.
  await drag(page, [55, 155], [155, 205]);
  expect((await components(page))[1]).toMatchObject({
    rect: rect(130, 190, 50, 30),
    region: { rect: rect(123, 183, 64, 44) },
  });
  // The right border of the main.
  await drag(page, [140, 50], [200, 50]);
  expect((await components(page))[0]?.rect).toEqual(rect(20, 20, 180, 60));
  // The left border of the region, past the left border of the sub: the sub gets smaller.
  await drag(page, [123, 205], [150, 205]);
  expect((await components(page))[1]).toMatchObject({
    rect: rect(150, 190, 30, 30),
    region: { rect: rect(150, 183, 37, 44) },
  });
  expect(await ask(page, (surface) => surface.changes())).toBe(3);

  // Escape during a drag: nothing changes, and the surface stays open.
  await page.mouse.move(...at(80, 50));
  await page.mouse.down();
  await page.mouse.move(...at(300, 300), { steps: 4 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect((await components(page))[0]?.rect).toEqual(rect(20, 20, 180, 60));
  expect(await ask(page, (surface) => surface.changes())).toBe(3);
  expect(await ask(page, (surface) => surface.closes())).toBe(0);
});

test("the right button, Ctrl and the arrow keys: unlimited sides, the default region, delete", async () => {
  const page = await start("subs=1");
  // The right border of the region of the sub.
  await page.mouse.click(...at(87, 155), { button: "right" });
  expect((await components(page))[1]?.region?.unlimited).toEqual({ ...limited, right: true });
  // The region goes on to the edge of the picture.
  await page.mouse.move(...at(80, 50));
  expect(await pixel(page, 700, 155)).toEqual(near(REGION));
  // The arrow keys do the same for the selected component.
  await page.keyboard.press("ArrowUp");
  expect((await components(page))[1]?.region?.unlimited).toEqual({
    ...limited,
    right: true,
    up: true,
  });
  // Alt and an arrow key: one pixel.
  await page.keyboard.press("Alt+ArrowRight");
  expect((await components(page))[1]?.rect).toEqual(rect(31, 140, 50, 30));

  // Ctrl and a click inside: the default region again.
  await page.keyboard.down(MAIN_KEY);
  await page.mouse.click(...at(56, 155));
  expect((await components(page))[1]?.region).toEqual({
    rect: rect(24, 133, 64, 44),
    unlimited: limited,
  });
  // Ctrl and a right click inside: the main stays while it has a sub, the sub goes, then the main.
  await page.mouse.click(...at(80, 50), { button: "right" });
  expect(await components(page)).toHaveLength(2);
  await page.mouse.click(...at(56, 155), { button: "right" });
  expect((await components(page)).map(({ id }) => id)).toEqual(["c1"]);
  expect(await ask(page, (surface) => surface.selected())).toBeUndefined();
  await page.mouse.click(...at(80, 50), { button: "right" });
  await page.keyboard.up(MAIN_KEY);
  expect(await components(page)).toEqual([]);
});

test("a click sets the interaction point, and Ctrl+Z puts it back to the center", async () => {
  const page = await start("subs=1");
  await ask(page, (surface) => {
    surface.select("c2");
    surface.set({ settingPoint: true });
  });
  expect(await page.locator('[data-test="vision-hint"]').textContent()).toContain("Click where");
  await page.mouse.click(...at(300, 300));
  expect((await components(page))[1]?.point).toEqual({ dx: 270, dy: 160 });
  // The dot at the point, and the line to it from the center of the component.
  await page.mouse.move(...at(80, 50));
  expect(await pixel(page, 300, 300)).toEqual(BORDER);
  expect(await page.locator('[data-test="vision-hint"]').textContent()).toContain("Drag to draw");

  await ask(page, (surface) => surface.set({ settingPoint: true }));
  await page.keyboard.press(`${MAIN_KEY}+z`);
  expect((await components(page))[1]).not.toHaveProperty("point");
  expect(await pixel(page, 300, 300)).toEqual(GREY);
});

test("the line of help is under the picture, also while the pointer works on it, and wraps in a narrow surface", async () => {
  const page = await start();
  const under = { gap: 0, painted: true, describes: true };
  await page.mouse.move(...at(300, 300));
  expect(await hintUnderPicture(page)).toEqual(under);
  const heights = () =>
    page.evaluate(() => {
      const surface = document.querySelector<HTMLElement>(".vision-surface");
      if (surface === null) throw new Error("the surface is not on the page");
      // As the window lays it out: a height for the whole, and what is left for the picture.
      surface.style.height = "400px";
      surface.style.gridTemplateRows = "minmax(0, 1fr) auto";
      const height = (part: string) =>
        document.querySelector(`[data-test="${part}"]`)?.getBoundingClientRect().height ?? 0;
      return { picture: height("vision-scroller"), hint: height("vision-hint") };
    });
  const wide = await heights();
  expect(wide.picture + wide.hint).toBeCloseTo(400, 0);
  await page.locator(".vision-surface").evaluate((element) => (element.style.width = "320px"));
  const narrow = await heights();
  expect(narrow.hint).toBeGreaterThan(wide.hint * 2);
  expect(narrow.picture + narrow.hint).toBeCloseTo(400, 0);
  expect(await hintUnderPicture(page)).toEqual(under);
});

test("Space shows the proposals, and a right click takes the one under the pointer", async () => {
  const page = await start("subs=1&proposals=1");
  await page.locator(SURFACE).focus();
  await page.mouse.move(...at(80, 50));
  expect(await pixel(page, 690, 440)).toEqual(GREY);
  await page.keyboard.press("Space");
  expect(await pixel(page, 690, 440)).toEqual(near(PROPOSAL));
  expect(await page.locator('[data-test="vision-hint"]').textContent()).toContain("Right click");
  // The left button draws nothing while the proposals are shown.
  await drag(page, [300, 300], [400, 400]);
  expect(await components(page)).toHaveLength(2);
  // Inside both proposals: the smaller one becomes the next sub.
  await page.mouse.click(...at(540, 340), { button: "right" });
  expect((await components(page))[2]).toMatchObject({ id: "c3", rect: rect(520, 320, 60, 40) });
  expect(await ask(page, (surface) => surface.selected())).toBe("c3");
  await page.keyboard.press("Space");
  await page.mouse.move(...at(80, 50));
  expect(await pixel(page, 690, 440)).toEqual(GREY);
});

test("a selected rectangle shows the sizes it accepts as a ring, cut at its region", async () => {
  const page = await start("subs=1&type=rectangle");
  await ask(page, (surface) => {
    surface.select("c2");
    surface.set({ showRange: true });
  });
  await page.mouse.move(...at(80, 50));
  // Between the largest size, which is the region here, and the smallest: filled.
  expect(await pixel(page, 27, 137)).toEqual(near(SUB_ON_ITS_REGION));
  // Inside the smallest size, around the center: only the region.
  expect(await pixel(page, 55, 155)).toEqual(near(REGION));
  expect(await pixel(page, 40, 155)).toEqual(BORDER);
  await ask(page, (surface) => surface.set({ showRange: false }));
  expect(await pixel(page, 55, 155)).toEqual(near(SUB_ON_ITS_REGION));
});

test("the wheel zooms at the pointer, the middle button moves the picture, the zones keep their size", async () => {
  const page = await start("subs=1");
  // On the right border of the main, in the middle of its height.
  await page.mouse.move(...at(140, 50));
  await page.mouse.wheel(0, -600);
  const zoomed = await ask(page, (surface) => surface.view());
  expect(zoomed.zoom).toBeCloseTo(Math.exp(0.9), 5);
  // The pixel (140, 50) of the picture was under the pointer, and still is.
  expect(zoomed.left + 140 * zoomed.zoom).toBeCloseTo(240, 0);
  expect(zoomed.top + 50 * zoomed.zoom).toBeCloseTo(100, 0);

  // The right border of the main is at 140 on the picture: its zone is 8 pixels of the screen.
  const border = zoomed.left + 140 * zoomed.zoom;
  const height = zoomed.top + 50 * zoomed.zoom;
  await page.mouse.move(border + 7, height);
  expect(await cursor(page)).toBe("ew-resize");
  await page.mouse.move(border + 9, height);
  expect(await cursor(page)).toBe("crosshair");

  await page.mouse.move(500, 300);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(560, 320, { steps: 3 });
  expect(await cursor(page)).toBe("grabbing");
  await page.mouse.up({ button: "middle" });
  const panned = await ask(page, (surface) => surface.view());
  expect([panned.left - zoomed.left, panned.top - zoomed.top]).toEqual([60, 20]);
  // The picture never leaves its room: past its border the middle button moves nothing.
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(960, 720, { steps: 3 });
  await page.mouse.up({ button: "middle" });
  const held = await ask(page, (surface) => surface.view());
  expect([held.left, held.top]).toEqual([0, 0]);

  // The keys: real size, then the whole picture in the middle.
  await page.keyboard.press("0");
  expect((await ask(page, (surface) => surface.view())).zoom).toBe(1);
  await page.keyboard.press("-");
  expect((await ask(page, (surface) => surface.view())).zoom).toBe(0.8);
  await page.keyboard.press("Home");
  // The surface learns its room without scroll bars when the page is drawn again.
  await expect
    .poll(() => ask(page, (surface) => surface.view()))
    .toEqual({ zoom: 1, left: 100, top: 50 });
});

test("a picture taken again with another size keeps the zoom, at a place inside it", async () => {
  const page = await start("subs=1");
  await page.click('[data-test="vision-zoom-in"]');
  await page.click('[data-test="vision-zoom-in"]');
  const scroller = page.locator('[data-test="vision-scroller"]');
  await scroller.evaluate((box) => box.scrollTo(box.scrollWidth, box.scrollHeight));
  await expect
    .poll(async () => (await ask(page, (surface) => surface.view())).left)
    .toBeLessThan(0);

  await ask(page, (surface) => surface.set({ size: { width: 700, height: 460 } }));
  const inside = await scroller.evaluate((box) => [
    box.scrollWidth - box.clientWidth,
    box.scrollHeight - box.clientHeight,
  ]);
  await expect
    .poll(() => ask(page, (surface) => surface.view()))
    .toEqual({ zoom: 1.5625, left: -(inside[0] ?? 0), top: -(inside[1] ?? 0) });
});

test("during a run the picture is shown and not changed; Enter and Escape ask to close", async () => {
  const page = await start("subs=1");
  await ask(page, (surface) => surface.set({ readOnly: true }));
  await drag(page, [300, 300], [400, 400]);
  await drag(page, [55, 155], [155, 205]);
  await page.mouse.click(...at(87, 155), { button: "right" });
  await page.keyboard.press("ArrowUp");
  expect(await ask(page, (surface) => surface.changes())).toBe(0);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  expect(await ask(page, (surface) => surface.closes())).toBe(2);
});

test("a node with thirty subs is drawn and edited without delay", async () => {
  const page = await start("subs=30");
  expect(await components(page)).toHaveLength(31);
  // Every region is drawn: the one of the last sub, in the third row.
  await page.mouse.move(...at(790, 20));
  expect(await pixel(page, 701, 315)).toEqual(near(REGION));

  // A sub is dragged over the others for two seconds while the frames are counted.
  const watching = page.evaluate(() => window.surfaceTest?.watch(2));
  await page.mouse.move(...at(55, 155));
  await page.mouse.down();
  for (let step = 0; step < 6; step++) {
    await page.mouse.move(...at(step % 2 === 0 ? 700 : 60, 160 + step * 50), { steps: 20 });
  }
  const frames = await watching;
  await page.mouse.up();
  expect((await components(page))[1]?.rect).toEqual(rect(35, 395, 50, 30));
  expect(await ask(page, (surface) => surface.changes())).toBe(1);
  // Sixty frames a second are 17 milliseconds a frame; half of that is still no delay. The
  // limits hold on the Windows development machine (2026-12-09: Windows Server 2019, no
  // graphics processor); on a slower machine they may need new values.
  const measured = JSON.stringify(frames);
  expect(frames?.medianFrameMs, measured).toBeLessThan(34 * SLACK);
  expect(frames?.worstFrameMs, measured).toBeLessThan(150 * SLACK);
});
