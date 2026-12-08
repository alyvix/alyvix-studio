// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Looks at the canvas in the browser of Electron, with the mouse and the keyboard of a user. The
// test page (e2e/canvas) is built first: `npm run test:e2e` does both.

import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { CONTENT_SECURITY_POLICY } from "../../../apps/desktop/src/main/pages.js";

const windowProgram = join(import.meta.dirname, "canvas", "window.mjs");

interface Started {
  readonly application: ElectronApplication;
  readonly page: Page;
  /** Errors that the page wrote to its console. */
  readonly errors: string[];
}

async function start(query: string): Promise<Started> {
  const env: Record<string, string> = { CANVAS_TEST_QUERY: query };
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== "CANVAS_TEST_QUERY") env[name] = value;
  }
  const application = await electron.launch({ args: [windowProgram], env });
  const page = await application.firstWindow();
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return { application, page, errors };
}

const node = (id: string): string => `.vue-flow__node[data-id="${id}"]`;
const pin = (nodeId: string, side: "input" | "output", id: string): string =>
  `[data-nodeid="${nodeId}"][data-handleid="${side}:${id}"]`;

async function centerOf(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`${selector} is not on the page`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Presses the mouse on one element and moves it to a point, in steps as a hand does. */
async function dragTo(page: Page, from: string, to: { x: number; y: number }): Promise<void> {
  const start = await centerOf(page, from);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // A drag starts where the mouse is after its first small move.
  await page.mouse.move(start.x + 2, start.y + 2, { steps: 2 });
  await page.mouse.move((start.x + to.x) / 2, (start.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
}

const graph = (page: Page) =>
  page.evaluate(() => {
    if (window.canvasTest === undefined) throw new Error("the test page is not ready");
    return window.canvasTest.graph();
  });
const undo = (page: Page) => page.evaluate(() => window.canvasTest?.undo());
const classesOf = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => [...element.classList]);
const countOf = (page: Page, selector: string) => page.locator(selector).count();

/** How far the end of an edge is from the middle of the pin it goes into, in pixels of the page. */
const gapAtTarget = (page: Page, edge: string, target: string) =>
  page.evaluate(
    ([edgeSelector, pinSelector]) => {
      const path = document.querySelector<SVGPathElement>(edgeSelector);
      const box = document.querySelector(pinSelector)?.getBoundingClientRect();
      const matrix = path?.getScreenCTM() ?? undefined;
      if (path === null || box === undefined || matrix === undefined) {
        throw new Error("the edge or its pin is not on the page");
      }
      const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);
      return Math.hypot(end.x - (box.x + box.width / 2), end.y - (box.y + box.height / 2));
    },
    [edge, target] as const,
  );

describe("a small graph", () => {
  let started: Started;
  let page: Page;
  beforeAll(async () => {
    started = await start("");
    page = started.page;
  });
  afterAll(() => started.application.close());
  // Every test starts from the fixture: Start (n1), Go to (n2), Fill (n3, horizontal).
  beforeEach(async () => {
    await page.reload();
    await page.waitForSelector(node("n3"));
    // Away from the border of the window, where a drag would make the canvas scroll by itself.
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 100, zoom: 1 }));
  });

  test("is drawn from the descriptors, under the security policy of the application", async () => {
    const policy = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute("content");
    // A page cannot set frame-ancestors for itself; the rest is the policy of the application.
    expect(policy).toBe(CONTENT_SECURITY_POLICY.replace("; frame-ancestors 'none'", ""));

    expect(await page.locator(".testcase-node__title").allTextContents()).toEqual([
      "Start",
      "Go to",
      "Fill",
    ]);
    expect(await page.locator(`${node("n2")} .node-pins__label`).allTextContents()).toEqual([
      "url",
      "wait until",
      "measure",
      "then",
      "on failure",
    ]);
    expect(await classesOf(page, pin("n2", "input", "in"))).toEqual(
      expect.arrayContaining(["pin--exec", "pin--connected"]),
    );
    const url = await classesOf(page, pin("n2", "input", "url"));
    expect(url).toEqual(expect.arrayContaining(["pin--data", "type-string"]));
    expect(url).not.toContain("pin--connected");
    expect(await countOf(page, ".vue-flow__edge.edge-exec")).toBe(2);

    // The style sheet is in use: a data pin is round, an execution pin is cut into an arrow.
    const shape = (selector: string) =>
      page.locator(selector).evaluate((element) => {
        const { borderRadius, clipPath } = getComputedStyle(element);
        return { borderRadius, clipPath };
      });
    expect(await shape(pin("n2", "input", "url"))).toEqual({
      borderRadius: "50%",
      clipPath: "none",
    });
    expect((await shape(pin("n2", "input", "in"))).clipPath).toContain("polygon");

    expect(await page.evaluate(() => window.canvasTest?.blocked)).toEqual([]);
    expect(started.errors).toEqual([]);
  });

  test("a dragged node moves in the test case, as one step that can be undone", async () => {
    const title = `${node("n3")} .testcase-node__title`;
    const from = await centerOf(page, title);
    await dragTo(page, title, { x: from.x + 200, y: from.y + 60 });
    await page.mouse.up();

    const moved = (await graph(page)).nodes.n3;
    // Within the few pixels the mouse moves before the drag starts.
    expect(Math.abs((moved?.x ?? 0) - 200)).toBeLessThan(4);
    expect(Math.abs((moved?.y ?? 0) - 340)).toBeLessThan(4);
    expect(moved?.orientation).toBe("horizontal");
    const after = await centerOf(page, title);
    expect(after.x - from.x).toBeCloseTo(moved?.x ?? 0, 0);

    expect(await undo(page)).toBe(true);
    expect((await graph(page)).nodes.n3).toEqual({ x: 0, y: 280, orientation: "horizontal" });
    await expect.poll(async () => (await centerOf(page, title)).x).toBeCloseTo(from.x, 0);
    expect(started.errors).toEqual([]);
  });

  test("an edge is drawn from pin to pin, and the pins that cannot take it fade", async () => {
    const target = pin("n3", "input", "in");
    await dragTo(page, pin("n2", "output", "on_failure"), await centerOf(page, target));
    expect(await classesOf(page, target)).toContain("pin--accepts");
    expect(await classesOf(page, pin("n3", "input", "locator"))).toContain("pin--refuses");
    expect(await classesOf(page, pin("n2", "output", "then"))).toContain("pin--refuses");
    await page.mouse.up();

    expect((await graph(page)).edges).toEqual([
      "n1.then>n2.in",
      "n2.then>n3.in",
      "n2.on_failure>n3.in",
    ]);
    await expect.poll(() => countOf(page, ".vue-flow__edge")).toBe(3);
    // After the drag no pin stands out or fades.
    expect(await countOf(page, ".pin--accepts, .pin--refuses")).toBe(0);
    expect(await classesOf(page, pin("n2", "output", "on_failure"))).toContain("pin--connected");
    expect(started.errors).toEqual([]);
  });

  test("an edge drawn from a full pin takes the place of the old one, in one step", async () => {
    await dragTo(page, pin("n1", "output", "then"), await centerOf(page, pin("n3", "input", "in")));
    await page.mouse.up();
    expect((await graph(page)).edges).toEqual(["n2.then>n3.in", "n1.then>n3.in"]);
    expect(await undo(page)).toBe(true);
    expect((await graph(page)).edges).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);
  });

  test("an edge dropped on a pin that cannot take it changes nothing", async () => {
    // An execution output on a data input.
    await dragTo(
      page,
      pin("n2", "output", "on_failure"),
      await centerOf(page, pin("n3", "input", "locator")),
    );
    await page.mouse.up();
    expect((await graph(page)).edges).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);
    expect(await undo(page)).toBe(false);
  });

  test("Delete takes the selected node away with its edges", async () => {
    await page.click(`${node("n3")} .testcase-node__title`);
    expect(await classesOf(page, `${node("n3")} .testcase-node`)).toContain(
      "testcase-node--selected",
    );
    await page.keyboard.press("Delete");
    await expect.poll(async () => Object.keys((await graph(page)).nodes)).toEqual(["n1", "n2"]);
    expect((await graph(page)).edges).toEqual(["n1.then>n2.in"]);
    await expect.poll(() => countOf(page, ".vue-flow__node")).toBe(2);

    expect(await undo(page)).toBe(true);
    await expect.poll(() => countOf(page, ".vue-flow__node")).toBe(3);
    await expect.poll(() => countOf(page, ".vue-flow__edge")).toBe(2);
  });

  test("the letter O turns the selected node, and its edges follow the pins", async () => {
    const edge = '.vue-flow__edge[data-id="n1.then>n2.in"] .vue-flow__edge-path';
    const input = pin("n2", "input", "in");
    // A node that keeps its size when it turns: only the canvas can tell that its pins moved.
    await page.locator(`${node("n2")} .testcase-node`).evaluate((element) => {
      (element as HTMLElement).style.height = "160px";
    });
    await expect.poll(() => gapAtTarget(page, edge, input)).toBeLessThan(8);
    const before = await page.locator(edge).getAttribute("d");
    await page.click(`${node("n2")} .testcase-node__title`);
    await page.keyboard.press("o");

    await expect
      .poll(async () => (await graph(page)).nodes.n2)
      .toEqual({
        x: 0,
        y: 120,
        orientation: "horizontal",
      });
    expect(await classesOf(page, `${node("n2")} .testcase-node`)).not.toContain(
      "testcase-node--vertical",
    );
    // The execution input is on the left now, and the edge ends there.
    expect(await page.locator(input).getAttribute("data-handlepos")).toBe("left");
    await expect.poll(() => gapAtTarget(page, edge, input)).toBeLessThan(8);

    // Once more, and the node follows its graph again.
    await page.keyboard.press("o");
    await expect.poll(async () => (await graph(page)).nodes.n2).toEqual({ x: 0, y: 120 });
    await expect.poll(() => page.locator(edge).getAttribute("d")).toBe(before);
    expect(started.errors).toEqual([]);
  });

  test("below the zoom level of the setting the nodes are plain boxes", async () => {
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 200, y: 100, zoom: 0.2 }));
    await page.waitForSelector(".graph-canvas--far");
    expect(await page.locator(".testcase-node__title").allTextContents()).toEqual([
      "Start",
      "Go to",
      "Fill",
    ]);
    expect(await countOf(page, ".node-pins__label")).toBe(0);
    expect(await countOf(page, ".pin--data")).toBe(0);
    // The execution edges still have their ends.
    await expect.poll(() => countOf(page, ".vue-flow__edge.edge-exec")).toBe(2);

    await page.evaluate(() => window.canvasTest?.setRendering({ farViewZoom: 0.1 }));
    await page.waitForSelector(".graph-canvas:not(.graph-canvas--far)");
    await expect.poll(() => countOf(page, ".node-pins__label")).toBeGreaterThan(0);
    await page.evaluate(() =>
      window.canvasTest?.setRendering({ farViewZoom: 0.35, farView: false }),
    );
    expect(await countOf(page, ".graph-canvas--far")).toBe(0);
    expect(started.errors).toEqual([]);
  });
});

describe("adding nodes", () => {
  let started: Started;
  let page: Page;
  beforeAll(async () => {
    started = await start("");
    page = started.page;
  });
  afterAll(() => started.application.close());
  // The same fixture as above, at the same place on the canvas.
  beforeEach(async () => {
    await page.reload();
    await page.waitForSelector(node("n3"));
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 100, zoom: 1 }));
  });

  const item = (type: string): string => `[data-test="palette"] [data-type="${type}"]`;
  const search = '[data-test="node-search"]';

  /** A point of the graph as a point of the canvas element, at the viewport of the tests. */
  const onCanvas = (x: number, y: number) => ({ x: 300 + x, y: 100 + y });

  /** The same point in the window. */
  async function inWindow(x: number, y: number): Promise<{ x: number; y: number }> {
    const box = await page.locator(".graph-canvas").boundingBox();
    if (box === null) throw new Error("the canvas is not on the page");
    const point = onCanvas(x, y);
    return { x: box.x + point.x, y: box.y + point.y };
  }

  test("a node type dragged from the palette lands where it is dropped, as one step", async () => {
    await page
      .locator(item("web.click"))
      .dragTo(page.locator(".graph-canvas"), { targetPosition: onCanvas(400, 50) });

    await expect.poll(async () => (await graph(page)).types.n4).toBe("web.click");
    const after = await graph(page);
    expect(after.nodes.n4).toEqual({ x: 400, y: 50 });
    expect(after.edges).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);
    await page.waitForSelector(node("n4"));

    expect(await undo(page)).toBe(true);
    expect((await graph(page)).types.n4).toBeUndefined();
    await expect.poll(() => countOf(page, ".vue-flow__node")).toBe(3);
    expect(await page.evaluate(() => window.canvasTest?.blocked)).toEqual([]);
    expect(started.errors).toEqual([]);
  });

  test("a node type dropped on an execution edge goes between its two ends", async () => {
    const middle = await page.evaluate(() => {
      const path = document.querySelector<SVGPathElement>(
        '.vue-flow__edge[data-id="n1.then>n2.in"] .vue-flow__edge-path',
      );
      const matrix = path?.getScreenCTM() ?? undefined;
      if (path === null || matrix === undefined) throw new Error("the edge is not on the page");
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix);
      return { x: point.x, y: point.y };
    });
    const box = await page.locator(".graph-canvas").boundingBox();
    if (box === null) throw new Error("the canvas is not on the page");
    await page.locator(item("web.click")).dragTo(page.locator(".graph-canvas"), {
      targetPosition: { x: middle.x - box.x, y: middle.y - box.y },
    });

    await expect
      .poll(async () => (await graph(page)).edges)
      .toEqual(["n2.then>n3.in", "n1.then>n4.in", "n4.then>n2.in"]);
    await expect.poll(() => countOf(page, ".vue-flow__edge")).toBe(3);

    // One step: a single undo brings back the edge and takes the node away.
    expect(await undo(page)).toBe(true);
    const before = await graph(page);
    expect(before.edges).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);
    expect(before.types.n4).toBeUndefined();
    expect(started.errors).toEqual([]);
  });

  test("the palette works with the keyboard: search, arrows, Enter", async () => {
    await page.click('[data-test="palette"] input');
    await page.keyboard.type("click");
    await page.keyboard.press("ArrowDown");
    const list = page.locator('[data-test="palette"] [role="listbox"]');
    await expect
      .poll(() => list.evaluate((element) => element === document.activeElement))
      .toBe(true);
    const active = await list.getAttribute("aria-activedescendant");
    expect(await page.locator(`[id="${active ?? ""}"]`).getAttribute("data-type")).toBe(
      "web.click",
    );
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");

    // The second match, in the middle of the canvas.
    await expect.poll(async () => (await graph(page)).types.n4).toBe("web.dblclick");
    expect(await undo(page)).toBe(true);
    // Escape goes back to the search box.
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("INPUT");
  });

  test("a right click on the empty canvas opens the search menu there", async () => {
    const at = await inWindow(400, 300);
    await page.mouse.click(at.x, at.y, { button: "right" });
    await page.waitForSelector(search);
    const input = page.locator(`${search} input`);
    expect(await input.evaluate((element) => element === document.activeElement)).toBe(true);
    expect(await input.getAttribute("role")).toBe("combobox");
    await page.keyboard.type("go to");
    expect(await page.locator(`${search} [role="option"]`).count()).toBe(1);
    await page.keyboard.press("Enter");

    await expect.poll(async () => (await graph(page)).types.n4).toBe("web.goto");
    expect((await graph(page)).nodes.n4).toEqual({ x: 400, y: 300 });
    expect(await countOf(page, search)).toBe(0);
    expect(await undo(page)).toBe(true);
    expect(started.errors).toEqual([]);
  });

  test("Tab and Shift+F10 open the search menu at the mouse, and Escape closes it", async () => {
    await page.focus(".graph-canvas");
    const at = await inWindow(450, 20);
    await page.mouse.move(at.x, at.y);
    await page.keyboard.press("Tab");
    await page.waitForSelector(search);
    await page.keyboard.press("Escape");
    expect(await countOf(page, search)).toBe(0);
    expect(
      await page.evaluate(() => document.activeElement?.classList.contains("graph-canvas")),
    ).toBe(true);

    // Shift+F10 on the canvas itself opens the same menu.
    await page.keyboard.press("Shift+F10");
    await page.waitForSelector(search);
    await page.keyboard.press("Escape");

    await page.keyboard.press("Tab");
    await page.keyboard.type("util.log");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await graph(page)).types.n4).toBe("util.log");
    expect((await graph(page)).nodes.n4).toEqual({ x: 450, y: 20 });
    expect(await undo(page)).toBe(true);
  });

  test("an edge dropped on the empty canvas offers the nodes that take it and connects the chosen one", async () => {
    await dragTo(page, pin("n3", "output", "then"), await inWindow(420, 420));
    await page.mouse.up();
    await page.waitForSelector(search);
    // Only nodes with an execution input: no pure node, no Start.
    expect(await countOf(page, `${search} [data-type="web.click"]`)).toBe(1);
    expect(await countOf(page, `${search} [data-type="math.add"]`)).toBe(0);
    expect(await countOf(page, `${search} [data-type="flow.start"]`)).toBe(0);
    await page.keyboard.type("click");
    await page.keyboard.press("Enter");

    await expect
      .poll(async () => (await graph(page)).edges)
      .toEqual(["n1.then>n2.in", "n2.then>n3.in", "n3.then>n4.in"]);
    const after = await graph(page);
    expect(after.types.n4).toBe("web.click");
    expect(after.nodes.n4).toEqual({ x: 420, y: 420 });

    expect(await undo(page)).toBe(true);
    const before = await graph(page);
    expect(before.edges).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);
    expect(before.types.n4).toBeUndefined();
    expect(started.errors).toEqual([]);
  });

  test("the context menu of a node turns it, with the mouse or the keyboard", async () => {
    await page.click(`${node("n2")} .testcase-node__title`, { button: "right" });
    const turn = page.locator('[data-test="node-menu"] [role="menuitem"]');
    await expect
      .poll(() => turn.evaluate((element) => element === document.activeElement))
      .toBe(true);
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await graph(page)).nodes.n2?.orientation).toBe("horizontal");
    expect(await countOf(page, '[data-test="node-menu"]')).toBe(0);

    // Shift+F10 opens the menu of the selected node; the mouse picks the item.
    await page.click(`${node("n2")} .testcase-node__title`);
    await page.keyboard.press("Shift+F10");
    await turn.click();
    await expect.poll(async () => (await graph(page)).nodes.n2).toEqual({ x: 0, y: 120 });

    // Escape closes the menu and changes nothing.
    await page.click(`${node("n3")} .testcase-node__title`, { button: "right" });
    await page.keyboard.press("Escape");
    expect(await countOf(page, '[data-test="node-menu"]')).toBe(0);
    expect((await graph(page)).nodes.n3).toEqual({ x: 0, y: 280, orientation: "horizontal" });
    expect(await undo(page)).toBe(true);
    expect((await graph(page)).nodes.n2).toEqual({ x: 0, y: 120, orientation: "horizontal" });
    expect(started.errors).toEqual([]);
  });
});

describe("a graph of 2 000 nodes", () => {
  const NODES = 2000;
  let started: Started;
  let page: Page;
  beforeAll(async () => {
    started = await start(`nodes=${NODES}`);
    page = started.page;
    await page.waitForSelector(".vue-flow__node");
  });

  test("opens on the whole graph, which is the far view", async () => {
    await page.waitForSelector(".graph-canvas--far");
    await expect.poll(nodesInPage, { timeout: 30_000 }).toBe(NODES);
    expect(await page.evaluate(() => window.canvasTest?.viewport().zoom)).toBeLessThan(0.2);
  });
  afterAll(() => started.application.close());

  const nodesInPage = () => countOf(page, ".vue-flow__node");
  const zoomTo = (zoom: number) =>
    page.evaluate((level) => window.canvasTest?.setViewport({ x: 0, y: 0, zoom: level }), zoom);

  test("has only the nodes on screen in the page at a working zoom", async () => {
    await zoomTo(1);
    await page.waitForSelector(".graph-canvas:not(.graph-canvas--far)");
    await expect.poll(nodesInPage).toBeLessThan(100);
    const shown = await nodesInPage();
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(100);
    expect(await countOf(page, ".vue-flow__edge.edge-data")).toBeGreaterThan(0);
  });

  test("has every node in the page in the far view, brought in over several frames", async () => {
    await zoomTo(0.2);
    // Right after the change the nodes that were not on screen are still on their way.
    expect(await nodesInPage()).toBeLessThan(NODES);
    await expect.poll(nodesInPage, { timeout: 30_000 }).toBe(NODES);
    expect(await countOf(page, ".vue-flow__edge.edge-data")).toBe(0);
    expect(await countOf(page, ".vue-flow__edge.edge-exec")).toBeGreaterThan(1000);
    expect(started.errors).toEqual([]);
  });

  test("follows the settings of the user for which nodes are in the page", async () => {
    await page.evaluate(() => window.canvasTest?.setRendering({ farViewKeepsAllNodes: false }));
    await expect.poll(nodesInPage).toBeLessThan(NODES);
    await page.evaluate(() => window.canvasTest?.setRendering({ farViewKeepsAllNodes: true }));
    await expect.poll(nodesInPage, { timeout: 30_000 }).toBe(NODES);

    // Back at a working zoom the nodes off screen leave the page again.
    await zoomTo(1);
    await expect.poll(nodesInPage).toBeLessThan(100);
    expect(await countOf(page, ".vue-flow__edge.edge-data")).toBeGreaterThan(0);
    expect(started.errors).toEqual([]);
  });
});
