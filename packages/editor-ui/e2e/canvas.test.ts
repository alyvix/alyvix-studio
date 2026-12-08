// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Looks at the canvas in the browser of Electron, with the mouse and the keyboard of a user. The
// test page (e2e/canvas) is built first: `npm run test:e2e` does both.

import { join } from "node:path";
import type { Command } from "@alyvix/graph-model";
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

describe("the properties panel", () => {
  let started: Started;
  let page: Page;
  beforeAll(async () => {
    started = await start("");
    page = started.page;
  });
  afterAll(() => started.application.close());
  beforeEach(async () => {
    await page.reload();
    await page.waitForSelector(node("n3"));
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 100, zoom: 1 }));
  });

  const panel = '[data-test="properties"]';
  const nodeOf = (id: string) => page.evaluate((nodeId) => window.canvasTest?.node(nodeId), id);
  const execute = (...commands: Command[]) =>
    page.evaluate((all) => window.canvasTest?.execute(...all), commands);
  /** Selects a node with a click on its title. */
  const select = (id: string) => page.click(`${node(id)} .testcase-node__title`);
  /** Types into a field of the panel and leaves it, as a user does. */
  async function type(selector: string, text: string): Promise<void> {
    await page.fill(`${panel} ${selector}`, text);
    await page.press(`${panel} ${selector}`, "Tab");
  }
  /** Carbon hides the input of a toggle behind its label. */
  async function toggle(selector: string): Promise<void> {
    const id = await page.getAttribute(`${panel} input${selector}`, "id");
    await page.click(`label[for="${id}"]`);
  }
  const text = () => page.textContent(panel);

  test("shows the selected node, and says so when none or several are selected", async () => {
    expect(await text()).toContain("Select a node on the canvas");
    await select("n2");
    await expect.poll(text).toContain("Go to");
    expect(
      await page.inputValue(`${panel} [data-test="input-url"] select[data-test="source"]`),
    ).toBe("expr");
    expect(await page.inputValue(`${panel} [data-test="input-url"] input`)).toBe(
      "${base_url}/login",
    );
    expect(await page.inputValue(`${panel} input[data-test="timeout"]`)).toBe("10000");
    expect(await page.inputValue(`${panel} input[data-test="measure-name"]`)).toBe("open_login");

    await page.click(`${node("n3")} .testcase-node__title`, { modifiers: ["Control"] });
    await expect.poll(text).toContain("2 nodes are selected");
    await page.click(".vue-flow__pane", { position: { x: 20, y: 20 } });
    await expect.poll(text).toContain("Select a node on the canvas");
    expect(started.errors).toEqual([]);
    expect(await page.evaluate(() => window.canvasTest?.blocked)).toEqual([]);
  });

  test("changes the title, the time limit and the measure, each undone in one step", async () => {
    await select("n2");
    await type('input[data-test="node-title"]', "Open the portal");
    await expect.poll(async () => (await nodeOf("n2"))?.title).toBe("Open the portal");
    await expect
      .poll(() => page.textContent(`${node("n2")} .testcase-node__title`))
      .toBe("Open the portal");

    await type('input[data-test="timeout"]', "5000");
    await expect.poll(async () => (await nodeOf("n2"))?.timeout_ms).toBe(5000);

    await type('input[data-test="measure-warning"]', "1500");
    await expect.poll(async () => (await nodeOf("n2"))?.measure?.warning_ms).toBe(1500);
    await page.selectOption(`${panel} select[data-test="measure-detail"]`, "network");
    await expect.poll(async () => (await nodeOf("n2"))?.measure?.detail).toBe("network");
    await toggle('[data-test="measure-enabled"]');
    await expect.poll(async () => (await nodeOf("n2"))?.measure?.enabled).toBe(false);
    // Off keeps the limits, so that on brings them back.
    expect((await nodeOf("n2"))?.measure?.warning_ms).toBe(1500);

    expect(await undo(page)).toBe(true);
    await expect.poll(async () => (await nodeOf("n2"))?.measure?.enabled).toBe(true);
    expect(await undo(page)).toBe(true);
    expect((await nodeOf("n2"))?.measure?.detail).toBe("web_vitals");
    expect(await undo(page)).toBe(true);
    expect((await nodeOf("n2"))?.measure?.warning_ms).toBe(2000);
    expect(await undo(page)).toBe(true);
    expect((await nodeOf("n2"))?.timeout_ms).toBe(10000);
    await expect.poll(() => page.inputValue(`${panel} input[data-test="timeout"]`)).toBe("10000");
    expect(started.errors).toEqual([]);
  });

  test("changes where an input takes its value from, and the value itself", async () => {
    await select("n2");
    const input = `${panel} [data-test="input-wait_until"]`;
    // A value starts as the default of the input.
    await page.selectOption(`${input} select[data-test="source"]`, "value");
    await expect
      .poll(async () => (await nodeOf("n2"))?.inputs?.wait_until)
      .toEqual({ value: "domcontentloaded" });
    await page.selectOption(`${input} select:not([data-test="source"])`, "load");
    await expect
      .poll(async () => (await nodeOf("n2"))?.inputs?.wait_until)
      .toEqual({
        value: "load",
      });
    // The literal editor in the node shows the same value.
    expect(await page.inputValue(`${node("n2")} select.node-literal`)).toBe("load");

    const url = `${panel} [data-test="input-url"]`;
    await page.selectOption(`${url} select[data-test="source"]`, "param");
    await page.selectOption(`${url} select[data-test="name"]`, "base_url");
    await expect.poll(async () => (await nodeOf("n2"))?.inputs?.url).toEqual({ param: "base_url" });
    await page.selectOption(`${url} select[data-test="source"]`, "pin");
    await expect.poll(async () => (await nodeOf("n2"))?.inputs?.url).toBeUndefined();

    expect(await undo(page)).toBe(true);
    expect((await nodeOf("n2"))?.inputs?.url).toEqual({ param: "base_url" });
    expect(await undo(page)).toBe(true);
    expect(await undo(page)).toBe(true);
    expect((await nodeOf("n2"))?.inputs?.wait_until).toEqual({ value: "domcontentloaded" });
    expect(started.errors).toEqual([]);
  });

  test("edits a locator by its strategy, and writes it only when it is complete", async () => {
    await select("n3");
    const locator = `${panel} [data-test="input-locator"]`;
    await page.selectOption(`${locator} select[data-test="locator-strategy"]`, "css");
    // The selector is missing: nothing is written, and the field says why.
    await expect.poll(() => page.textContent(locator)).toContain("Fill in this field.");
    expect((await nodeOf("n3"))?.inputs?.locator).toEqual({
      value: { strategy: "label", name: "Password" },
    });
    await type('[data-test="input-locator"] input[data-test="locator-value"]', "#password");
    await expect
      .poll(async () => (await nodeOf("n3"))?.inputs?.locator)
      .toEqual({ value: { strategy: "css", value: "#password" } });

    await page.selectOption(`${locator} select[data-test="locator-strategy"]`, "role");
    await type('[data-test="input-locator"] input[data-test="locator-role"]', "textbox");
    await type('[data-test="input-locator"] input[data-test="locator-name"]', "Password");
    await expect
      .poll(async () => (await nodeOf("n3"))?.inputs?.locator)
      .toEqual({ value: { strategy: "role", role: "textbox", name: "Password" } });
    expect(await undo(page)).toBe(true);
    expect((await nodeOf("n3"))?.inputs?.locator).toEqual({
      value: { strategy: "role", role: "textbox" },
    });
    expect(started.errors).toEqual([]);
  });

  test("does not write a wrong value, and says why next to the field", async () => {
    await select("n2");
    await type('input[data-test="timeout"]', "-5");
    await expect.poll(text).toContain("Enter a number of at least 0.");
    await type('input[data-test="timeout"]', "2.5");
    await expect.poll(text).toContain("Enter a whole number.");
    expect((await nodeOf("n2"))?.timeout_ms).toBe(10000);
    expect(await page.locator(`${panel} [role="alert"]`).count()).toBe(1);

    // A config value outside the limits of the config schema of the node type.
    expect(
      await execute({
        type: "add_node",
        graph: { kind: "event", id: "main" },
        node: { type: "string.concat", id: "join", config: { count: 2 } },
        position: { x: 300, y: 0 },
      }),
    ).toBe(true);
    await select("join");
    await type('input[data-test="config-count"]', "1");
    await expect.poll(text).toContain("Enter a number of at least 2.");
    expect((await nodeOf("join"))?.config).toEqual({ count: 2 });
    await type('input[data-test="config-count"]', "3");
    await expect.poll(async () => (await nodeOf("join"))?.config).toEqual({ count: 3 });
    // The node has a pin more.
    await expect.poll(() => countOf(page, pin("join", "input", "text_2"))).toBe(1);
    expect(await undo(page)).toBe(true);
    expect((await nodeOf("join"))?.config).toEqual({ count: 2 });
    expect(started.errors).toEqual([]);
  });

  test("a secret comes only from a parameter, and a key is written with its modifiers", async () => {
    const main = { kind: "event", id: "main" } as const;
    expect(
      await execute(
        {
          type: "add_node",
          graph: main,
          node: { type: "web.totp", id: "code" },
          position: { x: 300, y: 0 },
        },
        {
          type: "add_node",
          graph: main,
          node: { type: "web.press", id: "press" },
          position: { x: 300, y: 200 },
        },
      ),
    ).toBe(true);
    await select("code");
    const secret = `${panel} [data-test="input-secret"]`;
    expect(
      await page
        .locator(`${secret} select[data-test="source"] option`)
        .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value)),
    ).toEqual(["param", "pin"]);
    await page.selectOption(`${secret} select[data-test="source"]`, "param");
    // Only the secret parameter fits a secret input.
    await page.selectOption(`${secret} select[data-test="name"]`, "password");
    await expect
      .poll(async () => (await nodeOf("code"))?.inputs?.secret)
      .toEqual({ param: "password" });

    await select("press");
    const key = `${panel} [data-test="input-key"]`;
    await page.selectOption(`${key} select[data-test="source"]`, "value");
    await page.fill(`${key} input[data-test="key"]`, "Enter");
    await page.locator(`${key} input[data-test="key"]`).blur();
    await expect.poll(async () => (await nodeOf("press"))?.inputs?.key).toEqual({ value: "Enter" });
    const control = await page.getAttribute(`${key} input[data-test="modifier-Control"]`, "id");
    await page.click(`label[for="${control}"]`);
    await expect
      .poll(async () => (await nodeOf("press"))?.inputs?.key)
      .toEqual({ value: "Control+Enter" });
    expect(started.errors).toEqual([]);
  });

  test("the literal editor in a node writes its value, and typing in it moves and deletes nothing", async () => {
    // Without its template the address of Go to is a literal, edited in the node.
    expect(
      await execute({
        type: "set_input",
        graph: { kind: "event", id: "main" },
        node: "n2",
        input: "url",
        source: null,
      }),
    ).toBe(true);
    const field = `${node("n2")} input.node-literal`;
    await page.waitForSelector(field);
    const before = (await graph(page)).nodes.n2;
    // A drag that starts in the field selects text, it does not move the node.
    await dragTo(page, field, { x: 700, y: 500 });
    await page.mouse.up();
    await page.click(field);
    await page.keyboard.type("https://portal.example");
    // Keys that are shortcuts on the canvas are text here.
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Delete");
    await page.keyboard.type("eo");
    await page.keyboard.press("Tab");
    await expect
      .poll(async () => (await nodeOf("n2"))?.inputs?.url)
      .toEqual({ value: "https://portal.exampleo" });
    expect((await graph(page)).nodes.n2).toEqual(before);
    expect(Object.keys((await graph(page)).nodes)).toEqual(["n1", "n2", "n3"]);

    await page.selectOption(`${node("n2")} select.node-literal`, "networkidle");
    await expect
      .poll(async () => (await nodeOf("n2"))?.inputs?.wait_until)
      .toEqual({ value: "networkidle" });
    await page.click(`${node("n3")} input.node-literal`);
    await expect.poll(async () => (await nodeOf("n3"))?.inputs?.sensitive).toEqual({ value: true });
    expect(await undo(page)).toBe(true);
    expect((await nodeOf("n3"))?.inputs?.sensitive).toBeUndefined();

    // A number that is not one is not written; the status says why.
    expect(
      await execute({
        type: "add_node",
        graph: { kind: "event", id: "main" },
        node: { type: "string.regex_extract", id: "extract" },
        position: { x: 300, y: 0 },
      }),
    ).toBe(true);
    const group = `${node("extract")} input.node-literal[inputmode="decimal"]`;
    await page.fill(group, "1.5");
    await page.press(group, "Tab");
    await expect
      .poll(() => page.evaluate(() => window.canvasTest?.refusals.at(-1)))
      .toBe("Enter a whole number.");
    expect((await nodeOf("extract"))?.inputs).toBeUndefined();

    // In the far view the nodes have no editors.
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 200, y: 100, zoom: 0.2 }));
    await page.waitForSelector(".graph-canvas--far");
    expect(await countOf(page, ".node-literal")).toBe(0);
    expect(started.errors).toEqual([]);
  });
});
