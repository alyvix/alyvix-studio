// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Takes the pictures of the user guide (docs/guide) from the built application: it does each
// step of the guide as a user does and saves the part of the window that the step is about.
// Run it with `npm run guide:pictures`; see docs/guide/README.md.

import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Locator, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { selfSigned } from "../certificate.js";
import {
  RUNTIME_PYTHON_VARIABLE,
  answerDialogs,
  answerServerQuestions,
  applicationFolder,
  canvasNode,
  openSettings,
  start,
  vaultReady,
  type Started,
} from "../studio.js";
import {
  GUIDE_PORT,
  GUIDE_SERVER,
  GUIDE_TOKEN,
  startGuideServer,
  type GuideServer,
} from "./server.js";
import { SHOP, startShop } from "./shop.js";

const python = process.env[RUNTIME_PYTHON_VARIABLE] ?? "";
if (python === "") {
  throw new Error(
    `Set ${RUNTIME_PYTHON_VARIABLE} to the Python of an environment with the alyvix package.`,
  );
}
const run = promisify(execFile);
const repository = join(applicationFolder, "..", "..");
const images = join(repository, "docs", "guide", "images");
/** Every start has the light theme, whatever the system has. */
const LIGHT = { appearance: { theme: "light" } };
/** Room around the parts of a picture, in pixels of the window. */
const MARGIN = 8;
const panel = '[data-test="properties"]';

/**
 * The test case of the guide: it opens the shop, searches for the product of its parameter,
 * puts it into the cart and checks the cart. Studio has no way to type a whole test case in a
 * script: the file is made with the runtime, and Studio opens it. More than one round of the steps
 * makes a large graph, in columns of two rounds, which opens from far away.
 */
const SHOP_CASE = `
import sys
from pathlib import Path
from alyvix import testcase
site, file, rounds = sys.argv[1], sys.argv[2], int(sys.argv[3])
def measure(name):
    return {"enabled": True, "name": name, "warning_ms": 2000, "critical_ms": 4000}
def button(name):
    return {"value": {"strategy": "role", "role": "button", "name": name}}
steps = [
    ("open", "web.goto", "Open the shop", {"url": {"value": site}}, measure("open_shop")),
    ("type", "web.fill", "Type the product",
     {"locator": {"value": {"strategy": "label", "name": "Find a product"}},
      "value": {"param": "product"}}, None),
    ("search", "web.click", "Search", {"locator": button("Search")}, measure("search")),
    ("add", "web.click", "Add to cart", {"locator": button("Add to cart")}, measure("add_to_cart")),
    ("check", "web.assert_text", "The cart has the product",
     {"locator": {"value": {"strategy": "css", "value": "main p"}},
      "expected": {"param": "product"}}, None),
]
nodes = [{"id": "start", "type": "flow.start"}]
for turn in range(rounds):
    for name, kind, title, inputs, measured in steps:
        node = {"id": f"{name}{turn or ''}", "type": kind, "title": title, "inputs": inputs}
        if measured is not None:
            node["measure"] = measured
        nodes.append(node)
layout = None if rounds == 1 else {
    "format": 1,
    "graphs": {"main": {
        "orientation": "vertical",
        "nodes": {
            node["id"]: {"x": index // 10 * 340, "y": index % 10 * 240}
            for index, node in enumerate(nodes)
        },
        "viewport": {"x": 40, "y": 40, "zoom": 0.3},
    }},
    "functions": {},
}
edges = [
    {"kind": "exec", "from": [a["id"], "then"], "to": [b["id"], "in"]}
    for a, b in zip(nodes, nodes[1:])
]
def only_start(name):
    return {"nodes": [{"id": name, "type": "flow.start"}], "edges": []}
logic = {
    "format": 1,
    "settings": {
        "browser": {"engine": "chromium", "viewport": {"width": 1024, "height": 640},
                    "device_scale_factor": 1, "locale": "en-US"},
        "screenshots": {"on_success": True, "on_failure": True, "definition": False},
        "artifacts": {"video": "always", "network_log": "always", "diagnostic_trace": "off"},
        "measures": {"default_detail": "basic", "timing_source": "browser", "declared_from_code": True},
    },
    "parameters": [{"name": "product", "type": "string", "default": "mug",
                    "description": "The product to look for"}],
    "variables": [],
    "graphs": {
        "main": {"nodes": nodes, "edges": edges,
                 "groups": [{"id": "g1", "name": "Find the product", "nodes": ["type", "search"]}]},
        "fail": only_start("f1"),
        "exit": only_start("e1"),
    },
    "functions": {},
}
testcase.save(testcase.new(logic, layout), Path(file))
`;

/**
 * Saves the part of the window that holds these elements, with a margin; without elements, the
 * whole window. The pointer goes away first, so that nothing shows the state of a hover.
 */
async function picture(page: Page, name: string, ...parts: Locator[]): Promise<void> {
  // What is selected fades in and out on the canvas: a picture shows it still.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.move(1, 1);
  await page.waitForTimeout(400);
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  let clip = { x: 0, y: 0, width: viewport.width, height: viewport.height };
  if (parts.length > 0) {
    const boxes = [];
    for (const part of parts) {
      const box = await part.boundingBox();
      if (box === null) throw new Error(`${name}: a part of the picture is not on the page`);
      boxes.push(box);
    }
    const left = Math.max(0, Math.min(...boxes.map((box) => box.x)) - MARGIN);
    const top = Math.max(0, Math.min(...boxes.map((box) => box.y)) - MARGIN);
    const right = Math.min(
      viewport.width,
      Math.max(...boxes.map((box) => box.x + box.width)) + MARGIN,
    );
    const bottom = Math.min(
      viewport.height,
      Math.max(...boxes.map((box) => box.y + box.height)) + MARGIN,
    );
    clip = { x: left, y: top, width: right - left, height: bottom - top };
  }
  await page.screenshot({
    path: join(images, `${name}.png`),
    clip,
    animations: "disabled",
    caret: "hide",
  });
}

/** The servers of the settings, scrolled to the top so that the status bar is not in the picture. */
async function pictureOfServers(page: Page, name: string): Promise<void> {
  const servers = page.locator('[data-test="servers"]');
  await servers.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await picture(page, name, servers);
}

/** The point at the middle of an element, for the pointer of the window. */
async function middle(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("the element is not on the page");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Draws an edge from one pin to another with the mouse. */
async function connect(page: Page, from: string, to: string): Promise<void> {
  const start = await middle(page.locator(from));
  const end = await middle(page.locator(to));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
}

/** Types into a field and leaves it, as a user does: the field writes its value then. */
async function typeInto(field: Locator, text: string): Promise<void> {
  await field.fill(text);
  await field.press("Tab");
}

/** Clicks the empty canvas at its bottom left corner: nothing is selected then. */
async function selectNothing(page: Page): Promise<void> {
  const canvas = await canvasArea(page).boundingBox();
  if (canvas === null) throw new Error("the canvas is not on the page");
  await page.mouse.click(canvas.x + 150, canvas.y + canvas.height - 20);
}

const topBar = (page: Page): Locator =>
  page.locator('[data-test="file-new"]').locator("xpath=ancestor::header[1]");
const canvasArea = (page: Page): Locator => page.locator(".graph-canvas");
const bottomPanel = (page: Page): Locator =>
  page.locator('[data-test="bottom-run"]').locator("xpath=ancestor::section[1]");

async function finished(page: Page): Promise<void> {
  await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
    timeout: 90_000,
  });
}

/** Runs the open test case from the top bar with a value for its parameter. */
async function runWith(page: Page, product: string, shot?: string): Promise<void> {
  await page.click('[data-test="run-start"]');
  await typeInto(page.getByLabel("product", { exact: true }), product);
  if (shot !== undefined) await picture(page, shot, page.locator('[data-test="run-form"]'));
  await page.click('[data-test="run-confirm"]');
  await page.waitForSelector('[data-test="run-form"]', { state: "detached" });
}

let folder = "";
let shopServer: Server;
/** The file of the test case of the guide, and a report of one of its runs. */
let shopFile = "";
/** The same steps many times: a graph large enough for the far view. */
let largeFile = "";
let shopReport = "";

beforeAll(async () => {
  await rm(images, { recursive: true, force: true });
  await mkdir(images, { recursive: true });
  folder = await mkdtemp(join(tmpdir(), "studio-guide-"));
  shopServer = await startShop();
  shopFile = join(folder, "shop.alyvix");
  await run(python, ["-I", "-c", SHOP_CASE, SHOP, shopFile, "1"]);
  largeFile = join(folder, "every-product.alyvix");
  await run(python, ["-I", "-c", SHOP_CASE, SHOP, largeFile, "42"]);
});
afterAll(async () => {
  shopServer.closeAllConnections();
  shopServer.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
});

describe("the window, a first test case and a recording", () => {
  let started: Started;
  let page: Page;

  beforeAll(async () => {
    started = await start({ runtimePython: python, settings: LIGHT });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await page.waitForSelector(canvasNode("n1"));
  });
  afterAll(async () => {
    await started.stop();
  });

  test("the window", async () => {
    await picture(page, "window");
  });

  test("a first test case", async () => {
    await page
      .locator('aside [data-test="palette"] [data-type="web.goto"]')
      .dragTo(canvasArea(page), { targetPosition: { x: 240, y: 270 } });
    await page.waitForSelector(canvasNode("n2"));
    await page.click('[data-test="zoom-to-fit"]');
    await connect(
      page,
      '[data-nodeid="n1"][data-handleid="output:then"]',
      '[data-nodeid="n2"][data-handleid="input:in"]',
    );
    await page.waitForSelector('.vue-flow__edge[data-id="n1.then>n2.in"]');
    await typeInto(page.locator(`${canvasNode("n2")} input`).first(), SHOP);
    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    await picture(page, "first-testcase");
    await answerDialogs(started.application, { save: join(folder, "first.alyvix") });
    await page.click('[data-test="file-save"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("first");
    await picture(page, "first-saved", topBar(page));
  });

  test("a recording of the shop, with a vision step", async () => {
    await answerDialogs(started.application, { discard: true });
    await page.click('[data-test="file-new"]');
    await page.waitForSelector(canvasNode("n2"), { state: "detached" });
    await page.click('[data-test="record-start"]');
    await page.fill('[data-test="record-url"]', SHOP);
    await picture(page, "record-form", page.locator('[data-test="record-form"]'));
    await page.click('[data-test="record-confirm"]');
    // The browser opens the address: Go to and Expect URL come without any action of the user.
    await page.waitForSelector(`${canvasNode("n3")}.selected`, { timeout: 60_000 });
    await page.click('[data-test="zoom-to-fit"]');
    await picture(page, "recording");
    await page.click('[data-test="record-vision"]');
    await page.waitForSelector('[data-test="vision-surface"]', { timeout: 30_000 });
    // The first component: a box around the field of the search.
    const surface = await page.locator('[data-test="vision-surface"]').boundingBox();
    if (surface === null) throw new Error("the picture is not on the page");
    await page.mouse.move(surface.x + 3, surface.y + 77);
    await page.mouse.down();
    await page.mouse.move(surface.x + 127, surface.y + 101, { steps: 10 });
    await page.mouse.up();
    await page.waitForSelector('[data-test="component-list"]');
    await picture(page, "vision-picture");
    await page.click('[data-test="record-stop"]');
    await page.waitForSelector('[data-test="record-start"]', { timeout: 30_000 });
    await page.click('[data-test="graph-main"]');
    // Without the bottom panel the whole graph is large enough to show its nodes with their pins.
    await page.dblclick('[data-test="border-bottom"]');
    await page.click('[data-test="zoom-to-fit"]');
    await picture(page, "recorded");
  });
});

describe("editing, running, debugging and reports", () => {
  let started: Started;
  let page: Page;

  beforeAll(async () => {
    started = await start({ runtimePython: python, settings: LIGHT });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await answerDialogs(started.application, { open: shopFile });
    await page.click('[data-test="file-open"]');
    await page.locator('[data-test="testcase-name"]', { hasText: /^shop$/ }).waitFor();
    // The graph is too long to be read as a whole: it opens on its first nodes.
    await page.waitForSelector(canvasNode("open"));
  });
  afterAll(async () => {
    await started.stop();
  });

  test("the far view of a large graph", async () => {
    await answerDialogs(started.application, { open: largeFile });
    await page.click('[data-test="file-open"]');
    await page.waitForSelector(`.graph-canvas--far ${canvasNode("check20")}`);
    await picture(page, "far-view", canvasArea(page));
    await answerDialogs(started.application, { open: shopFile });
    await page.click('[data-test="file-open"]');
    await page.locator('[data-test="testcase-name"]', { hasText: /^shop$/ }).waitFor();
    await page.waitForSelector(canvasNode("open"));
  });

  test("the nodes of a test case and their properties", async () => {
    await page.click('[data-test="zoom-to-fit"]');
    await page.click(canvasNode("open"));
    await page.click(canvasNode("search"), { modifiers: ["Control"] });
    await page.click('[data-test="zoom-to-selection"]');
    await page.waitForSelector(`${canvasNode("search")} .testcase-node__title`);
    await selectNothing(page);
    await picture(page, "shop-graph", canvasArea(page));
    await page.click(`${canvasNode("search")} .testcase-node__title`);
    await picture(page, "node-properties", page.locator(panel));
    await page.click(`${canvasNode("search")} .testcase-node__title`, { button: "right" });
    await page.waitForSelector('[data-test="node-menu"]');
    await picture(page, "node-menu", canvasArea(page));
    await page.keyboard.press("Escape");
    // The search menu of the canvas, at the place of a right click on the empty canvas.
    const canvas = await canvasArea(page).boundingBox();
    if (canvas === null) throw new Error("the canvas is not on the page");
    await page.mouse.click(canvas.x + canvas.width - 220, canvas.y + 60, { button: "right" });
    await page.waitForSelector('[data-test="node-search"]');
    await page.keyboard.type("click");
    await picture(page, "search-menu", canvasArea(page));
    await page.keyboard.press("Escape");
  });

  test("the outline and the settings of the test case", async () => {
    await page.click('[data-test="left-outline"]');
    await page
      .locator('[data-test="outline-list"] [role="option"]', { hasText: "product" })
      .click();
    await page.waitForSelector('[data-test="outline-details"]');
    await picture(page, "outline", page.locator('[data-test="outline"]'));
    await page.click('[data-test="left-nodes"]');
    await selectNothing(page);
    await page.waitForSelector('[data-test="testcase-settings"]');
    await picture(page, "testcase-settings", page.locator(panel));
    // Only the section of the recordings is open in the picture of it.
    await page.click('[data-test="testcase-browser"] > button');
    await page.click('[data-test="testcase-recordings"] > button');
    await picture(page, "testcase-recordings", page.locator(panel));
    await page.click('[data-test="testcase-recordings"] > button');
    await page.click('[data-test="testcase-browser"] > button');
  });

  test("a run that passes", async () => {
    await runWith(page, "mug", "run-form");
    await finished(page);
    expect(await page.textContent('[data-test="run-state"]')).toBe("Passed");
    await picture(page, "run-passed");
    await page.click('[data-test="bottom-measures"]');
    await picture(page, "run-measures", bottomPanel(page));
    await page.click('[data-test="bottom-run"]');
  });

  test("a run that fails, and its report", async () => {
    await runWith(page, "teapot");
    await finished(page);
    expect(await page.textContent('[data-test="run-state"]')).toBe("Failed");
    // A step of a node leads to the node: here the one that failed.
    await bottomPanel(page)
      .getByRole("button", { name: "Failed The cart has the product" })
      .click();
    await picture(page, "run-failed");
    const userData = await started.application.evaluate(({ app }) => app.getPath("userData"));
    const reports = join(userData, "reports");
    for (const window of await readdir(reports)) {
      for (const file of await readdir(join(reports, window))) {
        if (file.endsWith(".report.alyvix")) {
          shopReport = join(folder, "shop.report.alyvix");
          await copyFile(join(reports, window, file), shopReport);
        }
      }
    }
    await page.click('[data-test="run-replay"]');
    await page.waitForSelector('[data-test="report-view"]', { timeout: 30_000 });
    await page.waitForSelector('[data-test="player-bar"]');
    await picture(page, "report");
    const tab = (name: string): Locator =>
      page.locator('[data-test="report-panels"] [role="tab"]', { hasText: name });
    await page.click('[data-test="player-start"]');
    await page.locator('[data-test="player-block"]').nth(2).click();
    await tab("Step").click();
    await page.waitForSelector('[data-test="report-picture"]', { timeout: 30_000 });
    await picture(page, "report-step", page.locator('[data-test="report-panels"]'));
    await tab("Video").click();
    await page.waitForSelector('[data-test="report-video-player"]', { timeout: 30_000 });
    await picture(page, "report-video", page.locator('[data-test="report-panels"]'));
    await tab("Transactions").click();
    // The names and the bars fit the panel at its default height: nothing scrolls up and down.
    expect(
      await page
        .locator('[data-test="report-transactions"]')
        .evaluate((element) => element.scrollHeight - element.clientHeight),
    ).toBe(0);
    await picture(page, "report-transactions", page.locator('[data-test="report-panels"]'));
    await page.click('[data-test="report-close"]');
    await page.waitForSelector('[data-test="report-view"]', { state: "detached" });
  });

  test("a debug run that waits at a breakpoint", async () => {
    // Find a node brings the node Search to the middle of the canvas.
    await page.fill('[data-test="find-node"]', "Search");
    await page.press('[data-test="find-node"]', "Enter");
    await page.fill('[data-test="find-node"]', "");
    await page.click(`${canvasNode("search")} [data-test="node-breakpoint"]`);
    await page.click('[data-test="debug-start"]');
    await typeInto(page.getByLabel("product", { exact: true }), "mug");
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="debug-continue"]', { timeout: 60_000 });
    await picture(page, "debug-paused");
    await page.click('[data-test="bottom-variables"]');
    await picture(page, "debug-variables", bottomPanel(page));
    await page.click('[data-test="debug-continue"]');
    await page.click('[data-test="bottom-run"]');
    await finished(page);
    await page.click(`${canvasNode("search")} [data-test="node-breakpoint"]`);
  });

  test("a code node and its code", async () => {
    await answerDialogs(started.application, { discard: true });
    await page.click('[data-test="file-new"]');
    await page.waitForSelector(canvasNode("check"), { state: "detached" });
    await page
      .locator('aside [data-test="palette"] [data-type="code.python"]')
      .dragTo(canvasArea(page), { targetPosition: { x: 240, y: 270 } });
    await page.waitForSelector(canvasNode("n2"));
    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    await page.click(`${panel} [data-test="edit-code"]`);
    await page.waitForSelector('[data-test="code-view"]');
    await picture(page, "code-view");
  });

  test("the assistant, a file of Alyvix 3", async () => {
    await page.click('[data-test="graph-main"]');
    await page.click('[data-test="assistant-button"]');
    await page.waitForSelector('[data-test="assistant-none"]');
    await picture(page, "assistant", page.locator('[data-test="assistant-panel"]'));
    await page.click('[data-test="assistant-close"]');

    const old = join(folder, "login.alyvix");
    await writeFile(old, JSON.stringify({ name: "login", objects: [] }));
    await answerDialogs(started.application, { open: old, discard: true });
    await page.click('[data-test="file-open"]');
    await page.waitForSelector('[data-test="file-failure"]');
    await picture(page, "alyvix3", page.locator('[data-test="file-failure"]'));
  });

  test("a script imported", async () => {
    const script = join(repository, "alyvix-alpha", "tests", "conversions", "generated_sync.py");
    const copy = join(folder, "search.py");
    await copyFile(script, copy);
    await answerDialogs(started.application, { open: copy, discard: true });
    await page.click('[data-test="file-import"]');
    await page.waitForSelector('[data-test="script-choice"]');
    await picture(page, "import-choice", page.locator('[data-test="script-choice"]'));
    await page.getByRole("button", { name: "Convert into nodes" }).click();
    await page.waitForSelector('[data-test="conversion"]', { timeout: 60_000 });
    // The converted nodes have no places: the canvas shows them once it laid them out.
    await expect
      .poll(() => page.locator('.graph-canvas[aria-busy="false"] .vue-flow__node').count(), {
        timeout: 20_000,
      })
      .toBeGreaterThan(2);
    await picture(page, "import-conversion");
  });
});

describe("without a runtime", () => {
  test("the window says where to set the runtime", async () => {
    const started = await start({ settings: LIGHT });
    try {
      await started.page.waitForSelector('[data-test="file-needs-runtime"]', {
        timeout: 30_000,
      });
      await picture(started.page, "no-runtime");
      // The settings of a Studio without a runtime show no path of this computer.
      const page = started.page;
      await openSettings(page);
      const settings = page.locator('[data-test="settings"]');
      const heading = (name: string): Locator => settings.locator("h3", { hasText: name });
      await picture(page, "settings", settings.locator("h2"), heading("Debug"));
      await heading("Log").evaluate((element) => element.scrollIntoView({ block: "start" }));
      await picture(
        page,
        "settings-log",
        heading("Log"),
        page.locator('[data-test="open-log-folder"]'),
      );
      const shortcuts = page.locator('[data-test="shortcuts"]');
      await shortcuts.evaluate((element) => element.scrollIntoView({ block: "start" }));
      await picture(
        page,
        "settings-shortcuts",
        shortcuts.locator("h3"),
        page.locator('[data-test="shortcut-tidy_up"]'),
      );
    } finally {
      await started.stop();
    }
  });
});

describe("a server", () => {
  let started: Started;
  let page: Page;
  let server: GuideServer;

  beforeAll(async () => {
    const host = new URL(GUIDE_SERVER).hostname;
    server = await startGuideServer(selfSigned([host]), shopReport);
    started = await start({
      runtimePython: python,
      settings: LIGHT,
      // The address of the guide reaches the server of the guide on this computer.
      switches: [`--host-resolver-rules=MAP ${host}:443 127.0.0.1:${GUIDE_PORT}`],
    });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await vaultReady(page);
    await answerServerQuestions(started.application, { trust: true });
  });
  afterAll(async () => {
    await started.stop();
    server.close();
  });

  test("a profile, and the sign-in", async () => {
    await page.click('[data-test="server-add"]');
    await page.fill('[data-test="server-name"]', "Production");
    await page.fill('[data-test="server-url"]', GUIDE_SERVER);
    await page.fill('[data-test="server-tenant"]', "shop-team");
    const radio = await page.getAttribute('[data-test="server-method-token"]', "id");
    await page.click(`label[for="${radio ?? ""}"]`);
    await pictureOfServers(page, "server-profile");
    await page.click('[data-test="server-save"]');
    await page.click('[data-test="server-Production"] [data-test="server-sign-in"]');
    await pictureOfServers(page, "server-token");
    await page.fill('[data-test="server-token"]', GUIDE_TOKEN);
    await page.click('[data-test="server-send-token"]');
    await page.waitForSelector(
      '[data-test="server-Production"] [data-test="server-state"][data-signed-in="true"]',
      { timeout: 30_000 },
    );
    await pictureOfServers(page, "server-signed-in");
    await page.click('[data-test="settings-button"]');
    await page.waitForSelector('[data-test="settings"]', { state: "detached" });
  });

  test("open from the server", async () => {
    await page.click('[data-test="file-open-from-server"]');
    await page.waitForSelector('[data-test="server-testcase"]');
    await picture(page, "server-open", page.locator('[data-test="server-open"]'));
    await page.click('[data-test="server-open-cancel"]');
  });

  test("save to the server, with a schedule", async () => {
    await answerDialogs(started.application, { open: shopFile });
    await page.click('[data-test="file-open"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("shop");
    await page.click('[data-test="file-save-to-server"]');
    await page.waitForSelector('[data-test="server-save"]');
    await page.fill('[data-test="server-save-name"]', "shop");
    const toggle = await page.getAttribute('input[data-test="server-save-enabled"]', "id");
    await page.click(`label[for="${toggle ?? ""}"]`);
    await page.fill('[data-test="server-save-interval"]', "15");
    await picture(page, "server-save", page.locator('[data-test="server-save"]'));
    await page.click('[data-test="server-save-confirm"]');
    await page.waitForSelector('[data-test="server-save"]', {
      state: "detached",
      timeout: 30_000,
    });
    await picture(page, "server-saved", topBar(page));
  });

  test("the runs on the server, and run once", async () => {
    server.addRuns("shop");
    await page.click('[data-test="file-server-runs"]');
    await page.waitForSelector('[data-test="server-run"]');
    await picture(page, "server-runs", page.locator('[data-test="server-runs"]'));
    await page.click('[data-test="server-run-once"]');
    await page.waitForSelector('[data-test="server-run-open"]', { timeout: 30_000 });
    await picture(page, "server-run-once", page.locator('[data-test="server-runs"]'));
    await page.click('[data-test="server-run-open"]');
    await page.waitForSelector('[data-test="report-view"]', { timeout: 30_000 });
    await page.click('[data-test="report-close"]');
    await page.click('[data-test="server-runs-close"]');
  });

  test("a warning of the server at the save", async () => {
    await selectNothing(page);
    await page.waitForSelector('[data-test="testcase-settings"]');
    await page.selectOption('select[data-test="testcase-engine"]', "firefox");
    await page.click('[data-test="file-save-to-server"]');
    await page.waitForSelector('[data-test="server-save"]');
    // The server says what it cannot run at each save of a test case that it runs.
    await page.click('[data-test="server-save-confirm"]');
    await page.waitForSelector('[data-test="server-save-notice"]', { timeout: 30_000 });
    await picture(page, "server-warning", page.locator('[data-test="server-save"]'));
  });
});
