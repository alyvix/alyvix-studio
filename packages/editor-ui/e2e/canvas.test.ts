// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Looks at the canvas in the browser of Electron, with the mouse and the keyboard of a user. The
// test page (e2e/canvas) is built first: `npm run test:e2e` does both.

import { join } from "node:path";
import type { Command, PinRef } from "@alyvix/graph-model";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { contentSecurityPolicy } from "../../../apps/desktop/src/main/pages.js";
import { SLACK } from "./budget.js";
import type { CanvasRendering } from "../src/canvas/view.js";
import type { Frames } from "./canvas/main.js";

const windowProgram = join(import.meta.dirname, "canvas", "window.mjs");
// macOS has no key for the context menu: the mouse opens it there.
const HAS_MENU_KEY = process.platform !== "darwin";
// macOS has Command where the other systems have Control.
const MAIN = process.platform === "darwin" ? "Meta" : "Control";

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
  // The points of the tests are for the window of window.mjs; a smaller screen cuts the window,
  // and the tests would then fail one by one in ways that say nothing.
  const size = await page.evaluate(() => ({
    window: window.innerWidth,
    screen: screen.availWidth,
  }));
  if (size.window < 1600) {
    await application.close();
    throw new Error(
      `The test window is ${size.window} pixels wide on a screen of ${size.screen}: the tests need 1632.`,
    );
  }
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
/** How many of the elements are painted: a hidden one keeps its room in the page. */
const paintedOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluateAll(
      (elements) =>
        elements.filter((element) => getComputedStyle(element).visibility === "visible").length,
    );
/** Every node by its id: its size in the graph, which the zoom does not change, and its place. */
const boxesOf = (page: Page) =>
  page.locator(".vue-flow__node").evaluateAll((elements) =>
    Object.fromEntries(
      elements.map((element) => {
        const { width, height } = getComputedStyle(element);
        return [
          element.getAttribute("data-id") ?? "",
          { width, height, at: (element as HTMLElement).style.transform },
        ];
      }),
    ),
  );
/** The line of every data edge on the canvas, to a tenth of a pixel, by the id of the edge. */
const dataEdgesOf = (page: Page) =>
  page
    .locator(".vue-flow__edge.edge-data")
    .evaluateAll((edges) =>
      Object.fromEntries(
        edges.map((edge) => [
          edge.getAttribute("data-id") ?? "",
          (edge.querySelector(".vue-flow__edge-path")?.getAttribute("d") ?? "").replace(
            /-?\d+\.\d+/g,
            (length) => Number(length).toFixed(1),
          ),
        ]),
      ),
    );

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
    // A page cannot set frame-ancestors for itself; the rest is the policy of the application,
    // without the nonce of the style elements of the code view, which this page does not have.
    expect(policy).toBe(
      contentSecurityPolicy("n").replace(" 'nonce-n'", "").replace("; frame-ancestors 'none'", ""),
    );

    expect(await page.locator(".testcase-node__title").allTextContents()).toEqual([
      "Start",
      "Go to 2",
      "Fill 3",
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

  test("the block of a node has its name on top and its type at the bottom, above its lower pins", async () => {
    const main = { kind: "event", id: "main" } as const;
    const long = "Type the number of the order that the shop gave after the payment";
    const added = await page.evaluate(
      ([graph, title]) =>
        window.canvasTest?.execute(
          { type: "add_function", function: { id: "login", name: "Log in" } },
          {
            type: "add_node",
            graph,
            node: { id: "n4", type: "flow.call_function", config: { function: "login" } },
            position: { x: 400, y: 0 },
          },
          {
            type: "add_node",
            graph,
            node: { id: "submit", type: "web.click" },
            position: { x: 400, y: 300 },
          },
          { type: "update_node", graph, node: "n3", changes: { title } },
        ),
      [main, long] as const,
    );
    expect(added).toBe(true);
    const block = (id: string) =>
      page.locator(node(id)).evaluate((element) => {
        const name = element.querySelector(".testcase-node__name");
        const type = element.querySelector(".testcase-node__type");
        const box = element.querySelector(".testcase-node")?.getBoundingClientRect();
        const line = type?.getBoundingClientRect();
        const text = document.createRange();
        if (name === null || type === null || box === undefined || line === undefined) {
          throw new Error("the block has no name or no type");
        }
        text.selectNodeContents(type);
        const words = text.getBoundingClientRect();
        const lower = [...element.querySelectorAll(".node-pins--bottom .pin, .node-pins__label")];
        return {
          name: name.textContent.trim(),
          type: type.textContent.trim(),
          said: element.getAttribute("aria-label"),
          // Whole names, for the pointer, also where the block cuts them.
          title: name.getAttribute("title"),
          width: box.width,
          under: line.top >= name.getBoundingClientRect().bottom,
          inside: line.bottom <= box.bottom && words.left >= box.left,
          covers: lower.some((pin) => {
            const part = pin.getBoundingClientRect();
            return (
              part.left < words.right &&
              part.right > words.left &&
              part.top < words.bottom &&
              part.bottom > words.top
            );
          }),
        };
      });
    const placed = { under: true, inside: true, covers: false };
    await page.waitForSelector(node("submit"));
    // n1, n2, n4 and submit are vertical, n3 is horizontal.
    expect(await block("n1")).toMatchObject({ name: "Start", type: "Start", ...placed });
    expect(await block("n2")).toMatchObject({
      name: "Go to 2",
      type: "Go to",
      said: "Go to 2, Go to",
      ...placed,
    });
    expect(await block("n4")).toMatchObject({
      name: "Log in 4",
      type: "Call function: Log in",
      ...placed,
    });
    expect(await block("submit")).toMatchObject({ name: "Click submit", type: "Click", ...placed });
    await expect.poll(() => block("n3")).toMatchObject({ title: long, type: "Fill", ...placed });
    expect((await block("n3")).width).toBeLessThan(340);
    // A new name of the function reaches the block of its call.
    await page.evaluate(() =>
      window.canvasTest?.execute({
        type: "update_function",
        function: "login",
        changes: { name: "Sign in" },
      }),
    );
    await expect
      .poll(() => block("n4"))
      .toMatchObject({
        name: "Sign in 4",
        type: "Call function: Sign in",
      });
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

  test("an edge follows its pin when the pin moves and the node keeps its size", async () => {
    const main = { kind: "event", id: "main" } as const;
    const strings = (...ids: string[]) => ids.map((id) => ({ id, type: "string" }));
    const execute = (...commands: Command[]) =>
      page.evaluate((given) => window.canvasTest?.execute(...given), commands);
    // The outputs give the node its height, and the last input its width.
    const added = await execute(
      { type: "add_function", function: { id: "calc", name: "Calculate" } },
      {
        type: "update_function",
        function: "calc",
        changes: {
          inputs: strings("a", "b", "c"),
          outputs: strings("o1", "o2", "o3", "o4", "o5", "o6", "o7", "o8", "o9"),
        },
      },
      {
        type: "add_node",
        graph: main,
        node: { id: "call", type: "flow.call_function", config: { function: "calc" } },
        position: { x: 700, y: 0 },
      },
      {
        type: "add_node",
        graph: main,
        node: { id: "read", type: "web.get_attribute" },
        position: { x: 400, y: 300 },
      },
      { type: "connect", graph: main, from: ["read", "value"], to: ["call", "b"] },
    );
    expect(added).toBe(true);
    const target = pin("call", "input", "b");
    const edge = '.vue-flow__edge[data-id="read.value>call.b"] .vue-flow__edge-path';
    await page.waitForSelector(edge);
    await expect.poll(() => gapAtTarget(page, edge, target)).toBeLessThan(9);
    const size = (await boxesOf(page))["call"];
    const { y } = await centerOf(page, target);

    // An edge into the first input takes its editor away: the second input moves up.
    await execute({ type: "connect", graph: main, from: ["read", "value"], to: ["call", "a"] });
    await expect.poll(async () => (await centerOf(page, target)).y).toBeLessThan(y - 10);
    expect((await boxesOf(page))["call"]).toEqual(size);
    await expect.poll(() => gapAtTarget(page, edge, target)).toBeLessThan(9);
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

  test("an edge lies behind every node, whatever is selected, and the line being drawn lies over them", async () => {
    // What the page stacks by: the edges, the nodes, and the line that follows the mouse.
    const levels = () =>
      page.evaluate(() => {
        const of = (selector: string): number[] =>
          [...document.querySelectorAll(selector)].map(
            (element) => Number(getComputedStyle(element).zIndex) || 0,
          );
        const edges = document.querySelector(".vue-flow__edges");
        const nodes = document.querySelector(".vue-flow__nodes");
        return {
          edges: of(".vue-flow__edges svg"),
          nodes: of(".vue-flow__node"),
          line: of(".vue-flow__connectionline"),
          // At the same level the nodes are painted last, so over the edges.
          nodesLast:
            edges !== null &&
            nodes !== null &&
            (edges.compareDocumentPosition(nodes) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        };
      });

    // A selected node is lifted over the others: its edges stay under the nodes they cross.
    await page.click(`${node("n3")} .testcase-node__title`);
    let seen = await levels();
    expect(seen.edges.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...seen.nodes)).toBeGreaterThan(Math.min(...seen.nodes));
    expect(Math.max(...seen.edges)).toBeLessThanOrEqual(Math.min(...seen.nodes));
    expect(seen.nodesLast).toBe(true);

    // The line of a drag is over every node, the selected one too, until it is dropped.
    await dragTo(
      page,
      pin("n2", "output", "on_failure"),
      await centerOf(page, pin("n3", "input", "locator")),
    );
    seen = await levels();
    expect(seen.line).toHaveLength(1);
    expect(seen.line[0]).toBeGreaterThan(Math.max(...seen.nodes));
    expect(Math.max(...seen.edges)).toBeLessThanOrEqual(Math.min(...seen.nodes));
    await page.mouse.up();
    expect((await graph(page)).edges).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);
    expect(started.errors).toEqual([]);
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

  test("a vision node shows the number of its subs, the pins of the subs that ask for it, and every pin with an edge", async () => {
    const box = (x: number) => ({ x, y: 300, width: 40, height: 20 });
    const region = {
      rect: { x: 0, y: 280, width: 600, height: 60 },
      unlimited: { left: false, up: false, right: false, down: false },
    };
    const components = [
      { id: "main", type: "image", rect: box(10) },
      { id: "a", type: "image", rect: box(100), region },
      { id: "b", type: "image", rect: box(200), region, expose_pins: true },
    ].map((component) => ({
      ...component,
      image: { template: `n4_${component.id}.png`, threshold: 0.9, colors: true },
    }));
    const added = await page.evaluate(
      (config) =>
        window.canvasTest?.execute(
          {
            type: "add_node",
            graph: { kind: "event", id: "main" },
            node: { id: "n4", type: "vision.object", config },
            position: { x: 400, y: 0 },
          },
          {
            type: "add_node",
            graph: { kind: "event", id: "main" },
            node: { id: "n5", type: "vision.click_at" },
            position: { x: 400, y: 400 },
          },
        ),
      { components },
    );
    expect(added).toBe(true);
    await page.waitForSelector(node("n4"));
    const subs = await page.textContent(`${node("n4")} [data-test="node-subs"]`);
    expect(subs?.trim()).toBe("Subs: 2");
    for (const shown of ["main_point", "b_area", "b_point"]) {
      expect(await countOf(page, pin("n4", "output", shown)), shown).toBe(1);
    }
    expect(await countOf(page, pin("n4", "output", "a_point"))).toBe(0);

    // An edge on a pin of a sub that is not shown as pins: the pin is drawn for it.
    const wired = await page.evaluate(() =>
      window.canvasTest?.execute({
        type: "connect",
        graph: { kind: "event", id: "main" },
        from: ["n4", "a_point"],
        to: ["n5", "point"],
      }),
    );
    expect(wired).toBe(true);
    await expect.poll(() => countOf(page, pin("n4", "output", "a_point"))).toBe(1);
    await expect
      .poll(() => countOf(page, '.vue-flow__edge[data-id="n4.a_point>n5.point"]'))
      .toBe(1);
    expect(started.errors).toEqual([]);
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

  /**
   * Adds the kinds of nodes that the fixture does not have: a text wired to the address of Go to
   * (which gets a reroute point on the way), a vision node with its picture, and a collapsed group
   * of two nodes after Fill.
   */
  async function addEveryKind(): Promise<void> {
    const main = { kind: "event", id: "main" } as const;
    const size = { width: 800, height: 500 };
    const added = await page.evaluate((commands) => window.canvasTest?.execute(...commands), [
      {
        type: "add_screenshot",
        screenshot: {
          id: "s1",
          ...size,
          context: {
            viewport: size,
            device_scale_factor: 1,
            browser_engine: "chromium",
            color_scheme: "light",
            locale: "en-US",
            operating_system: "windows",
            font_rendering: "directwrite",
          },
        },
      },
      {
        type: "add_node",
        graph: main,
        node: { id: "text", type: "data.literal", config: { type: "string", value: "a" } },
        position: { x: -340, y: 120 },
      },
      {
        type: "add_node",
        graph: main,
        node: { id: "point", type: "flow.reroute" },
        position: { x: -60, y: 140 },
      },
      { type: "set_input", graph: main, node: "n2", input: "url", source: null },
      { type: "connect", graph: main, from: ["text", "value"], to: ["point", "value"] },
      { type: "connect", graph: main, from: ["point", "value"], to: ["n2", "url"] },
      {
        type: "add_node",
        graph: main,
        node: {
          id: "look",
          type: "vision.object",
          screenshot_id: "s1",
          config: {
            components: [
              {
                id: "main",
                type: "image",
                rect: { x: 20, y: 20, width: 120, height: 60 },
                image: { template: "look_main.png", threshold: 0.9, colors: true },
              },
            ],
          },
        },
        position: { x: 400, y: 0 },
      },
      {
        type: "add_node",
        graph: main,
        node: { id: "send", type: "web.click" },
        position: { x: 400, y: 300 },
      },
      {
        type: "add_node",
        graph: main,
        node: { id: "wait", type: "web.click" },
        position: { x: 400, y: 480 },
      },
      { type: "connect", graph: main, from: ["n3", "then"], to: ["send", "in"] },
      { type: "connect", graph: main, from: ["send", "then"], to: ["wait", "in"] },
      {
        type: "add_group",
        graph: main,
        group: { id: "g2", name: "Send" },
        nodes: ["send", "wait"],
      },
      { type: "collapse_group", graph: main, group: "g2", collapsed: true },
    ] satisfies Command[]);
    expect(added).toBe(true);
    await page.waitForSelector(node("group:g2"));
    await expect.poll(() => countOf(page, ".vue-flow__edge.edge-data")).toBe(2);
    await expect.poll(() => countOf(page, ".vue-flow__edge.edge-exec")).toBe(3);
  }

  test("a small graph is drawn in full however far it is zoomed out", async () => {
    await addEveryKind();
    const before = await boxesOf(page);
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 300, zoom: 0.05 }));
    expect(await countOf(page, ".graph-canvas--far")).toBe(0);
    expect(await countOf(page, '[data-test="minimap"]')).toBe(1);
    expect(Object.keys(await dataEdgesOf(page))).toHaveLength(2);
    expect(await countOf(page, `${node("look")} img`)).toBe(1);
    expect(await countOf(page, ".pin--data")).toBeGreaterThan(0);
    for (const part of [".testcase-node__type", ".node-pins__label", ".node-literal"]) {
      expect(await paintedOf(page, part), part).toBe(await countOf(page, part));
      expect(await countOf(page, part), part).toBeGreaterThan(0);
    }
    expect(await boxesOf(page)).toEqual(before);
    expect(started.errors).toEqual([]);
  });

  test("the far view starts above the number of nodes and below the zoom level of the settings", async () => {
    const set = (changes: Partial<CanvasRendering>) =>
      page.evaluate((each) => window.canvasTest?.setRendering(each), changes);
    const near = () => page.waitForSelector(".graph-canvas:not(.graph-canvas--far)");
    const far = () => page.waitForSelector(".graph-canvas--far");
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 200, y: 100, zoom: 0.2 }));
    // The fixture has three nodes: with that number of nodes a graph is not large yet.
    await set({ farViewNodes: 2 });
    await far();
    await set({ farViewNodes: 3 });
    await near();
    await set({ farViewNodes: 0 });
    await far();
    await set({ farViewZoom: 0.1 });
    await near();
    await set({ farViewZoom: 0.35 });
    await far();
    await set({ farView: false });
    await near();
    expect(started.errors).toEqual([]);
  });

  test("the far view hides what is too small to read, and paints names, execution pins and edges", async () => {
    await addEveryKind();
    await page.evaluate(() => window.canvasTest?.setRendering({ farViewNodes: 0 }));
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 200, y: 100, zoom: 0.2 }));
    await page.waitForSelector(".graph-canvas--far");
    expect(await page.locator(".testcase-node__title").allTextContents()).toEqual(
      expect.arrayContaining(["Start", "Go to 2", "Fill 3", "Send"]),
    );
    expect(await paintedOf(page, ".testcase-node__name")).toBe(
      await countOf(page, ".testcase-node__name"),
    );
    for (const part of [
      ".testcase-node__type",
      ".testcase-node__subs",
      ".node-pins__label",
      ".node-literal",
    ]) {
      expect(await countOf(page, part), part).toBeGreaterThan(0);
      expect(await paintedOf(page, part), part).toBe(0);
    }
    expect(await countOf(page, '[data-test="node-thumbnail"]')).toBe(1);
    expect(await countOf(page, '[data-test="node-thumbnail"] img')).toBe(0);
    expect(await countOf(page, ".pin--data")).toBe(0);
    await expect.poll(() => countOf(page, ".vue-flow__edge.edge-data")).toBe(0);
    expect(await countOf(page, '[data-test="minimap"]')).toBe(0);
    expect(await countOf(page, ".vue-flow__edge.edge-exec")).toBe(3);
    expect(await paintedOf(page, ".pin--exec")).toBe(await countOf(page, ".pin--exec"));
    expect(started.errors).toEqual([]);
  });

  test("in the far view every node keeps its size and place, and the execution edges end on the nodes", async () => {
    await addEveryKind();
    const full = await boxesOf(page);
    expect(Object.keys(full).sort()).toEqual(
      ["group:g2", "look", "n1", "n2", "n3", "point", "text"].sort(),
    );
    const zoom = 0.3;
    await page.evaluate(() => window.canvasTest?.setRendering({ farViewNodes: 0 }));
    await page.evaluate(
      (level) => window.canvasTest?.setViewport({ x: 200, y: 100, zoom: level }),
      zoom,
    );
    await page.waitForSelector(".graph-canvas--far");
    expect(await boxesOf(page)).toEqual(full);

    /** How far each end of each execution edge is from the border of the nearest node. */
    const gaps = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll(".vue-flow__node")].map((element) =>
        element.getBoundingClientRect(),
      );
      const toBorder = ({ x, y }: DOMPoint, box: DOMRect): number => {
        const [dx, dy] = [
          Math.max(box.left - x, x - box.right),
          Math.max(box.top - y, y - box.bottom),
        ];
        return dx <= 0 && dy <= 0
          ? Math.min(-dx, -dy)
          : Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
      };
      const paths = document.querySelectorAll<SVGPathElement>(
        ".vue-flow__edge.edge-exec .vue-flow__edge-path",
      );
      return [...paths].flatMap((path) => {
        const matrix = path.getScreenCTM() ?? undefined;
        return [0, path.getTotalLength()].map((at) => {
          const point = path.getPointAtLength(at).matrixTransform(matrix);
          return Math.min(...boxes.map((box) => toBorder(point, box)));
        });
      });
    });
    expect(gaps).toHaveLength(6);
    // A pin is 12 pixels wide in the graph, and half of it is outside the node.
    for (const gap of gaps) expect(gap).toBeLessThan(12 * zoom);
    expect(started.errors).toEqual([]);
  });

  test("zoomed out and in again, every node and data edge is where it was", async () => {
    await addEveryKind();
    await page.evaluate(() => window.canvasTest?.setRendering({ farViewNodes: 0 }));
    const nodes = await boxesOf(page);
    const lines = await dataEdgesOf(page);
    for (let time = 0; time < 3; time++) {
      await page.evaluate(() => window.canvasTest?.setViewport({ x: 200, y: 100, zoom: 0.2 }));
      await page.waitForSelector(".graph-canvas--far");
      await expect.poll(() => dataEdgesOf(page)).toEqual({});
      await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 100, zoom: 1 }));
      await page.waitForSelector(".graph-canvas:not(.graph-canvas--far)");
      await expect.poll(() => dataEdgesOf(page)).toEqual(lines);
      expect(await boxesOf(page)).toEqual(nodes);
    }
    const edge = '.vue-flow__edge[data-id="point.value>n2.url"] .vue-flow__edge-path';
    expect(await gapAtTarget(page, edge, pin("n2", "input", "url"))).toBeLessThan(8);
    expect(started.errors).toEqual([]);
  });

  test("a run shows the state of each node with a word and an icon, and moves the edge it follows", async () => {
    const badge = (id: string): string => `${node(id)} [data-test="node-status"]`;
    await page.evaluate(() => window.canvasTest?.setRun({ n1: "ok", n2: "running" }, true));
    await page.waitForSelector(badge("n2"));
    expect(await page.locator(badge("n1")).textContent()).toContain("Passed");
    expect(await page.locator(badge("n2")).textContent()).toContain("Running");
    expect(await iconOf(page, badge("n2"))).toBe('"▶"');
    // A node the run has not reached waits: no badge, a dashed border.
    expect(await countOf(page, badge("n3"))).toBe(0);
    expect(await page.locator(node("n3")).locator(".testcase-node").evaluate(borderStyle)).toBe(
      "dashed",
    );
    await expect.poll(() => animatedEdges(page)).toEqual(["n1.then>n2.in"]);

    // While the run goes on, the test case takes no change.
    await page.click(`${node("n3")} .testcase-node__title`);
    await page.keyboard.press("o");
    await page.keyboard.press("Delete");
    expect(await page.evaluate(() => window.canvasTest?.refusals)).toEqual([
      "The test case cannot change while it runs. Stop the run first.",
      "The test case cannot change while it runs. Stop the run first.",
    ]);
    expect(Object.keys((await graph(page)).nodes)).toEqual(["n1", "n2", "n3"]);
    expect(await countOf(page, node("n3"))).toBe(1);
    expect((await graph(page)).nodes.n3?.orientation).toBe("horizontal");

    // The far view keeps the icon of each state.
    await page.evaluate(() => window.canvasTest?.setRendering({ farViewNodes: 0 }));
    await page.evaluate(() =>
      window.canvasTest?.setRun({ n1: "ok", n2: "failed", n3: "skipped" }, false),
    );
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 200, y: 100, zoom: 0.2 }));
    await page.waitForSelector(".graph-canvas--far");
    expect(await iconOf(page, badge("n2"))).toBe('"✕"');
    expect(await iconOf(page, badge("n3"))).toBe('"–"');
    expect(await page.locator(badge("n2")).evaluate((element) => element.textContent)).toContain(
      "Failed",
    );
    await expect.poll(() => animatedEdges(page)).toEqual([]);

    // A new run, or a change of the test case: the states go away.
    await page.evaluate(() => window.canvasTest?.setRun({}, false));
    await expect.poll(() => countOf(page, '[data-test="node-status"]')).toBe(0);
    expect(started.errors).toEqual([]);
  });

  test.each(["light", "dark"])(
    "the states of a run are readable in the %s theme",
    async (theme) => {
      await page.evaluate((name) => (document.body.className = name), theme);
      for (const states of [
        { n1: "running", n2: "ok", n3: "warning" },
        { n1: "critical", n2: "failed", n3: "skipped" },
        { n1: "ok", n2: "next", n3: "ide" },
      ] as const) {
        await page.evaluate((each) => window.canvasTest?.setRun(each, false), states);
        await expect.poll(() => countOf(page, '[data-test="node-status"]')).toBe(3);
        const contrasts = await page.evaluate(() => {
          const luminance = (color: string): number => {
            const [red = 0, green = 0, blue = 0] = (color.match(/\d+(\.\d+)?/g) ?? []).map(
              (part) => {
                const value = Number(part) / 255;
                return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
              },
            );
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
          };
          const ratio = (one: string, other: string): number => {
            const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
            return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
          };
          const page = getComputedStyle(document.body).backgroundColor;
          return [...document.querySelectorAll('[data-test="node-status"]')].map((badge) => {
            const style = getComputedStyle(badge);
            return {
              text: ratio(style.color, style.backgroundColor),
              frame: ratio(style.backgroundColor, page),
            };
          });
        });
        for (const { text, frame } of contrasts) {
          expect(text).toBeGreaterThanOrEqual(4.5);
          expect(frame).toBeGreaterThanOrEqual(3);
        }
      }
    },
  );
});

const iconOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluate((element) => getComputedStyle(element, "::before").getPropertyValue("content"));
const borderStyle = (element: Element) => getComputedStyle(element).borderTopStyle;
const animatedEdges = (page: Page) =>
  page
    .locator(".vue-flow__edge.animated")
    .evaluateAll((edges) => edges.map((edge) => edge.getAttribute("data-id")));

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
    if (HAS_MENU_KEY) {
      await page.keyboard.press("Shift+F10");
      await page.waitForSelector(search);
      await page.keyboard.press("Escape");
    }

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
    const turn = page.locator('[data-test="node-menu"] [data-test="turn"]');
    await expect
      .poll(() => turn.evaluate((element) => element === document.activeElement))
      .toBe(true);
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await graph(page)).nodes.n2?.orientation).toBe("horizontal");
    expect(await countOf(page, '[data-test="node-menu"]')).toBe(0);

    // Shift+F10 opens the menu of the selected node; the mouse picks the item.
    await page.click(
      `${node("n2")} .testcase-node__title`,
      HAS_MENU_KEY ? {} : { button: "right" },
    );
    if (HAS_MENU_KEY) await page.keyboard.press("Shift+F10");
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

describe("groups and functions", () => {
  let started: Started;
  let page: Page;
  beforeAll(async () => {
    started = await start("");
    page = started.page;
  });
  afterAll(() => started.application.close());
  // The same fixture: Go to (n2) and Fill (n3) are the group Login (g1), which is not collapsed.
  beforeEach(async () => {
    await page.reload();
    await page.waitForSelector(node("n3"));
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 100, zoom: 1 }));
  });

  const frame = (group: string): string => `.group-frame[data-group="${group}"]`;
  const name = (group: string): string => `${frame(group)} .group-frame__title`;
  const menuItem = (id: string): string => `[data-test="node-menu"] [data-test="${id}"]`;
  const title = (id: string): string => `${node(id)} .testcase-node__title`;

  /** How far the box of an element goes out of the frame of a group, in pixels: 0 or less is inside. */
  async function outside(group: string, selector: string): Promise<number> {
    const outer = await page.locator(frame(group)).boundingBox();
    const inner = await page.locator(selector).boundingBox();
    if (outer === null || inner === null)
      throw new Error("the frame or its node is not on the page");
    return Math.max(
      outer.x - inner.x,
      outer.y - inner.y,
      inner.x + inner.width - (outer.x + outer.width),
      inner.y + inner.height - (outer.y + outer.height),
    );
  }

  test("a group has a frame with its name, which follows a node while it is dragged", async () => {
    expect(await page.textContent(name("g1"))).toContain("Login");
    expect(await outside("g1", node("n2"))).toBeLessThan(0);
    expect(await outside("g1", node("n3"))).toBeLessThan(0);
    // Start is in no group.
    expect(await outside("g1", node("n1"))).toBeGreaterThan(0);

    const from = await centerOf(page, title("n3"));
    await dragTo(page, title("n3"), { x: from.x + 260, y: from.y + 40 });
    // The mouse is still down: the test case has not changed, and the frame is around the node.
    expect((await graph(page)).nodes.n3).toMatchObject({ x: 0, y: 280 });
    await expect.poll(() => outside("g1", node("n3"))).toBeLessThan(0);
    expect(await outside("g1", node("n2"))).toBeLessThan(0);
    await page.mouse.up();
    await expect.poll(async () => (await graph(page)).nodes.n3?.x).toBeGreaterThan(200);
    expect(await outside("g1", node("n3"))).toBeLessThan(0);
    expect(started.errors).toEqual([]);
  });

  test("the name of a group selects its nodes, and a double click collapses and opens it", async () => {
    await page.click(title("n1"));
    await page.click(name("g1"));
    await expect
      .poll(() => classesOf(page, `${node("n2")} .testcase-node`))
      .toContain("testcase-node--selected");
    expect(await classesOf(page, `${node("n3")} .testcase-node`)).toContain(
      "testcase-node--selected",
    );
    expect(await classesOf(page, `${node("n1")} .testcase-node`)).not.toContain(
      "testcase-node--selected",
    );

    // The properties panel knows the selection too: these are the nodes of one group.
    await page.waitForSelector('[data-test="properties"] [data-test="group-properties"]');

    await page.dblclick(name("g1"));
    await page.waitForSelector(node("group:g1"));
    expect((await graph(page)).groups.g1).toEqual({ nodes: ["n2", "n3"], collapsed: true });
    expect(await page.textContent(title("group:g1"))).toBe("Login");
    expect((await page.textContent(`${node("group:g1")} .testcase-node__type`))?.trim()).toBe(
      "Group",
    );
    expect(await countOf(page, node("n2"))).toBe(0);
    expect(await countOf(page, frame("g1"))).toBe(0);
    // The edge from Start ends at the pin of the group that stands for the input of Go to.
    await expect
      .poll(() =>
        gapAtTarget(
          page,
          '.vue-flow__edge[data-id="n1.then>n2.in"] path',
          pin("group:g1", "input", "n2.in"),
        ),
      )
      .toBeLessThan(8);
    expect(await countOf(page, ".vue-flow__edge")).toBe(1);

    // Dragged, the group takes its nodes with it.
    const from = await centerOf(page, title("group:g1"));
    await dragTo(page, title("group:g1"), { x: from.x + 100, y: from.y + 50 });
    await page.mouse.up();
    await expect.poll(async () => (await graph(page)).nodes.n2?.x).toBeGreaterThan(90);
    const { n2, n3 } = (await graph(page)).nodes;
    expect(n2?.y).toBeGreaterThan(160);
    // Fill is as far from Go to as it was.
    expect([(n3?.x ?? 0) - (n2?.x ?? 0), (n3?.y ?? 0) - (n2?.y ?? 0)]).toEqual([0, 160]);

    await page.dblclick(title("group:g1"));
    await page.waitForSelector(node("n2"));
    expect((await graph(page)).groups.g1?.collapsed).toBe(false);
    expect(await countOf(page, node("group:g1"))).toBe(0);
    expect(await countOf(page, ".vue-flow__edge")).toBe(2);
    // A double click on the empty canvas zooms in; these two did not.
    expect((await page.evaluate(() => window.canvasTest?.viewport()))?.zoom).toBe(1);
    expect(started.errors).toEqual([]);
  });

  test("Control+G groups the selected nodes, and the menu of a group takes it away", async () => {
    await page.click(title("n1"));
    await page.keyboard.press(`${MAIN}+g`);
    await page.waitForSelector(frame("g2"));
    expect((await graph(page)).groups.g2).toEqual({ nodes: ["n1"], collapsed: false });
    expect(await page.textContent(name("g2"))).toContain("Group");
    // One selected node is the node, also when it is the only node of its group.
    await expect
      .poll(() => page.textContent('[data-test="properties"] [data-test="node-type"]'))
      .toContain("Start");
    expect(await countOf(page, '[data-test="group-properties"]')).toBe(0);

    // Every node of a group has nothing to be grouped with: the key does nothing, and the menu
    // offers only a new group around the group.
    await page.click(name("g1"));
    await page.keyboard.press(`${MAIN}+g`);
    await page.click(title("n2"), { button: "right" });
    await page.waitForSelector(menuItem("wrap_groups"));
    expect(
      await countOf(
        page,
        ["group", "join_group", "nest_group", "subgroup"].map(menuItem).join(", "),
      ),
    ).toBe(0);
    await page.keyboard.press("Escape");
    expect(Object.keys((await graph(page)).groups)).toEqual(["g1", "g2"]);
    expect(await page.evaluate(() => window.canvasTest?.refusals.length)).toBe(0);

    await page.click(name("g2"), { button: "right" });
    await page.waitForSelector(menuItem("collapse"));
    await page.click(menuItem("ungroup"));
    await expect.poll(async () => Object.keys((await graph(page)).groups)).toEqual(["g1"]);
    expect(await countOf(page, frame("g2"))).toBe(0);

    // Without a group, the menu of the node offers one again.
    await page.click(title("n1"), { button: "right" });
    await page.click(menuItem("group"));
    await page.waitForSelector(frame("g2"));
    expect(started.errors).toEqual([]);
  });

  /** Whether the boxes of two elements share a part of the page. */
  async function overlapping(one: string, other: string): Promise<boolean> {
    const [a, b] = [await page.locator(one).boundingBox(), await page.locator(other).boundingBox()];
    if (a === null || b === null) throw new Error("an element is not on the page");
    return (
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    );
  }

  test("a node of a group becomes a group inside it, and Alt with a double click closes and opens both", async () => {
    // Fill (n3) is one of the two nodes of Login (g1): the menu names that group.
    await page.click(title("n3"));
    await page.click(title("n3"), { button: "right" });
    await page.waitForSelector(menuItem("nest_group"));
    expect(await page.textContent(menuItem("nest_group"))).toContain("Group inside Login");
    await page.keyboard.press("Escape");
    await page.keyboard.press(`${MAIN}+Shift+g`);
    await page.waitForSelector(frame("g2"));
    expect((await graph(page)).groups).toEqual({
      g1: { nodes: ["n2"], collapsed: false },
      g2: { nodes: ["n3"], parent: "g1", collapsed: false },
    });
    // The frame of Login is around the new frame, which made room: it lies on no other node.
    await expect.poll(() => outside("g1", frame("g2"))).toBeLessThanOrEqual(0);
    await expect.poll(() => overlapping(frame("g2"), node("n2"))).toBe(false);

    // With Alt, the group closes with the group inside it.
    await page.dblclick(name("g1"), { modifiers: ["Alt"] });
    await page.waitForSelector(node("group:g1"));
    expect((await graph(page)).groups).toMatchObject({
      g1: { collapsed: true },
      g2: { collapsed: true },
    });
    // Without Alt only the outer group opens: the one inside is still one node.
    await page.dblclick(title("group:g1"));
    await page.waitForSelector(node("group:g2"));
    expect(await countOf(page, frame("g1"))).toBe(1);
    expect(await countOf(page, node("n3"))).toBe(0);

    await page.dblclick(name("g1"));
    await page.waitForSelector(node("group:g1"));
    await page.dblclick(title("group:g1"), { modifiers: ["Alt"] });
    await page.waitForSelector(node("n3"));
    expect((await graph(page)).groups).toMatchObject({
      g1: { collapsed: false },
      g2: { collapsed: false },
    });
    // One undo takes back the whole step: both groups are closed again.
    await page.evaluate(() => window.canvasTest?.undo());
    await expect
      .poll(async () => Object.values((await graph(page)).groups).map((each) => each.collapsed))
      .toEqual([true, true]);
    // The menu of a group with groups inside has both ways to open it.
    await page.click(title("group:g1"), { button: "right" });
    await page.waitForSelector(menuItem("expand_all"));
    expect(await countOf(page, menuItem("expand"))).toBe(1);
    await page.click(menuItem("expand_all"));
    await page.waitForSelector(node("n3"));
    expect(started.errors).toEqual([]);
  });

  test("a whole group and a node become a group around both, or the node a group inside it", async () => {
    await page.click(name("g1"));
    await page.click(title("n1"), { modifiers: [MAIN] });
    await page.click(title("n1"), { button: "right" });
    await page.waitForSelector(menuItem("wrap_groups"));
    // Each key is shown next to the one entry that it does.
    expect(await page.textContent(menuItem("join_group"))).toContain("Add to the group Login");
    expect(await countOf(page, `${menuItem("subgroup")} kbd`)).toBe(1);
    expect(await countOf(page, `${menuItem("wrap_groups")} kbd`)).toBe(0);
    await page.click(menuItem("wrap_groups"));
    await page.waitForSelector(frame("g2"));
    expect((await graph(page)).groups).toEqual({
      g1: { nodes: ["n2", "n3"], parent: "g2", collapsed: false },
      g2: { nodes: ["n1"], collapsed: false },
    });
    await expect.poll(() => outside("g2", frame("g1"))).toBeLessThanOrEqual(0);

    // Ungrouped, the outer group gives what it holds back to the graph.
    await page.click(name("g2"), { button: "right" });
    await page.click(menuItem("ungroup"));
    await expect
      .poll(async () => (await graph(page)).groups)
      .toEqual({ g1: { nodes: ["n2", "n3"], collapsed: false } });

    // The key of a group in a group makes a group of the node inside the group.
    await page.click(name("g1"));
    await page.click(title("n1"), { modifiers: [MAIN] });
    await page.keyboard.press(`${MAIN}+Shift+g`);
    await page.waitForSelector(frame("g2"));
    expect((await graph(page)).groups).toEqual({
      g1: { nodes: ["n2", "n3"], collapsed: false },
      g2: { nodes: ["n1"], parent: "g1", collapsed: false },
    });
    expect(started.errors).toEqual([]);
  });

  test("the wheel moves the canvas, with Control it zooms, and the middle button moves it from the name of a group", async () => {
    const view = async () => {
      const at = await page.evaluate(() => window.canvasTest?.viewport());
      if (at === undefined) throw new Error("no canvas");
      return at;
    };
    const place = await emptyPlaceOf("g1");
    await page.mouse.move(place.x, place.y);
    await page.mouse.wheel(0, 100);
    await expect.poll(view).toEqual({ x: 300, y: 0, zoom: 1 });
    // On macOS the system itself turns Shift and the wheel into a move to the side.
    if (process.platform !== "darwin") {
      await page.keyboard.down("Shift");
      await page.mouse.wheel(0, 100);
      await page.keyboard.up("Shift");
      await expect.poll(view).toEqual({ x: 200, y: 0, zoom: 1 });
    }
    await page.keyboard.down(MAIN);
    await page.mouse.wheel(0, -100);
    await page.keyboard.up(MAIN);
    await expect.poll(async () => (await view()).zoom).toBeGreaterThan(1);
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 100, zoom: 1 }));

    // The middle button moves the canvas also from the name of a group; the left one moves the
    // group.
    const before = (await graph(page)).nodes;
    const from = await centerOf(page, name("g1"));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(from.x + 50, from.y + 30, { steps: 4 });
    await page.mouse.up({ button: "middle" });
    await expect.poll(view).toEqual({ x: 350, y: 130, zoom: 1 });
    expect((await graph(page)).nodes).toEqual(before);
    expect(started.errors).toEqual([]);
  });

  const selected = () =>
    page
      .locator(".vue-flow__node:has(.testcase-node--selected)")
      .evaluateAll((nodes) => nodes.map((each) => each.getAttribute("data-id")).sort());
  const membersOf = async (group: string) =>
    [...((await graph(page)).groups[group]?.nodes ?? [])].sort();
  const execute = (...commands: Command[]) =>
    page.evaluate((list) => window.canvasTest?.execute(...list), commands);
  /** A place of the frame of a group where no node is: near its bottom right corner. */
  async function emptyPlaceOf(group: string): Promise<{ x: number; y: number }> {
    const box = await page.locator(frame(group)).boundingBox();
    if (box === null) throw new Error("the frame is not on the page");
    return { x: box.x + box.width - 8, y: box.y + box.height - 8 };
  }

  test("a rectangle drawn with Shift selects every node it touches, and a right click on the selection adds them to the group of one of them", async () => {
    const start = await page.locator(node("n1")).boundingBox();
    const inGroup = await page.locator(node("n2")).boundingBox();
    if (start === null || inGroup === null) throw new Error("the nodes are not on the page");

    // The rectangle starts on the empty canvas, at the left, and takes only the lower left
    // corner of Start (n1) and the upper left corner of Go to (n2): Fill is not touched.
    await page.keyboard.down("Shift");
    await page.mouse.move(start.x - 60, start.y + start.height - 10);
    await page.mouse.down();
    await page.mouse.move(start.x - 20, inGroup.y, { steps: 3 });
    await page.mouse.move(start.x + 25, inGroup.y + 20, { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await expect.poll(selected).toEqual(["n1", "n2"]);

    // The box that the library lays over the selection takes the mouse: its right click opens
    // the menu of the selected nodes. Go to is in a group, which takes Start.
    await page.click(".vue-flow__nodesselection-rect", { button: "right" });
    await page.click(menuItem("join_group"));
    await expect.poll(() => membersOf("g1")).toEqual(["n1", "n2", "n3"]);
    expect(await page.textContent(name("g1"))).toContain("Login");
    expect(started.errors).toEqual([]);
  });

  test("a click on one of several selected nodes leaves only that one selected", async () => {
    await page.click(title("n1"));
    await page.click(title("n2"), { modifiers: [MAIN] });
    await page.click(title("n3"), { modifiers: [MAIN] });
    await expect.poll(selected).toEqual(["n1", "n2", "n3"]);
    await page.click(title("n2"));
    await expect.poll(selected).toEqual(["n2"]);

    // A drag of one of them still moves them all, and leaves them selected.
    await page.click(title("n1"), { modifiers: [MAIN] });
    const from = await centerOf(page, title("n2"));
    await dragTo(page, title("n2"), { x: from.x + 60, y: from.y });
    await page.mouse.up();
    await expect.poll(async () => (await graph(page)).nodes.n1?.x).toBeGreaterThan(40);
    const { n1, n2 } = (await graph(page)).nodes;
    expect(n1?.x).toBe(n2?.x);
    expect(await selected()).toEqual(["n1", "n2"]);
    expect(started.errors).toEqual([]);
  });

  test("groups selected together become one group, named after both", async () => {
    await page.click(title("n1"));
    await page.keyboard.press(`${MAIN}+g`);
    await page.waitForSelector(frame("g2"));
    // The names select: the second with Control, so both groups are selected.
    await page.click(name("g1"));
    await page.click(name("g2"), { modifiers: [MAIN] });
    await expect.poll(selected).toEqual(["n1", "n2", "n3"]);
    await page.click(name("g1"), { button: "right" });
    await page.click(menuItem("merge_groups"));
    await expect.poll(async () => Object.keys((await graph(page)).groups)).toEqual(["g1"]);
    expect(await membersOf("g1")).toEqual(["n1", "n2", "n3"]);
    expect((await page.textContent(name("g1")))?.trim()).toBe("Login + Group");
    expect(started.errors).toEqual([]);
  });

  test("the empty part of an open group is the canvas, and the name of the group moves it, collapses it and opens its menu", async () => {
    const view = async () => {
      const at = await page.evaluate(() => window.canvasTest?.viewport());
      if (at === undefined) throw new Error("no canvas");
      return at;
    };
    // Under the mouse there, the frame: no node and no edge. A drag moves the canvas and no node.
    const before = (await graph(page)).nodes;
    const empty = await emptyPlaceOf("g1");
    await page.mouse.move(empty.x, empty.y);
    await page.mouse.down();
    await page.mouse.move(empty.x + 80, empty.y + 40, { steps: 4 });
    await page.mouse.up();
    await expect.poll(view).toEqual({ x: 380, y: 140, zoom: 1 });
    expect((await graph(page)).nodes).toEqual(before);
    expect(await selected()).toEqual([]);
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 100, zoom: 1 }));

    // A right click there is a right click on the canvas: the menu that adds a node.
    const place = await emptyPlaceOf("g1");
    await page.mouse.click(place.x, place.y, { button: "right" });
    await page.waitForSelector('[data-test="node-search"]');
    await page.keyboard.press("Escape");
    expect(await countOf(page, '[data-test="node-menu"]')).toBe(0);

    // The name moves the group.
    const from = await centerOf(page, name("g1"));
    await dragTo(page, name("g1"), { x: from.x + 80, y: from.y + 40 });
    // The mouse is still down: the test case has not changed, and the frame went along.
    expect((await graph(page)).nodes.n2).toMatchObject({ x: 0, y: 120 });
    expect(await outside("g1", node("n2"))).toBeLessThan(0);
    await page.mouse.up();
    await expect.poll(async () => (await graph(page)).nodes.n2).toMatchObject({ x: 80, y: 160 });
    expect((await graph(page)).nodes.n3).toMatchObject({ x: 80, y: 320 });
    expect((await graph(page)).nodes.n1).toMatchObject({ x: 0, y: 0 });
    // The group is what was moved, so it is what is selected.
    expect(await selected()).toEqual(["n2", "n3"]);

    await page.click(name("g1"), { button: "right" });
    await page.waitForSelector(menuItem("collapse"));
    await page.keyboard.press("Escape");
    await page.dblclick(name("g1"));
    await page.waitForSelector(node("group:g1"));
    expect((await graph(page)).groups.g1?.collapsed).toBe(true);
    // A double click on the empty canvas zooms in; this one did not.
    expect((await view()).zoom).toBe(1);
    expect(started.errors).toEqual([]);
  });

  test("a node leaves its group from the menu, and moves out of the frame", async () => {
    // Login (g1) gets a third node under Fill (n3), which is then between two nodes of it.
    await execute(
      {
        type: "add_node",
        graph: main,
        node: { type: "web.click", id: "n4" },
        position: { x: 0, y: 440 },
      },
      { type: "update_group", graph: main, group: "g1", changes: { nodes: ["n2", "n3", "n4"] } },
    );
    await page.waitForSelector(node("n4"));
    await expect.poll(() => outside("g1", node("n3"))).toBeLessThan(0);

    await page.click(title("n3"), { button: "right" });
    await page.waitForSelector(menuItem("leave_group"));
    expect(await page.textContent(menuItem("leave_group"))).toContain(
      "Remove from the group Login",
    );
    await page.click(menuItem("leave_group"));
    await expect.poll(() => membersOf("g1")).toEqual(["n2", "n4"]);
    // The frame is still around the place where Fill was: Fill went out of it by the nearest
    // side, the left or the right, and lies on nothing.
    await expect.poll(() => overlapping(frame("g1"), node("n3"))).toBe(false);
    const moved = (await graph(page)).nodes.n3;
    expect(moved?.y).toBe(280);
    expect(moved?.x).not.toBe(0);
    expect(await overlapping(node("n3"), node("n1"))).toBe(false);

    // One undo takes back the whole step: Fill is in the group, at its place.
    expect(await undo(page)).toBe(true);
    await expect.poll(() => membersOf("g1")).toEqual(["n2", "n3", "n4"]);
    expect((await graph(page)).nodes.n3).toMatchObject({ x: 0, y: 280 });
    expect(started.errors).toEqual([]);
  });

  test("a group leaves the group around it with the key, and a node of no group has nothing to leave", async () => {
    // Fill (n3) becomes a group inside Login (g1).
    await page.click(title("n3"));
    await page.keyboard.press(`${MAIN}+Shift+g`);
    await page.waitForSelector(frame("g2"));
    await expect.poll(async () => (await graph(page)).groups.g2?.parent).toBe("g1");

    // The name selects the whole group, and the key takes it out of Login.
    await page.click(name("g2"));
    await page.click(name("g2"), { button: "right" });
    await page.waitForSelector(menuItem("leave_group"));
    expect(await page.textContent(menuItem("leave_group"))).toContain(
      "Remove from the group Login",
    );
    await page.keyboard.press("Escape");
    await page.keyboard.press(`${MAIN}+Shift+u`);
    await expect
      .poll(async () => (await graph(page)).groups)
      .toEqual({
        g1: { nodes: ["n2"], collapsed: false },
        g2: { nodes: ["n3"], collapsed: false },
      });
    // The two frames lie next to each other now.
    await expect.poll(() => overlapping(frame("g1"), frame("g2"))).toBe(false);

    // A group that lies in no group, and a node of no group: the menu has no such entry, and
    // the key does nothing.
    await page.click(name("g2"), { button: "right" });
    await page.waitForSelector(menuItem("collapse"));
    expect(await countOf(page, menuItem("leave_group"))).toBe(0);
    await page.keyboard.press("Escape");
    const groups = (await graph(page)).groups;
    await page.click(title("n1"));
    await page.keyboard.press(`${MAIN}+Shift+u`);
    expect((await graph(page)).groups).toEqual(groups);
    expect(started.errors).toEqual([]);
  });

  const main = { kind: "event", id: "main" } as const;
  const click = (id: string, x: number, y: number): Command => ({
    type: "add_node",
    graph: main,
    node: { type: "web.click", id },
    position: { x, y },
  });
  /** The frame of an open group, in the coordinates of the graph. */
  const frameBox = (group: string) =>
    page.locator(frame(group)).evaluate((element: HTMLElement) => ({
      x: parseFloat(element.style.left),
      y: parseFloat(element.style.top),
      width: parseFloat(element.style.width),
      height: parseFloat(element.style.height),
    }));
  /** Where a box of the canvas is drawn, in the coordinates of the graph. */
  const cornerOf = (id: string) =>
    page.locator(node(id)).evaluate((element: HTMLElement) => {
      const place = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(element.style.transform);
      return [Number(place?.[1]), Number(place?.[2])];
    });
  const boxOf = async (selector: string) => {
    const box = await page.locator(selector).boundingBox();
    if (box === null) throw new Error(`${selector} is not on the page`);
    return box;
  };
  const placesOf = async (...ids: string[]) => {
    const all = (await graph(page)).nodes;
    return ids.map((id) => [all[id]?.x, all[id]?.y]);
  };
  /**
   * A group that closes or opens has the new places at once, and the canvas draws the boxes on
   * their way there: this waits until every box is drawn at its place.
   */
  const landed = () =>
    expect.poll(() => countOf(page, ".canvas-box--arriving, .canvas-box--appearing")).toBe(0);

  test("a group closes and opens around its middle, and its neighbours on every side keep their distance", async () => {
    // The nodes below are added far from the others: all of them stay in the page.
    await page.evaluate(() => window.canvasTest?.setRendering({ onlyVisibleNodes: false }));
    // One node on each side of the group: Start at its left, the new ones above it, at its
    // right and under it.
    await execute(
      { type: "move_nodes", graph: main, positions: { n1: { x: -500, y: 200 } } },
      click("n4", 0, 700),
      click("n5", 600, 200),
      click("n6", 0, -400),
    );
    await page.waitForSelector(node("n6"));
    const ids = ["n1", "n2", "n3", "n4", "n5", "n6"];
    /** The room between the box of the group and the node of each side: left, top, right, bottom. */
    const room = async (group: string) => {
      const box = await boxOf(group);
      const [left, under, beside, above] = await Promise.all(
        ["n1", "n4", "n5", "n6"].map((id) => boxOf(node(id))),
      );
      if (!left || !under || !beside || !above) throw new Error("not on the page");
      return [
        box.x - (left.x + left.width),
        box.y - (above.y + above.height),
        beside.x - (box.x + box.width),
        under.y - (box.y + box.height),
      ];
    };
    const middle = async (group: string) => {
      const box = await boxOf(group);
      return [box.x + box.width / 2, box.y + box.height / 2];
    };
    /** The largest difference between two lists of numbers. */
    const apart = (one: readonly number[], other: readonly number[]) =>
      Math.max(...one.map((value, index) => Math.abs(value - (other[index] ?? Infinity))));
    const open = { places: await placesOf(...ids), room: await room(frame("g1")) };
    const openMiddle = await middle(frame("g1"));

    await page.dblclick(name("g1"));
    await page.waitForSelector(node("group:g1"));
    // Every neighbour came closer and is as far from the group as it was. A size is not
    // always a whole number of pixels, a place is: hence the pixel of tolerance.
    await expect.poll(async () => apart(await room(node("group:g1")), open.room)).toBeLessThan(1);
    expect(apart(await middle(node("group:g1")), openMiddle)).toBeLessThanOrEqual(1);
    const [left, , , under, beside, above] = await placesOf(...ids);
    expect(left?.[0]).toBeGreaterThan(-500);
    expect(above?.[1]).toBeGreaterThan(-400);
    expect(beside?.[0]).toBeLessThan(600);
    expect(under?.[1]).toBeLessThan(700);
    // Nothing was in the way of a neighbour, so the group has nothing to remember.
    expect((await graph(page)).groups.g1).toEqual({ nodes: ["n2", "n3"], collapsed: true });

    // One undo takes back the whole step: the group and the boxes around it.
    expect(await undo(page)).toBe(true);
    await page.waitForSelector(frame("g1"));
    await expect.poll(() => placesOf(...ids)).toEqual(open.places);
    // The canvas draws the undo as a movement too, and the boxes end where they were.
    await landed();
    expect(apart(await room(frame("g1")), open.room)).toBeLessThan(1);
    await page.dblclick(name("g1"));
    await page.waitForSelector(node("group:g1"));
    await expect.poll(async () => apart(await room(node("group:g1")), open.room)).toBeLessThan(1);

    await page.dblclick(title("group:g1"));
    await page.waitForSelector(frame("g1"));
    await expect.poll(() => placesOf(...ids)).toEqual(open.places);
    await landed();
    expect(apart(await room(frame("g1")), open.room)).toBeLessThan(1);
    expect(started.errors).toEqual([]);
  });

  test("neighbours that cannot come closer stay behind, and the group that opens takes them back all the same", async () => {
    await page.evaluate(() => window.canvasTest?.setRendering({ onlyVisibleNodes: false }));
    await execute(click("n4", 900, 900), click("n5", 1200, 900));
    await page.waitForSelector(node("n5"));
    const box = await frameBox("g1");
    const right = box.x + box.width;
    const bottom = box.y + box.height;
    const width = (await boxOf(node("n4"))).width;
    // n5 is at the right of the group, with only its top next to it. n4 lies lower than the
    // group, so it does not move, and it is 20 pixels before n5: in its way.
    await execute({
      type: "move_nodes",
      graph: main,
      positions: {
        n4: { x: right + 200, y: bottom + 20 },
        n5: { x: right + 220 + Math.ceil(width), y: bottom - 20 },
      },
    });
    const ids = ["n1", "n2", "n3", "n4", "n5"];
    const open = await placesOf(...ids);

    await page.dblclick(name("g1"));
    await page.waitForSelector(node("group:g1"));
    await expect.poll(async () => (await graph(page)).groups.g1?.held?.right).toBeGreaterThan(0);
    expect(Object.keys((await graph(page)).groups.g1?.held ?? {})).toEqual(["right"]);
    const [, , , still, moved] = await placesOf(...ids);
    expect(still).toEqual(open[3]);
    // It came closer, as far as the node in its way lets it.
    expect(moved?.[0]).toBeLessThanOrEqual(open[4]?.[0] ?? 0);
    expect(moved?.[0]).toBeGreaterThan((open[4]?.[0] ?? 0) - 20);

    await page.dblclick(title("group:g1"));
    await page.waitForSelector(frame("g1"));
    await expect.poll(() => placesOf(...ids)).toEqual(open);
    expect((await graph(page)).groups.g1).toEqual({ nodes: ["n2", "n3"], collapsed: false });

    // A closed group that the user moves is at a new place: it forgets its old neighbours.
    await page.dblclick(name("g1"));
    await page.waitForSelector(node("group:g1"));
    await expect.poll(async () => (await graph(page)).groups.g1?.held?.right).toBeGreaterThan(0);
    const from = await centerOf(page, title("group:g1"));
    await dragTo(page, title("group:g1"), { x: from.x - 60, y: from.y });
    await page.mouse.up();
    await expect.poll(async () => (await graph(page)).groups.g1?.held).toBeUndefined();
    expect(started.errors).toEqual([]);
  });

  test("a closed group takes a node in and stays where it is, and opened it has no node on another", async () => {
    await page.evaluate(() => window.canvasTest?.setRendering({ onlyVisibleNodes: false }));
    const box = await frameBox("g1");
    // n4 is under the group, as the next step of its last node; n5 is at its right.
    await execute(click("n4", 0, box.y + box.height + 40), click("n5", 600, 200), {
      type: "connect",
      graph: main,
      from: ["n3", "then"],
      to: ["n4", "in"],
    });
    await page.waitForSelector(node("n5"));
    await page.dblclick(name("g1"));
    await page.waitForSelector(node("group:g1"));
    await landed();
    // The whole of the closed group and of the node under it is in the page, also in a small window.
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 0, zoom: 0.6 }));
    const closed = {
      group: await cornerOf("group:g1"),
      places: await placesOf("n1", "n4", "n5"),
    };

    await page.click(title("n4"));
    await page.click(title("group:g1"), { modifiers: [MAIN] });
    await page.click(title("group:g1"), { button: "right" });
    await page.click(menuItem("join_group"));
    await expect.poll(() => membersOf("g1")).toEqual(["n2", "n3", "n4"]);
    await expect.poll(() => countOf(page, node("n4"))).toBe(0);
    // The group is closed, where it was; no box around it moved.
    expect((await graph(page)).groups.g1?.collapsed).toBe(true);
    expect(await countOf(page, frame("g1"))).toBe(0);
    expect(await cornerOf("group:g1")).toEqual(closed.group);
    expect(await placesOf("n1", "n5")).toEqual([closed.places[0], closed.places[2]]);

    await page.dblclick(title("group:g1"));
    await page.waitForSelector(frame("g1"));
    await page.waitForSelector(node("n4"));
    await landed();
    const inside = await Promise.all(["n2", "n3", "n4"].map((id) => boxOf(node(id))));
    inside.forEach((one, index) => {
      for (const other of inside.slice(index + 1)) {
        const lieOnEachOther =
          one.x < other.x + other.width &&
          other.x < one.x + one.width &&
          one.y < other.y + other.height &&
          other.y < one.y + one.height;
        expect(lieOnEachOther).toBe(false);
      }
    });
    expect(await outside("g1", node("n4"))).toBeLessThan(0);

    // Two steps back: the group closes, then the node is out of it, where it was.
    expect(await undo(page)).toBe(true);
    await page.waitForSelector(node("group:g1"));
    expect(await undo(page)).toBe(true);
    await expect.poll(() => membersOf("g1")).toEqual(["n2", "n3"]);
    expect((await graph(page)).groups.g1?.collapsed).toBe(true);
    await landed();
    expect(await cornerOf("group:g1")).toEqual(closed.group);
    expect(await placesOf("n1", "n4", "n5")).toEqual(closed.places);
    expect(started.errors).toEqual([]);
  });

  test("a group that closes stays in view when its middle is outside the canvas, also with a redo", async () => {
    const canvas = await boxOf(".graph-canvas");
    /** Shows only the top of the frame of the group: its middle is under the canvas. */
    const lookAtTop = async () => {
      const box = await frameBox("g1");
      await page.evaluate((viewport) => window.canvasTest?.setViewport(viewport), {
        x: 300 - box.x * 2,
        y: canvas.height - 60 - box.y * 2,
        zoom: 2,
      });
    };
    /** How far the closed group goes out of the canvas, in pixels: 0 or less is inside. */
    const out = async () => {
      const box = await boxOf(node("group:g1"));
      return Math.max(
        canvas.x - box.x,
        canvas.y - box.y,
        box.x + box.width - (canvas.x + canvas.width),
        box.y + box.height - (canvas.y + canvas.height),
      );
    };
    await lookAtTop();
    await page.dblclick(name("g1"));
    await page.waitForSelector(node("group:g1"));
    await landed();
    await expect.poll(out).toBeLessThanOrEqual(0);

    expect(await undo(page)).toBe(true);
    await page.waitForSelector(frame("g1"));
    await landed();
    await lookAtTop();
    expect(await page.evaluate(() => window.canvasTest?.redo())).toBe(true);
    await page.waitForSelector(node("group:g1"));
    await landed();
    await expect.poll(out).toBeLessThanOrEqual(0);
    expect(started.errors).toEqual([]);
  });

  test("a closed group that goes into another group opens first", async () => {
    await page.click(title("n1"));
    await page.keyboard.press(`${MAIN}+g`);
    await page.waitForSelector(frame("g2"));
    await page.dblclick(name("g2"));
    await page.waitForSelector(node("group:g2"));

    // The first group selected is the one that takes the other in.
    await page.click(name("g1"));
    await page.click(title("group:g2"), { modifiers: [MAIN] });
    await page.click(name("g1"), { button: "right" });
    await page.click(menuItem("merge_groups"));
    await expect.poll(async () => Object.keys((await graph(page)).groups)).toEqual(["g1"]);
    expect((await graph(page)).groups.g1).toEqual({ nodes: ["n2", "n3", "n1"], collapsed: false });
    await page.waitForSelector(node("n1"));
    expect(await countOf(page, node("group:g2"))).toBe(0);
    expect(await outside("g1", node("n1"))).toBeLessThan(0);
    expect(started.errors).toEqual([]);
  });

  test("the menu makes a function from the selected nodes, opens it and expands it again", async () => {
    await page.click(name("g1"));
    await page.click(title("n2"), { button: "right" });
    await page.click(menuItem("create_function"));
    await expect.poll(() => page.evaluate(() => window.canvasTest?.functions())).toHaveLength(1);
    const made = await graph(page);
    const call = Object.keys(made.types).find((id) => made.types[id] === "flow.call_function");
    if (call === undefined) throw new Error("no node calls the function");
    expect(Object.values(made.types).sort()).toEqual(["flow.call_function", "flow.start"]);
    expect(await page.textContent(title(call))).toBe("Function 4");

    await page.dblclick(title(call));
    const functions = await page.evaluate(() => window.canvasTest?.functions());
    await expect.poll(() => page.evaluate(() => window.canvasTest?.opened)).toEqual(functions);
    await page.click(title(call), { button: "right" });
    await page.click(menuItem("open_function"));
    await expect
      .poll(() => page.evaluate(() => window.canvasTest?.opened))
      .toEqual([...(functions ?? []), ...(functions ?? [])]);

    await page.click(title(call), { button: "right" });
    await page.click(menuItem("expand_function"));
    await expect
      .poll(async () => Object.values((await graph(page)).types).sort())
      .toEqual(["flow.start", "web.fill", "web.goto"]);
    expect(await page.evaluate(() => window.canvasTest?.refusals)).toEqual([]);
    expect(started.errors).toEqual([]);
  });
});

test("a large graph that was left in the far view opens there, and shows every node", async () => {
  const { application, page, errors } = await start("nodes=2000&zoom=0.2");
  try {
    await page.waitForSelector(".graph-canvas--far");
    const shown = () =>
      page.evaluate(
        () =>
          [...document.querySelectorAll(".vue-flow__node")].filter(
            (node) => getComputedStyle(node).visibility === "visible",
          ).length,
      );
    await expect.poll(shown, { timeout: 30_000 }).toBe(2000);
    expect(await page.evaluate(() => window.canvasTest?.viewport().zoom)).toBe(0.2);
    // The execution edges end at the nodes, so they are drawn once these have their sizes.
    expect(await countOf(page, ".vue-flow__edge.edge-exec")).toBeGreaterThan(1000);
    expect(errors).toEqual([]);
  } finally {
    await application.close();
  }
});

// Opened in the far view, the nodes are measured there, where they have no handles for their data
// pins; opened at a working zoom, they are measured in full and leave the page.
test.each([0.2, 1])(
  "in a large graph opened at zoom %d, a data edge from a node that was never on screen is drawn, and starts at its pin",
  async (zoom) => {
    const { application, page, errors } = await start(`nodes=300&zoom=${zoom}`);
    try {
      const showAt = async (left: number, top: number) => {
        await page.evaluate((to) => window.canvasTest?.setViewport({ ...to, zoom: 1 }), {
          x: 200 - left,
          y: 100 - top,
        });
        await page.waitForSelector(".graph-canvas:not(.graph-canvas--far)");
        await expect.poll(() => countOf(page, ".vue-flow__node")).toBeLessThan(100);
      };
      // Every node has its size before the graph changes.
      await page.waitForFunction(() => {
        const nodes = [...document.querySelectorAll<HTMLElement>(".vue-flow__node")];
        return nodes.length > 0 && nodes.every((each) => each.style.visibility === "visible");
      });
      if (zoom < 0.35) {
        await expect.poll(() => countOf(page, ".vue-flow__node"), { timeout: 30_000 }).toBe(300);
      }
      const added = await page.evaluate((commands) => window.canvasTest?.execute(...commands), [
        {
          type: "connect",
          graph: { kind: "event", id: "main" },
          from: ["n276", "value"],
          to: ["n1", "name"],
        },
      ] satisfies Command[]);
      expect(added).toBe(true);

      await showAt(0, 0);
      expect(await countOf(page, node("n1"))).toBe(1);
      expect(await countOf(page, node("n276"))).toBe(0);
      const line = async () => (await dataEdgesOf(page))["n276.value>n1.name"];
      await expect.poll(line).toMatch(/^M/);
      const before = await line();

      const { x, y } = (await graph(page)).nodes["n276"] ?? { x: 0, y: 0 };
      await showAt(x, y);
      await page.waitForSelector(pin("n276", "output", "value"));
      const box = await page.locator(pin("n276", "output", "value")).boundingBox();
      const canvas = await page.locator(".vue-flow").boundingBox();
      if (box === null || canvas === null) throw new Error("the pin is not on the page");
      // The line starts on the outer side of the pin, at half its height.
      const [, left = "", top = ""] = /^M(-?[\d.]+),(-?[\d.]+)/.exec(before ?? "") ?? [];
      expect(canvas.x + 200 - x + Number(left)).toBeCloseTo(box.x + box.width, 0);
      expect(canvas.y + 100 - y + Number(top)).toBeCloseTo(box.y + box.height / 2, 0);
      expect(errors).toEqual([]);
    } finally {
      await application.close();
    }
  },
);

test("in a large graph, an edge ends on the pin of a node that changed while it was not on screen, from the first frame", async () => {
  const { application, page, errors } = await start("nodes=300&zoom=1");
  try {
    const main = { kind: "event", id: "main" } as const;
    const connect = (from: PinRef, to: PinRef): Command => ({
      type: "connect",
      graph: main,
      from,
      to,
    });
    await page.waitForSelector(node("n1"));
    await expect.poll(() => countOf(page, ".vue-flow__node")).toBeLessThan(100);
    const show = (x: number, y: number) =>
      page.evaluate((to) => window.canvasTest?.setViewport({ ...to, zoom: 1 }), { x, y });
    const line = async () => (await dataEdgesOf(page))["n276.value>n1.name"];
    await page.evaluate(
      (command) => window.canvasTest?.execute(command),
      connect(["n276", "value"], ["n1", "name"]),
    );
    const { x = 0, y = 0 } = (await graph(page)).nodes["n276"] ?? {};
    await show(100, 100);
    await expect.poll(line).toMatch(/^M/);

    /** The edge in the first frame that shows a change of the node, which is not in the page. */
    const lineAfter = async (change: Command | string[]): Promise<string | undefined> => {
      expect(await countOf(page, node("n276"))).toBe(0);
      await page.evaluate(async (given) => {
        if (Array.isArray(given)) window.canvasTest?.setWarnings({ n276: given });
        else window.canvasTest?.execute(given);
        await new Promise(requestAnimationFrame);
        // The task after the frame was drawn.
        await new Promise((resolve) => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = resolve;
          port2.postMessage(undefined);
        });
      }, change);
      return line();
    };
    const changes: Record<string, Command | string[]> = {
      "an input loses its editor": connect(["n2", "value"], ["n276", "name"]),
      "a longer name": {
        type: "update_node",
        graph: main,
        node: "n276",
        changes: { title: "Read the number of the order that the shop gave" },
      },
      "another direction": {
        type: "orient_nodes",
        graph: main,
        nodes: ["n276"],
        orientation: "horizontal",
      },
      "a line of warnings": ["The window of a run is smaller than the picture."],
    };
    let before = await line();
    for (const [name, change] of Object.entries(changes)) {
      const after = await lineAfter(change);
      expect(after, name).toMatch(/^M/);
      expect(after, name).not.toBe(before);
      // On screen the library measures the node in any case: the edge was right before.
      await show(200 - x, 100 - y);
      await page.waitForSelector(pin("n276", "output", "value"));
      await page.evaluate(() => window.canvasTest?.watch(0.2));
      expect(await line(), name).toBe(after);
      await show(100, 100);
      await expect.poll(() => countOf(page, node("n276"))).toBe(0);
      before = after;
    }
    expect(errors).toEqual([]);
  } finally {
    await application.close();
  }
});

describe("a graph of 2 000 nodes", () => {
  const NODES = 2000;
  // The limits while a run walks through the graph in the far view, with every node in the page.
  // Each new state is a small piece of work for the page; drawing 2 000 nodes again is not, and it
  // costs about as much as selecting a node does, so the frames have only a limit against a page
  // that stops.
  const RUN_MEDIAN_UPDATE_MS = 60 * SLACK;
  const RUN_WORST_UPDATE_MS = 300 * SLACK;
  const RUN_WORST_FRAME_MS = 1000 * SLACK;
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
    // The nodes were measured in the far view, which has no handles for the data pins: each data
    // edge between two nodes in the page is drawn all the same.
    const missing = () =>
      page.evaluate(() => {
        const inPage = (selector: string) =>
          new Set(
            [...document.querySelectorAll(selector)].map((element) =>
              element.getAttribute("data-id"),
            ),
          );
        const [nodes, drawn] = [inPage(".vue-flow__node"), inPage(".vue-flow__edge.edge-data")];
        return (window.canvasTest?.graph().edges ?? []).filter((edge) => {
          const [from, to] = edge.split(">").map((end) => end.split("."));
          return (
            to?.[1] === "name" &&
            nodes.has(from?.[0] ?? "") &&
            nodes.has(to[0] ?? "") &&
            !drawn.has(edge)
          );
        });
      });
    await expect.poll(missing).toEqual([]);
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

  test("follows a run through the graph in the far view, one node a frame, without long frames", async () => {
    await zoomTo(0.2);
    await expect.poll(nodesInPage, { timeout: 30_000 }).toBe(NODES);
    const steps = 150;
    const walk = await page.evaluate((count) => window.canvasTest?.walkRun(count), steps);
    // n0 to n149 passed, n150 runs.
    await expect.poll(() => countOf(page, '[data-test="node-status"]')).toBe(steps + 1);
    expect(await countOf(page, '.testcase-node[data-status="running"]')).toBe(1);
    expect(walk?.medianUpdateMs).toBeLessThan(RUN_MEDIAN_UPDATE_MS);
    expect(walk?.worstUpdateMs).toBeLessThan(RUN_WORST_UPDATE_MS);
    expect(walk?.frames.worstFrameMs).toBeLessThan(RUN_WORST_FRAME_MS);
    await page.evaluate(() => window.canvasTest?.setRun({}, false));
    await expect.poll(() => countOf(page, '[data-test="node-status"]')).toBe(0);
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

  test("shows a group whose nodes are all selected, or that is collapsed: name, budget, measure", async () => {
    const groupOf = (id: string) => page.evaluate((one) => window.canvasTest?.group(one), id);
    const title = '.group-frame[data-group="g1"] .group-frame__title';
    await page.click(title);
    await page.waitForSelector(`${panel} [data-test="group-properties"]`);
    expect(await page.inputValue(`${panel} input[data-test="group-name"]`)).toBe("Login");

    await type('input[data-test="group-name"]', "Sign in");
    await expect.poll(() => page.textContent(title)).toContain("Sign in");
    await type('input[data-test="group-budget"]', "5000");
    await expect.poll(async () => (await groupOf("g1"))?.budget_ms).toBe(5000);
    await type('input[data-test="group-budget"]', "");
    await expect.poll(async () => (await groupOf("g1"))?.budget_ms).toBeUndefined();

    // A group always has a name: an empty one is not written, and the field says why.
    await type('input[data-test="group-name"]', "");
    await expect.poll(text).toContain("Enter a name.");
    expect((await groupOf("g1"))?.name).toBe("Sign in");

    // The measure of a scope: how its duration is worked out, and whether its nodes count.
    expect(await page.inputValue(`${panel} select[data-test="measure-rollup"]`)).toBe("wall_clock");
    await page.selectOption(`${panel} select[data-test="measure-rollup"]`, "sum_of_children");
    await expect.poll(async () => (await groupOf("g1"))?.measure?.rollup).toBe("sum_of_children");
    await toggle('[data-test="measure-children"]');
    await expect.poll(async () => (await groupOf("g1"))?.measure?.children).toBe(false);
    expect(await countOf(page, `${panel} select[data-test="measure-detail"]`)).toBe(0);
    expect(await undo(page)).toBe(true);
    expect((await groupOf("g1"))?.measure).toEqual({
      enabled: true,
      rollup: "sum_of_children",
    });

    // One node of the group shows the node; the collapsed group shows the group again.
    await select("n1");
    await select("n2");
    await expect.poll(text).toContain("Go to");
    expect(await countOf(page, `${panel} [data-test="group-properties"]`)).toBe(0);
    await page.dblclick(title);
    await page.click(`${node("group:g1")} .testcase-node__title`);
    await page.waitForSelector(`${panel} [data-test="group-properties"]`);
    expect(await page.inputValue(`${panel} input[data-test="group-name"]`)).toBe("Sign in");
    expect(started.errors).toEqual([]);
  });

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

    // Start and Go to are not the nodes of one group.
    await page.click(`${node("n1")} .testcase-node__title`, { modifiers: ["ControlOrMeta"] });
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

    // In the far view the editors are not seen and cannot be used: only their room is left.
    await page.evaluate(() => window.canvasTest?.setRendering({ farViewNodes: 0 }));
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 200, y: 100, zoom: 0.2 }));
    await page.waitForSelector(".graph-canvas--far");
    expect(await countOf(page, ".vue-flow__node :is(input, select)")).toBe(0);
    expect(await paintedOf(page, ".node-literal")).toBe(0);
    expect(started.errors).toEqual([]);
  });
});

describe("the outline", () => {
  let started: Started;
  let page: Page;
  beforeAll(async () => {
    started = await start("");
    page = started.page;
  });
  afterAll(() => started.application.close());
  // The fixture (variable order_total, parameters base_url and password), with the outline shown.
  beforeEach(async () => {
    await page.reload();
    await page.waitForSelector(node("n3"));
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 100, zoom: 1 }));
    await page.click('[data-test="left-outline"]');
  });

  const outline = '[data-test="outline"]';
  const item = (key: string): string => `${outline} [data-key="${key}"]`;
  const list = `${outline} [data-test="outline-list"]`;
  const variables = () => page.evaluate(() => window.canvasTest?.variables());
  const nodeOf = (id: string) => page.evaluate((nodeId) => window.canvasTest?.node(nodeId), id);
  const refusals = () => page.evaluate(() => window.canvasTest?.refusals);
  /** Types into a field of the outline and leaves it, as a user does. */
  async function type(field: string, text: string): Promise<void> {
    await page.fill(`${outline} input[data-test="${field}"]`, text);
    await page.press(`${outline} input[data-test="${field}"]`, "Tab");
  }
  const activeKey = () =>
    page.evaluate((selector) => {
      const id = document.querySelector(selector)?.getAttribute("aria-activedescendant") ?? "";
      return document.getElementById(id)?.dataset["key"];
    }, list);
  /** A point of the graph as a point of the canvas element, at the viewport of the tests. */
  const onCanvas = (x: number, y: number) => ({ x: 300 + x, y: 100 + y });

  test("a variable is added, renamed, given a type and a default, and removed", async () => {
    expect(await page.locator(`${outline} .outline__name`).allTextContents()).toEqual([
      "Main",
      "Fail",
      "Exit",
      "order_total",
      "base_url",
      "password",
    ]);
    expect(await page.locator(`${outline} .outline__type`).allTextContents()).toEqual([
      "float",
      "string",
      "secret",
    ]);
    await page.click(`${outline} [data-test="outline-add-variable"]`);
    await expect.poll(variables).toContainEqual({ name: "variable2", type: "string" });
    // The name field takes the focus, for a name of the user.
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-test")))
      .toBe("outline-name");
    await type("outline-name", "count");
    await expect.poll(async () => (await variables())?.[1]?.name).toBe("count");
    expect(await activeKey()).toBe("variable::count");

    await page.selectOption(`${outline} select[data-test="outline-type"]`, "integer");
    await expect.poll(async () => (await variables())?.[1]?.type).toBe("integer");
    await type("outline-default", "7");
    await expect
      .poll(async () => (await variables())?.[1])
      .toEqual({
        name: "count",
        type: "integer",
        default: 7,
      });
    // A wrong value is not written, and the field says why.
    await type("outline-default", "7.5");
    await expect
      .poll(() => page.textContent(`${outline} [data-test="outline-details"]`))
      .toContain("Enter a whole number.");
    await type("outline-name", "not a name");
    await expect
      .poll(() => page.textContent(`${outline} [data-test="outline-details"]`))
      .toContain("A name starts with a letter");
    expect((await variables())?.[1]).toEqual({ name: "count", type: "integer", default: 7 });

    await page.click(`${outline} [data-test="outline-remove"]`);
    await expect.poll(async () => (await variables())?.length).toBe(1);
    // Each change was one step.
    for (const expected of [
      { name: "count", type: "integer", default: 7 },
      { name: "count", type: "integer" },
      { name: "count", type: "string" },
      { name: "variable2", type: "string" },
    ]) {
      expect(await undo(page)).toBe(true);
      expect((await variables())?.[1]).toEqual(expected);
    }
    expect(await undo(page)).toBe(true);
    expect(await variables()).toHaveLength(1);

    // A secret parameter never shows a value.
    await page.click(item("parameter:password"));
    await expect
      .poll(() => page.textContent(`${outline} [data-test="outline-details"]`))
      .toContain("A secret has no default value");
    expect(await page.locator(`${outline} [data-test="outline-default"]`).count()).toBe(0);
    expect(started.errors).toEqual([]);
    expect(await page.evaluate(() => window.canvasTest?.blocked)).toEqual([]);
  });

  test("a variable dragged to the canvas is read, and with Alt written, one step each", async () => {
    const canvas = page.locator(".graph-canvas");
    await page
      .locator(item("variable::order_total"))
      .dragTo(canvas, { targetPosition: onCanvas(400, 50) });
    await expect.poll(async () => (await graph(page)).types.n4).toBe("data.get_variable");
    expect(await nodeOf("n4")).toEqual({
      id: "n4",
      type: "data.get_variable",
      config: { variable: "order_total" },
    });
    expect((await graph(page)).nodes.n4).toEqual({ x: 400, y: 50 });

    await page.keyboard.down("Alt");
    await page
      .locator(item("variable::order_total"))
      .dragTo(canvas, { targetPosition: onCanvas(400, 250) });
    await page.keyboard.up("Alt");
    await expect.poll(async () => (await graph(page)).types.n5).toBe("data.set_variable");
    expect((await nodeOf("n5"))?.config).toEqual({ variable: "order_total" });
    await page.waitForSelector(node("n5"));
    expect(await page.textContent(`${node("n5")} .testcase-node__type`)).toContain(
      "Set variable: ",
    );

    // A variable that is used cannot be removed: the outline says why.
    await page.click(item("variable::order_total"));
    await page.click(`${outline} [data-test="outline-remove"]`);
    await expect
      .poll(() => page.textContent(`${outline} [data-test="outline-details"] [role="alert"]`))
      .toContain("The variable order_total is still used by the node “Get variable 4” of Main.");
    expect(await variables()).toHaveLength(1);

    // A new name follows into both nodes, in one step.
    await type("outline-name", "total");
    await expect.poll(async () => (await nodeOf("n5"))?.config).toEqual({ variable: "total" });
    expect((await nodeOf("n4"))?.config).toEqual({ variable: "total" });
    expect(await undo(page)).toBe(true);
    expect((await nodeOf("n4"))?.config).toEqual({ variable: "order_total" });
    expect((await nodeOf("n5"))?.config).toEqual({ variable: "order_total" });

    expect(await undo(page)).toBe(true);
    expect((await graph(page)).types.n5).toBeUndefined();
    expect(await undo(page)).toBe(true);
    expect((await graph(page)).types.n4).toBeUndefined();
    expect(started.errors).toEqual([]);
  });

  test("a function dragged to the canvas is called; a click opens it, or shows a graph", async () => {
    await page.click(`${outline} [data-test="outline-add-function"]`);
    await expect.poll(() => page.evaluate(() => window.canvasTest?.functions())).toEqual(["fn1"]);
    await page
      .locator(item("function:fn1"))
      .dragTo(page.locator(".graph-canvas"), { targetPosition: onCanvas(400, 50) });
    await expect.poll(async () => (await nodeOf("n4"))?.config).toEqual({ function: "fn1" });
    expect((await nodeOf("n4"))?.type).toBe("flow.call_function");
    await page.waitForSelector(node("n4"));
    expect(await page.textContent(`${node("n4")} .testcase-node__title`)).toBe("Function 4");

    // The function is called: it cannot be removed, and the outline says why.
    await page.click(`${outline} [data-test="outline-remove"]`);
    await expect
      .poll(() => page.textContent(`${outline} [data-test="outline-details"] [role="alert"]`))
      .toContain("This function is still called.");

    // A click opens the function: its graph is on the canvas.
    await page.click(item("function:fn1"));
    expect(await page.evaluate(() => window.canvasTest?.opened)).toEqual(["fn1"]);
    await expect
      .poll(async () => (await page.locator(".testcase-node__title").allTextContents()).sort())
      .toEqual(["Function entry", "Return 2"]);
    // The graph of a function lists its own variables.
    await page.click(`${outline} [data-test="outline-add-function-variable"]`);
    await page.waitForSelector(item("variable:fn1:variable1"));

    await page.click(item("graph:fail"));
    await page.waitForSelector(node("f1"));
    expect(await page.locator(item("variable:fn1:variable1")).count()).toBe(0);
    await page.click(item("graph:main"));
    await page.waitForSelector(node("n4"));
    expect(started.errors).toEqual([]);
  });

  test("works with the keyboard: arrows, Enter, Alt+Enter, Space, F2 and Delete", async () => {
    await page.focus(list);
    expect(await activeKey()).toBe("graph:main");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press(" ");
    await page.waitForSelector(node("f1"));
    await page.click(item("graph:main"));
    await page.waitForSelector(node("n3"));

    // Enter reads the variable in the middle of the canvas, Alt+Enter writes it.
    await page.focus(list);
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    expect(await activeKey()).toBe("variable::order_total");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await graph(page)).types.n4).toBe("data.get_variable");
    await page.keyboard.press("Alt+Enter");
    await expect.poll(async () => (await graph(page)).types.n5).toBe("data.set_variable");
    // The parameter, read.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await nodeOf("n6"))?.config).toEqual({ parameter: "base_url" });

    // F2 renames: the name field takes the focus.
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("F2");
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-test")))
      .toBe("outline-name");
    await page.keyboard.type("sum");
    await page.keyboard.press("Tab");
    await expect.poll(async () => (await nodeOf("n4"))?.config).toEqual({ variable: "sum" });

    // Delete is refused while the variable is used: the outline says why.
    await page.focus(list);
    expect(await activeKey()).toBe("variable::sum");
    await page.keyboard.press("Delete");
    await expect
      .poll(() => page.textContent(`${outline} [data-test="outline-details"] [role="alert"]`))
      .toContain("still used");
    expect((await variables())?.map(({ name }) => name)).toEqual(["sum"]);
    expect(await refusals()).toEqual([]);

    // One undo for each step: the name, then the three nodes.
    expect(await undo(page)).toBe(true);
    expect((await variables())?.map(({ name }) => name)).toEqual(["order_total"]);
    for (const id of ["n6", "n5", "n4"]) {
      expect(await undo(page)).toBe(true);
      expect((await graph(page)).types[id]).toBeUndefined();
    }
    expect(started.errors).toEqual([]);
  });

  test("asks before it removes a variable that a code file names", async () => {
    const added = await page.evaluate(() =>
      window.canvasTest?.execute({
        type: "add_variable",
        variable: { name: "kept_in_code", type: "string" },
      }),
    );
    expect(added).toBe(true);
    const names = async () => (await variables())?.map(({ name }) => name);
    const question = `${outline} [data-test="outline-named-in-code"]`;
    await page.click(item("variable::kept_in_code"));
    await page.click(`${outline} [data-test="outline-remove"]`);
    await expect.poll(() => page.textContent(question)).toContain("code/n7.py");
    expect(await names()).toContain("kept_in_code");

    await page.click(`${outline} [data-test="outline-keep"]`);
    await expect.poll(() => page.locator(question).count()).toBe(0);
    expect(await names()).toContain("kept_in_code");

    await page.click(`${outline} [data-test="outline-remove"]`);
    await page.click(`${outline} [data-test="outline-remove-anyway"]`);
    await expect.poll(names).not.toContain("kept_in_code");
    expect(started.errors).toEqual([]);
  });
});

describe("comfort", () => {
  let started: Started;
  let page: Page;
  beforeAll(async () => {
    started = await start("");
    page = started.page;
  });
  afterAll(() => started.application.close());
  // The fixture again: Start (n1), Go to (n2) and Fill (n3, horizontal); n2 and n3 are the group g1.
  beforeEach(async () => {
    await page.reload();
    await page.waitForSelector(node("n3"));
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 100, zoom: 1 }));
  });

  const title = (id: string): string => `${node(id)} .testcase-node__title`;
  const groupName = '.group-frame[data-group="g1"] .group-frame__title';
  const menuItem = (id: string): string => `[data-test="node-menu"] [data-test="${id}"]`;
  const refusals = () => page.evaluate(() => window.canvasTest?.refusals ?? []);
  const execute = (...commands: Command[]) =>
    page.evaluate((list) => window.canvasTest?.execute(...list), commands);
  const selected = async (id: string) =>
    (await classesOf(page, `${node(id)} .testcase-node`)).includes("testcase-node--selected");
  const box = async (selector: string) => {
    const found = await page.locator(selector).boundingBox();
    if (found === null) throw new Error(`${selector} is not on the page`);
    return found;
  };

  test("copied nodes are pasted at the mouse with new ids, their edge and their group, in one step", async () => {
    await page.click(groupName);
    await page.keyboard.press(`${MAIN}+c`);
    await expect
      .poll(() => page.evaluate(() => window.canvasTest?.clipboard.text))
      .toContain("alyvix_studio_nodes");
    const canvas = await box(".graph-canvas");
    await page.mouse.move(canvas.x + 600, canvas.y + 150);
    await page.keyboard.press(`${MAIN}+v`);
    await expect
      .poll(async () => (await graph(page)).types)
      .toMatchObject({ n4: "web.goto", n5: "web.fill" });
    const pasted = await graph(page);
    expect(pasted.edges).toContain("n4.then>n5.in");
    expect(pasted.groups["g2"]).toEqual({ nodes: ["n4", "n5"], collapsed: false });
    // The corner of the nodes is where the mouse was; Fill keeps its distance and its direction.
    const { n4, n5 } = pasted.nodes;
    expect(n4?.x).toBeCloseTo(300, 0);
    expect(n4?.y).toBeCloseTo(50, 0);
    expect([(n5?.x ?? 0) - (n4?.x ?? 0), (n5?.y ?? 0) - (n4?.y ?? 0)]).toEqual([0, 160]);
    expect(n5?.orientation).toBe("horizontal");
    // The pasted nodes are the selection now.
    await expect.poll(() => selected("n4")).toBe(true);
    expect(await selected("n2")).toBe(false);

    expect(await undo(page)).toBe(true);
    expect(Object.keys((await graph(page)).types)).toEqual(["n1", "n2", "n3"]);
    expect(await refusals()).toEqual([]);
    expect(started.errors).toEqual([]);
  });

  test("cut leaves Start where it is, and a text that is not nodes is not pasted", async () => {
    await page.click(title("n1"));
    await page.click(title("n3"), { modifiers: ["ControlOrMeta"] });
    await expect.poll(() => selected("n1")).toBe(true);
    await page.keyboard.press(`${MAIN}+x`);
    await expect
      .poll(async () => (await graph(page)).types)
      .toEqual({
        n1: "flow.start",
        n2: "web.goto",
      });
    await page.keyboard.press(`${MAIN}+v`);
    await expect.poll(async () => (await graph(page)).types["n3"]).toBe("web.fill");
    expect((await graph(page)).nodes["n3"]?.orientation).toBe("horizontal");

    await page.evaluate(() => {
      if (window.canvasTest !== undefined) window.canvasTest.clipboard.text = "Hello";
    });
    await page.keyboard.press(`${MAIN}+v`);
    await expect
      .poll(refusals)
      .toEqual(["The clipboard holds no nodes that Alyvix Studio can paste here."]);
    expect(Object.keys((await graph(page)).types)).toHaveLength(3);
    expect(started.errors).toEqual([]);
  });

  test("selected nodes are aligned and spread with the keys and the menu, one step each", async () => {
    await execute({
      type: "move_nodes",
      graph: { kind: "event", id: "main" },
      positions: { n3: { x: 200, y: 280 } },
    });
    await page.click(groupName);
    await page.keyboard.press("Shift+A");
    await expect.poll(async () => (await graph(page)).nodes["n3"]?.x).toBe(0);
    expect(await undo(page)).toBe(true);
    expect((await graph(page)).nodes["n3"]?.x).toBe(200);

    // Two nodes can be aligned, not spread.
    await page.click(title("n2"), { button: "right" });
    await page.waitForSelector(menuItem("align_right"));
    expect(await countOf(page, menuItem("distribute_vertically"))).toBe(0);
    await page.click(menuItem("align_right"));
    await expect.poll(async () => (await graph(page)).nodes["n2"]?.x).toBeGreaterThan(0);
    const [goTo, fill] = [await box(node("n2")), await box(node("n3"))];
    expect(goTo.x + goTo.width).toBeCloseTo(fill.x + fill.width, 0);

    // Three can be spread: the gaps between them become equal.
    await page.click(title("n1"), { modifiers: ["ControlOrMeta"] });
    await page.click(title("n2"), { button: "right" });
    await page.click(menuItem("distribute_vertically"));
    await expect
      .poll(async () => {
        const [start, middle, last] = [
          await box(node("n1")),
          await box(node("n2")),
          await box(node("n3")),
        ];
        return Math.abs(
          middle.y - (start.y + start.height) - (last.y - (middle.y + middle.height)),
        );
      })
      .toBeLessThan(0.5);
    expect(await refusals()).toEqual([]);
    expect(started.errors).toEqual([]);
  });

  test("Tidy up lays out the graph, or the selected nodes, in layers, one step each", async () => {
    await execute({
      type: "move_nodes",
      graph: { kind: "event", id: "main" },
      positions: { n2: { x: 400, y: 60 }, n3: { x: -200, y: 30 } },
    });
    // Room for three layers in the window.
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 300, y: 20, zoom: 1 }));
    // The room between a node and the next one down the flow.
    const gap = async (upper: string, lower: string) => {
      const [above, below] = [await box(node(upper)), await box(node(lower))];
      return Math.round(below.y - (above.y + above.height));
    };

    // Nothing is selected: the whole graph, from the corner of the box around it.
    await page.click('[data-test="tidy-up"]');
    await expect.poll(() => gap("n1", "n2")).toBe(80);
    expect(await gap("n2", "n3")).toBe(80);
    const tidy = (await graph(page)).nodes;
    expect(tidy["n1"]?.y).toBe(0);
    expect(Math.min(tidy["n1"]?.x ?? 0, tidy["n2"]?.x ?? 0, tidy["n3"]?.x ?? 0)).toBe(-200);
    expect(await undo(page)).toBe(true);
    expect((await graph(page)).nodes).toMatchObject({
      n1: { x: 0, y: 0 },
      n2: { x: 400, y: 60 },
      n3: { x: -200, y: 30 },
    });

    // Two selected nodes: the key lays out only them, and the menu offers the same.
    await page.click(groupName);
    await page.keyboard.press("Shift+T");
    await expect.poll(() => gap("n2", "n3")).toBe(80);
    expect((await graph(page)).nodes).toMatchObject({ n1: { x: 0, y: 0 }, n2: { y: 30 } });
    await page.click(title("n2"), { button: "right" });
    await page.waitForSelector(menuItem("tidy_up"));
    await page.keyboard.press("Escape");
    expect(await refusals()).toEqual([]);
    expect(await page.evaluate(() => window.canvasTest?.blocked)).toEqual([]);
    expect(started.errors).toEqual([]);
  });

  test("a data edge keeps to its pins through Tidy up and a turn, goes with a deleted node and comes back", async () => {
    const main = { kind: "event", id: "main" } as const;
    const edgePath = '.vue-flow__edge[data-id="n4.value>n2.url"] .vue-flow__edge-path';
    const url = pin("n2", "input", "url");
    const editorOfUrl = `${node("n2")} .node-literal[aria-label="url"]`;
    const dataEdges = async () =>
      (await graph(page)).edges.filter((edge) => edge.startsWith("n4.value"));

    // The address of Go to is a written value, so the node shows its small editor.
    await execute({
      type: "set_input",
      graph: main,
      node: "n2",
      input: "url",
      source: { value: "https://example.org" },
    });
    // A new Literal has the settings its type needs: a text, empty.
    await execute({
      type: "add_node",
      graph: main,
      node: { type: "data.literal" },
      position: { x: -260, y: 120 },
    });
    await page.waitForSelector(node("n4"));
    expect((await page.evaluate(() => window.canvasTest?.node("n4")))?.config).toEqual({
      type: "string",
      value: "",
    });
    // Without an edge the input shows its small editor, and the pin says what it takes.
    expect(await countOf(page, editorOfUrl)).toBe(1);
    expect(await page.locator(url).getAttribute("title")).toContain("Data input of type string");

    // The value is dragged to the input: a data input takes it, an execution input does not.
    await dragTo(page, pin("n4", "output", "value"), await centerOf(page, url));
    expect(await classesOf(page, url)).toContain("pin--accepts");
    expect(await classesOf(page, pin("n2", "input", "in"))).toContain("pin--refuses");
    await page.mouse.up();
    await expect.poll(dataEdges).toEqual(["n4.value>n2.url"]);
    await expect.poll(() => classesOf(page, url)).toContain("pin--connected");
    expect(await countOf(page, editorOfUrl)).toBe(0);
    await expect.poll(() => gapAtTarget(page, edgePath, url)).toBeLessThan(8);

    // Tidy up moves the nodes: the edge is the same one, and it still ends in its pin.
    const before = (await graph(page)).nodes["n4"];
    await page.click('[data-test="tidy-up"]');
    await expect.poll(async () => (await graph(page)).nodes["n4"]).not.toEqual(before);
    expect(await dataEdges()).toEqual(["n4.value>n2.url"]);
    await expect.poll(() => gapAtTarget(page, edgePath, url)).toBeLessThan(8);

    // A turned node has its pins on other sides: the edge follows them.
    await page.click(title("n2"));
    await page.keyboard.press("o");
    await expect.poll(async () => (await graph(page)).nodes["n2"]?.orientation).toBe("horizontal");
    await expect.poll(() => gapAtTarget(page, edgePath, url)).toBeLessThan(8);
    expect(await undo(page)).toBe(true);

    // A deleted node takes its edge with it: the input is free again, with its editor.
    await page.click(title("n4"));
    await page.keyboard.press("Delete");
    await expect.poll(async () => (await graph(page)).types["n4"]).toBeUndefined();
    expect(await dataEdges()).toEqual([]);
    await expect.poll(() => classesOf(page, url)).not.toContain("pin--connected");
    expect(await countOf(page, editorOfUrl)).toBe(1);
    // One undo brings back the node, its settings and the edge.
    expect(await undo(page)).toBe(true);
    await expect.poll(dataEdges).toEqual(["n4.value>n2.url"]);
    await expect.poll(() => countOf(page, edgePath)).toBe(1);
    expect((await page.evaluate(() => window.canvasTest?.node("n4")))?.config).toEqual({
      type: "string",
      value: "",
    });

    // The edge alone is selected with a click in its middle and deleted: both nodes stay.
    const middle = await page.evaluate((selector) => {
      const path = document.querySelector<SVGPathElement>(selector);
      const matrix = path?.getScreenCTM() ?? undefined;
      if (path === null || matrix === undefined) throw new Error("the edge is not on the page");
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix);
      return { x: point.x, y: point.y };
    }, edgePath);
    await page.mouse.click(middle.x, middle.y);
    await page.keyboard.press("Delete");
    await expect.poll(dataEdges).toEqual([]);
    expect(Object.keys((await graph(page)).types)).toEqual(["n1", "n2", "n3", "n4"]);
    expect(await refusals()).toEqual([]);
    expect(started.errors).toEqual([]);
  });

  test("of edges that lie close together the one under the mouse is taken; a menu or a cut deletes an edge, a menu a node", async () => {
    const main = { kind: "event", id: "main" } as const;
    const dataEdges = async () =>
      (await graph(page)).edges.filter((edge) => edge.startsWith("lit.value")).sort();
    const selectedEdges = () =>
      page
        .locator(".vue-flow__edge.selected")
        .evaluateAll((edges) => edges.map((edge) => edge.getAttribute("data-id")));
    // One value goes to two inputs: its two edges leave the same pin, side by side.
    await execute(
      {
        type: "add_node",
        graph: main,
        node: { id: "lit", type: "data.literal" },
        position: { x: -260, y: 200 },
      },
      { type: "connect", graph: main, from: ["lit", "value"], to: ["n2", "url"] },
      { type: "connect", graph: main, from: ["lit", "value"], to: ["n3", "value"] },
    );
    await expect.poll(dataEdges).toEqual(["lit.value>n2.url", "lit.value>n3.value"]);
    await expect.poll(() => countOf(page, '.vue-flow__edge[data-id^="lit.value"]')).toBe(2);

    // A place on the line of the edge that is drawn first, where the edge drawn over it still
    // takes the mouse: the last such place, where the two lines are farthest from each other.
    const place = await page.evaluate(() => {
      const [under, over] = [
        ...document.querySelectorAll<SVGElement>('.vue-flow__edge[data-id^="lit.value"]'),
      ];
      const line = under?.querySelector<SVGPathElement>(".vue-flow__edge-path");
      const matrix = line?.getScreenCTM() ?? undefined;
      if (line === null || line === undefined || matrix === undefined) {
        throw new Error("the edges are not on the page");
      }
      let found: { x: number; y: number } | undefined;
      for (let at = 0; at <= line.getTotalLength(); at += 2) {
        const point = line.getPointAtLength(at).matrixTransform(matrix);
        const top = document.elementFromPoint(point.x, point.y)?.closest(".vue-flow__edge");
        if (top === over) found = { x: point.x, y: point.y };
      }
      if (found === undefined) throw new Error("the two edges are nowhere close together");
      return {
        ...found,
        under: under?.getAttribute("data-id") ?? "",
        over: over?.getAttribute("data-id") ?? "",
      };
    });

    // A right click there is for the edge under the mouse: it is selected, and its menu deletes it.
    await page.mouse.click(place.x, place.y, { button: "right" });
    await expect.poll(selectedEdges).toEqual([place.under]);
    await page.click(menuItem("delete"));
    await expect.poll(dataEdges).toEqual([place.over]);
    expect(await undo(page)).toBe(true);
    await expect.poll(dataEdges).toHaveLength(2);

    // A click there selects the same edge, whichever of the two is drawn last now, and a cut
    // takes it away: an edge is not copied without its nodes.
    await page.mouse.click(place.x, place.y);
    await expect.poll(selectedEdges).toEqual([place.under]);
    // The line keeps its color and its width, which the other edge of the pin has too: what
    // shows that it is selected is that it is dashed.
    const look = (id: string) =>
      page.locator(`.vue-flow__edge[data-id="${id}"] .vue-flow__edge-path`).evaluate((line) => {
        const { stroke, strokeWidth, strokeDasharray } = getComputedStyle(line);
        return { stroke, strokeWidth, dashed: strokeDasharray !== "none" };
      });
    expect(await look(place.under)).toEqual({ ...(await look(place.over)), dashed: true });
    expect((await look(place.over)).dashed).toBe(false);
    await page.keyboard.press(`${MAIN}+x`);
    await expect.poll(dataEdges).toEqual([place.over]);
    expect(await undo(page)).toBe(true);
    await expect.poll(dataEdges).toHaveLength(2);

    // The menu of a node deletes the node, with its edges.
    await page.click(title("lit"), { button: "right" });
    await page.click(menuItem("delete"));
    await expect.poll(async () => (await graph(page)).types["lit"]).toBeUndefined();
    expect(await dataEdges()).toEqual([]);
    expect(await refusals()).toEqual([]);
    expect(started.errors).toEqual([]);
  });

  test("the minimap is there, and the canvas shows the whole graph or the selection", async () => {
    const maps = () => countOf(page, '.vue-flow__minimap[data-test="minimap"]');
    expect(await maps()).toBe(1);
    // The library does not write its name on the canvas.
    expect(await countOf(page, ".vue-flow__attribution")).toBe(0);
    // The user can turn the map off, and the far view of a large graph never has it.
    await page.evaluate(() => window.canvasTest?.setRendering({ minimap: false }));
    await expect.poll(maps).toBe(0);
    await page.evaluate(() => window.canvasTest?.setRendering({ minimap: true }));
    await expect.poll(maps).toBe(1);
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 0, y: 0, zoom: 0.2 }));
    expect(await maps()).toBe(1);
    await page.evaluate(() => window.canvasTest?.setRendering({ farViewNodes: 0 }));
    await expect.poll(maps).toBe(0);
    const canvas = await box(".graph-canvas");
    const inside = async (id: string) => {
      const found = await box(node(id));
      return (
        found.x >= canvas.x &&
        found.y >= canvas.y &&
        found.x + found.width <= canvas.x + canvas.width &&
        found.y + found.height <= canvas.y + canvas.height
      );
    };
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 5000, y: 5000, zoom: 0.5 }));
    await page.click('[data-test="zoom-to-fit"]');
    await expect.poll(() => inside("n1")).toBe(true);
    expect(await inside("n3")).toBe(true);
    expect((await page.evaluate(() => window.canvasTest?.viewport()))?.zoom).toBeLessThanOrEqual(1);

    // F brings the selected node to the middle.
    await page.click(title("n3"));
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 5000, y: 5000, zoom: 1 }));
    await page.focus(".graph-canvas");
    await page.keyboard.press("f");
    await expect.poll(() => inside("n3")).toBe(true);
    const fill = await box(node("n3"));
    // The pins stand out of the box of the node a little.
    expect(Math.abs(fill.x + fill.width / 2 - (canvas.x + canvas.width / 2))).toBeLessThan(24);
    // Home shows the whole graph again.
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 5000, y: 5000, zoom: 1 }));
    await page.keyboard.press("Home");
    await expect.poll(() => inside("n1")).toBe(true);

    // A selected edge is shown as a selected node is: with the two nodes it joins. The click
    // is on a place of its line that no node covers.
    const place = await page.evaluate(() => {
      const edge = document.querySelector('.vue-flow__edge[data-id="n1.then>n2.in"]');
      const line = edge?.querySelector<SVGPathElement>(".vue-flow__edge-path");
      const matrix = line?.getScreenCTM() ?? undefined;
      if (line === null || line === undefined || matrix === undefined) {
        throw new Error("the edge is not on the page");
      }
      const free: { x: number; y: number }[] = [];
      for (let at = 0; at <= line.getTotalLength(); at += 2) {
        const point = line.getPointAtLength(at).matrixTransform(matrix);
        const top = document.elementFromPoint(point.x, point.y)?.closest(".vue-flow__edge");
        if (top === edge) free.push({ x: point.x, y: point.y });
      }
      const middle = free[Math.floor(free.length / 2)];
      if (middle === undefined) throw new Error("the whole edge lies under nodes");
      return middle;
    });
    await page.mouse.click(place.x, place.y);
    await expect
      .poll(() =>
        page
          .locator(".vue-flow__edge.selected")
          .evaluateAll((edges) => edges.map((edge) => edge.getAttribute("data-id"))),
      )
      .toEqual(["n1.then>n2.in"]);
    await page.evaluate(() => window.canvasTest?.setViewport({ x: 5000, y: 5000, zoom: 1 }));
    await page.click('[data-test="zoom-to-selection"]');
    await expect.poll(() => inside("n1")).toBe(true);
    expect(await inside("n2")).toBe(true);
    expect(started.errors).toEqual([]);
  });

  test("a comment shows its text and is resized in one step; a double click on an edge puts a reroute point on it", async () => {
    await execute({
      type: "add_node",
      graph: { kind: "event", id: "main" },
      node: { id: "note", type: "flow.comment", config: { text: "Log in first" } },
      position: { x: 100, y: 420 },
    });
    await page.waitForSelector(node("note"));
    expect(await page.textContent(`${node("note")} .testcase-node__comment`)).toBe("Log in first");
    expect((await box(node("note"))).width).toBeCloseTo(240, 0);

    await page.click(title("note"));
    const corner = ".vue-flow__resize-control.handle.bottom.right";
    await page.waitForSelector(corner);
    const from = await centerOf(page, corner);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 30, from.y + 20, { steps: 3 });
    await page.mouse.move(from.x + 60, from.y + 40, { steps: 3 });
    await page.mouse.up();
    await expect
      .poll(async () => (await graph(page)).nodes["note"])
      .toMatchObject({ x: 100, y: 420, width: 300, height: 160 });
    expect(await undo(page)).toBe(true);
    expect((await graph(page)).nodes["note"]).toEqual({ x: 100, y: 420 });

    // The middle of the edge from Start to Go to, in the window.
    const middle = await page.evaluate(() => {
      const path = document.querySelector<SVGPathElement>(
        '.vue-flow__edge[data-id="n1.then>n2.in"] path',
      );
      const matrix = path?.getScreenCTM() ?? undefined;
      if (path === null || matrix === undefined) throw new Error("the edge is not on the page");
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix);
      return { x: point.x, y: point.y };
    });
    await page.mouse.dblclick(middle.x, middle.y);
    const point = async () =>
      Object.entries((await graph(page)).types).find(
        ([, type]) => type === "flow.reroute_exec",
      )?.[0];
    await expect.poll(point).toBeDefined();
    const id = (await point()) ?? "";
    const rerouted = await graph(page);
    expect(rerouted.edges).toEqual(
      expect.arrayContaining([`n1.then>${id}.in`, `${id}.then>n2.in`]),
    );
    expect(rerouted.edges).not.toContain("n1.then>n2.in");
    // A point without a title, much smaller than a node.
    expect(await countOf(page, title(id))).toBe(0);
    expect((await box(node(id))).width).toBeLessThan(24);
    expect(await refusals()).toEqual([]);
    expect(started.errors).toEqual([]);
  });
});

describe("a graph whose layout has no places", () => {
  let started: Started;
  beforeAll(async () => {
    started = await start("unplaced");
  });
  afterAll(() => started.application.close());

  test("gets its nodes laid out when it is shown, with nothing to undo", async () => {
    const { page } = started;
    await page.waitForSelector(node("n3"));
    await expect.poll(async () => (await graph(page)).nodes["n3"]?.y ?? 0).toBeGreaterThan(0);
    // The layers start at the corner; a narrow node is in the middle of its layer.
    const { n1, n2, n3 } = (await graph(page)).nodes;
    expect(n1?.y).toBe(0);
    expect(Math.min(n1?.x ?? -1, n2?.x ?? -1, n3?.x ?? -1)).toBe(0);
    expect(n2?.y ?? 0).toBeGreaterThan(80);
    expect(n3?.y ?? 0).toBeGreaterThan((n2?.y ?? 0) + 80);
    // Hidden while the nodes waited for their places, the graph is shown now.
    await page.waitForSelector('.graph-canvas[aria-busy="false"] .vue-flow');
    expect(await page.locator(".graph-canvas .vue-flow").isVisible()).toBe(true);

    // The user did not place them: there is no step to undo, and the places stay.
    expect(await undo(page)).toBe(false);
    expect((await graph(page)).nodes["n3"]?.y ?? 0).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.canvasTest?.blocked)).toEqual([]);
    expect(started.errors).toEqual([]);
  });
});

test("a large graph whose layout has no places is laid out with the full size of its nodes, also from the far view", async () => {
  const { application, page, errors } = await start("nodes=300&unplaced&zoom=0.2");
  try {
    // It opens in the far view, where the nodes get their places. Then the canvas shows the first
    // nodes at a zoom where they can be read.
    await page.waitForSelector('.graph-canvas[aria-busy="false"]:not(.graph-canvas--far)', {
      timeout: 30_000,
    });
    await page.evaluate(() =>
      window.canvasTest?.setRendering({ farView: false, onlyVisibleNodes: false }),
    );
    await expect.poll(() => countOf(page, ".vue-flow__node")).toBe(300);
    const overlaps = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll(".vue-flow__node")].map((element) =>
        element.getBoundingClientRect(),
      );
      return boxes.flatMap((one, index) =>
        boxes
          .slice(index + 1)
          .filter(
            (other) =>
              one.left < other.right &&
              other.left < one.right &&
              one.top < other.bottom &&
              other.top < one.bottom,
          ),
      ).length;
    });
    expect(overlaps).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await application.close();
  }
});

// The acceptance test of the far view: with the default
// settings, a graph of 2 000 nodes keeps a frame rate and a longest frame at three zoom levels,
// while the canvas is panned, while it is zoomed and while a node is dragged.
describe("the acceptance test of a graph of 2 000 nodes", () => {
  const NODES = 2000;
  // The test page places the nodes in columns of 25, 320 pixels apart, one every 190 pixels.
  const COLUMN_LENGTH = 25;
  const COLUMN_WIDTH = 320;
  const ROW_HEIGHT = 190;
  const SECONDS = 3;

  interface Level {
    readonly name: string;
    /** The whole graph, about 400 nodes on screen (both in the far view), or the zoom 1. */
    readonly kind: "whole" | "crowded" | "working";
    /** The fewest frames per second, and the longest frame in milliseconds. */
    readonly framesPerSecond: number;
    readonly worstFrameMs: number;
  }

  // The three zoom levels of rule 4. The plan gives no numbers for the limits; these were set on
  // 2026-12-08 on the Windows development machine: Windows Server 2019, no graphics processor
  // (software rendering), the browser of Electron 45, a canvas of 816 x 735 pixels in the test
  // window. Measured in five runs of this block alone, the lowest frame rate and the longest
  // frame of each run, over panning, zooming and dragging:
  //   whole graph (zoom 0.029, 2 000 nodes on screen):   42 to 43 fps, 111 to 158 ms
  //   about 400 nodes (zoom 0.157, 384 nodes on screen): 35 to 37 fps, 64 to 97 ms
  //   working zoom (zoom 1, 15 full nodes on screen):    60 to 63 fps, 33 to 114 ms
  // The numbers of the first two levels were measured with the minimap, which the far view no
  // longer draws: the map is drawn again at every step of a pan. Without it the middle level
  // measured 39 to 44 fps.
  // The limits leave room for a busy computer.
  const LEVELS: readonly Level[] = [
    { name: "the whole graph", kind: "whole", framesPerSecond: 30, worstFrameMs: 500 },
    { name: "about 400 nodes on screen", kind: "crowded", framesPerSecond: 30, worstFrameMs: 500 },
    { name: "a working zoom", kind: "working", framesPerSecond: 45, worstFrameMs: 250 },
  ];

  let started: Started;
  let page: Page;
  /** Where the canvas opens: on the whole graph. */
  let whole: { x: number; y: number; zoom: number };
  /** The size of the canvas. */
  let size: { width: number; height: number };
  beforeAll(async () => {
    // A new window: every setting has its default value.
    started = await start(`nodes=${NODES}`);
    page = started.page;
    await page.waitForSelector(".graph-canvas--far");
    await page.waitForFunction(
      (count) => document.querySelectorAll(".vue-flow__node").length === count,
      NODES,
      { timeout: 30_000 },
    );
    const opened = await page.evaluate(() => window.canvasTest?.viewport());
    const box = await page.locator(".vue-flow").boundingBox();
    if (opened === undefined || box === null) throw new Error("the canvas is not ready");
    whole = opened;
    size = box;
  });
  afterAll(() => started.application.close());

  const nodesInPage = () => countOf(page, ".vue-flow__node");

  /** The viewport of a level, on the middle of the graph. */
  function viewportOf(level: Level): { x: number; y: number; zoom: number } {
    if (level.kind === "whole") return whole;
    // About 400 nodes on screen: the zoom is worked out from the size of the canvas.
    const zoom =
      level.kind === "working"
        ? 1
        : Math.sqrt((size.width * size.height) / (COLUMN_WIDTH * ROW_HEIGHT * 400));
    const middle = {
      x: (NODES / COLUMN_LENGTH / 2) * COLUMN_WIDTH,
      y: (COLUMN_LENGTH / 2) * ROW_HEIGHT,
    };
    return {
      x: size.width / 2 - middle.x * zoom,
      y: size.height / 2 - middle.y * zoom,
      zoom,
    };
  }

  /** The nodes whose box is inside the canvas, at least in part. */
  const nodesOnScreen = () =>
    page.evaluate(() => {
      const screen = document.querySelector(".vue-flow")?.getBoundingClientRect();
      if (screen === undefined) return 0;
      return [...document.querySelectorAll(".vue-flow__node")].filter((element) => {
        const box = element.getBoundingClientRect();
        return (
          box.right > screen.left &&
          box.left < screen.right &&
          box.bottom > screen.top &&
          box.top < screen.bottom
        );
      }).length;
    });

  /** The node nearest to the middle of the screen. */
  function middleNode(viewport: { x: number; y: number; zoom: number }): string {
    const x = (size.width / 2 - viewport.x) / viewport.zoom;
    const y = (size.height / 2 - viewport.y) / viewport.zoom;
    const column = Math.round(x / COLUMN_WIDTH);
    const row = Math.min(Math.max(Math.round(y / ROW_HEIGHT), 1), COLUMN_LENGTH - 1);
    return `n${column * COLUMN_LENGTH + row}`;
  }

  /** Drags a node in circles for some seconds, as a hand does, and counts the frames. */
  async function dragFor(id: string): Promise<Frames> {
    const title = `${node(id)} .testcase-node__title`;
    const before = (await graph(page)).nodes[id];
    const start = await centerOf(page, title);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 4, start.y + 4, { steps: 2 });
    let done = false;
    const watching = page
      .evaluate((seconds) => window.canvasTest?.watch(seconds), SECONDS)
      .finally(() => (done = true));
    for (let step = 0; !done; step++) {
      const angle = step / 10;
      await page.mouse.move(start.x + Math.sin(angle) * 120, start.y + (1 - Math.cos(angle)) * 80);
    }
    const frames = await watching;
    await page.mouse.up();
    // The node moved in the test case: the drag really happened. Then it goes back.
    await expect.poll(async () => (await graph(page)).nodes[id]).not.toEqual(before);
    expect(await undo(page)).toBe(true);
    if (frames === undefined) throw new Error("the test page is not ready");
    return frames;
  }

  test.each(LEVELS)(
    "holds its frames at $name, while panned, zoomed and while a node is dragged",
    async (level) => {
      const viewport = viewportOf(level);
      await page.evaluate((each) => window.canvasTest?.setViewport(each), viewport);
      // The default settings: every node in the page in the far view, else only those on screen.
      if (level.kind === "working") {
        await page.waitForSelector(".graph-canvas:not(.graph-canvas--far)");
        await expect.poll(nodesInPage, { timeout: 30_000 }).toBeLessThan(100);
      } else {
        await page.waitForSelector(".graph-canvas--far");
        await expect.poll(nodesInPage, { timeout: 30_000 }).toBe(NODES);
      }
      const onScreen = await nodesOnScreen();
      if (level.kind === "whole") expect(onScreen).toBe(NODES);
      if (level.kind === "crowded") expect(Math.abs(onScreen - 400)).toBeLessThan(100);

      const panned = await page.evaluate((seconds) => window.canvasTest?.pan(seconds), SECONDS);
      const zoomed = await page.evaluate((seconds) => window.canvasTest?.zoom(seconds), SECONDS);
      const dragged = await dragFor(middleNode(viewport));
      for (const [gesture, frames] of Object.entries({ panned, zoomed, dragged })) {
        const measured = `${gesture}: ${JSON.stringify(frames)}`;
        expect(frames?.framesPerSecond, measured).toBeGreaterThan(level.framesPerSecond / SLACK);
        expect(frames?.worstFrameMs, measured).toBeLessThan(level.worstFrameMs * SLACK);
      }
      expect(started.errors).toEqual([]);
    },
    120_000,
  );
});
