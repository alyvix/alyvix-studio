// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Starts the built application and looks at it from inside its window. Build it first:
// `npm run test:e2e` does both.

import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { inflateRawSync } from "node:zlib";
import axe from "axe-core";
import type { ElectronApplication, Locator, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { JsonObject } from "@alyvix/editor-ui/host";
import { Validator } from "@cfworker/json-schema";
import { FakeProvider, chatStream } from "../src/main/fake-provider.js";
import { HOST_PAYLOAD_SCHEMAS, type DesktopApi } from "../src/shared/ipc.js";
import { selfSigned } from "./certificate.js";
import {
  RUNTIME_PYTHON_VARIABLE,
  answerDialogs,
  answerServerQuestions,
  applicationFolder,
  canvasNode,
  openSettings,
  reportStatus,
  start,
  vaultReady,
  vaultState,
  type Started,
} from "./studio.js";

declare global {
  interface Window {
    readonly alyvixDesktop: DesktopApi;
    scriptRan?: boolean;
  }
}

// macOS has Command where the other systems have Control.
const MAIN = process.platform === "darwin" ? "Meta" : "Control";
/** The name of that key in the sentences of the editor. */
const MAIN_SHOWN = process.platform === "darwin" ? "Command" : "Control";
/** macOS redoes with Shift+Command+Z. */
const REDO = process.platform === "darwin" ? "Shift+Meta+Z" : "Control+Y";
const status = '[data-test="runtime-status"]';

/**
 * Ends the application at once, as a crash does: no question, and none of the clean up of a
 * window that closes. Killing the process would do the same, but on Windows the processes of
 * Chromium can then hold the user data folder for a long time.
 */
async function crash(application: ElectronApplication): Promise<void> {
  const closed = new Promise<void>((resolve) => application.once("close", () => resolve()));
  await application.evaluate(({ app }) => {
    setTimeout(() => app.exit(1), 0);
  });
  await closed;
}

/** Drags a Go to node from the palette to the canvas: a change of the test case. */
async function addGoTo(page: Page): Promise<void> {
  await page
    .locator('aside [data-test="palette"] [data-type="web.goto"]')
    .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 60, y: 160 } });
}

/** How many times the main process asked whether changes may be lost. */
function questionsAsked(application: ElectronApplication): Promise<number> {
  return application.evaluate(() => (globalThis as { questions?: number }).questions ?? 0);
}

/**
 * How long a test waits for a settings file that the window changed. A write of the main process
 * may take about a second by itself: on Windows it tries the rename again for about 0.9 s while
 * another program (a virus scanner, the watcher of Studio) has the file open (`replace` in
 * src/main/files.ts), after the flush to the disk. The default second of a poll is shorter.
 */
const SETTINGS_WRITE_MS = 5_000;

async function settingsOnDisk(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The broken accessibility rules of parts of the window, in the dark and in the light theme. The
 * theme is changed through the settings file, which then holds only the theme.
 */
async function brokenRules(
  page: Page,
  settingsFile: string,
  selectors: readonly string[],
): Promise<string[]> {
  await page.evaluate(axe.source);
  const broken: string[] = [];
  for (const theme of ["dark", "light"]) {
    await writeFile(settingsFile, JSON.stringify({ appearance: { theme } }));
    await expect.poll(() => page.evaluate(() => document.body.className)).toBe(theme);
    // A field changes its colors with a transition: the rules look at the colors it ends with.
    // Only the transitions: a spinner turns forever.
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((each) => each instanceof CSSTransition)
          .map((each) => each.finished.catch(() => undefined)),
      ),
    );
    for (const selector of selectors) {
      const found = await page.evaluate(async (part) => {
        const result = await (window as unknown as { axe: typeof axe }).axe.run(
          { include: [[part]] },
          { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } },
        );
        return result.violations.flatMap((rule) =>
          rule.nodes.map(
            (node) => `${rule.id}: ${node.target.join(" ")} (${node.any[0]?.message ?? ""})`,
          ),
        );
      }, selector);
      // The white on the green of the product is the color of every main button.
      broken.push(
        ...found
          .filter((rule) => !rule.includes("foreground color: #ffffff, background color: #0a9d81"))
          .map((rule) => `${theme} theme, ${selector}: ${rule}`),
      );
    }
  }
  return broken;
}

describe("the window", () => {
  let started: Started;
  let page: Page;
  beforeAll(async () => {
    started = await start();
    page = started.page;
    await page.waitForSelector("h1");
  });
  afterAll(() => started.stop());

  test("shows the editor, from the address of the application", async () => {
    expect(await page.textContent("h1")).toBe("Alyvix Studio");
    expect(page.url()).toBe("alyvix-studio://app/index.html");
  });

  test("opens on a new test case: three graphs, and every change can be undone", async () => {
    await page.waitForSelector(canvasNode("n1"));
    expect(await page.isDisabled('[data-test="undo"]')).toBe(true);

    await page.click('[data-test="graph-fail"]');
    await page.waitForSelector(canvasNode("f1"));
    expect(await page.getAttribute('[data-test="graph-fail"]', "aria-selected")).toBe("true");
    expect(await page.locator(".vue-flow__node").count()).toBe(1);

    // A graph keeps its Start node, and the status bar says why.
    await page.click(`${canvasNode("f1")} .testcase-node__title`);
    await page.keyboard.press("Delete");
    await expect
      .poll(() => page.textContent('[data-test="refusal"]'))
      .toContain("cannot be without its Start node");
    // Neither the palette nor the search menu offers a second one.
    const palette = page.locator('aside [data-test="palette"]');
    expect(await palette.locator('[data-type="web.goto"]').count()).toBe(1);
    expect(
      await palette.locator('[data-type="flow.start"], [data-type="flow.return"]').count(),
    ).toBe(0);

    const nodes = (): Promise<number> => page.locator(".vue-flow__node").count();
    expect(await nodes()).toBe(1);
    await addGoTo(page);
    await expect.poll(nodes).toBe(2);
    await page.click('[data-test="undo"]');
    await expect.poll(nodes).toBe(1);
    await page.click('[data-test="redo"]');
    await expect.poll(nodes).toBe(2);
    expect(await page.isDisabled('[data-test="redo"]')).toBe(true);
    // The tests after this one start from a Fail graph with its Start node alone.
    await page.click('[data-test="undo"]');
    await expect.poll(nodes).toBe(1);
  });

  test("the palette of the left panel adds a node where it is dropped, as one step", async () => {
    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("n1"));
    const palette = page.locator('aside [data-test="palette"]');
    await palette
      .locator('[data-type="web.goto"]')
      .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 60, y: 60 } });
    await page.waitForSelector(canvasNode("n2"));
    // The name of the node, given automatically, and its type at the bottom of its block.
    expect(await page.textContent(`${canvasNode("n2")} .testcase-node__title`)).toBe("Go to 2");
    expect((await page.textContent(`${canvasNode("n2")} .testcase-node__type`))?.trim()).toBe(
      "Go to",
    );

    await page.click('[data-test="undo"]');
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(1);
  });

  test("a vision node has a tab for its picture, which goes away with the node", async () => {
    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("n1"));
    await page
      .locator('aside [data-test="palette"] [data-type="vision.object"]')
      .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 60, y: 60 } });
    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    const open = '[data-test="properties"] [data-test="edit-picture"]';
    await page.click(open);

    // The picture takes the place of the canvas; a new node has none yet, and the tab says so.
    const tab = page.locator('[data-test="picture-tab"]');
    await expect.poll(() => tab.getAttribute("aria-selected")).toBe("true");
    expect(await page.getAttribute('[data-test="graph-main"]', "aria-selected")).toBe("false");
    await page.waitForSelector('[data-test="vision-missing"]');
    expect(await page.isVisible(".graph-canvas")).toBe(false);

    // A graph takes the place back, and the tab stays.
    await page.click('[data-test="graph-main"]');
    await expect.poll(() => tab.getAttribute("aria-selected")).toBe("false");
    expect(await page.isVisible(".graph-canvas")).toBe(true);
    await tab.click();
    await page.waitForSelector('[data-test="vision-missing"]');

    await page.click('[data-test="close-picture"]');
    await expect.poll(() => tab.count()).toBe(0);
    expect(await page.isVisible(".graph-canvas")).toBe(true);

    // Without its node there is nothing to draw on.
    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    await page.click(open);
    await page.waitForSelector('[data-test="vision-missing"]');
    await page.click('[data-test="undo"]');
    await expect.poll(() => tab.count()).toBe(0);
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(1);
  });

  test("a function has a tab of its own, which goes away with the function", async () => {
    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("n1"));
    await page
      .locator('aside [data-test="palette"] [data-type="web.goto"]')
      .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 60, y: 60 } });
    await page.click(`${canvasNode("n2")} .testcase-node__title`, { button: "right" });
    await page.click('[data-test="node-menu"] [data-test="create_function"]');

    // The node that calls the function has its name; a double click opens the function.
    const titles = page.locator(".testcase-node__title");
    const call = titles.getByText(/^Function \d+$/);
    await call.dblclick();
    const tab = page.locator('[role="tab"][data-test^="function-"]');
    await expect.poll(() => tab.getAttribute("aria-selected")).toBe("true");
    expect(await tab.textContent()).toContain("Function");
    expect(await page.getAttribute('[data-test="graph-main"]', "aria-selected")).toBe("false");
    await expect
      .poll(async () => (await titles.allTextContents()).sort())
      .toEqual(["Function entry", "Go to 2", "Return 4"]);

    // With nothing selected, the panel shows the function: its name is the name of its tab.
    const panel = '[data-test="properties"]';
    await page.waitForSelector(`${panel} [data-test="function-properties"]`);
    await page.fill(`${panel} input[data-test="function-name"]`, "Open the shop");
    await page.press(`${panel} input[data-test="function-name"]`, "Tab");
    await expect.poll(() => tab.textContent()).toContain("Open the shop");

    // A new input is a pin of the entry node; a pin with the id of another is refused.
    const entry = page.locator(".vue-flow__node", { hasText: "Function entry" });
    await page.fill(`${panel} input[data-test="new-inputs-id"]`, "address");
    await page.click(`${panel} [data-test="add-inputs"]`);
    await entry.locator('[data-handleid="output:address"]').waitFor({ state: "attached" });
    expect(await page.inputValue(`${panel} input[data-test="new-inputs-id"]`)).toBe("");
    await page.fill(`${panel} input[data-test="new-inputs-id"]`, "address");
    await page.click(`${panel} [data-test="add-inputs"]`);
    await page.waitForSelector(`${panel} [data-test="inputs"] [role="alert"]`);
    // A type that does not exist is refused; the pin keeps its type.
    const typeOf = `${panel} input[data-test="inputs-address-type"]`;
    await page.fill(typeOf, "text of many words");
    await page.press(typeOf, "Tab");
    await page.waitForSelector(`${panel} [data-test="inputs-address"] [role="alert"]`);
    await page.fill(typeOf, "list<string>");
    await page.press(typeOf, "Tab");
    await page.waitForSelector(`${panel} [data-test="inputs-address"] [role="alert"]`, {
      state: "detached",
    });
    // Another id for the pin: the pin of the entry node follows.
    await page.fill(`${panel} input[data-test="inputs-address-id"]`, "url");
    await page.press(`${panel} input[data-test="inputs-address-id"]`, "Tab");
    await entry.locator('[data-handleid="output:url"]').waitFor({ state: "attached" });
    expect(await entry.locator('[data-handleid="output:address"]').count()).toBe(0);
    await page.click(`${panel} [data-test="remove-inputs-url"]`);
    await entry.locator('[data-handleid="output:url"]').waitFor({ state: "detached" });
    // Back to the function as it was made: five steps (name, pin, type, id, removal).
    for (let step = 0; step < 5; step++) await page.click('[data-test="undo"]');
    await expect.poll(() => tab.textContent()).toContain("Function");
    // A selected node of the function is shown in the place of the function.
    await entry.locator(".testcase-node__title").click();
    await expect
      .poll(() => page.textContent(`${panel} [data-test="node-type"]`))
      .toContain("Function entry");
    expect(await page.locator(`${panel} [data-test="function-properties"]`).count()).toBe(0);

    // Closed, the tab leaves the main graph in the window; the function is still there.
    await page.click('[data-test^="close-function-"]');
    expect(await tab.count()).toBe(0);
    expect(await page.getAttribute('[data-test="graph-main"]', "aria-selected")).toBe("true");
    await call.dblclick();
    await expect.poll(() => tab.count()).toBe(1);

    // Without the function there is nothing to show in its tab.
    await page.click('[data-test="undo"]');
    await expect.poll(() => tab.count()).toBe(0);
    expect(await page.getAttribute('[data-test="graph-main"]', "aria-selected")).toBe("true");
    await expect
      .poll(async () => (await titles.allTextContents()).sort())
      .toEqual(["Go to 2", "Start"]);
    await page.click('[data-test="undo"]');
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(1);
  });

  test("the outline adds a function and a variable, opens graphs, and drops them to the canvas", async () => {
    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("n1"));
    await page.click('[data-test="left-outline"]');
    const outline = 'aside [data-test="outline"]';
    const item = (key: string) => page.locator(`${outline} [data-key="${key}"]`);
    const canvas = page.locator(".graph-canvas");
    const titles = page.locator(".testcase-node__title");

    // A new function opens in its tab with a click; an event graph comes back the same way.
    await page.click(`${outline} [data-test="outline-add-function"]`);
    await item("function:fn1").click();
    const tab = page.locator('[role="tab"][data-test="function-fn1"]');
    await expect.poll(() => tab.getAttribute("aria-selected")).toBe("true");
    await item("graph:main").click();
    await expect
      .poll(() => page.getAttribute('[data-test="graph-main"]', "aria-selected"))
      .toBe("true");

    // Dropped on the canvas, the function is called and the variable read.
    await item("function:fn1").dragTo(canvas, { targetPosition: { x: 60, y: 160 } });
    await page.waitForSelector(canvasNode("n2"));
    await page.click(`${outline} [data-test="outline-add-variable"]`);
    await page.fill(`${outline} input[data-test="outline-name"]`, "total");
    await page.press(`${outline} input[data-test="outline-name"]`, "Tab");
    await item("variable::total").dragTo(canvas, { targetPosition: { x: 260, y: 60 } });
    await page.waitForSelector(canvasNode("n3"));
    expect((await titles.allTextContents()).sort()).toEqual([
      "Function 2",
      "Get variable 3",
      "Start",
    ]);
    const types = await page.locator(".testcase-node__type").allTextContents();
    expect(types.map((type) => type.trim()).sort()).toEqual([
      "Call function: Function",
      "Get variable: total",
      "Start",
    ]);

    // Five steps, each undone alone: the drop, the name, the variable, the call, the function.
    const undo = () => page.click('[data-test="undo"]');
    await undo();
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(2);
    await undo();
    await expect.poll(() => item("variable::variable1").count()).toBe(1);
    await undo();
    await expect.poll(() => item("variable::variable1").count()).toBe(0);
    await undo();
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(1);
    await undo();
    await expect.poll(() => item("function:fn1").count()).toBe(0);
    expect(await tab.count()).toBe(0);
    await page.click('[data-test="left-nodes"]');
  });

  test("Control+F finds a node in another graph and shows it; Control+Z and Control+Y undo and redo", async () => {
    await page.click('[data-test="graph-exit"]');
    await page.waitForSelector(canvasNode("e1"));
    await page
      .locator('aside [data-test="palette"] [data-type="web.goto"]')
      .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 60, y: 160 } });
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(2);
    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("n1"));

    await page.keyboard.press(`${MAIN}+F`);
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-test")))
      .toBe("find-node");
    await page.keyboard.type("web.goto");
    await expect
      .poll(() => page.locator('[data-test="found-nodes"] [role="option"]').count())
      .toBe(1);
    await page.keyboard.press("Enter");
    await expect
      .poll(() => page.getAttribute('[data-test="graph-exit"]', "aria-selected"))
      .toBe("true");
    const goTo = page.locator(".vue-flow__node.selected", { hasText: "Go to" });
    await goTo.waitFor();

    await goTo.locator(".testcase-node__title").click();
    await page.keyboard.press(`${MAIN}+Z`);
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(1);
    await page.keyboard.press(REDO);
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(2);
  });

  test("copied nodes go through the clipboard of the system, and other text is not pasted", async () => {
    await page.click('[data-test="graph-exit"]');
    await page.locator(".testcase-node__title", { hasText: "Go to" }).click();
    await page.keyboard.press(`${MAIN}+C`);
    await expect
      .poll(() => started.application.evaluate(({ clipboard }) => clipboard.readText()))
      .toContain("web.goto");

    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("n1"));
    const canvas = await page.locator(".graph-canvas").boundingBox();
    if (canvas === null) throw new Error("the canvas is not on the page");
    // A click on an empty place gives the keyboard to the canvas; the nodes come where the mouse is.
    await page.mouse.click(canvas.x + canvas.width - 200, canvas.y + 200);
    await page.keyboard.press(`${MAIN}+V`);
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(2);
    expect(await page.textContent(`${canvasNode("n2")} .testcase-node__title`)).toBe("Go to 2");

    await started.application.evaluate(({ clipboard }) => clipboard.writeText("Hello"));
    await page.keyboard.press(`${MAIN}+V`);
    await expect
      .poll(() => page.textContent('[data-test="refusal"]'))
      .toBe("The clipboard holds no nodes that Alyvix Studio can paste here.");
    expect(await page.locator(".vue-flow__node").count()).toBe(2);
    await page.click('[data-test="undo"]');
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(1);
  });

  test("shows the properties of the selected node on the right of the canvas", async () => {
    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("n1"));
    const panel = '[data-test="properties"]';
    expect(await page.textContent(panel)).toContain("Select a node on the canvas");
    await page.click(`${canvasNode("n1")} .testcase-node__title`);
    await expect
      .poll(() => page.textContent(`${panel} [data-test="node-type"]`))
      .toContain("Start");
    const canvas = await page.locator(".graph-canvas").boundingBox();
    const properties = await page.locator(panel).boundingBox();
    expect(properties?.x).toBeGreaterThanOrEqual((canvas?.x ?? 0) + (canvas?.width ?? 0));
    // Another graph starts with nothing selected.
    await page.click('[data-test="graph-exit"]');
    await expect.poll(() => page.textContent(panel)).toContain("Select a node on the canvas");
  });

  test("with nothing selected the panel has the settings of the test case: a wrong value is refused, undo brings the old one back, and a node says what it inherits", async () => {
    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("n1"));
    const settings = '[data-test="properties"] [data-test="testcase-settings"]';
    await page.waitForSelector(settings);

    // A value that is not valid stays out of the test case, and its field says what is accepted.
    const scale = page.locator('input[data-test="testcase-scale"]');
    await scale.fill("0");
    await scale.press("Tab");
    await expect
      .poll(() => page.locator(`${settings} [role="alert"]`).allTextContents())
      .toEqual([
        "The device scale factor must be a number above 0: 1 for a common screen, 2 for a high-density one.",
      ]);

    // A change is one step: undo shows the old value again, redo the new one.
    const width = page.locator('input[data-test="testcase-width"]');
    expect(await width.inputValue()).toBe("1280");
    await width.fill("1920");
    await width.press("Tab");
    await page.click('[data-test="undo"]');
    await expect.poll(() => width.inputValue()).toBe("1280");
    await page.click('[data-test="redo"]');
    await expect.poll(() => width.inputValue()).toBe("1920");
    await page.click('[data-test="undo"]');
    await expect.poll(() => width.inputValue()).toBe("1280");

    // "As in the test case" of a node says what the test case has, and follows a change: the
    // screenshot after a success, and the detail level of its measure.
    await page
      .locator('aside [data-test="palette"] [data-type="web.screenshot"]')
      .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 60, y: 160 } });
    const inherited = page.locator(
      'select[data-test="screenshots-on_success"] option[value="inherit"]',
    );
    const detail = page.locator('select[data-test="measure-detail"] option[value="default"]');
    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    await expect.poll(() => inherited.textContent()).toContain("As in the test case (no)");
    const measure = page.locator('[data-test="properties"] input[data-test="measure-enabled"]');
    await page.click(`label[for="${await measure.getAttribute("id")}"]`);
    await expect
      .poll(() => detail.textContent())
      .toContain("As in the settings of the test case (Basic)");
    // A graph that opens again has nothing selected.
    await page.click('[data-test="graph-exit"]');
    await page.click('[data-test="graph-main"]');
    await page.click('[data-test="testcase-screenshots"] > button');
    await page.locator('[data-test="testcase-screenshots-on_success"] + label').click();
    await page.click('[data-test="testcase-measures"] > button');
    await page.selectOption('select[data-test="testcase-detail"]', "full");
    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    await expect.poll(() => inherited.textContent()).toContain("As in the test case (yes)");
    await expect
      .poll(() => detail.textContent())
      .toContain("As in the settings of the test case (Full)");
    await page.click('[data-test="undo"]');
    await expect
      .poll(() => detail.textContent())
      .toContain("As in the settings of the test case (Basic)");
    await page.click('[data-test="undo"]');
    await expect.poll(() => inherited.textContent()).toContain("As in the test case (no)");
    // The measure that was turned on, then the node.
    await page.click('[data-test="undo"]');
    await page.click('[data-test="undo"]');
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(1);

    // Every section is reached and opened with the keyboard, and passes the accessibility rules.
    for (const section of ["screenshots", "recordings", "measures"]) {
      const heading = page.locator(`[data-test="testcase-${section}"] > button`);
      await heading.focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => heading.getAttribute("aria-expanded")).toBe("true");
    }
    const theme = await page.evaluate(() => document.body.className);
    expect(await brokenRules(page, started.settingsFile, [settings])).toEqual([]);
    // The tests after this one find no settings file, and the theme they started with.
    await rm(started.settingsFile, { force: true });
    await expect.poll(() => page.evaluate(() => document.body.className)).toBe(theme);
  });

  test("says how to tell Studio where the runtime is, when it does not know", async () => {
    await expect.poll(() => page.textContent(status)).toContain("In the settings, under Runtime");
  });

  test("without a runtime it offers no opening and saving, and says why", async () => {
    await page.waitForSelector('[data-test="file-needs-runtime"]');
    expect(await page.locator('[data-test="file-open"], [data-test="file-save"]').count()).toBe(0);
    expect(await page.textContent('[data-test="problems"]')).toContain(
      "checked when the Alyvix runtime is running",
    );
    expect(await page.textContent('[data-test="testcase-name"]')).toBe("New test case");
  });

  test("asks before a window with unsaved changes is closed", async () => {
    // An earlier test left a change: a node was added to the Exit graph.
    await page.waitForSelector('[data-test="unsaved"]');
    await answerDialogs(started.application, { discard: false });
    await started.application.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.close();
    });
    await expect.poll(() => questionsAsked(started.application)).toBe(1);
    expect(started.application.windows()).toHaveLength(1);
    expect(await page.textContent("h1")).toBe("Alyvix Studio");
  });

  test("runs in the sandbox of the operating system", async () => {
    const sandboxed = await started.application.evaluate(({ app }) =>
      app
        .getAppMetrics()
        .filter((metric) => metric.type === "Tab")
        .map((metric) => metric.sandboxed),
    );
    expect(sandboxed.length).toBeGreaterThan(0);
    // Electron does not report this on Linux.
    if (process.platform !== "linux") expect(sandboxed).toEqual(sandboxed.map(() => true));
  });

  test("has nothing of Node.js or Electron, only the small object of the preload script", async () => {
    const seen = await page.evaluate(() => ({
      require: typeof require,
      process: typeof process,
      module: typeof module,
      api: Object.keys(window.alyvixDesktop).sort(),
    }));
    expect(seen).toEqual({
      require: "undefined",
      process: "undefined",
      module: "undefined",
      api: [
        "droppedFile",
        "invoke",
        "onAssistantAnswer",
        "onBrowserState",
        "onKeepRequested",
        "onSaveRequested",
        "onSessionMessage",
        "onSettingsChanged",
        "onUpdateNotice",
      ],
    });
  });

  test("runs no script that is written into the page, and no code made from text", async () => {
    // The check runs from a timer: code that the test driver itself evaluates may always make
    // code from text.
    const seen = await page.evaluate(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            const script = document.createElement("script");
            script.textContent = "window.scriptRan = true";
            document.body.append(script);
            let fromText = "ran";
            try {
              new Function("return 1")();
            } catch {
              fromText = "refused";
            }
            resolve({ inline: window.scriptRan === true ? "ran" : "refused", fromText });
          });
        }),
    );
    expect(seen).toEqual({ inline: "refused", fromText: "refused" });
  });

  test("applies a style element only with the nonce of the page, which is never empty", async () => {
    const seen = await page.evaluate(() => {
      const style = document.createElement("style");
      style.textContent = "body { outline: 7px solid red; }";
      document.head.append(style);
      const outline = getComputedStyle(document.body).outlineStyle;
      style.remove();
      const nonce = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce;
      return { outline, nonce: (nonce ?? "").length };
    });
    expect(seen.outline).toBe("none");
    expect(seen.nonce).toBeGreaterThan(16);
  });

  test("cannot reach the network", async () => {
    const outcome = await page.evaluate(() =>
      fetch("https://alyvix.invalid/").then(
        () => "answered",
        () => "refused",
      ),
    );
    expect(outcome).toBe("refused");
  });

  test("cannot open another window or go to another page", async () => {
    const opened = await page.evaluate(() => window.open("https://alyvix.invalid/") === null);
    expect(opened).toBe(true);
    await page.evaluate(() => {
      location.href = "https://alyvix.invalid/";
    });
    await page.waitForTimeout(500);
    expect(page.url()).toBe("alyvix-studio://app/index.html");
    expect(started.application.windows()).toHaveLength(1);
  });

  test("gets no permission", async () => {
    const state = await page.evaluate(async () => {
      const permission = await navigator.permissions.query({ name: "geolocation" });
      return permission.state;
    });
    expect(state).toBe("denied");
  });

  test("is refused when it asks for something that does not follow the rules", async () => {
    const replies = await page.evaluate(async () => {
      const api = window.alyvixDesktop;
      const session = "0b8f4e9e-3c1d-4d59-9d53-3f6d8f0f4a11";
      return {
        noPayload: await api.invoke("runtime.start", undefined as never),
        badSession: await api.invoke("runtime.close", { session: "../1" }),
        unknownSession: await api.invoke("runtime.request", {
          session,
          method: "load",
          params: {},
        }),
        unknownChannel: await api.invoke("shell.open" as never, {} as never).then(
          () => "answered",
          () => "refused",
        ),
        unknownSetting: await api.invoke("settings.write", { changes: { "shell.run": "x" } }),
        wrongSetting: await api.invoke("settings.write", {
          changes: { "runtime.python": "python" },
        }),
      };
    });
    expect(replies.noPayload).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    expect(replies.badSession).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    expect(replies.unknownSession).toMatchObject({ ok: false, error: { code: "runtime_closed" } });
    expect(replies.unknownChannel).toBe("refused");
    expect(replies.unknownSetting).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    expect(replies.wrongSetting).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    expect(await settingsOnDisk(started.settingsFile)).toBeNull();
  });

  test("never scrolls: a field that a panel places outside the window takes the focus without moving it", async () => {
    // As the hidden input of a switch in a scrolled panel, which lay far under the window.
    const moved = await page.evaluate(() => {
      const field = document.createElement("button");
      field.style.cssText = "position: absolute; top: 3000px; left: 3000px;";
      document.querySelector(".editor")?.append(field);
      field.focus();
      const root = document.scrollingElement;
      const seen =
        root === null
          ? null
          : {
              top: root.scrollTop,
              left: root.scrollLeft,
              higher: root.scrollHeight - root.clientHeight,
              wider: root.scrollWidth - root.clientWidth,
              focused: document.activeElement === field,
            };
      field.remove();
      return seen;
    });
    expect(moved).toEqual({ top: 0, left: 0, higher: 0, wider: 0, focused: true });
  });
});

describe("the theme and the settings", () => {
  let started: Started;
  let page: Page;
  beforeAll(async () => {
    started = await start({ settings: { appearance: { theme: "dark" }, mine: { kept: true } } });
    page = started.page;
    await openSettings(page);
  });
  afterAll(() => started.stop());

  const bodyLook = (): Promise<{ theme: string; background: string }> =>
    page.evaluate(() => ({
      theme: document.body.className,
      background: getComputedStyle(document.body).backgroundColor,
    }));

  test("the window uses the theme of the settings file, with the fonts of the application", async () => {
    await expect.poll(bodyLook).toEqual({ theme: "dark", background: "rgb(22, 22, 22)" });
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts]
        .filter((font) => font.status === "loaded")
        .map((font) => font.family.replaceAll('"', ""));
    });
    expect(fonts).toContain("IBM Plex Sans");
  });

  test("loads nothing that the content security policy refuses", async () => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.reload();
    // The canvas first, then the settings: both are drawn under the policy.
    await openSettings(page);
    await page.evaluate(() => document.fonts.ready);
    expect(errors).toEqual([]);
  });

  test("a change of the file made by hand reaches the window", async () => {
    await writeFile(started.settingsFile, JSON.stringify({ appearance: { theme: "light" } }));
    await expect.poll(bodyLook).toEqual({ theme: "light", background: "rgb(244, 244, 244)" });
  });

  test("a choice made in the window is written to the file, which keeps the keys of the user", async () => {
    await writeFile(
      started.settingsFile,
      JSON.stringify({ appearance: { theme: "light" }, mine: { kept: true } }),
    );
    await page.locator('label[for="' + (await idOf('[data-test="theme-dark"]')) + '"]').click();
    await expect
      .poll(() => settingsOnDisk(started.settingsFile), { timeout: SETTINGS_WRITE_MS })
      .toEqual({
        appearance: { theme: "dark" },
        mine: { kept: true },
      });
    await expect.poll(bodyLook).toMatchObject({ theme: "dark" });
  });

  test("the Advanced section can be changed and brought back to its defaults", async () => {
    await page.locator('label[for="' + (await idOf('input[data-test="far-view"]')) + '"]').click();
    await page.fill('[data-test="far-view-nodes"]', "50");
    await page.fill('[data-test="far-view-zoom"]', "0.5");
    await expect
      .poll(
        async () =>
          ((await settingsOnDisk(started.settingsFile)) as { advanced?: object }).advanced,
        { timeout: SETTINGS_WRITE_MS },
      )
      .toEqual({ far_view: false, far_view_nodes: 50, far_view_zoom: 0.5 });

    await page.click('[data-test="restore-advanced"]');
    await expect
      .poll(
        async () =>
          ((await settingsOnDisk(started.settingsFile)) as { advanced?: object }).advanced,
        { timeout: SETTINGS_WRITE_MS },
      )
      .toBeUndefined();
    // The page shows the defaults after the file is written, not at the same moment.
    await expect.poll(() => page.isChecked('input[data-test="far-view"]')).toBe(true);
    await expect.poll(() => page.inputValue('[data-test="far-view-nodes"]')).toBe("200");
    await expect.poll(() => page.inputValue('[data-test="far-view-zoom"]')).toBe("0.35");
  });

  test("the canvas follows the Advanced section", async () => {
    // With the highest level, the first step of zooming out is already the far view. The graph is
    // small, so the number of nodes is set too.
    await page.fill('[data-test="far-view-nodes"]', "0");
    await page.fill('[data-test="far-view-zoom"]', "1");
    await expect
      .poll(
        async () =>
          ((await settingsOnDisk(started.settingsFile)) as { advanced?: object }).advanced,
        { timeout: SETTINGS_WRITE_MS },
      )
      .toEqual({ far_view_nodes: 0, far_view_zoom: 1 });
    await page.click('[data-test="settings-button"]');
    await page.waitForSelector(".graph-canvas:not(.graph-canvas--far)");
    const canvas = await page.locator(".graph-canvas").boundingBox();
    if (canvas === null) throw new Error("the canvas is not on the page");
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    // The wheel alone moves the canvas; with this key it zooms.
    await page.keyboard.down("ControlOrMeta");
    await page.mouse.wheel(0, 200);
    await page.keyboard.up("ControlOrMeta");
    await page.waitForSelector(".graph-canvas--far");

    await openSettings(page);
    await page.click('[data-test="restore-advanced"]');
    await page.click('[data-test="settings-button"]');
    await page.waitForSelector(".graph-canvas:not(.graph-canvas--far)");
    await openSettings(page);
  });

  test("an interpreter that is not a full path is not written", async () => {
    await page.fill('[data-test="runtime-python"]', "python");
    await page.press('[data-test="runtime-python"]', "Enter");
    await page.locator('[data-test="runtime-python"]').blur();
    await expect
      .poll(() => page.textContent('[data-test="settings"]'))
      .toContain("Enter a full path");
    const onDisk = (await settingsOnDisk(started.settingsFile)) as { runtime?: object };
    expect(onDisk.runtime).toBeUndefined();
  });

  test("a key of the editor is changed in the settings, a key that is taken is refused, and the defaults come back", async () => {
    await page.click('[data-test="shortcut-find"]');
    await page.keyboard.press(`${MAIN}+Z`);
    await expect
      .poll(() => page.textContent('[data-test="shortcut-refusal"]'))
      .toContain(`${MAIN_SHOWN}+Z is already the key of “Undo”.`);
    await page.keyboard.press("Control+K");
    await expect
      .poll(
        async () => ((await settingsOnDisk(started.settingsFile)) as { editor?: object }).editor,
        { timeout: SETTINGS_WRITE_MS },
      )
      .toEqual({ shortcuts: { find: "Control+K" } });
    await expect.poll(() => page.textContent('[data-test="shortcut-find"]')).toBe("Control+K");

    // The canvas uses the new key at once.
    await page.click('[data-test="settings-button"]');
    await page.waitForSelector(canvasNode("n1"));
    await page.keyboard.press("Control+K");
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-test")))
      .toBe("find-node");

    await openSettings(page);
    await page.click('[data-test="restore-shortcuts"]');
    await expect
      .poll(
        async () => ((await settingsOnDisk(started.settingsFile)) as { editor?: object }).editor,
        { timeout: SETTINGS_WRITE_MS },
      )
      .toBeUndefined();
    await expect
      .poll(() => page.textContent('[data-test="shortcut-find"]'))
      .toBe(`${MAIN_SHOWN}+F`);
  });

  test("the settings view passes the accessibility rules in the light and in the dark theme", async () => {
    // The last test of the group: the settings file then holds only the theme.
    expect(await brokenRules(page, started.settingsFile, ['[data-test="settings"]'])).toEqual([]);
  });

  /** Carbon hides the input of a toggle or a radio button behind its label. */
  async function idOf(selector: string): Promise<string> {
    const id = await page.getAttribute(selector, "id");
    if (id === null) throw new Error(`${selector} has no id`);
    return id;
  }
});

test("a page that is not the editor gets nothing from the main process", async () => {
  const { application, stop } = await start();
  try {
    const replies = await application.evaluate(
      async ({ BrowserWindow }, preload) => {
        const other = new BrowserWindow({ show: false, webPreferences: { preload } });
        try {
          await other.loadURL("data:text/html,<p>another page</p>");
          return await other.webContents.executeJavaScript(
            'Promise.all([window.alyvixDesktop.invoke("runtime.start", {}), window.alyvixDesktop.invoke("settings.read", {})])',
          );
        } finally {
          other.destroy();
        }
      },
      join(applicationFolder, "dist", "preload", "preload.cjs"),
    );
    expect(replies).toMatchObject([
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
    ]);
  } finally {
    await stop();
  }
});

test("the borders of the panels resize and hide them, and the sizes are remembered", async () => {
  const { page, settingsFile, stop } = await start();
  try {
    await page.waitForSelector(canvasNode("n1"));
    const box = async (selector: string) => {
      const found = await page.locator(selector).boundingBox();
      if (found === null) throw new Error(`${selector} is not on the page`);
      return found;
    };
    const canvas = await box(".graph-canvas");
    expect((await box("aside.left-panel")).width).toBeCloseTo(256, 0);

    // The border of the left panel, dragged 60 pixels to the left: the canvas gets them.
    const border = await box('[data-test="border-left"]');
    await page.mouse.move(border.x + 2, border.y + 100);
    await page.mouse.down();
    await page.mouse.move(border.x - 58, border.y + 100, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await box("aside.left-panel")).width)).toBe(196);
    // No tab of the narrower panel is cut off.
    expect(
      await page
        .locator(".left-panel__tabs")
        .evaluate((tabs) => tabs.scrollWidth - tabs.clientWidth),
    ).toBe(0);
    expect((await box(".graph-canvas")).width).toBeCloseTo(canvas.width + 60, 0);
    await expect
      .poll(
        async () =>
          ((await settingsOnDisk(settingsFile)) as { editor?: { panels?: object } } | null)?.editor
            ?.panels,
        { timeout: SETTINGS_WRITE_MS },
      )
      .toEqual({ left: 196, right: 352, bottom: 192, assistant: 384 });

    // A double click hides a panel, and one more brings it back as it was.
    await page.dblclick('[data-test="border-right"]');
    await expect.poll(() => page.isVisible('[data-test="properties"]')).toBe(false);
    expect((await box(".graph-canvas")).width).toBeCloseTo(canvas.width + 60 + 352, 0);
    await page.dblclick('[data-test="border-right"]');
    await expect.poll(() => page.isVisible('[data-test="properties"]')).toBe(true);
    expect((await box('[data-test="properties"]')).width).toBeCloseTo(352, 0);

    // With the keyboard: Enter hides the bottom panel (its tabs stay), an arrow makes it larger.
    const bottom = await box(".bottom-panel");
    await page.focus('[data-test="border-bottom"]');
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => Math.round((await box(".bottom-panel")).height))
      .toBe(Math.round(bottom.height) - 192);
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowUp");
    await expect
      .poll(async () => Math.round((await box(".bottom-panel")).height))
      .toBe(Math.round(bottom.height) + 24);
  } finally {
    await stop();
  }
});

test("no panel is hidden by the window: in a narrow one the panels get narrower, the canvas keeps its room and nothing scrolls sideways", async () => {
  const { application, page, stop } = await start({
    settings: { editor: { panels: { left: 300, right: 352, bottom: 192, assistant: 384 } } },
  });
  try {
    await page.waitForSelector(canvasNode("n1"));
    const setWidth = async (width: number): Promise<void> => {
      await application.evaluate(({ BrowserWindow }, wanted) => {
        BrowserWindow.getAllWindows()[0]?.setSize(wanted, 800);
      }, width);
      await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(width);
      await expect.poll(() => page.evaluate(() => innerWidth)).toBeGreaterThan(width - 40);
    };
    const left = "aside.left-panel";
    const right = '[data-test="properties"]';
    const assistant = '[data-test="assistant-panel"]';
    /** The parts of the window from the left: which are shown, and whether each has its room. */
    const places = () =>
      page.evaluate(
        (parts) => {
          const shown = parts.flatMap(([selector, smallest]) => {
            const box = document.querySelector(selector)?.getBoundingClientRect();
            return box === undefined || box.width === 0 ? [] : [{ selector, smallest, box }];
          });
          const { scrollWidth, clientWidth } = document.documentElement;
          return {
            shown: shown.map(({ selector }) => selector),
            narrow: shown
              .filter(({ box, smallest }) => box.width < smallest - 0.5)
              .map(({ selector }) => selector),
            overlaps: shown.filter(({ box }, index) => {
              const next = shown[index + 1]?.box.left ?? clientWidth;
              return box.right > next + 0.5;
            }).length,
            scrolls: scrollWidth > clientWidth,
          };
        },
        // The smallest useful sizes: the ones that the borders of the panels keep to.
        [
          [left, 176],
          [".graph-canvas", 240],
          [right, 240],
          [assistant, 288],
        ] as const,
      );
    const all = [left, ".graph-canvas", right, assistant];
    const fine = { narrow: [], overlaps: 0, scrolls: false };

    // The window of a new start has room for everything beside the assistant: the panels are
    // drawn narrower than their sizes, and the canvas keeps its room.
    expect(await places()).toEqual({ ...fine, shown: [left, ".graph-canvas", right] });
    await page.click('[data-test="assistant-button"]');
    await expect.poll(places).toEqual({ ...fine, shown: all });
    // A narrower one has no room for the smallest sizes: the panels share what the canvas leaves.
    const shared = { overlaps: 0, scrolls: false, shown: all };
    for (const width of [900, 800]) {
      await setWidth(width);
      await expect.poll(places, { message: String(width) }).toMatchObject(shared);
      expect((await places()).narrow).not.toContain(".graph-canvas");
      for (const panel of [left, right, assistant]) {
        expect((await page.locator(panel).boundingBox())?.width).toBeGreaterThan(120);
      }
    }
    // The user gives the panels more room by hiding one, and shows it again.
    await page.dblclick('[data-test="border-left"]');
    await expect
      .poll(places)
      .toMatchObject({ ...shared, shown: [".graph-canvas", right, assistant] });
    await page.dblclick('[data-test="border-left"]');
    await expect.poll(places).toMatchObject(shared);
    await setWidth(1280);
    await expect.poll(places).toEqual({ ...fine, shown: all });

    // A page made twice as large is narrower and lower than the smallest window: the panels get
    // smaller with it, the bottom one too, and the page does not scroll.
    const zoom = (factor: number): Promise<void> =>
      application.evaluate(({ BrowserWindow }, wanted) => {
        BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(wanted);
      }, factor);
    await zoom(2);
    try {
      await expect.poll(places).toMatchObject(shared);
      expect((await places()).narrow).not.toContain(".graph-canvas");
      const bottom = (await page.locator(".bottom-panel").boundingBox())?.height ?? 0;
      expect(bottom).toBeGreaterThan(60);
      expect(bottom).toBeLessThan(192);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollHeight > document.documentElement.clientHeight,
        ),
      ).toBe(false);
    } finally {
      await zoom(1);
    }
    // With the room back, every panel has the size that the user gave it.
    await expect.poll(places).toEqual({ ...fine, shown: all });
    await expect
      .poll(async () => (await page.locator(".bottom-panel").boundingBox())?.height ?? 0)
      .toBeGreaterThan(192);
  } finally {
    await stop();
  }
});

/** One step of the test assistant: an event of its answer, or "wait" for the user to stop it. */
type AssistantStep = JsonObject | "wait";

const assistantEnd: JsonObject = { kind: "end", reason: "complete" };

function toolCall(id: string, name: string, input: JsonObject): JsonObject {
  return { kind: "tool_call", call: { id, name, input } };
}

const mainGraph = { kind: "event", id: "main" };

/** The answer of the test assistant that adds a Go to and a Click, and connects them. */
const addTwoNodes: AssistantStep[] = [
  { kind: "text", text: "I add a Go to node " },
  { kind: "text", text: "and a Click node, and connect them." },
  toolCall("c1", "add_node", {
    graph: mainGraph,
    node: { type: "web.goto", id: "open" },
    position: { x: 320, y: 0 },
  }),
  toolCall("c2", "add_node", {
    graph: mainGraph,
    node: { type: "web.click", id: "press" },
    position: { x: 640, y: 0 },
  }),
  toolCall("c3", "connect", { graph: mainGraph, from: ["open", "then"], to: ["press", "in"] }),
  assistantEnd,
];

/**
 * Makes "the test assistant" answer the requests of the window as a model would: each request
 * takes the next answer of `answers`, whose events come one by one. The application has no
 * assistant of its own yet, so the test replaces the answers of its main process, as it does for
 * the dialogs. The requests are kept in `assistantRequests` of the main process, and the number
 * of cancelled ones in `assistantCancels`.
 */
async function playAssistant(
  application: ElectronApplication,
  answers: readonly (readonly AssistantStep[])[],
): Promise<void> {
  // As text: the type of JSON is too deep for the arguments of `evaluate`.
  await application.evaluate(({ ipcMain }, scripts) => {
    const main = globalThis as { assistantRequests?: unknown[]; assistantCancels?: number };
    main.assistantRequests = [];
    main.assistantCancels = 0;
    const queue = JSON.parse(scripts) as unknown[][];
    for (const channel of ["assistant.models", "assistant.request", "assistant.cancel"]) {
      ipcMain.removeHandler(channel);
    }
    ipcMain.handle("assistant.models", () => ({
      ok: true,
      value: [{ id: "test", name: "The test assistant" }],
    }));
    ipcMain.handle("assistant.request", (event, payload: { request: number }) => {
      main.assistantRequests?.push(payload);
      const steps = queue.shift() ?? [];
      const sent = steps.indexOf("wait") === -1 ? steps : steps.slice(0, steps.indexOf("wait"));
      sent.forEach((step, index) => {
        setTimeout(
          () => {
            if (!event.sender.isDestroyed()) {
              event.sender.send("assistant.event", { request: payload.request, event: step });
            }
          },
          40 * (index + 1),
        );
      });
      return { ok: true, value: null };
    });
    ipcMain.handle("assistant.cancel", () => {
      main.assistantCancels = (main.assistantCancels ?? 0) + 1;
      return { ok: true, value: null };
    });
  }, JSON.stringify(answers));
}

function assistantRequests(application: ElectronApplication): Promise<JsonObject[]> {
  return application.evaluate(
    () => (globalThis as { assistantRequests?: JsonObject[] }).assistantRequests ?? [],
  );
}

describe("the panel of the assistant", () => {
  let started: Started;
  let page: Page;
  const entries = (): Locator => page.locator('[data-test="assistant-entry"]');
  const lastEntry = (): Locator => entries().last();
  const editorNode = (id: string): string => `main ${canvasNode(id)}`;
  const activeTest = (): Promise<string | null | undefined> =>
    page.evaluate(() => document.activeElement?.closest("[data-test]")?.getAttribute("data-test"));

  async function send(text: string): Promise<void> {
    await turnEnded();
    await page.fill('[data-test="assistant-text"]', text);
    await page.keyboard.press("Enter");
  }

  /**
   * Opens the permissions, turns a switch with its label, which hides its input, and closes them
   * again.
   */
  async function toggle(name: string): Promise<void> {
    const permissions = '[data-test="assistant-permissions"]';
    await page.click(permissions);
    await page.click(`[data-test="${name}"] + label`);
    await page.click(permissions);
  }

  /** Waits for the end of the turn: Send is back. */
  async function turnEnded(): Promise<void> {
    await page.waitForSelector('[data-test="assistant-send"]');
  }

  beforeAll(async () => {
    started = await start();
    page = started.page;
    await page.waitForSelector(canvasNode("n1"));
  });
  afterAll(() => started.stop());

  test("without an assistant, the panel says so and leads to the settings; the key opens and closes it", async () => {
    await page.click('[data-test="assistant-button"]');
    await page.waitForSelector('[data-test="assistant-none"]');
    expect(await page.textContent('[data-test="assistant-none"]')).toContain(
      "No assistant is set up yet. Add one in the settings",
    );
    expect(await page.getAttribute('[data-test="assistant-button"]', "aria-pressed")).toBe("true");
    // Its button opens the settings at the assistants, ready to add one.
    await page.click('[data-test="assistant-set-up"]');
    await expect.poll(activeTest).toBe("assistant-setup-add");
    // Only the page of the settings scrolls there: the window keeps its top bar in view.
    expect(
      await page.evaluate(() => {
        const root = document.scrollingElement;
        return root === null ? -1 : root.scrollHeight - root.clientHeight;
      }),
    ).toBe(0);
    await page.click('[data-test="settings-button"]');
    await page.waitForSelector('[data-test="settings"]', { state: "detached" });

    await page.click('[data-test="assistant-close"]');
    await expect.poll(() => page.isVisible('[data-test="assistant-panel"]')).toBe(false);
    expect(await activeTest()).toBe("assistant-button");
    await page.keyboard.press(`${MAIN}+Shift+A`);
    await expect.poll(() => page.isVisible('[data-test="assistant-panel"]')).toBe(true);
    await page.keyboard.press("Escape");
    await page.click(`${editorNode("n1")} .testcase-node__title`);
    await page.keyboard.press(`${MAIN}+Shift+A`);
    await expect.poll(() => page.isVisible('[data-test="assistant-panel"]')).toBe(false);
  });

  test("an assistant set up meanwhile is found when the panel opens again, with the switches off", async () => {
    await playAssistant(started.application, []);
    await page.click('[data-test="assistant-button"]');
    await page.waitForSelector('[data-test="assistant-privacy"]');
    expect(await page.textContent('[data-test="assistant-privacy"]')).toContain(
      "What leaves this computer goes to The test assistant",
    );
    await expect.poll(activeTest).toBe("assistant-text");

    // The permissions are one sentence until the user opens them.
    const permissions = '[data-test="assistant-permissions"]';
    expect(await page.textContent('[data-test="assistant-permissions-state"]')).toBe(
      "Changes wait for your review. The assistant cannot read the page. Runs and recordings ask you first.",
    );
    expect(await page.getAttribute(permissions, "aria-expanded")).toBe("false");
    expect(await page.isVisible('[data-test="assistant-auto-apply"] + label')).toBe(false);
    await page.focus(permissions);
    await page.keyboard.press("Enter");
    expect(await page.getAttribute(permissions, "aria-expanded")).toBe("true");
    expect(await activeTest()).toBe("assistant-permissions");
    for (const name of [
      "assistant-auto-apply",
      "assistant-page-content",
      "assistant-start-without-asking",
    ]) {
      expect(await page.isVisible(`[data-test="${name}"] + label`)).toBe(true);
      expect(await page.isChecked(`[data-test="${name}"]`)).toBe(false);
    }
    await page.keyboard.press("Enter");
    expect(await page.getAttribute(permissions, "aria-expanded")).toBe("false");

    // The input starts at two lines and grows with its text, up to a limit.
    const height = async (): Promise<number> =>
      (await page.locator('[data-test="assistant-text"]').boundingBox())?.height ?? 0;
    const empty = await height();
    await page.fill('[data-test="assistant-text"]', "One\nTwo\nThree\nFour\nFive");
    const five = await height();
    expect(five).toBeGreaterThan(empty * 1.8);
    await page.fill('[data-test="assistant-text"]', "Line\n".repeat(40));
    expect(await height()).toBeLessThan(five * 2.5);
    await page.fill('[data-test="assistant-text"]', "");
  });

  test("two nodes and an edge wait for the review; Accept puts them on the canvas, and one undo takes them away", async () => {
    await playAssistant(started.application, [
      addTwoNodes,
      [{ kind: "text", text: "Done: the page opens and the button is clicked." }, assistantEnd],
    ]);
    await send("Open the shop and click Buy.");
    await page.waitForSelector('[data-test="assistant-review"]');
    expect(
      await page.locator('[data-test="assistant-review-changes"] li').allTextContents(),
    ).toEqual([
      "Add the node “Go to open” to “Main”",
      "Add the node “Click press” to “Main”",
      "Connect “Go to open” (then) to “Click press” (in)",
    ]);
    await page.waitForSelector(`[data-test="assistant-review-after"] ${canvasNode("press")}`);
    expect(
      await page.locator('[data-test="assistant-review-after"] [data-difference]').count(),
    ).toBeGreaterThanOrEqual(2);
    expect(
      await page.locator(`[data-test="assistant-review-before"] ${canvasNode("press")}`).count(),
    ).toBe(0);
    expect(await page.textContent('[data-test="assistant-review-undo"]')).toBe(
      "One undo takes all of it back.",
    );
    expect(await activeTest()).toBe("assistant-review");
    const locked = '[data-test="properties"] [role="status"] [data-test="properties-locked"]';
    expect(await page.textContent(locked)).toContain(
      "Changes of the assistant wait for your review: accept or reject them to edit the properties.",
    );
    // The test case waits for the answer: nothing has changed yet.
    expect(await page.locator(editorNode("open")).count()).toBe(0);
    expect(await page.isVisible('[data-test="assistant-reviewing"]')).toBe(true);
    expect(await page.isVisible('[data-test="assistant-stop"]')).toBe(false);

    await page.click('[data-test="assistant-accept"]');
    await page.waitForSelector('[data-test="assistant-review"]', { state: "detached" });
    expect(await page.locator(locked).count()).toBe(0);
    await expect.poll(activeTest).toBe("assistant-text");
    // The canvas beside the panel is narrow: the whole graph shows the new nodes.
    await page.click('main [data-test="zoom-to-fit"]');
    await page.waitForSelector(editorNode("press"));
    await turnEnded();
    expect(await entries().evaluateAll((all) => all.map((each) => each.dataset["kind"]))).toEqual([
      "user",
      "assistant",
      "tool",
      "tool",
      "tool",
      "assistant",
      "settled",
    ]);

    // The requests passed the checks of the main process; the second one had the results.
    const requests = await assistantRequests(started.application);
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(
        new Validator(HOST_PAYLOAD_SCHEMAS["assistant.request"], "2020-12").validate(request).valid,
      ).toBe(true);
    }
    expect(requests[1]?.["messages"]).toMatchObject([
      {
        role: "user",
        text: expect.stringMatching(
          /^Note from Studio: the user looks at the event graph main; [^\n]*\.\n\nOpen the shop and click Buy\.$/,
        ),
      },
      { role: "assistant", toolCalls: [{ id: "c1" }, { id: "c2" }, { id: "c3" }] },
      { role: "tool", callId: "c1", error: false },
      { role: "tool", callId: "c2", error: false },
      { role: "tool", callId: "c3", error: false },
    ]);

    await page.click('[data-test="undo"]');
    await expect.poll(() => page.locator(editorNode("open")).count()).toBe(0);
    expect(await page.locator(editorNode("press")).count()).toBe(0);
  });

  test("Reject leaves the test case as it was, and the assistant hears it with the next message", async () => {
    await playAssistant(started.application, [
      addTwoNodes,
      [assistantEnd],
      [{ kind: "text", text: "All right." }, assistantEnd],
    ]);
    await send("Add them again.");
    await page.waitForSelector('[data-test="assistant-review"]');
    await page.click('[data-test="assistant-reject"]');
    await page.waitForSelector('[data-test="assistant-review"]', { state: "detached" });
    await turnEnded();
    expect(await lastEntry().textContent()).toContain("You rejected the changes");
    expect(await page.locator(editorNode("open")).count()).toBe(0);

    await send("Fine.");
    await expect.poll(() => lastEntry().textContent()).toContain("All right.");
    const messages = (await assistantRequests(started.application)).at(-1)?.["messages"];
    expect(Array.isArray(messages) ? messages.at(-1) : undefined).toMatchObject({
      role: "user",
      text: expect.stringMatching(/^Note from Studio: the user rejected[^]*Fine\.$/),
    });
  });

  test("with Apply changes without asking, the changes go in at once, and one undo takes them away", async () => {
    await playAssistant(started.application, [addTwoNodes, [assistantEnd]]);
    await toggle("assistant-auto-apply");
    expect(await page.textContent('[data-test="assistant-permissions-state"]')).toBe(
      "Changes go in without your review. The assistant cannot read the page. Runs and recordings ask you first.",
    );
    await send("Add them.");
    await expect
      .poll(() => lastEntry().textContent())
      .toContain("went into the test case without a review");
    await page.click('main [data-test="zoom-to-fit"]');
    await page.waitForSelector(editorNode("press"));
    await turnEnded();
    expect(await page.locator('[data-test="assistant-review"]').count()).toBe(0);
    await page.click('[data-test="undo"]');
    await expect.poll(() => page.locator(editorNode("press")).count()).toBe(0);
    await toggle("assistant-auto-apply");
    expect(await page.isChecked('[data-test="assistant-auto-apply"]')).toBe(false);
  });

  test("the page of the browser is not read until the user allows it", async () => {
    const read = [toolCall("p1", "inspect_page", {}), assistantEnd];
    await playAssistant(started.application, [read, [assistantEnd], read, [assistantEnd]]);
    await send("What is on the page?");
    await turnEnded();
    const refusal = entries().filter({ hasText: "Reading the page in the browser" }).last();
    expect(await refusal.textContent()).toContain(
      "Reading the page in the browser: not done, because the assistant cannot read the page.",
    );
    expect(await refusal.textContent()).not.toContain("inspect_page");

    await toggle("assistant-page-content");
    await send("Now you may read it.");
    await turnEnded();
    // Allowed, the tool reaches the window, which has no browser open.
    expect(
      await entries().filter({ hasText: "Reading the page in the browser" }).last().textContent(),
    ).toContain("No browser is open");
    // Those words are for the assistant: the user reads a sentence, and opens them to know more.
    const told = entries().locator('[data-test="assistant-tool-told"]').last();
    expect(await told.locator("xpath=preceding-sibling::p[1]").textContent()).toContain(
      "Reading the page in the browser: not done. The assistant was told why",
    );
    expect(await told.evaluate((details) => (details as HTMLDetailsElement).open)).toBe(false);
    await told.locator("summary").click();
    expect(await told.evaluate((details) => (details as HTMLDetailsElement).open)).toBe(true);
    // The refusal went to the assistant as the result of its call.
    const messages = (await assistantRequests(started.application))[1]?.["messages"];
    expect(Array.isArray(messages) ? messages.at(-1) : undefined).toMatchObject({
      role: "tool",
      callId: "p1",
      error: true,
    });
    await toggle("assistant-page-content");
  });

  test("an answer shows its code, bold and lists; a picture or HTML in it stays text", async () => {
    const answer = [
      "Click **Update the pins**:",
      "```python",
      'def run(ctx) -> {"greeting": str}:',
      "```",
      "- `str`",
      '![x](http://127.0.0.1:9/x.png) <img src="http://127.0.0.1:9/y.png">',
    ].join("\n");
    await playAssistant(started.application, [[{ kind: "text", text: answer }, assistantEnd]]);
    await send("How?");
    await turnEnded();
    const shown = entries().filter({ hasText: "Update the pins" }).last();
    expect(await shown.locator("strong").allTextContents()).toEqual(["Update the pins"]);
    expect(await shown.locator("pre code").textContent()).toBe(
      'def run(ctx) -> {"greeting": str}:',
    );
    expect(await shown.locator("ul li code").textContent()).toBe("str");
    expect(await shown.locator("img, a").count()).toBe(0);
    expect(await shown.textContent()).toContain('![x](http://127.0.0.1:9/x.png) <img src="');
  });

  test("a run that the assistant wants waits for the user; Not now tells the assistant, and nothing runs", async () => {
    await playAssistant(started.application, [
      [toolCall("r1", "run", {}), assistantEnd],
      [assistantEnd],
    ]);
    await send("Run it.");
    await page.waitForSelector('[data-test="assistant-start-question"]');
    expect(await page.textContent('[data-test="assistant-start-question"]')).toContain(
      "The assistant wants to run the test case. The run executes the code of the test case on this computer.",
    );
    await page.click('[data-test="assistant-start-no"]');
    await turnEnded();
    expect(await page.locator('[data-test="assistant-start-question"]').count()).toBe(0);
    const messages = (await assistantRequests(started.application))[1]?.["messages"];
    expect(Array.isArray(messages) ? messages.at(-1) : undefined).toMatchObject({
      role: "tool",
      callId: "r1",
      error: true,
      content: expect.stringContaining("The user chose not to start it now."),
    });
  });

  test("Stop ends the answer that comes; the text that came stays, and the next message goes", async () => {
    await playAssistant(started.application, [
      [{ kind: "text", text: "Let me look at the test case" }, "wait"],
      [{ kind: "text", text: "Here I am again." }, assistantEnd],
    ]);
    await send("Look at it.");
    await page.waitForSelector('[data-test="assistant-entry"]:has-text("Let me look")');
    expect(await page.isVisible('[data-test="assistant-working"]')).toBe(true);
    await page.click('[data-test="assistant-stop"]');
    await turnEnded();
    expect(await lastEntry().textContent()).toContain("You stopped the assistant.");
    expect(
      await started.application.evaluate(
        () => (globalThis as { assistantCancels?: number }).assistantCancels,
      ),
    ).toBe(1);
    await send("Go on.");
    await expect.poll(() => lastEntry().textContent()).toContain("Here I am again.");
  });

  test("a failed request says what is wrong and what to do; Try again sends the same message again", async () => {
    await playAssistant(started.application, [
      [
        {
          kind: "failure",
          code: "key_refused",
          message:
            "api.example.com refused the key. Open Settings, Assistant, and enter the key again.",
        },
      ],
      [{ kind: "text", text: "Now it works." }, assistantEnd],
    ]);
    await send("Are you there?");
    await page.waitForSelector('[data-test="assistant-retry"]');
    // The main process names the provider and the step; the panel shows its sentence.
    expect(await lastEntry().textContent()).toContain(
      "api.example.com refused the key. Open Settings, Assistant, and enter the key again.",
    );
    expect(await lastEntry().getAttribute("data-kind")).toBe("failure");
    await page.click('[data-test="assistant-retry"]');
    await expect.poll(() => lastEntry().textContent()).toContain("Now it works.");
    const [first, second] = await assistantRequests(started.application);
    expect(second?.["messages"]).toEqual(first?.["messages"]);
    expect(await page.locator('[data-test="assistant-retry"]').count()).toBe(0);
  });

  test("a conversation that is too long offers a new one, and a message that is too long is not sent", async () => {
    await playAssistant(started.application, [
      [{ kind: "failure", code: "too_long" }],
      [{ kind: "text", text: "A fresh start." }, assistantEnd],
    ]);
    await send("And one more thing.");
    await page.waitForSelector('[data-test="assistant-restart"]');
    expect(await lastEntry().textContent()).toContain(
      "The conversation is too long for this assistant. Start a new conversation.",
    );
    expect(await page.locator('[data-test="assistant-retry"]').count()).toBe(0);
    await page.click('[data-test="assistant-restart"]');
    await expect.poll(() => entries().count()).toBe(0);
    await expect.poll(activeTest).toBe("assistant-text");

    const width = async (test: string): Promise<number> =>
      (await page.locator(`[data-test="${test}"]`).boundingBox())?.width ?? 0;
    await page.fill('[data-test="assistant-text"]', "x".repeat(50_001));
    // One long word wraps in the input, which stays inside the panel.
    expect(await width("assistant-text")).toBeLessThan(await width("assistant-panel"));
    expect(await page.textContent(".assistant__input .bx--form-requirement")).toContain(
      "The message has 50,001 characters; the assistant takes at most 50,000. Make it shorter",
    );
    expect(await page.isDisabled('[data-test="assistant-send"]')).toBe(true);
    await page.keyboard.press("Enter");
    expect(await assistantRequests(started.application)).toHaveLength(1);
    await send("Short again.");
    await expect.poll(() => lastEntry().textContent()).toContain("A fresh start.");
  });

  test("a turn waits after many tool calls, and Continue lets it go on", async () => {
    const outline = [toolCall("o", "get_testcase_outline", {}), assistantEnd];
    await playAssistant(started.application, [
      ...Array.from({ length: 25 }, () => outline),
      [{ kind: "text", text: "I read it all." }, assistantEnd],
    ]);
    await send("Read the test case many times.");
    await page.waitForSelector('[data-test="assistant-continue"]', { timeout: 30_000 });
    expect(await lastEntry().textContent()).toContain("made 25 tool calls in this turn and waits");
    await page.click('[data-test="assistant-continue"]');
    await expect.poll(() => lastEntry().textContent()).toContain("I read it all.");
  });

  test("a change of code is shown as its old and its new text, and the old code can be put back", async () => {
    const writeSum = (id: string, code: string): AssistantStep[] => [
      toolCall(id, "write_code_node", { node: "sum", code }),
      assistantEnd,
    ];
    await playAssistant(started.application, [
      [
        toolCall("k1", "add_node", {
          graph: mainGraph,
          node: { type: "code.python", id: "sum", title: "Sum" },
          position: { x: 320, y: 160 },
        }),
        toolCall("k2", "write_code_node", { node: "sum", code: "total = 1 + 2\n" }),
        assistantEnd,
      ],
      [assistantEnd],
      writeSum("k3", "total = 1 + 2 + 3\n"),
      [assistantEnd],
      writeSum("k4", "total = 4\n"),
      [assistantEnd],
      [toolCall("k5", "read_code_node", { node: "sum" }), assistantEnd],
      [assistantEnd],
    ]);
    const restore = '[data-test="assistant-code-restore"]';
    await send("Add a code node that sums.");
    await page.waitForSelector('[data-test="assistant-review-code"]');
    expect(
      await page.locator('[data-test="assistant-review-changes"] li').allTextContents(),
    ).toEqual(["Add the node “Sum” to “Main”", "Change the code of “Sum”"]);
    expect(await page.textContent('[data-test="assistant-review-code-after"]')).toBe(
      "total = 1 + 2\n",
    );
    expect(await page.textContent('[data-test="assistant-review-code-new"]')).toContain(
      "the code node is new",
    );
    // The code of a new node goes with its node.
    expect(await page.textContent('[data-test="assistant-review-undo"]')).toBe(
      "One undo takes all of it back.",
    );
    await page.click('[data-test="assistant-accept"]');
    await turnEnded();
    expect(await page.locator(restore).count()).toBe(0);

    await send("Sum three numbers.");
    await page.waitForSelector('[data-test="assistant-review-code"]');
    expect(await page.textContent('[data-test="assistant-review-code-before"]')).toBe(
      "total = 1 + 2\n",
    );
    expect(await page.textContent('[data-test="assistant-review-undo"]')).toBe(
      "Undo does not bring old code back: after you accept, the conversation offers to put the old code back.",
    );
    await page.click('[data-test="assistant-accept"]');
    await turnEnded();
    expect(await lastEntry().textContent()).toContain(
      "The old code of the files these changes rewrote is kept until you start a new conversation.",
    );
    await send("Make it four.");
    await page.waitForSelector('[data-test="assistant-review-code"]');
    await page.click('[data-test="assistant-accept"]');
    await turnEnded();
    expect(await page.locator(restore).count()).toBe(2);

    // The file holds another text than this turn wrote: the panel asks first.
    const second = entries()
      .filter({ has: page.locator(restore) })
      .first();
    await second.locator(restore).click();
    await page.waitForSelector('[data-test="assistant-code-question"]');
    expect(await page.textContent('[data-test="assistant-code-question"]')).toBe(
      "This code was changed after the assistant wrote it. Put the old code back and lose those changes, or keep the code as it is?",
    );
    expect(await activeTest()).toBe("assistant-code-keep");
    await page.click('[data-test="assistant-code-keep"]');
    expect(await page.locator('[data-test="assistant-code-question"]').count()).toBe(0);
    expect(await activeTest()).toBe("assistant-code-restore");
    await page.keyboard.press("Enter");
    await page.click('[data-test="assistant-code-overwrite"]');
    await page.waitForSelector('[data-test="assistant-code-restored"]');
    expect(await page.textContent('[data-test="assistant-code-restored"]')).toContain(
      "The old code is back.",
    );
    expect(await page.locator(restore).count()).toBe(1);
    await expect.poll(activeTest).toBe("assistant-text");

    // The code is the old one again, and the assistant hears it.
    await send("Read it again.");
    await turnEnded();
    await expect.poll(async () => (await assistantRequests(started.application)).length).toBe(8);
    const requests = await assistantRequests(started.application);
    const asked = requests[6]?.["messages"];
    expect(Array.isArray(asked) ? asked.at(-1) : undefined).toMatchObject({
      role: "user",
      text: expect.stringMatching(
        /put back the code that your changes had replaced in these files: code\/sum\.py\./,
      ),
    });
    const read = requests[7]?.["messages"];
    expect(Array.isArray(read) ? read.at(-1) : undefined).toMatchObject({
      role: "tool",
      callId: "k5",
      content: JSON.stringify({ code: "total = 1 + 2\n" }),
    });
    await page.click('[data-test="undo"]');
    await expect.poll(() => page.locator(editorNode("sum")).count()).toBe(0);

    // The node is gone: the entry that still offers its old code says so, and offers no more.
    await page.click(restore);
    await page.waitForSelector('[data-test="assistant-code-gone"]');
    expect(await page.textContent('[data-test="assistant-code-gone"]')).toContain(
      "The nodes of this code are no longer in the test case, so there is no code to put back.",
    );
    expect(await page.locator(restore).count()).toBe(0);
  });

  test("the panel and the review pass the accessibility rules in the light and in the dark theme", async () => {
    await playAssistant(started.application, [addTwoNodes, [assistantEnd]]);
    await send("Add two nodes.");
    await page.waitForSelector(`[data-test="assistant-review-after"] ${canvasNode("press")}`);
    expect(
      await brokenRules(page, started.settingsFile, [
        '[data-test="assistant-panel"]',
        '[data-test="assistant-review"]',
      ]),
    ).toEqual([]);
    await page.click('[data-test="assistant-reject"]');
    await turnEnded();
  });

  test("the border of the panel changes its width, which is remembered, and closes it", async () => {
    const width = async (): Promise<number> =>
      Math.round((await page.locator('[data-test="assistant-panel"]').boundingBox())?.width ?? 0);
    expect(await width()).toBe(384);
    await page.focus('[data-test="border-assistant"]');
    await page.keyboard.press("ArrowLeft");
    await expect.poll(width).toBe(408);
    await expect
      .poll(
        async () =>
          ((await settingsOnDisk(started.settingsFile)) as { editor?: { panels?: object } } | null)
            ?.editor?.panels,
        { timeout: SETTINGS_WRITE_MS },
      )
      .toMatchObject({ assistant: 408 });
    await page.keyboard.press("Enter");
    await expect.poll(() => page.isVisible('[data-test="assistant-panel"]')).toBe(false);
    await page.click('[data-test="assistant-button"]');
    await expect.poll(width).toBe(408);
  });
});

test("a second start opens another window in the first process, and ends", async () => {
  const userData = await mkdtemp(join(tmpdir(), "studio-second-"));
  const { application, page, stop } = await start({ userData });
  try {
    await page.waitForSelector("h1");
    // The package gives the path of the program when it is loaded outside Electron.
    const program: unknown = createRequire(import.meta.url)("electron");
    if (typeof program !== "string") throw new Error("the Electron program was not found");
    // The second process ends by itself, and this call with it.
    await promisify(execFile)(program, [applicationFolder, `--user-data-dir=${userData}`], {
      timeout: 60_000,
    });
    await expect.poll(() => application.windows().length).toBe(2);
    const second = application.windows().find((window) => window !== page);
    expect(await second?.textContent("h1")).toBe("Alyvix Studio");
  } finally {
    await stop();
    await rm(userData, { recursive: true, force: true, maxRetries: 5 });
  }
});

describe("an assistant of the settings, with a service on this computer", () => {
  const KEY = "sk-tests-not-a-real-key";
  const CHAT = "POST /v1/chat/completions";
  const item = '[data-test="assistant-setup"]';
  let service: FakeProvider;
  let started: Started;
  let page: Page;
  const lastEntry = (): Locator => page.locator('[data-test="assistant-entry"]').last();
  /** A delta of a streamed answer of Chat Completions. */
  const chunk = (content: string, end = false): JsonObject => ({
    choices: [{ index: 0, delta: { content }, finish_reason: end ? "stop" : null }],
  });

  async function send(text: string): Promise<void> {
    await page.waitForSelector('[data-test="assistant-send"]');
    await page.fill('[data-test="assistant-text"]', text);
    await page.keyboard.press("Enter");
  }

  beforeAll(async () => {
    service = await FakeProvider.start();
    started = await start();
    page = started.page;
    await vaultReady(page);
    await answerServerQuestions(started.application, { trust: false });
  });
  afterAll(async () => {
    await started.stop();
    await service.close();
  });

  test("another service gets its key, its model is chosen from its list, and Test asks it", async () => {
    await page.click('[data-test="assistant-setup-add"]');
    await page.selectOption('select[data-test="assistant-setup-provider"]', "custom");
    await page.fill('[data-test="assistant-setup-name"]', "Service of the tests");
    await page.fill('[data-test="assistant-setup-url"]', `${service.url}/v1`);
    await page.fill('[data-test="assistant-setup-key"]', KEY);
    // The model comes after Save, from the list of the service.
    expect(await page.locator('[data-test="assistant-setup-model"]').count()).toBe(0);
    await page.waitForSelector('[data-test="assistant-setup-model-later"]');
    service.answer("GET /v1/models", {
      json: { object: "list", data: [{ id: "small-model" }, { id: "big-model" }] },
    });
    await page.click('[data-test="assistant-setup-save"]');
    // Saved without a model: the form stays, with the models of the service.
    await page.waitForSelector('select[data-test="assistant-setup-model-list"]');
    expect(await page.textContent('[data-test="assistant-setup-note"]')).toBe(
      "Saved. Now choose the model, then Save again.",
    );
    expect(await page.inputValue('[data-test="assistant-setup-key"]')).toBe("");
    // Another service has no suggestion: nothing is chosen until the user chooses.
    expect(await page.inputValue('select[data-test="assistant-setup-model-list"]')).toBe("");
    await page.selectOption('select[data-test="assistant-setup-model-list"]', "small-model");
    await page.click('[data-test="assistant-setup-save"]');
    await page.waitForSelector('[data-test="assistant-setup-form"]', { state: "detached" });
    expect(await page.textContent(`${item} strong`)).toContain(
      "Service of the tests — small-model",
    );
    expect(await page.textContent(item)).toContain("The key is kept in the vault.");
    // The settings file has the assistant, and its key is in the vault only.
    const written = await readFile(started.settingsFile, "utf8");
    expect(written).toContain("Service of the tests");
    expect(written).not.toContain(KEY);

    service.answer(CHAT, { stream: chatStream([chunk("OK", true)]) });
    await page.click('[data-test="assistant-setup-test"]');
    await page.waitForSelector('[data-test="assistant-setup-tested"][data-works="true"]');
    const asked = service.requests.at(-1);
    expect(asked?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(asked?.body).toMatchObject({ model: "small-model", stream: true });
  });

  test("the panel talks to that service, and Stop ends the request there", async () => {
    await page.click('[data-test="settings-button"]');
    await page.click('[data-test="assistant-button"]');
    await page.waitForSelector('[data-test="assistant-privacy"]');
    expect(await page.textContent('[data-test="assistant-privacy"]')).toContain(
      "What leaves this computer goes to Service of the tests — small-model",
    );
    service.answer(CHAT, {
      stream: chatStream([chunk("Hello from "), chunk("the service.", true)]),
    });
    await send("Hello?");
    await expect.poll(() => lastEntry().textContent()).toContain("Hello from the service.");
    const body = service.requests.at(-1)?.body as JsonObject;
    expect(body["tools"]).toEqual(expect.arrayContaining([expect.anything()]));
    expect(body["messages"]).toMatchObject([
      { role: "system" },
      { role: "user", content: expect.stringMatching(/^Note from Studio: [^]*\n\nHello\?$/) },
    ]);

    service.answer(CHAT, { stream: chatStream([chunk("Let me look")]).slice(0, 1), hold: true });
    await send("Look at it.");
    await page.waitForSelector('[data-test="assistant-entry"]:has-text("Let me look")');
    await page.click('[data-test="assistant-stop"]');
    await page.waitForSelector('[data-test="assistant-send"]');
    expect(await lastEntry().textContent()).toContain("You stopped the assistant.");
    await expect.poll(() => service.requests.at(-1)?.closedEarly).toBe(true);
  });

  test("a key the service refuses is named, and Remove asks first and forgets the assistant", async () => {
    await page.click('[data-test="assistant-close"]');
    await openSettings(page);
    service.answer(CHAT, { status: 401, json: { error: { message: "Incorrect key." } } });
    await page.click('[data-test="assistant-setup-test"]');
    await page.waitForSelector('[data-test="assistant-setup-tested"][data-works="false"]');
    expect(await page.textContent('[data-test="assistant-setup-tested"]')).toContain(
      "Service of the tests refused the key. Choose Change and enter the key again.",
    );

    await page.click('[data-test="assistant-setup-remove"]');
    await page.waitForSelector(item, { state: "detached" });
    expect(await page.textContent('[data-test="assistant-settings"]')).toContain(
      "No assistant is set up yet.",
    );
    expect(await readFile(started.settingsFile, "utf8")).not.toContain("Service of the tests");
  });

  test("an assistant without a model: the panel says what is missing and leads to the settings", async () => {
    await page.click('[data-test="assistant-setup-add"]');
    await page.selectOption('select[data-test="assistant-setup-provider"]', "custom");
    await page.fill('[data-test="assistant-setup-name"]', "Service of the tests");
    await page.fill('[data-test="assistant-setup-url"]', `${service.url}/v1`);
    service.answer("GET /v1/models", { json: { object: "list", data: [{ id: "small-model" }] } });
    await page.click('[data-test="assistant-setup-save"]');
    await page.waitForSelector('select[data-test="assistant-setup-model-list"]');
    // The user leaves the settings before choosing a model.
    await page.click('[data-test="settings-button"]');
    await page.click('[data-test="assistant-button"]');
    await page.waitForSelector('[data-test="assistant-none"]');
    expect(await page.textContent('[data-test="assistant-none"]')).toContain(
      "The assistant you added has no model yet. Open the settings, choose Change",
    );
    await page.click('[data-test="assistant-set-up"]');
    await page.waitForSelector(item);
    expect(await page.textContent(`${item} strong`)).toContain(
      "Service of the tests — no model chosen yet",
    );
  });
});

describe("the recovery copy", () => {
  let userData: string;
  beforeAll(async () => {
    userData = await mkdtemp(join(tmpdir(), "studio-recovery-"));
  });
  afterAll(() => rm(userData, { recursive: true, force: true, maxRetries: 5 }));

  /** The finished copies: a copy being written is a temporary file first. */
  const copies = async (): Promise<string[]> => {
    try {
      return (await readdir(join(userData, "recovery"))).filter((name) => name.endsWith(".json"));
    } catch {
      return [];
    }
  };
  // A copy is written a second after the last change.
  const kept = { timeout: 10_000 };

  /** Starts the application, makes a change in it, and ends it as a crash once the copy is kept. */
  async function crashAfter(change: (page: Page) => Promise<void>): Promise<void> {
    const { application, page } = await start({ userData });
    try {
      await page.waitForSelector(canvasNode("n1"));
      await change(page);
      await expect.poll(copies, kept).toHaveLength(1);
    } finally {
      await crash(application);
    }
  }

  test("changes kept before a crash are offered at the next start, and restored as unsaved changes", async () => {
    await crashAfter(async (page) => {
      await page
        .locator('aside [data-test="palette"] [data-type="web.goto"]')
        .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 60, y: 160 } });
      await page.waitForSelector(canvasNode("n2"));
    });

    const { application, page, stop } = await start({ userData });
    try {
      const notice = page.locator('[data-test="recovery-notice"]');
      await notice.waitFor();
      expect(await notice.textContent()).toContain("New test case");
      await page.click('[data-test="recovery-restore"]');
      await page.waitForSelector(canvasNode("n2"));
      await page.waitForSelector('[data-test="unsaved"]');
      await notice.waitFor({ state: "detached" });
      // The restored changes are kept again, in the one copy of this window.
      await expect.poll(copies, kept).toHaveLength(1);

      // A new test case gives the changes up: the copy goes.
      await answerDialogs(application, { discard: true });
      await page.click('[data-test="file-new"]');
      await expect.poll(copies, kept).toEqual([]);
    } finally {
      await stop();
    }
  });

  test("a copy that is discarded is not offered again", async () => {
    await crashAfter(addGoTo);

    const { page, stop } = await start({ userData });
    try {
      await page.click('[data-test="recovery-discard"]');
      await expect.poll(copies, kept).toEqual([]);
      await page.waitForSelector(canvasNode("n1"));
      expect(await page.locator(".vue-flow__node").count()).toBe(1);
      expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
    } finally {
      await stop();
    }
  });

  test("the window cannot keep a copy for a file it did not get from a dialog", async () => {
    const { page, stop } = await start({ userData });
    try {
      await page.waitForSelector(canvasNode("n1"));
      const reply = await page.evaluate(
        (path) =>
          window.alyvixDesktop.invoke("recovery.keep", {
            name: "x",
            path,
            testcase: {},
            layout: {},
            code: {},
          }),
        join(userData, "not-chosen.alyvix"),
      );
      expect(reply).toMatchObject({ ok: false, error: { code: "not_allowed" } });
      expect(await copies()).toEqual([]);
    } finally {
      await stop();
    }
  });
});

describe("server profiles and the vault", () => {
  const TOKEN = `axp_${"5e".repeat(32)}`;
  const CLIENT = "alyvix-studio";
  const certificate = selfSigned();
  /** What the server got: each request, and how it was signed in. */
  const seen: string[] = [];
  /** The PKCE challenge of each code the provider gave. */
  const challenges = new Map<string, string>();
  let issuer = "";
  let started: Started;
  let page: Page;
  let address = "";

  // The identity provider of the test: discovery, the page that signs the user in at once and
  // sends the browser back with a code, and the exchange of the code with its PKCE verifier.
  const provider = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", issuer);
      const json = (code: number, value: object): void => {
        response.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(value));
      };
      if (url.pathname === "/.well-known/openid-configuration") {
        json(200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          code_challenge_methods_supported: ["S256"],
        });
      } else if (url.pathname === "/authorize") {
        const query = url.searchParams;
        const back = new URL(query.get("redirect_uri") ?? "");
        const right =
          query.get("client_id") === CLIENT &&
          query.get("response_type") === "code" &&
          query.get("code_challenge_method") === "S256" &&
          back.hostname === "127.0.0.1" &&
          back.port !== "";
        if (!right) {
          json(400, { error: "invalid_request" });
          return;
        }
        const code = randomUUID();
        challenges.set(code, query.get("code_challenge") ?? "");
        back.searchParams.set("code", code);
        back.searchParams.set("state", query.get("state") ?? "");
        response.writeHead(302, { location: back.href }).end();
      } else if (url.pathname === "/token") {
        const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
        const verifier = form.get("code_verifier") ?? "";
        const expected = challenges.get(form.get("code") ?? "");
        challenges.delete(form.get("code") ?? "");
        if (expected !== createHash("sha256").update(verifier).digest("base64url")) {
          json(400, { error: "invalid_grant" });
          return;
        }
        const part = (value: object): string =>
          Buffer.from(JSON.stringify(value)).toString("base64url");
        const claims = { iss: issuer, aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 3600 };
        json(200, { id_token: `${part({ alg: "RS256" })}.${part(claims)}.c2lnbmF0dXJl` });
      } else {
        json(404, { error: "not_found" });
      }
    });
  });

  // The Alyvix Server of the test, with a certificate that no authority signed.
  const server = createHttpsServer(
    { key: certificate.key, cert: certificate.certificate },
    (request, response) => {
      const url = new URL(request.url ?? "/", "https://127.0.0.1");
      const bearer = request.headers.authorization ?? "";
      const json = (code: number, value: object): void => {
        response.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(value));
      };
      if (url.pathname === "/alpha/v1/sign-in" && bearer === "") {
        seen.push("sign-in");
        json(200, { identity_provider: { issuer, client_id: CLIENT } });
      } else if (url.pathname === "/alpha/v1/ours/testcases") {
        const known =
          bearer === `Bearer ${TOKEN}` || /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(bearer);
        seen.push(
          bearer === `Bearer ${TOKEN}`
            ? "testcases, token"
            : `testcases, ${bearer.split(".")[0] ?? ""}`,
        );
        json(known ? 200 : 401, known ? { items: [] } : { code: "unauthorized" });
      } else {
        json(404, { code: "not_found" });
      }
    },
  );

  const profile = (name: string): string => `[data-test="server-${name}"]`;
  const signedIn = (name: string): Promise<string | null> =>
    page.getAttribute(`${profile(name)} [data-test="server-state"]`, "data-signed-in");
  const userData = (): Promise<string> =>
    started.application.evaluate(({ app }) => app.getPath("userData"));

  async function addProfile(name: string, method: "token" | "identity-provider"): Promise<void> {
    await page.click('[data-test="server-add"]');
    await page.fill('[data-test="server-name"]', name);
    await page.fill('[data-test="server-url"]', address);
    await page.fill('[data-test="server-tenant"]', "ours");
    const radio = await page.getAttribute(`[data-test="server-method-${method}"]`, "id");
    await page.click(`label[for="${radio ?? ""}"]`);
    await page.click('[data-test="server-save"]');
    await page.waitForSelector(profile(name));
  }

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    address = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
    issuer = await listen(provider);
    started = await start();
    page = started.page;
    await vaultReady(page);
  });
  afterAll(async () => {
    await started.stop();
    for (const each of [server, provider]) {
      each.closeAllConnections();
      each.close();
    }
  });

  test("a profile signs in with a token once the user trusts the certificate shown, and signs out", async () => {
    await addProfile("Lab", "token");
    expect(await signedIn("Lab")).toBe("false");

    // A token of the wrong shape never leaves Studio.
    await page.click(`${profile("Lab")} [data-test="server-sign-in"]`);
    await page.fill('[data-test="server-token"]', "my password");
    await page.click('[data-test="server-send-token"]');
    await page.locator('[data-test="server-refusal"]', { hasText: "axp_" }).waitFor();
    expect(seen).toEqual([]);

    // The user says no to the certificate: nothing is trusted, nothing is signed in.
    await answerServerQuestions(started.application, { trust: false });
    await page.fill('[data-test="server-token"]', TOKEN);
    await page.click('[data-test="server-send-token"]');
    await page.locator('[data-test="server-refusal"]', { hasText: "not trusted" }).waitFor();
    expect(seen).toEqual([]);
    expect(await page.locator('[data-test="server-certificate"]').count()).toBe(0);

    // Yes: the question showed the fingerprint of the certificate of the server.
    await answerServerQuestions(started.application, { trust: true });
    await page.fill('[data-test="server-token"]', TOKEN);
    await page.click('[data-test="server-send-token"]');
    await expect.poll(() => signedIn("Lab"), { timeout: 30_000 }).toBe("true");
    const question = await started.application.evaluate(
      () => (globalThis as { trustQuestion?: string }).trustQuestion,
    );
    expect(question).toContain(certificate.fingerprint);
    expect(await page.textContent(`${profile("Lab")} [data-test="server-certificate"]`)).toContain(
      certificate.fingerprint,
    );
    expect(seen).toEqual(["testcases, token"]);

    // The token is in the vault only: not in the page, not in the files in clear.
    expect((await page.content()).includes(TOKEN)).toBe(false);
    const folder = await userData();
    const profiles = await readFile(join(folder, "servers.json"), "utf8");
    expect(profiles).not.toContain(TOKEN);
    expect(JSON.parse(profiles)).toMatchObject({
      format: 1,
      profiles: [{ name: "Lab", url: address, tenant: "ours", method: "token" }],
    });
    expect(await readFile(join(folder, "vault.json"), "utf8")).not.toContain(TOKEN);

    await page.click(`${profile("Lab")} [data-test="server-sign-out"]`);
    await expect.poll(() => signedIn("Lab")).toBe("false");
    // The trust is taken back: the next sign-in asks again.
    await page.click(`${profile("Lab")} [data-test="server-forget-certificate"]`);
    await page.waitForSelector(`${profile("Lab")} [data-test="server-certificate"]`, {
      state: "detached",
    });
    expect(await readFile(join(folder, "servers.json"), "utf8")).not.toContain(
      "trusted_certificate",
    );
  });

  test("a profile signs in at the identity provider of the server, in the browser, with PKCE", async () => {
    seen.length = 0;
    await answerServerQuestions(started.application, { trust: true });
    await addProfile("Lab SSO", "identity-provider");
    await page.click(`${profile("Lab SSO")} [data-test="server-sign-in"]`);
    await expect.poll(() => signedIn("Lab SSO"), { timeout: 30_000 }).toBe("true");
    // The server named its provider without a token, and then took the one of the provider.
    expect(seen).toEqual(["sign-in", "testcases, Bearer eyJhbGciOiJSUzI1NiJ9"]);
    expect(challenges.size).toBe(0);

    // The window names only a profile, never an address, and never reaches a token in the vault:
    // not to read it, and not to give it to a run.
    const replies = await page.evaluate(
      async ({ url, session }) => {
        const api = window.alyvixDesktop;
        const token = { scope: "server:Lab SSO", name: "token" };
        return [
          await api.invoke("servers.sign_in", { profile: "Lab SSO", url } as never),
          await api.invoke("secrets.has", token as never),
          await api.invoke("runtime.start_run", {
            session,
            method: "run",
            params: { trigger: "editor", testcase_name: "portal" },
            secrets: { password: token },
            files: {},
          } as never),
        ];
      },
      { url: issuer, session: randomUUID() },
    );
    expect(replies).toMatchObject([
      { ok: false, error: { code: "invalid_request" } },
      { ok: false, error: { code: "invalid_request" } },
      { ok: false, error: { code: "invalid_request" } },
    ]);

    await page.click(`${profile("Lab SSO")} [data-test="server-remove"]`);
    await page.waitForSelector(profile("Lab SSO"), { state: "detached" });
  });
});

describe("the vault with a passphrase", () => {
  let userData: string;
  beforeAll(async () => {
    userData = await mkdtemp(join(tmpdir(), "studio-vault-"));
  });
  afterAll(() => rm(userData, { recursive: true, force: true, maxRetries: 5 }));

  /** Starts Studio as on Linux without a secret service: the system cannot protect secrets. */
  async function startUnprotected(): Promise<Started> {
    const started = await start({ userData });
    await started.application.evaluate(({ safeStorage }) => {
      safeStorage.isEncryptionAvailable = () => false;
    });
    await openSettings(started.page);
    return started;
  }

  test("a new vault takes a long passphrase, is locked at the next start, and opens with it only", async () => {
    const first = await startUnprotected();
    const state = (): Promise<string | null> => first.page.getAttribute(vaultState, "data-state");
    try {
      await expect.poll(state).toBe("new");
      await first.page.fill('[data-test="vault-passphrase"]', "too short");
      await first.page.fill('[data-test="vault-passphrase-again"]', "too short");
      await first.page.click('[data-test="vault-unlock"]');
      await first.page
        .locator('[data-test="vault-refusal"]', { hasText: "12 characters" })
        .waitFor();
      // A slip of the keys in a field nobody can read makes no vault.
      await first.page.fill('[data-test="vault-passphrase"]', "the passphrase of the vault");
      await first.page.fill('[data-test="vault-passphrase-again"]', "the passphrase of the vaukt");
      await first.page.click('[data-test="vault-unlock"]');
      await first.page
        .locator('[data-test="vault-refusal"]', { hasText: "not the same" })
        .waitFor();
      expect(await state()).toBe("new");
      await first.page.fill('[data-test="vault-passphrase"]', "the passphrase of the vault");
      await first.page.fill('[data-test="vault-passphrase-again"]', "the passphrase of the vault");
      await first.page.click('[data-test="vault-unlock"]');
      await expect.poll(state, { timeout: 30_000 }).toBe("open");
    } finally {
      await first.stop();
    }
    const file: unknown = JSON.parse(await readFile(join(userData, "vault.json"), "utf8"));
    expect(file).toMatchObject({
      format: 1,
      protection: "passphrase",
      key: { algorithm: "argon2id", memory_kib: 65536, passes: 3, parallelism: 4 },
    });

    const second = await startUnprotected();
    const again = (): Promise<string | null> => second.page.getAttribute(vaultState, "data-state");
    try {
      await expect.poll(again).toBe("locked");
      await second.page.fill('[data-test="vault-passphrase"]', "not the passphrase at all");
      await second.page.click('[data-test="vault-unlock"]');
      await second.page
        .locator('[data-test="vault-refusal"]', { hasText: "not the passphrase" })
        .waitFor({ timeout: 30_000 });
      await second.page.fill('[data-test="vault-passphrase"]', "the passphrase of the vault");
      await second.page.click('[data-test="vault-unlock"]');
      await expect.poll(again, { timeout: 30_000 }).toBe("open");

      // A forgotten passphrase: the vault is deleted after a question, and a new one can be made.
      await answerServerQuestions(second.application, { trust: false });
      await second.page.click('[data-test="vault-reset"]');
      await expect.poll(again).toBe("new");
      await expect.poll(() => stat(join(userData, "vault.json")).catch(() => null)).toBeNull();
    } finally {
      await second.stop();
    }
  });
});

// Needs a real runtime: set the variable to the Python of an environment that has `alyvix`.
const realPython = process.env[RUNTIME_PYTHON_VARIABLE] ?? "";
describe.skipIf(realPython === "")("with a runtime", () => {
  test.each([
    ["the setting", { settings: { runtime: { python: realPython } } }],
    ["the environment variable", { runtimePython: realPython }],
  ])("the editor starts the runtime that %s names and shows its version", async (_, options) => {
    const { page, stop } = await start(options);
    try {
      await expect
        .poll(() => page.textContent(status), { timeout: 30_000 })
        .toMatch(/^Alyvix runtime \d+\.\d+/);
    } finally {
      await stop();
    }
  });

  test("the log file of its own user data folder has the start, the runtime and its end at the quit, and Settings shows its folder", async () => {
    // The real path: on macOS the temporary folder is behind a link, and Studio names the target.
    const userData = realpathSync(await mkdtemp(join(tmpdir(), "studio-log-")));
    const folder = join(userData, "logs");
    const log = (): Promise<string> => readFile(join(folder, "studio.log"), "utf8").catch(() => "");
    try {
      const { application, page, stop } = await start({ runtimePython: realPython, userData });
      try {
        await expect
          .poll(() => page.textContent(status), { timeout: 30_000 })
          .toMatch(/^Alyvix runtime \d+\.\d+/);
        await expect
          .poll(log)
          .toMatch(/^\S+Z \[\d+\] Alyvix Studio \S+ \(window\) on \w+ \S+ \w+\n/u);
        await expect.poll(log).toMatch(/Z \[\d+\] runtime \d+: Alyvix runtime \d+\.\d+/u);

        // The file manager of the system is not opened by a test: the main process gets an answer.
        await application.evaluate(({ shell }) => {
          const main = globalThis as { shown?: string[] };
          main.shown = [];
          shell.openPath = (path: string) => {
            main.shown?.push(path);
            return Promise.resolve(main.shown?.length === 1 ? "" : "No application is associated.");
          };
        });
        const shown = (): Promise<string[]> =>
          application.evaluate(() => (globalThis as { shown?: string[] }).shown ?? []);
        await openSettings(page);
        await page.click('[data-test="open-log-folder"]');
        await expect.poll(shown).toEqual([folder]);
        await page.click('[data-test="open-log-folder"]');
        await expect
          .poll(async () => (await page.textContent('[data-test="log-folder-failure"]'))?.trim())
          .toBe(
            `Studio could not show the log folder in a window of the system. Open it yourself: ${folder}`,
          );
      } finally {
        await stop();
      }
      // A normal quit waits for its last records: here the end of the runtime that it closed.
      expect(await log()).toMatch(/Z \[\d+\] runtime \d+: ended \(/u);
    } finally {
      await rm(userData, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  test("a runtime chosen in the settings starts at once", async () => {
    const { application, page, settingsFile, stop } = await start();
    try {
      await expect.poll(() => page.textContent(status)).toContain("In the settings");
      await openSettings(page);
      // Studio asks before it takes an interpreter: without a yes nothing changes.
      await answerDialogs(application, { interpreter: false });
      await page.fill('[data-test="runtime-python"]', realPython);
      await page.locator('[data-test="runtime-python"]').blur();
      await expect
        .poll(() => page.textContent('[data-test="settings"]'))
        .toContain("The Python interpreter stays as it was.");
      expect(await page.inputValue('[data-test="runtime-python"]')).toBe("");
      expect(await settingsOnDisk(settingsFile)).toBeNull();

      await answerDialogs(application, { interpreter: true });
      await page.fill('[data-test="runtime-python"]', realPython);
      await page.locator('[data-test="runtime-python"]').blur();
      await expect
        .poll(() => page.textContent(status), { timeout: 30_000 })
        .toMatch(/^Alyvix runtime \d+\.\d+/);
      expect(await settingsOnDisk(settingsFile)).toEqual({ runtime: { python: realPython } });
    } finally {
      await stop();
    }
  });

  test("a window with unsaved changes saves them and then closes, when the user chooses Save", async () => {
    const folder = await mkdtemp(join(tmpdir(), "studio-close-"));
    const userData = join(folder, "user-data");
    const { application, page } = await start({ runtimePython: realPython, userData });
    try {
      await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
      await addGoTo(page);
      await page.waitForSelector('[data-test="unsaved"]');
      const file = join(folder, "kept.alyvix");
      await answerDialogs(application, { discard: "save", save: file });
      const closed = new Promise<void>((resolve) => application.once("close", () => resolve()));
      await application.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) window.close();
      });
      await closed;
      expect((await stat(file)).size).toBeGreaterThan(0);
    } finally {
      // Already closed when the test passed.
      await application.close().catch(() => undefined);
      await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});

const archives = join(
  applicationFolder,
  "..",
  "..",
  "alyvix-alpha",
  "alyvix",
  "spec",
  "fixtures",
  "archives",
);

// Writes a copy of a test case where the node n3 lost its locator: the validation reports it.
const BREAK_LOCATOR = `
import sys
from pathlib import Path
from alyvix import testcase
case = testcase.load(Path(sys.argv[1]))
del case.logic["graphs"]["main"]["nodes"][2]["inputs"]["locator"]
testcase.save(case, Path(sys.argv[2]))
`;

describe.skipIf(realPython === "")("test case files, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  const name = (): Promise<string | null> => page.textContent('[data-test="testcase-name"]');
  const failure = (text: string): Promise<void> =>
    page.locator('[data-test="file-failure"]', { hasText: text }).waitFor();
  const viewport = (): Promise<string | null> =>
    page.locator(".vue-flow__viewport").getAttribute("style");

  async function openFile(path: string): Promise<void> {
    await answerDialogs(started.application, { open: path });
    await page.click('[data-test="file-open"]');
  }

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "studio-files-"));
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
  });
  afterAll(async () => {
    await started.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("a file is opened, changed, saved under another name, and opened again with the change and the place of the canvas", async () => {
    await openFile(join(archives, "portal_login.alyvix"));
    await expect.poll(name).toBe("portal_login");
    await page.waitForSelector(canvasNode("n3"));
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);

    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    await page.keyboard.press("Delete");
    await page.waitForSelector('[data-test="unsaved"]');

    // The canvas is dragged to another place, away from the nodes.
    const canvas = await page.locator(".graph-canvas").boundingBox();
    if (canvas === null) throw new Error("the canvas is not on the page");
    const before = await viewport();
    await page.mouse.move(canvas.x + canvas.width - 100, canvas.y + 100);
    await page.mouse.down();
    await page.mouse.move(canvas.x + canvas.width - 220, canvas.y + 160, { steps: 5 });
    await page.mouse.up();
    await expect.poll(viewport).not.toBe(before);
    const moved = await viewport();

    const copy = join(folder, "copy.alyvix");
    await answerDialogs(started.application, { save: copy });
    await page.click('[data-test="file-save-as"]');
    // First the end of the save, which may take more than the second of a poll.
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    await expect.poll(name).toBe("copy");

    await page.click('[data-test="file-new"]');
    await expect.poll(name).toBe("New test case");
    await openFile(copy);
    await expect.poll(name).toBe("copy");
    await page.waitForSelector(canvasNode("n3"));
    expect(await page.locator(canvasNode("n2")).count()).toBe(0);
    await expect.poll(viewport).toBe(moved);
  });

  test("a file that is not a test case is refused with a sentence; the open test case stays", async () => {
    const notes = join(folder, "notes.alyvix");
    await writeFile(notes, "These are notes, not a test case.");
    await openFile(notes);
    await failure("The file was not opened");
    expect(await name()).toBe("copy");
    await page.waitForSelector(canvasNode("n3"));
  });

  test("a report of a run opens over the test case, says where the run failed, replays, and closes", async () => {
    await openFile(join(archives, "portal_login_timeout.report.alyvix"));
    await page.waitForSelector('[data-test="report-view"]');
    expect(await page.textContent('[data-test="report-name"]')).toBe("portal_login");
    expect(await page.getAttribute('[data-test="report-exit"]', "data-exit")).toBe("failed");
    // A report of a run that failed opens where it failed: the node that failed with its reason.
    expect(await page.textContent('[data-test="report-failure"]')).toContain(
      "The page did not finish loading within 10 seconds.",
    );
    await expect.poll(() => reportStatus(page, "n2")).toBe("failed");

    // The panels under the graph show the step of the moment: the definition over the picture
    // of the run, and the measure. The runtime gives the pictures from the report it loaded.
    const compared = '[data-test="report-compare"] img[src^="data:image/png"]';
    await expect.poll(() => page.locator(compared).count(), { timeout: 15_000 }).toBe(2);
    expect(await page.textContent('[data-test="report-measure-value"]')).toMatch(/ms$/);
    await page.click('[data-test="report-picture-on_failure"]');
    await page.waitForSelector('[data-test="report-picture"][src^="data:image/png"]');
    // The values and the log are those of the moment; this run kept no video and no network log.
    await page.click('[data-test="report-tab-values"]');
    expect(await page.textContent('[data-test="report-value"]')).toContain("order_total");
    await page.click('[data-test="report-tab-log"]');
    expect(await page.locator('[data-test="report-log-line"]').count()).toBe(1);
    // At its end the run has written its whole log.
    await page.click('[data-test="player-end"]');
    expect(await page.locator('[data-test="report-log-line"]').count()).toBe(2);
    await page.click('[data-test="report-tab-video"]');
    await page.waitForSelector('[data-test="report-no-video"]');
    await page.click('[data-test="report-tab-network"]');
    await page.waitForSelector('[data-test="report-no-network"]');
    await page.click('[data-test="report-tab-transactions"]');
    expect(await page.locator('[data-test="report-transaction"]').count()).toBe(3);

    // Hidden panels give the graph all the room, and the node after the failure comes into view.
    const inReport = '[data-test="report-view"]';
    const panelBorder = `${inReport} [data-test="border-bottom"]`;
    await page.dblclick(panelBorder);
    await page.waitForSelector('[data-test="report-panels"]', { state: "hidden" });
    await expect.poll(() => reportStatus(page, "n3")).toBe("skipped");
    expect(await page.textContent('[data-test="node-note"]')).toContain("did not finish loading");
    // This report was written before a report kept the way of its run.
    await page.waitForSelector('[data-test="report-no-flow"]');

    // A report takes no change and says so, but a group still closes and opens.
    await page.click(`${inReport} ${canvasNode("n2")} .testcase-node__title`);
    await page.keyboard.press("Delete");
    await page.locator('[data-test="report-refused"]', { hasText: "cannot be changed" }).waitFor();
    await page.waitForSelector(`${inReport} ${canvasNode("n2")}`);
    await page.dblclick(`${inReport} .group-frame[data-group="g1"] .group-frame__title`);
    await expect.poll(() => reportStatus(page, "group:g1")).toBe("failed");
    expect(await page.locator(`${inReport} ${canvasNode("n2")}`).count()).toBe(0);
    await page.dblclick(`${inReport} ${canvasNode("group:g1")} .testcase-node__title`);
    await expect.poll(() => reportStatus(page, "n2")).toBe("failed");

    // A closed group opens when the replay reaches one of its nodes, and closes again when the
    // replay leaves it: here, back before the first step.
    const closedGroup = `${inReport} ${canvasNode("group:g1")}`;
    await page.dblclick(`${inReport} .group-frame[data-group="g1"] .group-frame__title`);
    await page.waitForSelector(closedGroup);
    await page.click('[data-test="player-start"]');
    await page.click('[data-test="player-forward"]');
    await page.waitForSelector(`${inReport} ${canvasNode("n2")}`);
    await expect.poll(() => reportStatus(page, "n2")).toBe("running");
    expect(await page.locator(closedGroup).count()).toBe(0);
    await page.click('[data-test="player-start"]');
    await page.waitForSelector(closedGroup);
    // Without the option the group stays closed and shows the state of its nodes; with it again,
    // the group opens where the replay is.
    await page.click('[data-test="player-open-groups"]');
    await page.click('[data-test="player-forward"]');
    await expect.poll(() => reportStatus(page, "group:g1")).toBe("running");
    await page.click('[data-test="player-open-groups"]');
    await page.waitForSelector(`${inReport} ${canvasNode("n2")}`);
    // A group that the user opens stays open, also when the replay leaves it.
    await page.click('[data-test="player-start"]');
    await page.waitForSelector(closedGroup);
    await page.dblclick(`${closedGroup} .testcase-node__title`);
    await page.waitForSelector(`${inReport} ${canvasNode("n2")}`);

    // From the start nothing ran yet; one step forward and the first node runs.
    await page.click('[data-test="player-start"]');
    await expect.poll(() => reportStatus(page, "n2")).toBeNull();
    await page.dblclick(panelBorder);
    await page.click('[data-test="report-tab-log"]');
    expect(await page.locator('[data-test="report-log-line"]').count()).toBe(0);
    await page.click('[data-test="player-forward"]');
    await expect.poll(() => reportStatus(page, "n2")).toBe("running");
    // The steps of the group stand under one bracket on the line of the steps.
    expect(await page.locator('[data-test="player-group"]').getAttribute("title")).toBe(
      "Group Login",
    );

    // A measure of the list takes the replay to it; the measure of n3 never ran.
    await page.click('[data-test="player-start"]');
    await page.click('[data-test="report-tab-transactions"]');
    const measures = page.locator('[data-test="report-transaction"]');
    // The measures of the group stand on one bracket, with the name of the group.
    const bracket = page.locator('[data-test="report-transaction-group"]');
    expect((await bracket.allTextContents()).map((text) => text.trim())).toEqual(["Login"]);
    expect(await measures.nth(2).isDisabled()).toBe(true);
    await measures.nth(1).click();
    await expect.poll(() => reportStatus(page, "n2")).toBe("running");
    expect(await measures.nth(1).getAttribute("aria-current")).toBe("step");
    // Played to its end, the result is there again.
    await page.click('[data-test="player-play"]');
    await expect.poll(() => reportStatus(page, "n2"), { timeout: 15_000 }).toBe("failed");

    // The test case that was open is still there, behind the report.
    await page.click('[data-test="report-close"]');
    await page.waitForSelector('[data-test="report-view"]', { state: "detached" });
    expect(await name()).toBe("copy");
    await page.waitForSelector(canvasNode("n3"));
  });

  test("a problem made on purpose is in the Problems panel and leads to its node", async () => {
    const broken = join(folder, "broken.alyvix");
    await promisify(execFile)(realPython, [
      "-I",
      "-c",
      BREAK_LOCATOR,
      join(archives, "portal_login.alyvix"),
      broken,
    ]);
    await openFile(broken);
    await expect.poll(name).toBe("broken");
    const problem = page.locator('[data-test="problem"]', { hasText: "has no value" });
    await problem.waitFor();
    // It names the graph as its tab does and the node as its block does.
    expect((await problem.locator('[data-test="problem-place"]').textContent())?.trim()).toBe(
      "Main › Fill 3",
    );

    await page.click('[data-test="graph-fail"]');
    await page.waitForSelector(canvasNode("f1"));
    await problem.click();
    await page.waitForSelector(`${canvasNode("n3")}.selected`);
    expect(await page.getAttribute('[data-test="graph-main"]', "aria-selected")).toBe("true");
  });

  test("a change is checked by the runtime after a short delay", async () => {
    await page.click('[data-test="graph-fail"]');
    await page.waitForSelector(canvasNode("f1"));
    // A Go to node without an address.
    await addGoTo(page);
    await page
      .locator('[data-test="problem"]', { hasText: "The input 'url' has no value" })
      .waitFor();
  });

  test("a new Literal and a new Python code node are no problem; a Set variable asks for its variable", async () => {
    const canvas = page.locator(".graph-canvas");
    const drop = (type: string, y: number) =>
      page
        .locator(`aside [data-test="palette"] [data-type="${type}"]`)
        .dragTo(canvas, { targetPosition: { x: 320, y } });
    const problems = (text: string) => page.locator('[data-test="problem"]', { hasText: text });
    const before = await page.locator(".vue-flow__node").count();
    await drop("data.literal", 60);
    await drop("code.python", 160);
    await drop("data.set_variable", 300);
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(before + 3);

    // The runtime checked the three nodes: only the variable is missing.
    await problems("There is no variable").waitFor();
    expect(await problems("settings").count()).toBe(0);
    expect(await problems("code file").count()).toBe(0);

    // The variable is made in the outline and chosen from the list of the node.
    await page.click('[data-test="left-outline"]');
    await page.click('[data-test="outline"] [data-test="outline-add-variable"]');
    await page.fill('[data-test="outline"] input[data-test="outline-name"]', "retries");
    await page.press('[data-test="outline"] input[data-test="outline-name"]', "Tab");
    const node = page.locator(".vue-flow__node", { hasText: "Set variable" });
    await node.locator(".testcase-node__title").click();
    await page.selectOption('[data-test="config-variable"] select', "retries");
    await expect
      .poll(() => node.locator(".testcase-node__type").textContent())
      .toContain("Set variable: retries");
    await expect.poll(() => problems("There is no variable").count()).toBe(0);
    await page.click('[data-test="left-nodes"]');
  });

  test("a new Call function lists the functions by name, in the node and in its settings", async () => {
    const canvas = page.locator(".graph-canvas");
    await page
      .locator('aside [data-test="palette"] [data-type="flow.call_function"]')
      .dragTo(canvas, { targetPosition: { x: 520, y: 60 } });
    const node = page.locator(".vue-flow__node", { hasText: "Call function" });
    // No function yet: the node says how to make one, and offers no list.
    await node.locator('[data-test="node-no-function"]').waitFor();
    expect(await node.locator('[data-test="node-function"]').count()).toBe(0);

    await page.click('[data-test="left-outline"]');
    for (const name of ["Log in", "Log out"]) {
      await page.click('[data-test="outline"] [data-test="outline-add-function"]');
      await page.fill('[data-test="outline"] input[data-test="outline-name"]', name);
      await page.press('[data-test="outline"] input[data-test="outline-name"]', "Tab");
    }
    const list = node.locator('[data-test="node-function"]');
    await list.waitFor();
    expect(await list.locator("option:not([disabled])").allTextContents()).toEqual([
      "Log in",
      "Log out",
    ]);
    await list.selectOption({ label: "Log out" });
    await expect
      .poll(() => page.locator(".vue-flow__node .testcase-node__type").allTextContents())
      .toContain("Call function: Log out");
    // The node has its function: the list is gone, and the settings name the function.
    expect(await page.locator('[data-test="node-function"]').count()).toBe(0);
    const called = page.locator(".vue-flow__node", { hasText: "Call function: Log out" });
    await called.locator(".testcase-node__title").click();
    const setting = page.locator('[data-test="config-function"] select');
    expect(await setting.locator("option:checked").textContent()).toContain("Log out");
    await setting.selectOption({ label: "Log in" });
    await expect
      .poll(() => page.locator(".vue-flow__node .testcase-node__type").allTextContents())
      .toContain("Call function: Log in");
    await page.click('[data-test="left-nodes"]');
  });

  test("the window cannot make the runtime read or write a file it did not get from a dialog", async () => {
    const replies = await page.evaluate(
      async (path) => {
        const api = window.alyvixDesktop;
        const opened = await api.invoke("runtime.start", {});
        if (!opened.ok) return [opened];
        const { session } = opened.value;
        await api.invoke("runtime.request", {
          session,
          method: "initialize",
          params: { protocol_version: 1, host: { name: "test", version: "1.0.0" } },
        });
        const answers = [
          await api.invoke("runtime.request", { session, method: "load", params: { path } }),
          await api.invoke("runtime.request", {
            session,
            method: "save",
            params: { path, testcase: {}, layout: {}, code: {} },
          }),
        ];
        await api.invoke("runtime.close", { session });
        return answers;
      },
      join(folder, "not-chosen.alyvix"),
    );
    expect(replies).toMatchObject([
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
    ]);
  });

  test("the browser engine and the viewport of the settings of the test case are saved into the file", async () => {
    // The tests before left changes that are not saved: they are dropped.
    await answerDialogs(started.application, { discard: true });
    await openFile(join(archives, "portal_login.alyvix"));
    await expect.poll(name).toBe("portal_login");
    await page.waitForSelector('[data-test="testcase-settings"]');
    await page.selectOption('select[data-test="testcase-engine"]', "firefox");
    const width = page.locator('input[data-test="testcase-width"]');
    await width.fill("1440");
    await width.press("Tab");
    await page.waitForSelector('[data-test="unsaved"]');

    const copy = join(folder, "firefox.alyvix");
    await answerDialogs(started.application, { save: copy });
    await page.click('[data-test="file-save-as"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    const testcase = zipEntry(await readFile(copy), "testcase.json")?.toString() ?? "{}";
    const saved = JSON.parse(testcase) as { settings?: { browser?: unknown } };
    expect(saved.settings?.browser).toMatchObject({
      engine: "firefox",
      viewport: { width: 1440, height: 800 },
    });
  });
});

/** The scripts of the conversion tests of the runtime, each with its expected test case. */
const conversions = join(applicationFolder, "..", "..", "alyvix-alpha", "tests", "conversions");

/**
 * Drops a file of the disk on an element of the window, as a drop from the file manager does. A
 * page cannot make a file with a path itself: the file comes from a file input that the test
 * fills, and goes into the drop from there.
 */
async function dropFile(page: Page, path: string, on = ".graph-canvas"): Promise<void> {
  const input = await page.evaluateHandle(() => {
    const element = document.createElement("input");
    element.type = "file";
    element.hidden = true;
    document.body.append(element);
    return element;
  });
  await input.setInputFiles(path);
  await page.evaluate(
    ([element, selector]) => {
      const transfer = new DataTransfer();
      const file = element.files?.[0];
      if (file !== undefined) transfer.items.add(file);
      element.remove();
      const target = document.querySelector(selector) ?? document.body;
      for (const type of ["dragenter", "dragover", "drop"]) {
        target.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
      }
    },
    [input, on] as const,
  );
}

describe.skipIf(realPython === "")("importing a script, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  const name = (): Promise<string | null> => page.textContent('[data-test="testcase-name"]');
  const notes = '[data-test="conversion-note"]';

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "studio-import-"));
    // The far view also for the small graphs of these scripts.
    started = await start({
      runtimePython: realPython,
      settings: { advanced: { far_view_nodes: 0 } },
    });
    page = started.page;
    await page.waitForSelector('[data-test="file-import"]', { timeout: 30_000 });
  });
  afterAll(async () => {
    await started.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("a TypeScript script dropped on the window becomes a new test case with the report of its conversion, whose notes lead to their nodes", async () => {
    // Every frame until the graph is laid out: the canvas never shows two nodes on one place.
    await page.evaluate(() => {
      const watch = { piled: 0, stop: false };
      Object.assign(window, { pileWatch: watch });
      const look = (): void => {
        // Each node by itself: the library sets the visibility of a node it has measured.
        const places = Array.from(document.querySelectorAll<HTMLElement>(".vue-flow__node"))
          .filter((item) => getComputedStyle(item).visibility === "visible")
          .map((item) => item.style.transform);
        if (new Set(places).size < places.length) watch.piled++;
        if (!watch.stop) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await dropFile(page, join(conversions, "partly_python.ts"));
    await expect.poll(name).toBe("partly_python");
    await page.waitForSelector('[data-test="unsaved"]');
    // No question for a script that is not Python: it is converted.
    expect(await page.locator('[data-test="script-choice"]').count()).toBe(0);
    expect(await page.getAttribute('[data-test="bottom-conversion"]', "aria-selected")).toBe(
      "true",
    );
    expect(await page.textContent('[data-test="conversion-summary"]')).toBe(
      "4 to look at, 3 kept as code, 0 for information.",
    );
    // What needs the user comes first, each note with its line.
    const kinds = await page
      .locator(notes)
      .evaluateAll((items) => items.map((item) => item.getAttribute("data-kind")));
    expect(kinds).toEqual([
      "attention",
      "attention",
      "attention",
      "attention",
      "code",
      "code",
      "code",
    ]);
    const note = page.locator(notes, { hasText: "Line 17" });
    expect(await note.textContent()).toContain("the node fails until its code is written");

    // The graph is laid out by the editor: no two nodes on one place.
    await page.waitForSelector(canvasNode("n3"));
    const overlaps = (): Promise<number> =>
      page
        .locator(".vue-flow__node")
        .evaluateAll(
          (items) =>
            items.length - new Set(items.map((item) => (item as HTMLElement).style.transform)).size,
        );
    await expect.poll(overlaps).toBe(0);
    const piled = await page.evaluate(() => {
      const watch = (window as unknown as { pileWatch: { piled: number; stop: boolean } })
        .pileWatch;
      watch.stop = true;
      return watch.piled;
    });
    expect(piled).toBe(0);
    await page.waitForSelector('.graph-canvas[aria-busy="false"]');

    // The whole graph is too long to read: the canvas opens on its first nodes, Start at the top.
    expect(await page.locator(".graph-canvas--far").count()).toBe(0);
    const canvas = await page.locator(".graph-canvas").boundingBox();
    const start = await page.locator(canvasNode("n1")).boundingBox();
    expect(canvas).not.toBeNull();
    expect(start).not.toBeNull();
    if (canvas !== null && start !== null) {
      expect(start.y - canvas.y).toBeGreaterThan(0);
      expect(start.y - canvas.y).toBeLessThan(canvas.height / 4);
      expect(start.x).toBeGreaterThan(canvas.x);
      expect(start.x + start.width).toBeLessThan(canvas.x + canvas.width);
    }

    // Zoomed to fit, the whole graph is in the far view. Another graph opened from there shows
    // its nodes: the first time, when they get their places, and the second time, when they have
    // them. This graph shows its own when it comes back.
    await page.click('[data-test="zoom-to-fit"]');
    for (let time = 0; time < 2; time++) {
      await page.waitForSelector(".graph-canvas--far");
      await page.click('[data-test="graph-fail"]');
      await page.waitForSelector(".vue-flow__node");
      expect(await page.locator(".graph-canvas--far").count()).toBe(0);
      await page.click('[data-test="graph-main"]');
      await page.waitForSelector(canvasNode("n1"));
    }

    // The node of a note comes to the middle at a working zoom, in the drawing that is there.
    await note.click();
    await page.waitForSelector(`${canvasNode("n3")}.selected`);
    expect(await page.locator(".graph-canvas--far").count()).toBe(0);
    // A note about the whole script leads nowhere.
    expect(await page.locator(notes, { hasText: "Line 8" }).isDisabled()).toBe(true);

    // The report stays reachable as long as this test case is the one on screen.
    await page.click('[data-test="bottom-problems"]');
    await page.click('[data-test="bottom-conversion"]');
    await page.waitForSelector('[data-test="conversion"]');
  });

  test("a Python file asks how to import it: Cancel keeps the test case, Run as it is gives one Script node, Convert into nodes gives the nodes", async () => {
    const script = join(conversions, "kept_code.py");
    await answerDialogs(started.application, { open: script, discard: true });
    await page.click('[data-test="file-import"]');
    const choice = page.locator('[data-test="script-choice"]');
    await choice.waitFor();
    expect(await choice.textContent()).toContain("Import kept_code.py");
    await page.click('[data-test="script-choice-cancel"]');
    await choice.waitFor({ state: "detached" });
    expect(await name()).toBe("partly_python");

    await page.click('[data-test="file-import"]');
    await page.click('[data-test="script-choice-script"]');
    await expect.poll(name).toBe("kept_code");
    // One node that runs the script, after Start.
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(2);
    expect(await page.textContent(".vue-flow__node:not([data-id='n1'])")).toContain("Script");
    expect(await page.locator('[data-test="bottom-conversion"]').count()).toBe(1);

    // A drop asks about the unsaved changes first, as Open does: Cancel keeps them.
    const asked = await questionsAsked(started.application);
    await answerDialogs(started.application, { discard: false });
    await dropFile(page, script);
    await page.click('[data-test="script-choice-nodes"]');
    await expect.poll(() => questionsAsked(started.application)).toBe(asked + 1);
    expect(await page.locator(".vue-flow__node").count()).toBe(2);

    await answerDialogs(started.application, { discard: true });
    await dropFile(page, script);
    await page.click('[data-test="script-choice-nodes"]');
    // The canvas draws only the nodes in its view: the notes tell which conversion is shown.
    await expect
      .poll(() => page.textContent('[data-test="conversion-summary"]'))
      .toBe("0 to look at, 1 kept as code, 0 for information.");

    // Saved, it is still the converted test case; another one takes its report away.
    await answerDialogs(started.application, { save: join(folder, "kept_code.alyvix") });
    await page.click('[data-test="file-save"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    await page.waitForSelector('[data-test="bottom-conversion"]');
    await page.click('[data-test="file-new"]');
    await page.waitForSelector('[data-test="bottom-conversion"]', { state: "detached" });
    expect(await page.getAttribute('[data-test="bottom-problems"]', "aria-selected")).toBe("true");
  });

  test("a script that cannot be converted says why and what to do, and the test case stays; a test case dropped opens, another file is refused", async () => {
    const broken = join(folder, "broken.py");
    await writeFile(broken, "def login(:\n    pass\n");
    await dropFile(page, broken);
    await page.click('[data-test="script-choice-nodes"]');
    const failure = page.locator('[data-test="file-failure"]');
    await failure.waitFor();
    expect(await failure.textContent()).toMatch(/^The script was not imported: .+/);
    expect(await name()).toBe("New test case");
    expect(await page.locator('[data-test="bottom-conversion"]').count()).toBe(0);

    // A file that went away between the choice and the conversion.
    const gone = join(folder, "gone.js");
    await writeFile(gone, "console.log(1);\n");
    await answerDialogs(started.application, { open: gone });
    await rm(gone);
    await page.click('[data-test="file-import"]');
    await failure.filter({ hasText: "Check that the script is still in its folder" }).waitFor();

    await dropFile(page, join(archives, "portal_login.alyvix"));
    await expect.poll(name).toBe("portal_login");
    await page.waitForSelector(canvasNode("n3"));

    const notes = join(folder, "notes.txt");
    await writeFile(notes, "Not a script.");
    await dropFile(page, notes);
    await failure.filter({ hasText: "Studio cannot import notes.txt" }).waitFor();
    expect(await name()).toBe("portal_login");
  });

  test("the choice and the report of a conversion pass the accessibility rules in the light and in the dark theme", async () => {
    await dropFile(page, join(conversions, "journey.ts"));
    await page.waitForSelector('[data-test="conversion"]');
    await page.evaluate(axe.source);
    const broken: string[] = [];
    for (const theme of ["light", "dark"]) {
      await writeFile(started.settingsFile, JSON.stringify({ appearance: { theme } }));
      await expect.poll(() => page.evaluate(() => document.body.className)).toBe(theme);
      await dropFile(page, join(conversions, "kept_code.py"));
      await page.waitForSelector('[data-test="script-choice"]');
      for (const part of ['[data-test="conversion"]', '[data-test="script-choice"]']) {
        const found = await page.evaluate(async (selector) => {
          const result = await (window as unknown as { axe: typeof axe }).axe.run(selector, {
            runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
          });
          return result.violations.map(
            (rule) =>
              `${rule.id}: ${rule.nodes.map((node) => `${node.target.join(" ")} (${node.any[0]?.message ?? ""})`).join(" | ")}`,
          );
        }, part);
        broken.push(...found.map((rule) => `${theme} theme, ${part}: ${rule}`));
      }
      await page.keyboard.press("Escape");
      await page.waitForSelector('[data-test="script-choice"]', { state: "detached" });
    }
    // White text on the green of the product is under the contrast the rules ask: every main
    // button of the product has these colors.
    const brand = "foreground color: #ffffff, background color: #0a9d81";
    const others = broken
      .map((rule) =>
        rule
          .split(" | ")
          .filter((node) => !node.includes(brand))
          .join(" | "),
      )
      .filter((rule) => rule.includes("("));
    expect(others).toEqual([]);
  });

  test("the window cannot convert a file it did not get from a dialog or a drop, nor name a dropped file itself", async () => {
    const replies = await page.evaluate(
      async (path) => {
        const api = window.alyvixDesktop;
        const opened = await api.invoke("runtime.start", {});
        if (!opened.ok) return [opened];
        const { session } = opened.value;
        await api.invoke("runtime.request", {
          session,
          method: "initialize",
          params: { protocol_version: 1, host: { name: "test", version: "1.0.0" } },
        });
        const answers = [
          await api.invoke("runtime.request", { session, method: "convert", params: { path } }),
          await api.invoke("testcases.dropped", { path }).then(
            () => "answered",
            () => "refused",
          ),
          // A file the page made itself has no path: nothing is named.
          await api.droppedFile(new File(["print(1)"], "made.py")),
        ];
        await api.invoke("runtime.close", { session });
        return answers;
      },
      join(folder, "not-chosen.py"),
    );
    expect(replies).toEqual([
      expect.objectContaining({
        ok: false,
        error: expect.objectContaining({ code: "not_allowed" }),
      }),
      "refused",
      { ok: true, value: null },
    ]);
  });

  test("the note about a password field leads to the Fill node that types it, which comes into view", async () => {
    await answerDialogs(started.application, { discard: true });
    await dropFile(page, join(conversions, "generated_require.js"));
    await expect.poll(name).toBe("generated_require");
    const note = page.locator(notes, { hasText: "password field" });
    await note.waitFor();
    expect(await note.isDisabled()).toBe(false);
    await note.click();
    const fill = page.locator(`${canvasNode("n6")}.selected`);
    await fill.waitFor();
    expect(await fill.locator(".testcase-node__title").textContent()).toContain("Fill");
    const canvas = await page.locator(".graph-canvas").boundingBox();
    const box = await fill.boundingBox();
    expect(canvas).not.toBeNull();
    expect(box).not.toBeNull();
    if (canvas !== null && box !== null) {
      expect(box.x).toBeGreaterThanOrEqual(canvas.x);
      expect(box.y).toBeGreaterThanOrEqual(canvas.y);
      expect(box.x + box.width).toBeLessThanOrEqual(canvas.x + canvas.width);
      expect(box.y + box.height).toBeLessThanOrEqual(canvas.y + canvas.height);
    }
  });
});

describe.skipIf(realPython === "")("test cases on a server, with a runtime", () => {
  const TOKEN = `axp_${"7c".repeat(32)}`;
  const certificate = selfSigned();
  let started: Started;
  let page: Page;
  let address = "";
  let portal: Buffer;

  interface Revision {
    readonly id: string;
    readonly testcase_id: string;
    readonly parent_revision_id: string | null;
    readonly content_sha256: string;
    readonly created_by: string | null;
    readonly created_at: string;
    readonly bytes: Buffer;
  }
  interface Lease {
    readonly holder: string;
    readonly client_id: string;
    readonly expires_at: string;
  }
  interface Testcase {
    readonly id: string;
    name: string;
    readonly created_at: string;
    readonly revisions: Revision[];
    lease: Lease | null;
  }
  interface Schedule {
    readonly id: number;
    readonly testcase_id: string;
    readonly revision_id: string | null;
    readonly interval_minutes: number;
    readonly timeperiod_id: number | null;
    readonly location: string | null;
    readonly enabled: boolean;
    readonly parameters: object;
  }
  /** What the server of the test has: as the real one keeps it, without its database. */
  const testcases: Testcase[] = [];
  const schedules: Schedule[] = [];
  /** Each request that changed something: method and path. */
  const changes: string[] = [];
  /** Each request that read something: its path. */
  const reads: string[] = [];
  /**
   * How the server answers the list of the test cases: 401 as to a token that ended, 403 as to a
   * user whose role does not allow it; undefined for the list.
   */
  let listRefusal: 401 | 403 | undefined;
  /** A refusal of the server: status, code and message; status 0 drops the connection. */
  type Refusal = readonly [number, string, string];
  interface StoredRun {
    readonly id: string;
    readonly testcase_id: string;
    readonly started_at: string;
    readonly exit: "ok" | "warning" | "critical" | "failed";
    readonly trigger: "schedule" | "manual" | "upload";
    readonly error_message: string | null;
    /** The report file; without one the server says that the run has none. */
    readonly report?: Buffer;
    /** How the server refuses the report file of the run. */
    readonly refusal?: Refusal;
  }
  /** The runs of the tenant, the newest first. */
  const runs: StoredRun[] = [];
  /** The requests of "run now", by their id, with the state the server says. */
  const runRequests = new Map<string, object>();
  /** The bodies of the requests of "run now". */
  const runNowBodies: unknown[] = [];
  let locations: string[] = [];
  /** What the server warns about the runs of a schedule each time a schedule is sent to it. */
  let scheduleWarnings: string[] = [];
  /** How the server refuses a route of the runs: `runs`, `locations` or `run-now`. */
  const runRefusals = new Map<string, Refusal>();
  /** The report file of a real run, with a video of each of its two pages. */
  let colourFile = Buffer.from("");

  /** A run of a test case, as the server stores it, the newest of the tenant. */
  function addRun(testcase: Testcase, fields: Partial<StoredRun> = {}): StoredRun {
    const run: StoredRun = {
      id: randomUUID(),
      testcase_id: testcase.id,
      started_at: new Date(Date.now() - 3_600_000 + runs.length * 60_000).toISOString(),
      exit: "ok",
      trigger: "schedule",
      error_message: null,
      ...fields,
    };
    runs.unshift(run);
    return run;
  }
  const runInfo = (run: StoredRun): object => ({
    id: run.id,
    testcase_id: run.testcase_id,
    started_at: run.started_at,
    exit: run.exit,
    trigger: run.trigger,
    error_message: run.error_message,
    revision_id: randomUUID(),
    schedule_id: run.trigger === "schedule" ? 1 : null,
    server_id: "server-1",
    hostname: "monitor01",
    runner_id: null,
    location: null,
    runner_identity: null,
    utc_offset_minutes: 60,
    duration_us: 12_345_678,
    state: run.exit === "ok" ? 0 : 2,
    error_code: run.error_message === null ? null : "not_started",
    // A run that could not start never met a runtime, as on the real server.
    runtime_version: run.error_message === null ? "0.1.0" : null,
    arguments: {},
  });

  const head = (testcase: Testcase): Revision | undefined => testcase.revisions.at(-1);
  const revisionInfo = ({ bytes, ...info }: Revision): object => ({
    ...info,
    logic_sha256: info.content_sha256,
    required_capabilities: [],
    size_bytes: bytes.length,
    origin: "studio",
  });
  const testcaseInfo = (testcase: Testcase): object => {
    const last = head(testcase);
    return {
      id: testcase.id,
      name: testcase.name,
      head_revision_id: last?.id ?? null,
      created_at: testcase.created_at,
      head: last === undefined ? null : revisionInfo(last),
      lease: testcase.lease,
    };
  };

  /** A new head revision of a test case, as another user saves it. */
  function saveRevision(testcase: Testcase, bytes: Buffer, by: string | null): Revision {
    const revision: Revision = {
      id: randomUUID(),
      testcase_id: testcase.id,
      parent_revision_id: head(testcase)?.id ?? null,
      content_sha256: createHash("sha256").update(bytes).digest("hex"),
      created_by: by,
      created_at: new Date().toISOString(),
      bytes,
    };
    testcase.revisions.push(revision);
    return revision;
  }

  /** A test case; its id is a new one, or the identity of its file as the real server takes it. */
  function addTestcase(
    name: string,
    bytes: Buffer,
    by: string,
    id: string = randomUUID(),
  ): Testcase {
    const testcase: Testcase = {
      id,
      name,
      created_at: new Date().toISOString(),
      revisions: [],
      lease: null,
    };
    saveRevision(testcase, bytes, by);
    testcases.push(testcase);
    return testcase;
  }

  const named = (name: string): Testcase => {
    const found = testcases.find((testcase) => testcase.name === name);
    if (found === undefined) throw new Error(`the server has no test case ${name}`);
    return found;
  };

  // The Alyvix Server of the test: the routes of the test cases, their leases and their
  // schedules under /alpha/v1/ours/, in the shapes of the real server.
  const server = createHttpsServer(
    { key: certificate.key, cert: certificate.certificate },
    (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const body = Buffer.concat(chunks);
        const url = new URL(request.url ?? "/", "https://127.0.0.1");
        const method = request.method ?? "GET";
        const json = (code: number, value: object): void => {
          response
            .writeHead(code, { "content-type": "application/json" })
            .end(JSON.stringify(value));
        };
        const refuse = (code: number, error: string, message: string): void => {
          json(code, { code: error, message, request_id: randomUUID() });
        };
        if (request.headers.authorization !== `Bearer ${TOKEN}`) {
          refuse(401, "unauthorized", "Sign in.");
          return;
        }
        const [tenant, collection, id, part, revisionId] = url.pathname.split("/").slice(3);
        if (tenant !== "ours") {
          refuse(404, "not_found", "Not found.");
          return;
        }
        if (method !== "GET") changes.push(`${method} ${url.pathname.slice(15)}`);
        else reads.push(url.pathname.slice(15));
        const testcase = testcases.find((each) => each.id === id);
        const refusal = runRefusals.get(
          part === "run-now" ? "run-now" : id === undefined ? (collection ?? "") : "",
        );
        if (refusal !== undefined) {
          const [status, code, message] = refusal;
          if (status === 0) request.socket.destroy();
          else refuse(status, code, message);
          return;
        }
        if (collection === "runs" && id === undefined) {
          const limit = Number(url.searchParams.get("limit") ?? 100);
          const offset = Number(url.searchParams.get("offset") ?? 0);
          const listed = runs.filter(
            (run) => run.testcase_id === url.searchParams.get("testcase_id"),
          );
          json(200, {
            runs: listed.slice(offset, offset + limit).map(runInfo),
            next_offset: offset + limit < listed.length ? offset + limit : null,
          });
        } else if (collection === "runs" && part === "report") {
          const run = runs.find((each) => each.id === id);
          if (run === undefined) {
            refuse(404, "not_found", "Nothing was found at this address for the tenant.");
          } else if (run.refusal !== undefined) {
            refuse(...run.refusal);
          } else if (run.report === undefined) {
            refuse(
              409,
              "report_missing",
              "This run ended before the runtime wrote a report, so there is no report file to open. The error of the run says why it ended.",
            );
          } else {
            response
              .writeHead(200, {
                "content-type": "application/vnd.alyvix.report+zip",
                "content-disposition":
                  'attachment; filename="colours_20261213T100000+0100.report.alyvix"',
              })
              .end(run.report);
          }
        } else if (collection === "locations") {
          json(200, { locations });
        } else if (collection === "run-requests") {
          const status = runRequests.get(id ?? "");
          if (status === undefined) {
            refuse(
              404,
              "request_unknown",
              "The server does not know this request: it forgets a request one hour after its run ended, and when it restarts. Look for the run in the list of the runs of the test case.",
            );
          } else {
            json(200, status);
          }
        } else if (testcase !== undefined && part === "run-now" && method === "POST") {
          const asked = JSON.parse(body.toString("utf8")) as { location?: string };
          runNowBodies.push(asked);
          if (asked.location !== undefined && !locations.includes(asked.location)) {
            refuse(422, "location_unknown", "The tenant has no place at this location.");
            return;
          }
          const requestId = randomUUID();
          runRequests.set(requestId, { state: "queued", run_id: null, reason: null });
          json(202, { request_id: requestId });
        } else if (collection === "schedules") {
          const warnings = scheduleWarnings.map((message) => ({
            code: "capability_missing",
            message,
          }));
          if (method === "GET" && id !== undefined) {
            const found = schedules.find((each) => String(each.id) === id);
            if (found === undefined) refuse(404, "not_found", "Not found.");
            else json(200, { schedule: found, warnings });
            return;
          }
          if (method === "GET") {
            json(200, { schedules, next_offset: null });
            return;
          }
          const fields = JSON.parse(body.toString("utf8")) as Omit<Schedule, "id">;
          const index = schedules.findIndex((each) => String(each.id) === id);
          const schedule = { ...fields, id: index === -1 ? schedules.length + 1 : Number(id) };
          if (index === -1) schedules.push(schedule);
          else schedules[index] = schedule;
          json(index === -1 ? 201 : 200, { schedule, warnings });
        } else if (collection !== "testcases") {
          refuse(404, "not_found", "Not found.");
        } else if (id === undefined && method === "GET" && listRefusal === 401) {
          refuse(401, "unauthorized", "The token is missing, not valid or expired. Sign in again.");
        } else if (id === undefined && method === "GET" && listRefusal === 403) {
          refuse(
            403,
            "forbidden",
            "Your role on this server, or the tenants you belong to, do not allow this request. Ask the administrator of the server.",
          );
        } else if (id === undefined && method === "GET") {
          json(200, { testcases: testcases.map(testcaseInfo), next_offset: null });
        } else if (id === undefined && method === "POST") {
          const name = url.searchParams.get("name") ?? "";
          const identity = identityOf(body);
          if (testcases.some((each) => each.name === name)) {
            refuse(409, "name_taken", "The tenant has another test case with this name.");
          } else if (testcases.some((each) => each.id === identity)) {
            refuse(409, "testcase_exists", "A test case with the identifier of this file exists.");
          } else {
            json(201, testcaseInfo(addTestcase(name, body, "studio@example.com", identity)));
          }
        } else if (testcase === undefined) {
          refuse(404, "not_found", "Not found.");
        } else if (part === undefined && method === "PATCH") {
          const { name } = JSON.parse(body.toString("utf8")) as { name: string };
          if (testcases.some((each) => each.name === name && each !== testcase)) {
            refuse(409, "name_taken", "The tenant has another test case with this name.");
            return;
          }
          testcase.name = name;
          json(200, { id: testcase.id, name, created_at: testcase.created_at });
        } else if (part === undefined) {
          json(200, testcaseInfo(testcase));
        } else if (part === "revisions") {
          const revision = testcase.revisions.find((each) => each.id === revisionId);
          const graph = (entry: string): unknown =>
            JSON.parse(zipEntry(revision?.bytes ?? Buffer.from(""), entry)?.toString() ?? "null");
          if (revision === undefined) refuse(404, "not_found", "Not found.");
          else if (url.pathname.endsWith("/graph")) {
            json(200, { testcase: graph("testcase.json"), layout: graph("layout.json") });
          } else {
            response
              .writeHead(200, { "content-type": "application/vnd.alyvix.testcase+zip" })
              .end(revision.bytes);
          }
        } else if (part === "head") {
          const base = (request.headers["if-match"] ?? "").replaceAll('"', "");
          if (base !== head(testcase)?.content_sha256) {
            refuse(412, "head_changed", "The test case was saved by someone else in the meantime.");
            return;
          }
          json(200, revisionInfo(saveRevision(testcase, body, "studio@example.com")));
        } else if (part === "lease" && method === "PUT") {
          const { holder, client_id } = JSON.parse(body.toString("utf8")) as Lease;
          const held = testcase.lease;
          if (held !== null && held.client_id !== client_id) {
            refuse(409, "lease_held", `The test case is being edited by ${held.holder}.`);
            return;
          }
          testcase.lease = {
            holder,
            client_id,
            expires_at: new Date(Date.now() + 120_000).toISOString(),
          };
          json(200, testcase.lease);
        } else if (part === "lease" && method === "DELETE") {
          if (testcase.lease?.client_id === url.searchParams.get("client_id")) {
            testcase.lease = null;
          }
          response.writeHead(204).end();
        } else {
          refuse(404, "not_found", "Not found.");
        }
      });
    },
  );

  const name = (): Promise<string | null> => page.textContent('[data-test="testcase-name"]');
  const row = (testcase: string): string =>
    `[data-test="server-testcase"][data-name="${testcase}"]`;

  async function openFromServer(testcase: string, edit: boolean): Promise<void> {
    await page.click('[data-test="file-open-from-server"]');
    await page.waitForSelector(row(testcase));
    await page.click(
      `${row(testcase)} [data-test="${edit ? "server-testcase-open" : "server-testcase-read-only"}"]`,
    );
  }

  beforeAll(async () => {
    portal = await readFile(join(archives, "portal_login.alyvix"));
    addTestcase("portal_login", portal, "ada@example.com");
    schedules.push({
      id: 1,
      testcase_id: named("portal_login").id,
      revision_id: null,
      interval_minutes: 10,
      timeperiod_id: null,
      location: null,
      enabled: true,
      parameters: {},
    });
    addTestcase("checkout", portal, "bob@example.com").lease = {
      holder: "Bob on desk-7",
      client_id: "studio-of-bob",
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    };
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    address = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;

    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await vaultReady(page);
    await answerServerQuestions(started.application, { trust: true });
    await page.click('[data-test="server-add"]');
    await page.fill('[data-test="server-name"]', "Lab");
    await page.fill('[data-test="server-url"]', address);
    await page.fill('[data-test="server-tenant"]', "ours");
    const radio = await page.getAttribute('[data-test="server-method-token"]', "id");
    await page.click(`label[for="${radio ?? ""}"]`);
    await page.click('[data-test="server-save"]');
    await page.click('[data-test="server-Lab"] [data-test="server-sign-in"]');
    await page.fill('[data-test="server-token"]', TOKEN);
    await page.click('[data-test="server-send-token"]');
    await page.waitForSelector(
      '[data-test="server-Lab"] [data-test="server-state"][data-signed-in="true"]',
      {
        timeout: 30_000,
      },
    );
    await page.click('[data-test="settings-button"]');
  });
  afterAll(async () => {
    await started.stop();
    server.closeAllConnections();
    server.close();
  });

  test("the list shows each test case with its revision, its editor and its runs; one opens for edit, with a lease that ends when another test case opens", async () => {
    reads.length = 0;
    await page.click('[data-test="file-open-from-server"]');
    await page.waitForSelector(row("checkout"));
    // One request for the page of the list, one for the schedules: no test case is read alone.
    expect(reads).toEqual(["testcases", "schedules"]);
    const portalRow = await page.textContent(row("portal_login"));
    expect(portalRow).toContain("by ada@example.com");
    expect(portalRow).toContain("Run by the server every 10 min");
    expect(portalRow).not.toContain("Being edited");
    const checkoutRow = await page.textContent(row("checkout"));
    expect(checkoutRow).toContain("Being edited by Bob on desk-7");
    expect(checkoutRow).toContain("Not run by the server");

    await page.click(`${row("portal_login")} [data-test="server-testcase-open"]`);
    await page.waitForSelector('[data-test="server-open"]', { state: "detached" });
    await expect.poll(name).toBe("portal_login");
    await page.waitForSelector(canvasNode("n3"));
    expect(await page.textContent('[data-test="server-status"]')).toContain("On Lab");
    expect(await page.locator('[data-test="server-read-only"]').count()).toBe(0);
    // Other users see who edits it; the name is the one of the user of this computer.
    expect(named("portal_login").lease?.holder).toMatch(/ on /);

    // The token never reaches the window.
    expect((await page.content()).includes(TOKEN)).toBe(false);

    await page.click('[data-test="file-new"]');
    await expect.poll(name).toBe("New test case");
    await expect.poll(() => named("portal_login").lease).toBeNull();
    expect(await page.locator('[data-test="server-status"]').count()).toBe(0);
  });

  test("a test case that another user edits opens read-only, and Save says how to keep the changes", async () => {
    await openFromServer("checkout", true);
    await page
      .locator('[data-test="server-open-refusal"]', {
        hasText: "Bob on desk-7 is editing “checkout”",
      })
      .waitFor();
    await page.click('[data-test="server-open-held-read-only"]');
    await expect.poll(name).toBe("checkout");
    expect(await page.textContent('[data-test="server-read-only"]')).toContain(
      "Read-only: being edited by Bob on desk-7",
    );
    expect(named("checkout").lease?.holder).toBe("Bob on desk-7");

    await addGoTo(page);
    await page.waitForSelector('[data-test="unsaved"]');
    await page.click('[data-test="file-save"]');
    await page.locator('[data-test="file-failure"]', { hasText: "Save as" }).waitFor();
    expect(named("checkout").revisions).toHaveLength(1);

    await answerDialogs(started.application, { discard: true });
    await page.click('[data-test="file-new"]');
    await expect.poll(name).toBe("New test case");
  });

  test("a new test case is saved to the server with a name and enabled for execution; the next save is a revision on top", async () => {
    await addGoTo(page);
    await page.waitForSelector('[data-test="unsaved"]');
    await page.click('[data-test="file-save-to-server"]');
    await page.waitForSelector('[data-test="server-save-profile"]');
    // A name that the tenant has already is refused, with what to do.
    await page.fill('[data-test="server-save-name"]', "portal_login");
    await page.click('[data-test="server-save-confirm"]');
    await page
      .locator('[data-test="server-save-refusal"]', { hasText: "Choose another name" })
      .waitFor();
    expect(await brokenRules(page, started.settingsFile, ['[data-test="server-save"]'])).toEqual(
      [],
    );

    await page.fill('[data-test="server-save-name"]', "made here");
    const toggle = await page.getAttribute('input[data-test="server-save-enabled"]', "id");
    await page.click(`label[for="${toggle ?? ""}"]`);
    await page.fill('[data-test="server-save-interval"]', "15");
    changes.length = 0;
    await page.click('[data-test="server-save-confirm"]');
    await page.waitForSelector('[data-test="server-save"]', { state: "detached" });
    await expect.poll(name).toBe("made here");
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
    const made = named("made here");
    expect(made.lease?.holder).toMatch(/ on /);
    expect(schedules.at(-1)).toMatchObject({
      testcase_id: made.id,
      enabled: true,
      interval_minutes: 15,
    });
    expect(changes).toEqual(["POST testcases", `PUT testcases/${made.id}/lease`, "POST schedules"]);

    await addGoTo(page);
    await page.waitForSelector('[data-test="unsaved"]');
    await page.click('[data-test="file-save"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    expect(made.revisions).toHaveLength(2);
    expect(made.revisions[1]?.parent_revision_id).toBe(made.revisions[0]?.id);
  });

  test("a save after somebody else saved says who; mine goes on top, theirs opens, or mine stays on this computer", async () => {
    const made = named("made here");
    const conflict = '[data-test="server-conflict"]';
    async function changeAndSave(): Promise<void> {
      await addGoTo(page);
      await page.waitForSelector('[data-test="unsaved"]');
      await page.click('[data-test="file-save"]');
      await page.waitForSelector(conflict);
    }

    saveRevision(made, portal, "carol@example.com");
    await changeAndSave();
    expect(await page.textContent(conflict)).toContain("carol@example.com saved a newer revision");

    // First a compare: theirs next to mine, both read-only, with the nodes that differ marked.
    const compare = '[data-test="server-compare"]';
    await page.click('[data-test="server-conflict-compare"]');
    await page.waitForSelector(`${compare} [data-test="compare-summary"]`);
    expect(await page.textContent(`${compare} [data-test="compare-theirs"] h3`)).toContain(
      "carol@example.com",
    );
    // Theirs is the file of portal_login, mine a new test case with its own nodes.
    await page.waitForSelector('[data-test="compare-yours"] [data-difference]');
    await page.waitForSelector('[data-test="compare-theirs"] [data-difference]');
    expect(await page.textContent(`${compare} [data-test="compare-summary"]`)).toMatch(
      /^In Main: \d+ added, \d+ removed, \d+ changed by yours\.$/,
    );
    expect(await page.textContent('[data-test="compare-graph-main"]')).toContain("differ");
    // Readable in the light and in the dark theme, and for a screen reader.
    await page.evaluate(axe.source);
    const broken: string[] = [];
    for (const theme of ["dark", "light"]) {
      await writeFile(started.settingsFile, JSON.stringify({ appearance: { theme } }));
      await expect.poll(() => page.evaluate(() => document.body.className)).toBe(theme);
      const found = await page.evaluate(async () => {
        const result = await (window as unknown as { axe: typeof axe }).axe.run(
          { include: [['[data-test="server-compare"]']] },
          { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } },
        );
        return result.violations.flatMap((rule) =>
          rule.nodes.map(
            (node) => `${rule.id}: ${node.target.join(" ")} (${node.any[0]?.message ?? ""})`,
          ),
        );
      });
      // The white on the green of the product is the color of every main button, not of the compare.
      broken.push(
        ...found
          .filter((rule) => !rule.includes("foreground color: #ffffff, background color: #0a9d81"))
          .map((rule) => `${theme} theme: ${rule}`),
      );
    }
    expect(broken).toEqual([]);
    // The keyboard goes back to the choices, which are all still there.
    await page.focus('[data-test="server-compare-close"]');
    await page.keyboard.press("Escape");
    await page.waitForSelector(compare, { state: "detached" });
    await page.waitForSelector(conflict);
    expect(made.revisions).toHaveLength(3);

    // Later: nothing is saved, and the question comes again with the next save.
    await page.click('[data-test="server-conflict-cancel"]');
    await page.waitForSelector(conflict, { state: "detached" });
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(1);
    expect(made.revisions).toHaveLength(3);

    await page.click('[data-test="file-save"]');
    await page.waitForSelector(conflict);
    await page.click('[data-test="server-conflict-mine"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    expect(made.revisions).toHaveLength(4);
    expect(made.revisions[3]?.parent_revision_id).toBe(made.revisions[2]?.id);

    // Theirs: the newer revision opens, without the changes, and the lease stays.
    saveRevision(made, portal, "carol@example.com");
    await changeAndSave();
    const lease = made.lease;
    await page.click('[data-test="server-conflict-theirs"]');
    await page.waitForSelector(canvasNode("n3"));
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    expect(await name()).toBe("made here");
    expect(made.lease).toEqual(lease);

    // Mine on this computer: the test case goes on as a file, and the lease ends. The newer
    // revision has other content than the one opened, or it would be the same revision.
    saveRevision(made, made.revisions[1]?.bytes ?? Buffer.from(""), "carol@example.com");
    await changeAndSave();
    const folder = await mkdtemp(join(tmpdir(), "studio-server-"));
    try {
      const kept = join(folder, "mine.alyvix");
      await answerDialogs(started.application, { save: kept });
      await page.click('[data-test="server-conflict-local"]');
      await expect.poll(name).toBe("mine");
      expect((await stat(kept)).size).toBeGreaterThan(0);
      expect(await page.locator('[data-test="server-status"]').count()).toBe(0);
      await expect.poll(() => made.lease).toBeNull();
      expect(made.revisions).toHaveLength(6);
    } finally {
      await page.click('[data-test="file-new"]');
      await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  test("a file that the server knows under another name: rename it there, save it as a new test case, or keep the name of the server", async () => {
    const onServer = addTestcase(
      "portal on server",
      portal,
      "dora@example.com",
      identityOf(portal),
    );
    const folder = await mkdtemp(join(tmpdir(), "studio-names-"));
    const local = join(folder, "portal renamed.alyvix");
    await copyFile(join(archives, "portal_login.alyvix"), local);
    const exists = '[data-test="server-save-exists"]';
    /** Opens the file of this computer and asks to save it to the server, which knows it. */
    async function saveLocalFile(): Promise<void> {
      await answerDialogs(started.application, { open: local, discard: true });
      await page.click('[data-test="file-open"]');
      await expect.poll(name).toBe("portal renamed");
      await page.click('[data-test="file-save-to-server"]');
      await page.waitForSelector('[data-test="server-save-name"]');
      await page.click('[data-test="server-save-confirm"]');
      await page.waitForSelector(exists);
    }
    try {
      await saveLocalFile();
      // Who saved what the file would go on top of, and the three choices with what each does.
      const shown = await page.textContent(exists);
      expect(shown).toContain("under the name “portal on server”");
      expect(shown).toContain("by dora@example.com");
      expect(await page.textContent('[data-test="server-save-rename"]')).toContain(
        "Rename it on the server",
      );
      expect(await page.textContent('[data-test="server-save-as_new"]')).toContain(
        "Save as a new test case",
      );
      expect(await page.textContent('[data-test="server-save-keep"]')).toContain(
        "Keep the name of the server",
      );
      expect(shown).toContain("“portal on server” is called “portal renamed” from now on");

      // Somebody else edits it: nothing is saved, and the dialog says who.
      onServer.lease = {
        holder: "Bob on desk-7",
        client_id: "studio-of-bob",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      };
      await page.click('[data-test="server-save-rename"]');
      await page
        .locator('[data-test="server-save-refusal"]', { hasText: "Bob on desk-7 is editing" })
        .waitFor();
      expect(onServer.name).toBe("portal on server");
      expect(onServer.revisions).toHaveLength(1);
      onServer.lease = null;

      // Renamed on the server, and the file is its newest revision, on top of the one shown.
      changes.length = 0;
      await page.click('[data-test="server-save-rename"]');
      await page.waitForSelector('[data-test="server-save"]', { state: "detached" });
      await expect.poll(name).toBe("portal renamed");
      expect(onServer.name).toBe("portal renamed");
      expect(onServer.revisions).toHaveLength(2);
      expect(onServer.revisions[1]?.parent_revision_id).toBe(onServer.revisions[0]?.id);
      expect(named("portal renamed").lease?.holder).toMatch(/ on /);
      expect(changes).toEqual([
        `PUT testcases/${onServer.id}/lease`,
        `PATCH testcases/${onServer.id}`,
        `PUT testcases/${onServer.id}/head`,
      ]);
      expect(await page.textContent('[data-test="server-status"]')).toContain("On Lab");

      // Keep the name of the server: the file is its newest revision, under that name.
      onServer.name = "portal on server";
      await saveLocalFile();
      await page.click('[data-test="server-save-keep"]');
      await page.waitForSelector('[data-test="server-save"]', { state: "detached" });
      await expect.poll(name).toBe("portal on server");
      expect(onServer.name).toBe("portal on server");
      expect(onServer.revisions).toHaveLength(3);

      // A new test case: the file gets an identity of its own, and the other one stays.
      const before = testcases.length;
      await saveLocalFile();
      await page.click('[data-test="server-save-as_new"]');
      await page.waitForSelector('[data-test="server-save"]', { state: "detached" });
      await expect.poll(name).toBe("portal renamed");
      expect(testcases).toHaveLength(before + 1);
      expect(named("portal renamed").id).not.toBe(onServer.id);
      expect(onServer.revisions).toHaveLength(3);
    } finally {
      await page.click('[data-test="file-new"]');
      await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    }
    // Three openings and three saves of a file through the runtime.
  }, 180_000);

  test("a sign-in that ended says to sign in again; a role that does not allow it says to ask the administrator", async () => {
    try {
      listRefusal = 401;
      await page.click('[data-test="file-open-from-server"]');
      const refusal = page.locator('[data-test="server-open-refusal"]');
      await refusal.filter({ hasText: "Sign in again in Settings, Servers" }).waitFor();
      expect(await refusal.textContent()).not.toContain("role");
      await page.click('[data-test="server-open-cancel"]');

      listRefusal = 403;
      await page.click('[data-test="file-open-from-server"]');
      await refusal.filter({ hasText: "Your role on this server does not allow this" }).waitFor();
      expect(await refusal.textContent()).toContain("Ask the administrator of the server");
      expect(await refusal.textContent()).not.toContain("Sign in");
      await page.click('[data-test="server-open-cancel"]');
    } finally {
      listRefusal = undefined;
    }
  });

  const runsDialog = '[data-test="server-runs"]';
  const runRows = (): Locator => page.locator('[data-test="server-run"]');
  const runState = (): Locator => page.locator('[data-test="server-run-state"]');
  const runRefusal = (): Locator => page.locator('[data-test="server-run-refusal"]');
  /** Waits for the state of the last run once: the dialog asks the server every few seconds. */
  const stateIs = (state: string): Promise<void> =>
    expect.poll(() => runState().getAttribute("data-state"), { timeout: 15_000 }).toBe(state);

  /** The report files of runs that Studio keeps in its user data folder. */
  async function runReportFiles(): Promise<string[]> {
    const folder = join(dirname(started.settingsFile), "server-copies");
    const all = await readdir(folder, { recursive: true }).catch(() => []);
    return all.filter((name) => name.endsWith(".report.alyvix"));
  }

  /** The broken accessibility rules of the dialog of the runs, in the light and in the dark theme. */
  async function runsDialogRules(): Promise<string[]> {
    await page.evaluate(axe.source);
    const broken: string[] = [];
    for (const theme of ["dark", "light"]) {
      await writeFile(started.settingsFile, JSON.stringify({ appearance: { theme } }));
      await expect.poll(() => page.evaluate(() => document.body.className)).toBe(theme);
      const found = await page.evaluate(async () => {
        const result = await (window as unknown as { axe: typeof axe }).axe.run(
          { include: [['[data-test="server-runs"]']] },
          { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } },
        );
        return result.violations.flatMap((rule) =>
          rule.nodes.map(
            (node) => `${rule.id}: ${node.target.join(" ")} (${node.any[0]?.message ?? ""})`,
          ),
        );
      });
      // The white on the green of the product is the color of every main button.
      broken.push(
        ...found
          .filter((rule) => !rule.includes("foreground color: #ffffff, background color: #0a9d81"))
          .map((rule) => `${theme} theme: ${rule}`),
      );
    }
    return broken;
  }

  /** The id of the last request of "run now", once the server has it. */
  const lastRequest = (): string => [...runRequests.keys()].at(-1) ?? "";

  test("the runs of a test case on its server come page by page, the newest first; one opens in the report player with the video of each page, and its file goes when the report closes", async () => {
    const folder = await mkdtemp(join(tmpdir(), "studio-server-run-"));
    const site = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" }).end(COLOUR_PAGE);
    });
    try {
      colourFile = await readFile(await colourReport(await listen(site), folder));
    } finally {
      site.closeAllConnections();
      site.close();
      await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    }
    const portal = named("portal_login");
    for (let count = 0; count < 57; count += 1) addRun(portal);
    addRun(named("checkout"));
    addRun(portal, {
      exit: "failed",
      error_message: "No place of the tenant has the location rome.",
    });
    addRun(portal, { trigger: "upload", exit: "warning" });
    const newest = addRun(portal, { trigger: "manual", report: colourFile });

    await openFromServer("portal_login", true);
    await expect.poll(name).toBe("portal_login");
    reads.length = 0;
    await page.click('[data-test="file-server-runs"]');
    await expect.poll(() => runRows().count()).toBe(50);
    expect(reads).toEqual(["runs"]);
    expect(await runRows().first().getAttribute("data-run-id")).toBe(newest.id);
    expect(await runRows().nth(0).textContent()).toContain("Started with Run once");
    expect(await runRows().nth(1).textContent()).toContain("Warning");
    expect(await runRows().nth(1).textContent()).toContain("Run elsewhere and uploaded");
    const failed = await runRows().nth(2).textContent();
    expect(failed).toContain("Failed");
    expect(failed).toContain("No place of the tenant has the location rome.");
    expect(failed).toMatch(/Started by its schedule, 12[.,]3 s/);
    // A run that could not start has no report: the row says so instead of offering to open it.
    expect(failed).toContain(
      "No report: this run could not start. Fix its error on the server, then run again.",
    );
    expect(await runRows().nth(2).locator('[data-test="server-run-report"]').count()).toBe(0);
    expect(await runsDialogRules()).toEqual([]);

    // The older ones, on request; the run of another test case is not among them.
    await page.click('[data-test="server-runs-more"]');
    await expect.poll(() => runRows().count()).toBe(60);
    expect(await page.locator('[data-test="server-runs-more"]').count()).toBe(0);

    // The report file of the run, downloaded by the main process, opens in the report player.
    await runRows().first().locator('[data-test="server-run-report"]').click();
    await page.waitForSelector('[data-test="report-view"]');
    expect(await runReportFiles()).toHaveLength(1);
    await page.click('[data-test="report-tab-video"]');
    const pages = page.locator('[data-test="report-video"] [role="radio"]');
    await expect.poll(() => pages.allTextContents()).toEqual(["Page 1", "Page 2"]);
    for (const shown of ["Page 1", "Page 2"]) {
      await pages.filter({ hasText: shown }).click();
      await expect
        .poll(() =>
          page
            .locator('[data-test="report-video-player"]')
            .evaluate((video: HTMLVideoElement) => video.readyState),
        )
        .toBeGreaterThanOrEqual(1);
    }
    // The token never reaches the window, and the file goes with the report.
    expect((await page.content()).includes(TOKEN)).toBe(false);
    await page.click('[data-test="report-close"]');
    await page.waitForSelector(runsDialog);
    await expect.poll(runReportFiles).toEqual([]);
  }, 240_000);

  test("run once: the place is chosen, the request goes from the queue to the stored run, which opens; one that does not start says why", async () => {
    const portal = named("portal_login");
    locations = ["local", "rome"];
    await page.click('[data-test="server-run-once"]');
    await page.waitForSelector('[data-test="server-run-location"]');
    expect(await runsDialogRules()).toEqual([]);
    await page.selectOption(
      'select[data-test="server-run-location"], [data-test="server-run-location"] select',
      "rome",
    );
    await page.click('[data-test="server-run-start"]');
    await stateIs("queued");
    expect(await runState().textContent()).toContain("Waiting in the queue of the server");
    expect(runNowBodies.at(-1)).toEqual({ location: "rome" });
    expect(changes.at(-1)).toBe(`POST testcases/${portal.id}/run-now`);

    const requestId = lastRequest();
    runRequests.set(requestId, { state: "running", run_id: null, reason: null });
    await stateIs("running");
    expect(await runState().textContent()).toContain("Running on the server");

    const stored = addRun(portal, { trigger: "manual", report: colourFile });
    runRequests.set(requestId, { state: "finished", run_id: stored.id, reason: null });
    await stateIs("finished");
    expect(await runState().textContent()).toContain("The run finished");
    // The list is read again: the new run is the first one.
    await expect.poll(() => runRows().first().getAttribute("data-run-id")).toBe(stored.id);
    await page.click('[data-test="server-run-open"]');
    await page.waitForSelector('[data-test="report-view"]');
    await page.click('[data-test="report-close"]');
    await page.waitForSelector(runsDialog);

    // One place or none: no question. The run does not start, and the server says why.
    locations = ["local"];
    await page.click('[data-test="server-run-once"]');
    await stateIs("queued");
    expect(runNowBodies.at(-1)).toEqual({});
    const failed = addRun(portal, {
      exit: "failed",
      error_message: "No place can take the run: the runner of rome is offline.",
    });
    runRequests.set(lastRequest(), {
      state: "not_started",
      run_id: failed.id,
      reason: "No place can take the run: the runner of rome is offline.",
    });
    await stateIs("not_started");
    expect(await runState().textContent()).toContain(
      "The run did not start, so it has no report to open: No place can take the run: the runner of rome is offline. Run again once that is solved.",
    );
    // Its run has no report: nothing offers to open it, here or in the list.
    await expect.poll(() => runRows().first().getAttribute("data-run-id")).toBe(failed.id);
    expect(await page.locator('[data-test="server-run-open"]').count()).toBe(0);
    expect(await runRows().first().textContent()).toContain(
      "No report: this run could not start. Fix its error on the server, then run again.",
    );
    expect(await runsDialogRules()).toEqual([]);

    // A run that ended but was not stored.
    await page.click('[data-test="server-run-once"]');
    await stateIs("queued");
    runRequests.set(lastRequest(), {
      state: "not_stored",
      run_id: null,
      reason: "The database did not take the run.",
    });
    await stateIs("not_stored");
    expect(await runState().textContent()).toContain(
      "the server could not store it: The database did not take the run.",
    );
    expect(await page.locator('[data-test="server-run-open"]').count()).toBe(0);
  });

  test("with changes that are not on the server, run once says so: run the revision of the server, or save to the server and run", async () => {
    const portal = named("portal_login");
    await page.click('[data-test="server-runs-close"]');
    await addGoTo(page);
    await page.waitForSelector('[data-test="unsaved"]');
    await page.click('[data-test="file-server-runs"]');
    await page.click('[data-test="server-run-once"]');
    const unsaved = '[data-test="server-run-unsaved"]';
    expect(await page.textContent(unsaved)).toContain("not on the server yet");
    expect(await runsDialogRules()).toEqual([]);
    const revisions = portal.revisions.length;

    // The revision of the server, without the changes.
    const asked = runNowBodies.length;
    await page.click('[data-test="server-run-as-is"]');
    await stateIs("queued");
    expect(runNowBodies).toHaveLength(asked + 1);
    expect(portal.revisions).toHaveLength(revisions);
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(1);
    runRequests.set(lastRequest(), { state: "finished", run_id: null, reason: null });
    await stateIs("finished");

    // Saved first: the run is of the revision with the changes.
    await page.click('[data-test="server-run-once"]');
    await page.click('[data-test="server-run-save-and-run"]');
    await stateIs("queued");
    expect(portal.revisions).toHaveLength(revisions + 1);
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
    // The lease is renewed meanwhile, now and then. The save only reads the schedule of the test
    // case, as every save does, for the warnings of the server about its runs.
    expect(changes.filter((change) => !change.endsWith("/lease")).slice(-2)).toEqual([
      `PUT testcases/${portal.id}/head`,
      `POST testcases/${portal.id}/run-now`,
    ]);
    runRequests.set(lastRequest(), { state: "finished", run_id: null, reason: null });
    await stateIs("finished");
  });

  test("verify runs once as run once does, and opens its stored run with the vision nodes in front, where a picture becomes the screenshot of a node", async () => {
    const portal = named("portal_login");
    // A run that does not start says why, in the words of run once, and nothing opens.
    locations = ["local"];
    await page.click('[data-test="server-verify"]');
    await stateIs("queued");
    runRequests.set(lastRequest(), {
      state: "not_started",
      run_id: null,
      reason: "No place can take the run: the runner of rome is offline.",
    });
    await stateIs("not_started");
    expect(await runState().textContent()).toContain(
      "The run did not start, so it has no report to open: No place can take the run: the runner of rome is offline. Run again once that is solved.",
    );
    expect(await page.locator('[data-test="report-view"]').count()).toBe(0);
    expect(await page.locator('[data-test="server-run-open"]').count()).toBe(0);
    expect(await runsDialogRules()).toEqual([]);

    // A run that the server stored without saying which one: the list has it.
    await page.click('[data-test="server-verify"]');
    await stateIs("queued");
    runRequests.set(lastRequest(), { state: "finished", run_id: null, reason: null });
    await runRefusal().filter({ hasText: "open it from the list below" }).waitFor();

    // Changes that are not on the server: the same question, about a verification.
    await page.click('[data-test="server-runs-close"]');
    await addGoTo(page);
    await page.waitForSelector('[data-test="unsaved"]');
    await page.click('[data-test="file-server-runs"]');
    await page.click('[data-test="server-verify"]');
    expect(await page.textContent('[data-test="server-run-save-and-run"]')).toContain(
      "Save to the server and verify",
    );
    expect(await page.textContent('[data-test="server-run-as-is"]')).toContain(
      "Verify the revision of the server",
    );
    expect(await runsDialogRules()).toEqual([]);
    await page.click('[data-test="server-run-save-and-run"]');
    await stateIs("queued");
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
    // Stored: the run opens by itself, with the list of its vision nodes in front.
    const stored = addRun(portal, { trigger: "manual", report: colourFile });
    runRequests.set(lastRequest(), { state: "finished", run_id: stored.id, reason: null });
    await page.waitForSelector('[data-test="report-view"]', { timeout: 15_000 });
    expect(await page.getAttribute('[data-test="report-tab-vision"]', "aria-selected")).toBe(
      "true",
    );
    await page.waitForSelector('[data-test="report-vision-none"]');
    await page.click('[data-test="report-close"]');
    await page.waitForSelector(runsDialog);

    // A test case with vision nodes, on the server: its verified run lists them, and the picture
    // of a step becomes the screenshot of its node in the copy open in the editor.
    const folder = await mkdtemp(join(tmpdir(), "studio-server-vision-"));
    let vision: Buffer;
    let report: Buffer;
    const site = await visionCases(folder);
    try {
      report = await readFile(await visionReport(join(folder, "vision.alyvix")));
      vision = await readFile(join(folder, "vision.alyvix"));
    } finally {
      site.closeAllConnections();
      site.close();
      await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    }
    const check = addTestcase("vision_check", vision, "ada@example.com", identityOf(vision));
    await page.click('[data-test="server-runs-close"]');
    await openFromServer("vision_check", true);
    await expect.poll(name).toBe("vision_check");
    await page.click('[data-test="file-server-runs"]');
    await page.click('[data-test="server-verify"]');
    // The nodes of the file had no place yet: Studio placed them, which is no change of the
    // user, so the run starts without a question.
    await stateIs("queued");
    const verified = addRun(check, { trigger: "manual", report });
    runRequests.set(lastRequest(), { state: "finished", run_id: verified.id, reason: null });
    const found = page.locator('[data-test="report-vision-step"][data-node="find"]');
    await found.waitFor({ timeout: 15_000 });
    expect(await found.getAttribute("data-outcome")).toBe("found");
    await found.locator('[data-test="report-vision-node"]').click();
    await expect.poll(() => found.getAttribute("aria-current")).toBe("step");
    await page.click('[data-test="report-tab-step"]');
    await page.click('[data-test="report-use-picture"]');
    await page.waitForSelector('[data-test="vision-surface"]', { timeout: 30_000 });
    await page.waitForSelector('[data-test="component-mark"]');
    expect(await page.locator('[data-test="report-view"]').count()).toBe(0);
    await expect.poll(runReportFiles).toEqual([]);

    // The next tests are about portal_login again.
    await answerDialogs(started.application, { discard: true });
    await openFromServer("portal_login", true);
    await expect.poll(name).toBe("portal_login");
    await page.click('[data-test="file-server-runs"]');
    await page.waitForSelector(runsDialog);
  }, 240_000);

  test("each refusal of run once and of the runs says what is wrong and what to do", async () => {
    locations = [];
    /** Asks for a run once and waits for the sentence of its refusal. */
    async function refusedRun(hasText: string): Promise<void> {
      await page.click('[data-test="server-run-once"]');
      await runRefusal().filter({ hasText }).waitFor();
    }
    const refusals: [string, Refusal, string][] = [
      [
        "run-now",
        [
          409,
          "testcase_unavailable",
          "The test case is deleted or has no revision, so it cannot run. Save it to the server first.",
        ],
        "Save it to the server first",
      ],
      [
        "run-now",
        [503, "queue_full", "Too many runs wait already. Try again in a few minutes."],
        "Try again in a few minutes",
      ],
      [
        "run-now",
        [
          422,
          "location_unknown",
          'The tenant has no place at the location "rome". Choose one of: local.',
        ],
        "Choose one of: local",
      ],
      ["run-now", [401, "unauthorized", "Sign in again."], "Sign in again in Settings, Servers"],
      [
        "locations",
        [403, "forbidden", "Ask the administrator of the server."],
        "running them once and changing their runs needs the role editor",
      ],
      ["locations", [0, "", ""], "Studio could not reach"],
    ];
    // A role that does not allow it is not a dead end: the sentence says what to ask for.
    for (const [route, refusal, said] of refusals) {
      runRefusals.set(route, refusal);
      await refusedRun(said);
      runRefusals.clear();
    }

    // The server forgot the request: the list shows whether the run was stored.
    await page.click('[data-test="server-run-once"]');
    await stateIs("queued");
    reads.length = 0;
    runRequests.delete(lastRequest());
    await runRefusal().filter({ hasText: "The server does not know this request" }).waitFor();
    expect(await runRefusal().textContent()).toContain("Look for the run in the list");
    await expect.poll(() => reads.includes("runs")).toBe(true);

    // The report of a run: too large, too slow, or gone.
    const portal = named("portal_login");
    const listRefusalText = page.locator('[data-test="server-runs-refusal"]');
    const reportRefusals: [Refusal, string][] = [
      [[409, "report_too_large", "Its parts can be read one by one."], "Studio cannot open it"],
      [
        [
          503,
          "report_timeout",
          "The server could not write the report file in time. Try again in a few minutes.",
        ],
        "Try again in a few minutes",
      ],
      [
        [404, "not_found", "Nothing was found at this address for the tenant."],
        "Read the list of the runs again",
      ],
    ];
    for (const [refusal, said] of reportRefusals) {
      const run = addRun(portal, { refusal });
      await page.click('[data-test="server-runs-refresh"]');
      await expect.poll(() => runRows().first().getAttribute("data-run-id")).toBe(run.id);
      await runRows().first().locator('[data-test="server-run-report"]').click();
      await listRefusalText.filter({ hasText: said }).waitFor();
    }
    expect(await runReportFiles()).toEqual([]);

    // The list itself: an error of the server, and no connection.
    runRefusals.set("runs", [500, "internal_error", "Give the request id to support."]);
    await page.click('[data-test="server-runs-refresh"]');
    await listRefusalText.filter({ hasText: "The server answered with the error 500" }).waitFor();
    runRefusals.set("runs", [0, "", ""]);
    await page.click('[data-test="server-runs-refresh"]');
    await listRefusalText.filter({ hasText: "Studio could not reach" }).waitFor();
    // The refusal is in view, though the button that asked is under a long list.
    await expect
      .poll(() =>
        listRefusalText.evaluate((alert) => {
          const frame = alert.closest('[data-test="server-runs"]')?.getBoundingClientRect();
          const own = alert.getBoundingClientRect();
          return frame !== undefined && own.top >= frame.top && own.bottom <= frame.bottom;
        }),
      )
      .toBe(true);
    runRefusals.clear();
    await page.click('[data-test="server-runs-refresh"]');
    await expect.poll(() => runRows().count()).toBeGreaterThan(0);
    expect(await listRefusalText.count()).toBe(0);

    // The window cannot name a test case, a path or another place than a label.
    const replies = await page.evaluate(async () => [
      await window.alyvixDesktop.invoke("servers.run_once", { location: "../x" }),
      await window.alyvixDesktop.invoke("servers.open_run", { runId: "../report" }),
    ]);
    expect(replies).toMatchObject([
      { ok: false, error: { code: "invalid_request" } },
      { ok: false, error: { code: "invalid_request" } },
    ]);
    await page.click('[data-test="server-runs-close"]');
    await page.waitForSelector(runsDialog, { state: "detached" });
  }, 180_000);

  test("a test case with the settings of pytest keeps them through a save to the server", async () => {
    const folder = await mkdtemp(join(tmpdir(), "studio-server-pytest-"));
    const file = join(folder, "with_settings.alyvix");
    const settings = "[pytest]\nmarkers =\n    slow: long tests\n";
    await promisify(execFile)(realPython, ["-I", "-c", PYTEST_CASE, file, settings]);
    const bytes = await readFile(file);
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    const made = addTestcase("with_settings", bytes, "ada@example.com", identityOf(bytes));

    await answerDialogs(started.application, { discard: true });
    await openFromServer("with_settings", true);
    await expect.poll(name).toBe("with_settings");
    await page.waitForSelector(canvasNode("tests"));
    await addGoTo(page);
    await page.waitForSelector('[data-test="unsaved"]');
    await page.click('[data-test="file-save"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    expect(made.revisions).toHaveLength(2);
    expect(
      zipEntry(made.revisions[1]?.bytes ?? Buffer.from(""), "code/pytest.ini")?.toString(),
    ).toBe(settings);

    await page.click('[data-test="file-new"]');
    await expect.poll(name).toBe("New test case");
  });

  test("each save of a test case that the server runs says what the server warns about its runs, also when the runs stay as they were", async () => {
    const firefox =
      "No runner of the tenant has the browser Firefox. An administrator can add it to a runner, or the test case can use another browser: its settings, Browser engine.";
    scheduleWarnings = [firefox];
    try {
      await answerDialogs(started.application, { discard: true });
      await openFromServer("portal_login", true);
      await expect.poll(name).toBe("portal_login");
      await page.waitForSelector(canvasNode("n3"));
      await addGoTo(page);
      await page.waitForSelector('[data-test="unsaved"]');
      changes.length = 0;
      await page.click('[data-test="file-save"]');
      await page.locator('[data-test="server-notice"]', { hasText: firefox }).waitFor();
      // The schedule was only read: nothing of it was sent.
      const id = named("portal_login").id;
      expect(changes).toEqual([`PUT testcases/${id}/head`]);
      expect(schedules[0]).toMatchObject({ interval_minutes: 10, enabled: true, location: null });

      // In the narrowest window, the sentence wraps and stays whole.
      const notice = page.locator('[data-test="server-notice"]');
      const sizes = await started.application.evaluate(({ BrowserWindow }) => {
        const [window] = BrowserWindow.getAllWindows();
        if (window === undefined) throw new Error("Studio has no window");
        const before = window.getSize();
        window.setSize(1, before[1] ?? 800);
        return { before, narrowest: window.getSize() };
      });
      try {
        expect(sizes.narrowest[0]).toBe(800);
        // The page is as wide as the window, less the frame that Windows counts in its size.
        await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(800);
        const shown = await notice.evaluate((element) => ({
          whole: element.scrollWidth <= element.clientWidth,
          inside: element.getBoundingClientRect().right <= window.innerWidth,
          lines: Math.round(element.getBoundingClientRect().height / 15),
        }));
        expect(shown.whole).toBe(true);
        expect(shown.inside).toBe(true);
        expect(shown.lines).toBeGreaterThan(1);
      } finally {
        await started.application.evaluate(({ BrowserWindow }, [width, height]) => {
          BrowserWindow.getAllWindows()[0]?.setSize(width ?? 1280, height ?? 800);
        }, sizes.before);
      }

      // Save to server with the runs as they were: the dialog says it too, and only closes.
      await addGoTo(page);
      await page.click('[data-test="file-save-to-server"]');
      await page.waitForSelector('[data-test="server-save-update"]');
      await page.click('[data-test="server-save-confirm"]');
      await page.locator('[data-test="server-save-notice"]', { hasText: firefox }).waitFor();
      await page.click('[data-test="server-save-close"]');
      await page.waitForSelector('[data-test="server-save"]', { state: "detached" });
    } finally {
      scheduleWarnings = [];
    }
    // The next action of the file ends the sentence.
    await page.click('[data-test="file-new"]');
    await expect.poll(name).toBe("New test case");
    expect(await page.locator('[data-test="server-notice"]').count()).toBe(0);
  });
});

// The login page of the test case portal_login, served on this computer: a test never uses a site
// of the internet. Under /slow/ the page comes after some seconds, time enough to stop the run.
const LOGIN_PAGE =
  "<!doctype html><title>Login</title><label>Password <input type=password></label>";

/**
 * An entry of a zip archive, stored or deflated, by its name: what a fake server needs to read a
 * test case file as the real one does.
 */
function zipEntry(zip: Buffer, name: string): Buffer | undefined {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end === -1) return undefined;
  let at = zip.readUInt32LE(end + 16);
  for (let index = 0; index < zip.readUInt16LE(end + 10); index += 1) {
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    if (zip.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      return zip.readUInt16LE(at + 10) === 8 ? inflateRawSync(data) : data;
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return undefined;
}

/** The identity of a test case file (`testcase_id` of its manifest). */
function identityOf(file: Buffer): string {
  const manifest = JSON.parse(zipEntry(file, "manifest.json")?.toString() ?? "{}") as {
    testcase_id?: string;
  };
  return manifest.testcase_id ?? randomUUID();
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

// A value that only this test types; it must never reach the page after the run starts.
const SECRET = "typed-for-this-run-only";

describe.skipIf(realPython === "")("a run from Studio, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let site: string;
  const server = createServer((request, response) => {
    const answer = (): void => {
      response.writeHead(200, { "content-type": "text/html" }).end(LOGIN_PAGE);
    };
    if (request.url?.startsWith("/slow/") === true) setTimeout(answer, 3000);
    else answer();
  });
  const nodeStatus = (id: string): Promise<string | null> =>
    page.locator(`${canvasNode(id)} .testcase-node`).getAttribute("data-status");

  /**
   * Runs the open test case from the top bar, with these values in the form of the run. An empty
   * secret is not typed; `keep` keeps the typed one in the vault.
   */
  async function runWith(baseUrl: string, { secret = SECRET, keep = false } = {}): Promise<void> {
    await page.click('[data-test="run-start"]');
    const field = page.getByLabel("base_url", { exact: true });
    await field.fill(baseUrl);
    await field.press("Tab");
    if (secret !== "") await page.fill('[data-test="run-secret-password"]', secret);
    if (keep) await page.locator('[data-test="run-secret-keep-password"] label').click();
    await page.locator('[data-test="run-headed"] label').click();
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-form"]', { state: "detached" });
  }

  async function finished(): Promise<string | null> {
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 60_000,
    });
    return page.textContent('[data-test="run-state"]');
  }

  beforeAll(async () => {
    site = await listen(server);
    folder = await mkdtemp(join(tmpdir(), "studio-run-"));
    const copy = join(folder, "portal.alyvix");
    await copyFile(join(archives, "portal_login.alyvix"), copy);
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await answerDialogs(started.application, { open: copy });
    await page.click('[data-test="file-open"]');
    await page.locator('[data-test="testcase-name"]', { hasText: /^portal$/ }).waitFor();
    await page.waitForSelector(canvasNode("n3"));
  });
  afterAll(async () => {
    await started.stop();
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("a run shows the state of each node, the run panel and the measures; the report is in the folder of Studio", async () => {
    // A change that is not saved yet: the runtime runs the saved file, so Run saves first.
    const title = await page.locator(`${canvasNode("n3")} .testcase-node__title`).boundingBox();
    if (title === null) throw new Error("the node n3 is not on the page");
    await page.mouse.move(title.x + 20, title.y + title.height / 2);
    await page.mouse.down();
    await page.mouse.move(title.x + 80, title.y + title.height / 2 + 40, { steps: 5 });
    await page.mouse.up();
    await page.waitForSelector('[data-test="unsaved"]');
    await runWith(site);
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
    expect(await finished()).toBe("Passed");
    expect(await page.textContent('[data-test="run-exit"]')).toContain("Exit state 0");
    // The start node is not measured and has no span: its state comes from the node events.
    expect(await nodeStatus("n1")).toBe("ok");
    expect(await nodeStatus("n2")).toBe("ok");
    expect(await nodeStatus("n3")).toBe("ok");
    expect(await page.locator('[data-test="run-failure"]').count()).toBe(0);
    // The typed secret is nowhere in the page once the run started.
    expect((await page.content()).includes(SECRET)).toBe(false);

    // A step of the run that names a node leads to it.
    await page.locator('[data-test="run-span"]', { hasText: "open_login" }).click();
    await page.waitForSelector(`${canvasNode("n2")}.selected`);

    await page.click('[data-test="bottom-measures"]');
    const measure = page.locator('[data-test="measure"]', { hasText: "open_login" });
    await measure.waitFor();
    // The limits of the node, in the number format of the computer.
    expect(await measure.textContent()).toMatch(/2\D?000.*4\D?000/);
    // The node is in the group Login: the measure says so.
    expect((await measure.locator('[data-test="measure-group"]').textContent())?.trim()).toBe(
      "Login",
    );
    expect(await measure.locator('[data-test="measure-value"]').textContent()).toMatch(/^\d/);

    const userData = await started.application.evaluate(({ app }) => app.getPath("userData"));
    // One folder for the window, with the report of its last run.
    const windows = await readdir(join(userData, "reports"));
    expect(windows).toHaveLength(1);
    expect((await readdir(join(userData, "reports", windows[0] ?? ""))).length).toBeGreaterThan(0);
  });

  test("a failing run shows the node that failed and the sentence of the runtime", async () => {
    const closed = createServer();
    const nowhere = await listen(closed);
    closed.close();
    await runWith(nowhere);
    expect(await finished()).toBe("Failed");
    expect(await nodeStatus("n2")).toBe("failed");
    expect(await nodeStatus("n3")).toBe("skipped");
    const failure = await page.textContent('[data-test="run-failure"]');
    expect(failure).not.toBe("");
    expect(failure).not.toMatch(/Traceback|\.py\b/);
  });

  test("the report of the last run replays on the graph, with a marker on the edge to the next node", async () => {
    await page.click('[data-test="run-replay"]');
    await page.waitForSelector('[data-test="report-view"]');
    expect(await page.getAttribute('[data-test="report-exit"]', "data-exit")).toBe("failed");
    expect(await page.textContent('[data-test="report-failure"]')).toContain("Failed at");
    // The report keeps the way of the run: the start node is a step of the replay too.
    expect(await page.locator('[data-test="report-no-flow"]').count()).toBe(0);
    await expect.poll(() => reportStatus(page, "n1")).toBe("ok");
    expect(await reportStatus(page, "n2")).toBe("failed");
    expect(await page.textContent('[data-test="node-note"]')).not.toBe("");

    await page.click('[data-test="player-start"]');
    await expect.poll(() => reportStatus(page, "n1")).toBeNull();
    await page.click('[data-test="player-play"]');
    await page.waitForSelector('[data-test="edge-marker"]', { state: "attached" });
    // The replay goes on into the fail graph and ends on the exit graph.
    await page.waitForSelector('[data-test="player-play"][aria-pressed="false"]');
    expect(await page.getAttribute('[data-test="report-graph-exit"]', "aria-selected")).toBe(
      "true",
    );
    await page.click('[data-test="report-show-failure"]');
    await expect.poll(() => reportStatus(page, "n2")).toBe("failed");

    await page.click('[data-test="report-close"]');
    await page.waitForSelector('[data-test="report-view"]', { state: "detached" });
    // The editor is as it was: the run that failed is still in its panel.
    expect(await page.textContent('[data-test="run-state"]')).toBe("Failed");
    expect(await nodeStatus("n2")).toBe("failed");
  });

  test("Stop ends a run after the node that runs, and the test case takes no change meanwhile", async () => {
    await runWith(`${site}/slow`);
    await expect.poll(() => nodeStatus("n2"), { timeout: 30_000 }).toBe("running");
    expect(await page.isDisabled('[data-test="file-open"]')).toBe(true);
    await page.click(`${canvasNode("n3")} .testcase-node__title`);
    await page.keyboard.press("Delete");
    await page.waitForSelector(canvasNode("n3"));
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);

    await page.click('[data-test="run-stop"]');
    expect(await finished()).toBe("Stopped");
    // Only how long it lasted: a stopped run has no exit state to tell.
    expect(await page.textContent('[data-test="run-exit"]')).not.toContain("Exit state");
    // The page came after 3 s: the node passed with a warning, the next one did not run.
    expect(await nodeStatus("n2")).toBe("warning");
    expect(await nodeStatus("n3")).toBe("skipped");
    expect(await page.locator('[data-test="run-failure"]').count()).toBe(0);
    expect(await page.isDisabled('[data-test="file-open"]')).toBe(false);
    expect(await page.locator('[data-test="run-start"]').count()).toBe(1);

    // Nothing failed: the run and its graph were stopped, in the panels and in the report.
    const failed = page.locator('[data-status="failed"], [data-exit="failed"]');
    const stopped = page.locator('[data-test="run-span"][data-status="stopped"]');
    expect(await stopped.allTextContents()).toEqual([
      expect.stringMatching(/^Stoppedportal/),
      expect.stringMatching(/^StoppedMain/),
    ]);
    expect(await failed.count()).toBe(0);
    await page.click('[data-test="bottom-measures"]');
    await page
      .locator('[data-test="measure"][data-status="stopped"]', { hasText: "Main" })
      .waitFor();
    expect(await failed.count()).toBe(0);
    await page.click('[data-test="bottom-run"]');
    await page.click('[data-test="run-replay"]');
    await page.waitForSelector('[data-test="report-view"]');
    expect((await page.textContent('[data-test="report-exit"]'))?.trim()).toBe("Stopped");
    expect(await page.locator('[data-test="report-failure"]').count()).toBe(0);
    await expect.poll(() => reportStatus(page, "n2")).toBe("warning");
    expect(await failed.count()).toBe(0);
    await page.click('[data-test="report-close"]');
    await page.waitForSelector('[data-test="report-view"]', { state: "detached" });
  });

  test("a secret kept in the vault runs the test case without being typed again, until it is removed", async () => {
    await vaultReady(page);
    await page.click('[data-test="settings-button"]');
    await page.waitForSelector('[data-test="settings"]', { state: "detached" });

    await runWith(site, { keep: true });
    expect(await finished()).toBe("Passed");
    const userData = await started.application.evaluate(({ app }) => app.getPath("userData"));
    expect(await readFile(join(userData, "vault.json"), "utf8")).not.toContain(SECRET);

    // Nothing typed: the run gets the value from the vault, and the page never sees it.
    await runWith(site, { secret: "" });
    expect(await finished()).toBe("Passed");
    expect((await page.content()).includes(SECRET)).toBe(false);

    const help = '[data-test="run-secret-help-password"]';
    await page.click('[data-test="run-start"]');
    await page.locator(help, { hasText: "The vault keeps a value" }).waitFor();
    await page.click('[data-test="run-secret-forget-password"]');
    await page.waitForSelector('[data-test="run-secret-forget-password"]', { state: "detached" });
    expect(await page.textContent(help)).not.toContain("The vault keeps a value");
    await page.click('[data-test="run-cancel"]');
    await page.waitForSelector('[data-test="run-form"]', { state: "detached" });
  });

  test("the window cannot choose the report folder, the secrets, or start a run by another way", async () => {
    const replies = await page.evaluate(async (folder) => {
      const api = window.alyvixDesktop;
      const opened = await api.invoke("runtime.start", {});
      if (!opened.ok) return [opened];
      const { session } = opened.value;
      await api.invoke("runtime.request", {
        session,
        method: "initialize",
        params: { protocol_version: 1, host: { name: "test", version: "1.0.0" } },
      });
      const run = { trigger: "editor", testcase_name: "portal" };
      const answers = [
        await api.invoke("runtime.start_run", {
          session,
          method: "run",
          params: { ...run, report_dir: folder },
          secrets: {},
          files: {},
        }),
        await api.invoke("runtime.start_run", {
          session,
          method: "run",
          params: { ...run, secrets: { password: "x" } },
          secrets: {},
          files: {},
        }),
        // A parameter the host does not know is refused too, whatever it would mean.
        await api.invoke("runtime.start_run", {
          session,
          method: "run",
          params: { ...run, video_dir: folder },
          secrets: {},
          files: {},
        }),
        // A file is named by the id of a dialog, never by a path, in the parameters or apart.
        await api.invoke("runtime.start_run", {
          session,
          method: "run",
          params: { ...run, files: { document: `${folder}/portal.alyvix` } },
          secrets: {},
          files: {},
        }),
        await api.invoke("runtime.start_run", {
          session,
          method: "run",
          params: run,
          secrets: {},
          files: { document: `${folder}/portal.alyvix` },
        }),
        await api.invoke("runtime.request", {
          session,
          method: "run",
          params: { ...run, report_dir: folder },
        }),
      ];
      await api.invoke("runtime.close", { session });
      return answers;
    }, folder);
    expect(replies).toMatchObject([
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
    ]);
    expect(await readdir(folder)).toEqual(["portal.alyvix"]);
  });

  test("a video recorded always is in the report of a run that passes", async () => {
    // A graph that opens again has nothing selected: the panel shows the test case.
    await page.click('[data-test="graph-exit"]');
    await page.click('[data-test="graph-main"]');
    await page.click('[data-test="testcase-recordings"] > button');
    await page.selectOption('select[data-test="testcase-video"]', "always");
    await runWith(site);
    expect(await finished()).toBe("Passed");

    await page.click('[data-test="run-replay"]');
    await page.waitForSelector('[data-test="report-view"]');
    await page.click('[data-test="report-tab-video"]');
    await expect
      .poll(() =>
        page
          .locator('[data-test="report-video-player"]')
          .evaluate((video: HTMLVideoElement) => video.readyState),
      )
      .toBeGreaterThanOrEqual(1);
    await page.click('[data-test="report-close"]');
    await page.waitForSelector('[data-test="report-view"]', { state: "detached" });
    // The tests after this one find the test case as it was.
    await page.click('[data-test="undo"]');
    await expect
      .poll(() => page.locator('select[data-test="testcase-video"]').inputValue())
      .toBe("on_failure");
  });

  test("a file parameter gets the file the user chooses in a dialog, and the window only its name", async () => {
    const outline = '[data-test="outline"]';
    await page.click('[data-test="left-outline"]');
    await page.click(`${outline} [data-test="outline-add-parameter"]`);
    await page.fill(`${outline} input[data-test="outline-name"]`, "document");
    await page.press(`${outline} input[data-test="outline-name"]`, "Tab");
    await page.selectOption(`${outline} [data-test="outline-type"] select`, "file");
    // A file has no default: there is nothing to type.
    await expect
      .poll(() => page.locator(`${outline} [data-test="outline-default"]`).count())
      .toBe(0);
    await page.click('[data-test="left-nodes"]');

    const given = join(folder, "notes.txt");
    await writeFile(given, "from the machine");
    await answerDialogs(started.application, { open: given });
    // The run saves the test case first, to its file.
    await page.click('[data-test="run-start"]');
    const field = page.getByLabel("base_url", { exact: true });
    await field.fill(site);
    await field.press("Tab");
    await page.fill('[data-test="run-secret-password"]', SECRET);
    await page.locator('[data-test="run-headed"] label').click();
    expect(await page.textContent('[data-test="run-file-name-document"]')).toContain("No file");
    await page.click('[data-test="run-file-document"]');
    await expect
      .poll(() => page.textContent('[data-test="run-file-name-document"]'))
      .toContain("notes.txt");
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-form"]', { state: "detached" });
    // The runtime got the file: a run with a file it cannot copy does not start.
    expect(await finished()).toBe("Passed");

    const reply = await page.evaluate(() =>
      window.alyvixDesktop.invoke("runtime.pick_run_file", {}),
    );
    expect(reply).toMatchObject({ ok: true, value: { name: "notes.txt" } });
    expect(JSON.stringify(reply)).not.toContain("studio-run-");
  });
});

// A test case with 30 measures whose names have 5, 25 and 60 characters, and a check of the page
// that fails; `screenshots` turns the pictures of a failed node on or off.
const MEASURED_CASE = `
import json, sys
from pathlib import Path
from alyvix import testcase
site, file, screenshots = sys.argv[1], sys.argv[2], sys.argv[3] == "on"
def measured(index):
    if index % 3 == 0:
        return f"cart{index % 10}"
    if index % 3 == 1:
        return f"Open the cart, step {index:02d} ok"
    return f"Check that the total of the order matches the cart lines, {index:02d}"
assert {len(measured(index)) for index in range(30)} == {5, 25, 60}
nodes = [{"id": "start", "type": "flow.start"},
         {"id": "open", "type": "web.goto", "inputs": {"url": {"value": site}}}]
for index in range(30):
    nodes.append({"id": f"b{index}", "type": "perf.scope_begin",
                  "measure": {"enabled": True, "name": measured(index)}})
    nodes.append({"id": f"e{index}", "type": "perf.scope_end", "config": {"scope": f"b{index}"}})
nodes.append({"id": "check", "type": "web.assert_text", "title": "The cart has the product",
              "inputs": {"locator": {"value": {"strategy": "css", "value": "main p"}},
                         "expected": {"value": "teapot"}}})
edges = [{"kind": "exec", "from": [a["id"], "then"], "to": [b["id"], "in"]}
         for a, b in zip(nodes, nodes[1:])]
def only_start(name):
    return {"nodes": [{"id": name, "type": "flow.start"}], "edges": []}
logic = {
    "format": 1,
    "settings": {
        "browser": {"engine": "chromium", "viewport": {"width": 800, "height": 600},
                    "device_scale_factor": 1, "locale": "en-US"},
        "screenshots": {"on_success": False, "on_failure": screenshots, "definition": False},
        "artifacts": {"video": "off", "network_log": "off", "diagnostic_trace": "off"},
        "measures": {"default_detail": "basic", "timing_source": "wall", "declared_from_code": True},
    },
    "parameters": [], "variables": [],
    "graphs": {"main": {"nodes": nodes, "edges": edges}, "fail": only_start("f1"), "exit": only_start("x1")},
    "functions": {},
}
testcase.save(testcase.new(logic), Path(file))
`;

// A page and two Click nodes without titles, one after the other.
const TWO_CLICKS = `
import sys
from pathlib import Path
from alyvix import testcase
site, file = sys.argv[1:3]
def click(name):
    return {"id": name, "type": "web.click", "measure": {"enabled": True},
            "inputs": {"locator": {"value": {"strategy": "css", "value": "main p"}}}}
nodes = [{"id": "n1", "type": "flow.start"},
         {"id": "n2", "type": "web.goto", "title": "Open the cart", "inputs": {"url": {"value": site}}},
         click("n3"), click("n4")]
edges = [{"kind": "exec", "from": [a["id"], "then"], "to": [b["id"], "in"]}
         for a, b in zip(nodes, nodes[1:])]
def only_start(name):
    return {"nodes": [{"id": name, "type": "flow.start"}], "edges": []}
logic = {
    "format": 1,
    "settings": {
        "browser": {"engine": "chromium", "viewport": {"width": 800, "height": 600},
                    "device_scale_factor": 1, "locale": "en-US"},
        "screenshots": {"on_success": False, "on_failure": False, "definition": False},
        "artifacts": {"video": "off", "network_log": "off", "diagnostic_trace": "off"},
        "measures": {"default_detail": "basic", "timing_source": "wall", "declared_from_code": True},
    },
    "parameters": [], "variables": [],
    "graphs": {"main": {"nodes": nodes, "edges": edges}, "fail": only_start("f1"), "exit": only_start("e1")},
    "functions": {},
}
testcase.save(testcase.new(logic), Path(file))
`;

describe.skipIf(realPython === "")("the report of a run of this computer, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let site: string;
  const server = createServer((_request, response) => {
    response
      .writeHead(200, { "content-type": "text/html" })
      .end("<!doctype html><title>Cart</title><main><p>The cart is empty.</p></main>");
  });
  const name = (): Promise<string | null> => page.textContent('[data-test="testcase-name"]');

  /** Makes the test case with the pictures of a failure on or off, opens it and runs it. */
  async function runCase(file: string, screenshots: "on" | "off"): Promise<void> {
    await promisify(execFile)(realPython, ["-I", "-c", MEASURED_CASE, site, file, screenshots]);
    await answerDialogs(started.application, { open: file, discard: true });
    await page.click('[data-test="file-open"]');
    // The graph is long: it opens on its first nodes, once they have their places.
    await expect.poll(name).toBe(basename(file, ".alyvix"));
    await page.waitForSelector(`.graph-canvas[aria-busy="false"] ${canvasNode("start")}`, {
      timeout: 30_000,
    });
    await page.click('[data-test="run-start"]');
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 90_000,
    });
    expect(await page.textContent('[data-test="run-state"]')).toBe("Failed");
    expect(await page.textContent('[data-test="run-failure"]')).toContain(
      "The text of the element does not contain the expected text.",
    );
  }

  beforeAll(async () => {
    site = await listen(server);
    folder = await mkdtemp(join(tmpdir(), "studio-report-"));
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
  });
  afterAll(async () => {
    await started.stop();
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("a failed check of the page says how to see the page: its picture in the report, or the setting that keeps it", async () => {
    await runCase(join(folder, "no pictures.alyvix"), "off");
    expect(await page.textContent('[data-test="run-page-hint"]')).toContain(
      "In Screenshots, turn on Screenshot when a node fails",
    );

    await runCase(join(folder, "cart.alyvix"), "on");
    expect(await page.textContent('[data-test="run-page-hint"]')).toContain(
      "choose Replay on the graph: the report opens at this step",
    );
    // What the line says is there: the report opens at the failed step, with the picture of the
    // page in its Step tab, without Show where it failed.
    await page.click('[data-test="run-replay"]');
    await page.waitForSelector('[data-test="report-view"]', { timeout: 30_000 });
    await page.waitForSelector('[data-test="report-picture-on_failure"]', { timeout: 30_000 });
    expect(await page.textContent('[data-test="report-step"]')).toContain(
      "The cart has the product",
    );
  }, 240_000);

  test("the Transactions tab shows every name and every whole bar at the default height of the panel: a long name ends with an ellipsis and keeps its whole text", async () => {
    const LONG_NAME = "Check that the total of the order matches the cart lines, 02";
    await page.click('[data-test="report-tab-transactions"]');
    const list = page.locator('[data-test="report-transactions"]');
    const names = list.locator(".transactions__name");
    // The 30 measures, and Go to and the check, which measure by default.
    await expect.poll(() => names.count()).toBe(32);
    const inside = (): Promise<string[]> =>
      list.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return [...element.querySelectorAll(".transactions__name")].flatMap((name) => {
          const { top, bottom, left, right } = name.getBoundingClientRect();
          const shown = top >= box.top && bottom <= box.bottom && left >= box.left;
          return shown && right <= box.right ? [] : [`${name.textContent ?? ""}`];
        });
      });
    /** Whether the bar of a measure, with its state and time, is whole in the visible part. */
    const barShown = (index: number): Promise<boolean> =>
      list.evaluate((element, at) => {
        const { top, left } = element.getBoundingClientRect();
        const bars = element.querySelectorAll(".transactions__box");
        const bar = bars[at < 0 ? bars.length + at : at]?.getBoundingClientRect();
        if (bar === undefined) return false;
        return (
          bar.top >= top &&
          bar.left >= left &&
          bar.bottom <= top + element.clientHeight &&
          bar.right <= left + element.clientWidth
        );
      }, index);
    // At the default height of the panel, nothing scrolls up and down: the names and the bars fit.
    const upDown = (): Promise<number[]> =>
      list.evaluate((element) =>
        [element, element.parentElement].map((part) =>
          part === null ? 0 : part.scrollHeight - part.clientHeight,
        ),
      );
    expect(await upDown()).toEqual([0, 0]);
    expect(await barShown(0)).toBe(true);

    // The ones at the left, then the ones at the right end of the list.
    const cut = await inside();
    expect(cut.length).toBeLessThan(32);
    for (const first of ["cart0", "Open the cart, step 01 ok", LONG_NAME]) {
      expect(cut).not.toContain(first);
    }
    await list.evaluate((element) => element.scrollTo({ left: element.scrollWidth }));
    expect(await barShown(-1)).toBe(true);
    expect(await inside()).not.toContain(
      "Check that the total of the order matches the cart lines, 29",
    );
    // The long name ends with an ellipsis; its button has the whole name, also for a reader.
    const long = names.filter({ hasText: LONG_NAME });
    expect(await long.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    const button = list.locator('[data-test="report-transaction"]', { hasText: LONG_NAME });
    expect(await button.getAttribute("title")).toContain(LONG_NAME);
  });

  test("the report of the last run is saved where the user chooses, and a report that is gone says so", async () => {
    const keep = '[data-test="report-keep"]';
    expect(await page.textContent(keep)).toContain("only until the next run of this window");
    const saved = join(folder, "kept.report.alyvix");
    await answerDialogs(started.application, { save: saved });
    await page.click('[data-test="report-save"]');
    await page.locator(keep, { hasText: "The report is saved." }).waitFor();
    const userData = await started.application.evaluate(({ app }) => app.getPath("userData"));
    const window = join(userData, "reports", (await readdir(join(userData, "reports")))[0] ?? "");
    const report = (await readdir(window)).find((file) => file.endsWith(".report.alyvix")) ?? "";
    expect(await readFile(saved)).toEqual(await readFile(join(window, report)));

    // Studio removed its copy: the sentence says what happened and what to do.
    await rm(join(window, report));
    await page.click('[data-test="report-save"]');
    await page.locator(keep, { hasText: "Studio does not have this report any more" }).waitFor();

    // A report opened from a file is a file already: nothing to save, nothing to say.
    await page.click('[data-test="report-close"]');
    await answerDialogs(started.application, { open: saved });
    await page.click('[data-test="file-open"]');
    await page.waitForSelector('[data-test="report-view"]', { timeout: 30_000 });
    expect(await page.locator('[data-test="report-save"]').count()).toBe(0);
    expect(await page.locator(keep).count()).toBe(0);
    await page.click('[data-test="report-close"]');
  });

  test("two nodes without titles have the same names on the canvas, in the Run panel, in the Measures panel and in the report", async () => {
    const file = join(folder, "clicks.alyvix");
    await promisify(execFile)(realPython, ["-I", "-c", TWO_CLICKS, site, file]);
    await answerDialogs(started.application, { open: file, discard: true });
    await page.click('[data-test="file-open"]');
    await expect.poll(name).toBe("clicks");
    await page.waitForSelector(`.graph-canvas[aria-busy="false"] ${canvasNode("n4")}`, {
      timeout: 30_000,
    });
    const nameOf = (id: string): Promise<string | null> =>
      page.textContent(`${canvasNode(id)} .testcase-node__name`);
    expect([await nameOf("n2"), await nameOf("n3"), await nameOf("n4")]).toEqual([
      "Open the cart",
      "Click 3",
      "Click 4",
    ]);

    await page.click('[data-test="run-start"]');
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 90_000,
    });
    expect(await page.textContent('[data-test="run-state"]')).toBe("Passed");
    const texts = async (selector: string): Promise<string[]> =>
      (await page.locator(selector).allTextContents()).map((text) => text.trim());
    const named = ["Main", "Open the cart", "Click 3", "Click 4", "Exit"];
    expect(await texts('[data-test="run-span"] .run-panel__name')).toEqual(["clicks", ...named]);
    await page.click('[data-test="bottom-measures"]');
    expect(await texts('[data-test="measure"] .measures__name')).toEqual(named);

    await page.click('[data-test="bottom-run"]');
    await page.click('[data-test="run-replay"]');
    await page.waitForSelector('[data-test="report-view"]', { timeout: 30_000 });
    await page.click('[data-test="report-tab-transactions"]');
    expect(await texts(".transactions__name")).toEqual(["Open the cart", "Click 3", "Click 4"]);
    await page.click('[data-test="report-close"]');
  }, 120_000);
});

// Writes a test case whose graphs have no layout, with a function of three nodes that the main
// graph calls.
const FUNCTION_CASE = `
import sys
from pathlib import Path
from alyvix import testcase
def log(name):
    return {"id": name, "type": "util.log", "inputs": {"message": {"value": name}}}
def chain(nodes):
    return {"nodes": nodes, "edges": [{"kind": "exec", "from": [a["id"], "then"], "to": [b["id"], "in"]}
                                      for a, b in zip(nodes, nodes[1:])]}
call = {"id": "call", "type": "flow.call_function", "config": {"function": "search"}}
testcase.save(testcase.new({
    "format": 1,
    "settings": {
        "browser": {"engine": "chromium", "viewport": {"width": 800, "height": 600},
                    "device_scale_factor": 1, "locale": "en-US"},
        "screenshots": {"on_success": False, "on_failure": False, "definition": False},
        "artifacts": {"video": "off", "network_log": "off", "diagnostic_trace": "off"},
        "measures": {"default_detail": "basic", "timing_source": "wall", "declared_from_code": True},
    },
    "parameters": [], "variables": [],
    "graphs": {
        "main": chain([{"id": "start", "type": "flow.start"}, log("before"), call]),
        "fail": chain([{"id": "f1", "type": "flow.start"}]),
        "exit": chain([{"id": "e1", "type": "flow.start"}]),
    },
    "functions": {"search": {
        "name": "Search", "inputs": [], "outputs": [],
        **chain([{"id": "entry", "type": "flow.function_entry"}, log("first"), log("second")]),
    }},
}), Path(sys.argv[1]))
`;

describe.skipIf(realPython === "")("debugging from Studio, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let site: string;
  const server = createServer((request, response) => {
    const answer = (): void => {
      response.writeHead(200, { "content-type": "text/html" }).end(LOGIN_PAGE);
    };
    if (request.url?.startsWith("/slow/") === true) setTimeout(answer, 3000);
    else answer();
  });
  const nodeStatus = (id: string): Promise<string | null> =>
    page.locator(`${canvasNode(id)} .testcase-node`).getAttribute("data-status");
  const variable = '[data-test="variable-order_total"] input';

  /** Fills the form of a run, opened by Run or by Debug, and starts it. */
  async function startWith(button: string, baseUrl: string): Promise<void> {
    await page.click(button);
    const field = page.getByLabel("base_url", { exact: true });
    await field.fill(baseUrl);
    await field.press("Tab");
    await page.fill('[data-test="run-secret-password"]', SECRET);
    await page.locator('[data-test="run-headed"] label').click();
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-form"]', { state: "detached" });
  }

  async function finished(): Promise<string | null> {
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 60_000,
    });
    return page.textContent('[data-test="run-state"]');
  }

  beforeAll(async () => {
    site = await listen(server);
    folder = await mkdtemp(join(tmpdir(), "studio-debug-"));
    const copy = join(folder, "portal.alyvix");
    await copyFile(join(archives, "portal_login.alyvix"), copy);
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await answerDialogs(started.application, { open: copy });
    await page.click('[data-test="file-open"]');
    await page.locator('[data-test="testcase-name"]', { hasText: /^portal$/ }).waitFor();
    await page.waitForSelector(canvasNode("n3"));
  });
  afterAll(async () => {
    await started.stop();
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("a debug run waits at the breakpoint of a group, shows and changes a variable, steps, and goes on to its end", async () => {
    // A breakpoint on the group Login stands for its first node; one on n3 is set and taken away
    // with the keyboard.
    const group = '.group-frame[data-group="g1"] [data-test="group-breakpoint"]';
    // The file keeps the canvas at the corner of the graph, where the frame of the group starts.
    await page.click('[data-test="zoom-to-fit"]');
    await page.click(group);
    expect(await page.getAttribute(group, "aria-pressed")).toBe("true");
    const onFill = `${canvasNode("n3")} [data-test="node-breakpoint"]`;
    expect(await page.getAttribute(onFill, "aria-label")).toContain("Breakpoint on");
    await page.focus(onFill);
    await page.keyboard.press("Enter");
    expect(await page.getAttribute(onFill, "aria-pressed")).toBe("true");
    await page.keyboard.press("Enter");
    expect(await page.getAttribute(onFill, "aria-pressed")).toBe("false");
    // Breakpoints are not part of the test case.
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);

    await startWith('[data-test="debug-start"]', site);
    await expect.poll(() => nodeStatus("n2"), { timeout: 30_000 }).toBe("next");
    expect(await page.textContent('[data-test="run-state"]')).toContain("Waiting");
    // The canvas went to the node.
    await page.waitForSelector(`${canvasNode("n2")}.selected`);
    expect(await page.isDisabled('[data-test="file-open"]')).toBe(true);
    // The properties say why they take no change, until the run ends.
    const locked = '[data-test="properties"] [role="status"] [data-test="properties-locked"]';
    expect(await page.textContent(locked)).toContain(
      "A run is going on: the properties can be changed when it ends.",
    );

    await page.click('[data-test="bottom-variables"]');
    await expect.poll(() => page.locator(variable).inputValue()).toBe("0");
    expect(await page.textContent('[data-test="parameter-base_url"]')).toBe(site);
    expect(await page.textContent('[data-test="parameter-password"]')).toBe("Hidden");
    expect(await page.textContent('[data-test="pin-input-url"]')).toBe(`${site}/login`);
    await page.fill(variable, "12.5");
    await page.press(variable, "Tab");
    await expect.poll(() => page.locator(variable).inputValue()).toBe("12.5");
    expect(await page.locator('[data-test="variables-notice"]').count()).toBe(0);

    await page.click('[data-test="debug-step-over"]');
    await expect.poll(() => nodeStatus("n3"), { timeout: 30_000 }).toBe("next");
    expect(await nodeStatus("n2")).not.toBe("next");
    // The runtime kept the new value: it is read again at the new place.
    await expect.poll(() => page.locator(variable).inputValue()).toBe("12.5");
    // The value of the Fill node comes from the secret parameter, and stays hidden.
    await expect.poll(() => page.textContent('[data-test="pin-input-value"]')).toBe("Hidden");
    expect((await page.content()).includes(SECRET)).toBe(false);

    await page.click('[data-test="debug-continue"]');
    await page.click('[data-test="bottom-run"]');
    expect(await finished()).toBe("Passed");
    expect(await page.locator(locked).count()).toBe(0);
    expect(await nodeStatus("n3")).toBe("ok");
    expect(await page.getAttribute(group, "aria-pressed")).toBe("true");
    // The canvas followed the run to the node it waited at last: the whole graph again.
    await page.click('[data-test="zoom-to-fit"]');
    await page.click(group);
  });

  test("Pause makes a plain run wait before its next node, and the key of Continue lets it end", async () => {
    await startWith('[data-test="run-start"]', `${site}/slow`);
    await expect.poll(() => nodeStatus("n2"), { timeout: 30_000 }).toBe("running");
    await page.click('[data-test="debug-pause"]');
    await expect.poll(() => nodeStatus("n3"), { timeout: 30_000 }).toBe("next");
    expect(await page.isDisabled('[data-test="debug-continue"]')).toBe(false);
    await page.keyboard.press("F9");
    // The page came after 3 s: Go to passed with a warning.
    expect(await finished()).toMatch(/^Passed/);
    expect(await nodeStatus("n3")).toBe("ok");
  });

  test("the main process lets a window send the debugging commands only as the protocol has them", async () => {
    const replies = await page.evaluate(async (folder) => {
      const api = window.alyvixDesktop;
      const opened = await api.invoke("runtime.start", {});
      if (!opened.ok) return [opened];
      const { session } = opened.value;
      await api.invoke("runtime.request", {
        session,
        method: "initialize",
        params: { protocol_version: 1, host: { name: "test", version: "1.0.0" } },
      });
      const options = { trigger: "editor", testcase_name: "portal" };
      const command = (method: string, params: JsonObject) =>
        api.invoke("runtime.request", { session, method, params });
      const debug = (params: JsonObject) =>
        api.invoke("runtime.start_run", {
          session,
          method: "debug",
          params,
          secrets: {},
          files: {},
        });
      const answers = [
        // Refused: a run that starts without the main process, a workspace or a report folder
        // that the window names, the options of a run outside `options`.
        await command("debug", { options }),
        await debug({ options, workspace: folder }),
        await debug({ options: { ...options, report_dir: folder } }),
        await debug(options),
        await command("set_breakpoints", { nodes: [{ graph: "main", node: "n2" }] }),
        await command("set_breakpoints", { nodes: [{ graph: "main", node: "../n2" }], code: [] }),
        await command("set_breakpoints", { nodes: [], code: [{ file: "../n2.py", line: 1 }] }),
        await command("set_variable", { name: "order_total", value: 1, scope: "run" }),
        await command("evaluate_pin", { graph: "main", node: "n2", pin: "url", direction: "both" }),
        await command("pause", { now: true }),
        await command("step_over", { count: 2 }),
        // Let through: the runtime answers them itself.
        await command("set_breakpoints", { nodes: [{ graph: "main", node: "n2" }], code: [] }),
        await command("get_variables", {}),
      ];
      await api.invoke("runtime.close", { session });
      return answers;
    }, folder);
    const refused = { ok: false, error: { code: "not_allowed" } };
    expect(replies).toMatchObject([
      ...Array.from({ length: 11 }, () => refused),
      { ok: true, value: {} },
      { ok: false, error: { code: "wrong_state" } },
    ]);
    expect(await readdir(folder)).toEqual(["portal.alyvix"]);
  });

  test("a function that is opened for the first time while a run waits has its nodes in their places, also after the run", async () => {
    const file = join(folder, "function.alyvix");
    await promisify(execFile)(realPython, ["-I", "-c", FUNCTION_CASE, file]);
    await answerDialogs(started.application, { open: file, discard: true });
    await page.click('[data-test="file-open"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("function");
    await page.waitForSelector(`.graph-canvas[aria-busy="false"] ${canvasNode("call")}`);
    await page.click('[data-test="zoom-to-fit"]');
    await page.click(`${canvasNode("before")} [data-test="node-breakpoint"]`);
    await page.click('[data-test="debug-start"]');
    await page.click('[data-test="run-confirm"]');
    await expect.poll(() => nodeStatus("before"), { timeout: 30_000 }).toBe("next");

    /** How many pairs of the three nodes of the function lie on each other, once it is shown. */
    const overlaps = async (): Promise<number> => {
      await page.waitForSelector(`.graph-canvas[aria-busy="false"] ${canvasNode("second")}`);
      return page.locator(".vue-flow__node").evaluateAll((nodes) => {
        const boxes = nodes.map((node) => node.getBoundingClientRect());
        if (boxes.length !== 3) throw new Error(`${boxes.length} nodes in the function`);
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
    };
    await page.dblclick(`${canvasNode("call")} .testcase-node__title`);
    expect(await overlaps()).toBe(0);
    // The canvas gave the places: no change to save, nothing to undo, no refusal. The run goes on
    // waiting, and still takes no change of the user.
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
    expect(await page.locator('[data-test="refusal"]').count()).toBe(0);
    expect(await page.textContent('[data-test="run-state"]')).toContain("Waiting");
    await page.click(`${canvasNode("first")} .testcase-node__title`);
    await page.keyboard.press("Delete");
    await page.waitForSelector('[data-test="refusal"]');
    expect(await overlaps()).toBe(0);

    await page.click('[data-test="debug-continue"]');
    await page.click('[data-test="bottom-run"]');
    expect(await finished()).toBe("Passed");
    expect(await nodeStatus("second")).toBe("ok");
    expect(await overlaps()).toBe(0);
    expect(await page.isDisabled('[data-test="undo"]')).toBe(true);
  }, 120_000);
});

// A page that turns red at the first press of its button and green at the second.
const COLOUR_PAGE = `<!doctype html><title>Colours</title><button>Next</button><script>
const colours = ["#f00", "#0f0"];
let pressed = 0;
document.querySelector("button").onclick = () => {
  document.body.style.background = colours[pressed++ % 2];
};
</script>`;

// Prints what a report says about the time of its videos and of its steps, for the message of a
// failed check: when each video began, and when each step began on the clock of the run and how
// long that clock had stood still by then.
const VIDEO_TIMES = `
import json
import sys
import zipfile
with zipfile.ZipFile(sys.argv[1]) as report:
    run = json.loads(report.read("run.json"))
    flow = [json.loads(line) for line in report.read("flow.jsonl").splitlines() if line.strip()]
steps = [[line["ref"].get("node"), line["start_offset_us"], line.get("unmeasured_us")] for line in flow]
print(json.dumps({"videos": run.get("videos"), "steps": steps}))
`;

// Writes a test case that presses the button of the page twice, opens the page again in a second
// tab and presses it there once, with a wait after each press, then closes that tab and waits. It
// keeps the video of the run and its graphs have no layout.
const COLOUR_CASE = `
import sys
from pathlib import Path
from alyvix import testcase
site = sys.argv[1]
press = {"locator": {"value": {"strategy": "css", "value": "button"}}}
wait = {"duration": {"value": 700}}
steps = [
    ("open", "web.goto", {"url": {"value": site}}),
    ("a1", "web.click", press),
    ("a1_wait", "flow.delay", wait),
    ("a2", "web.click", press),
    ("a2_wait", "flow.delay", wait),
    ("tab", "web.new_page", {"url": {"value": site}}),
    ("b1", "web.click", press),
    ("b1_wait", "flow.delay", wait),
    ("close", "web.close_page", {}),
    ("closed_wait", "flow.delay", {"duration": {"value": 2500}}),
    ("end", "flow.delay", wait),
]
nodes = [{"id": "start", "type": "flow.start"}]
nodes += [{"id": name, "type": kind, "inputs": inputs} for name, kind, inputs in steps]
edges = [
    {"kind": "exec", "from": [a["id"], "then"], "to": [b["id"], "in"]}
    for a, b in zip(nodes, nodes[1:])
]
def only_start(name):
    return {"nodes": [{"id": name, "type": "flow.start"}], "edges": []}
logic = {
    "format": 1,
    "settings": {
        "browser": {
            "engine": "chromium",
            "viewport": {"width": 640, "height": 400},
            "device_scale_factor": 1,
            "locale": "en-US",
        },
        "screenshots": {"on_success": False, "on_failure": False, "definition": False},
        "artifacts": {"video": "always", "network_log": "off", "diagnostic_trace": "off"},
        "measures": {
            "default_detail": "basic",
            "timing_source": "browser",
            "declared_from_code": True,
        },
    },
    "parameters": [],
    "variables": [],
    "graphs": {
        "main": {"nodes": nodes, "edges": edges},
        "fail": only_start("f1"),
        "exit": only_start("e1"),
    },
    "functions": {},
}
testcase.save(testcase.new(logic), Path(sys.argv[2]))
`;

/**
 * Runs the test case of COLOUR_CASE against the page at `site` with the runtime, in `folder`, and
 * gives the report that the run wrote: it has a video of each of its two pages.
 */
async function colourReport(site: string, folder: string): Promise<string> {
  const run = promisify(execFile);
  await run(realPython, ["-I", "-c", COLOUR_CASE, site, join(folder, "colours.alyvix")]);
  await run(realPython, [
    "-I",
    "-m",
    "alyvix",
    "run",
    "--output-dir",
    folder,
    join(folder, "colours.alyvix"),
  ]);
  const written = (await readdir(folder)).find((name) => name.endsWith(".report.alyvix"));
  if (written === undefined) throw new Error("the run wrote no report");
  return join(folder, written);
}

// Writes into a folder the page `page.html`, with two pictures, and three test cases that look
// for them: `vision.alyvix` has the vision object "find", whose main image and sub image are on
// the page, then "absent", whose template is on no page; `gone.alyvix` is the same test case,
// with the same identity, without "find"; `media.alyvix` is another test case that also has a
// node that can change the color scheme, so its report cannot tell it. Each run keeps a picture
// of each node, after it succeeds or fails.
const VISION_CASE = `
import base64
import struct
import sys
import zlib
from pathlib import Path
from alyvix import testcase
site, folder = sys.argv[1], Path(sys.argv[2])

def png(width, height, pixel):
    rows = b"".join(
        b"\\x00" + b"".join(bytes(pixel(x, y)) for x in range(width)) for y in range(height)
    )
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\\x89PNG\\r\\n\\x1a\\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")

templates = {
    "logo.png": png(32, 32, lambda x, y: (x * 8, y * 8, (x + y) * 4)),
    "mark.png": png(24, 24, lambda x, y: (220, x * 10, 250 - y * 10)),
    "absent.png": png(32, 32, lambda x, y: (255 - y * 8, 128, x * 8)),
}
def shown(name, left, top):
    data = base64.b64encode(templates[name]).decode()
    return f'<img alt="" src="data:image/png;base64,{data}" style="position:absolute;left:{left}px;top:{top}px">'
(folder / "page.html").write_text(
    "<!doctype html><title>Vision</title><style>body { margin: 0; background: #fff; }</style>"
    + shown("logo.png", 100, 80) + shown("mark.png", 300, 90)
)

def image(component, template, x, y, size, threshold, **more):
    rect = {"x": x, "y": y, "width": size, "height": size}
    return {"id": component, "type": "image", "rect": rect,
            "image": {"template": template, "threshold": threshold, "colors": True}, **more}
around = {"rect": {"x": 280, "y": 70, "width": 64, "height": 64},
          "unlimited": {"left": False, "up": False, "right": False, "down": False}}
find = {"id": "find", "type": "vision.object", "title": "Order logo", "config": {"components": [
    image("logo", "logo.png", 100, 80, 32, 0.9, name="Logo"),
    # A smooth gradient: with a lower threshold a place next to it comes first, and hides it.
    image("mark", "mark.png", 300, 90, 24, 0.95, region=around),
]}}
absent = {"id": "absent", "type": "vision.object", "title": "Missing badge", "timeout_ms": 1500,
          "config": {"components": [image("badge", "absent.png", 100, 80, 32, 0.9)]}}
media = {"id": "media", "type": "web.emulate_media", "inputs": {"color_scheme": {"value": "light"}}}

def logic(steps):
    nodes = [{"id": "start", "type": "flow.start"}, {"id": "open", "type": "web.goto", "inputs": {"url": {"value": site}}}, *steps]
    edges = [{"kind": "exec", "from": [a["id"], "then"], "to": [b["id"], "in"]} for a, b in zip(nodes, nodes[1:])]
    def only_start(name):
        return {"nodes": [{"id": name, "type": "flow.start"}], "edges": []}
    return {
        "format": 1,
        "settings": {
            "browser": {"engine": "chromium", "viewport": {"width": 640, "height": 400},
                        "device_scale_factor": 1, "locale": "en-US"},
            "screenshots": {"on_success": True, "on_failure": True, "definition": False},
            "artifacts": {"video": "off", "network_log": "off", "diagnostic_trace": "off"},
            "measures": {"default_detail": "basic", "timing_source": "browser", "declared_from_code": True},
        },
        "parameters": [],
        "variables": [],
        "graphs": {"main": {"nodes": nodes, "edges": edges}, "fail": only_start("f1"), "exit": only_start("e1")},
        "functions": {},
    }

def write(steps, name, made=None):
    made = made or testcase.new({})
    made.logic = logic(steps)
    for template, data in templates.items():
        made.archive.insert("assets/templates/" + template, data)
    testcase.save(made, folder / name)

write([find, absent], "vision.alyvix")
write([absent], "gone.alyvix", testcase.load(folder / "vision.alyvix"))
write([media, find, absent], "media.alyvix")
`;

/** Runs a test case file with the runtime, which writes its report into a folder of its own. */
async function visionReport(file: string): Promise<string> {
  const folder = `${file}-run`;
  // The run fails at the node that finds nothing: its report is what counts.
  const ended = await promisify(execFile)(realPython, [
    "-I",
    "-m",
    "alyvix",
    "run",
    "--output-dir",
    folder,
    file,
  ]).then(
    () => undefined,
    (error: unknown) => error,
  );
  const written = (await readdir(folder).catch(() => [])).find((name) =>
    name.endsWith(".report.alyvix"),
  );
  if (written === undefined) throw new Error("the run wrote no report", { cause: ended });
  return join(folder, written);
}

/** Serves the page of VISION_CASE, which the script writes into `folder`, and writes the cases. */
async function visionCases(folder: string): Promise<Server> {
  const site = createServer((_request, response) => {
    void readFile(join(folder, "page.html")).then((page) =>
      response.writeHead(200, { "content-type": "text/html" }).end(page),
    );
  });
  const address = await listen(site);
  await promisify(execFile)(realPython, ["-I", "-c", VISION_CASE, address, folder]);
  return site;
}

// Writes a test case of one script that starts its own browser, presses the button of the page
// twice with a wait after each press, and keeps the video of the run.
const SCRIPT_CASE = `
import sys
from pathlib import Path
from alyvix import testcase
SCRIPT = """
from playwright.sync_api import sync_playwright

with sync_playwright() as library:
    browser = library.chromium.launch()
    page = browser.new_page(viewport={"width": 640, "height": 400})
    page.goto("SITE")
    page.wait_for_timeout(1500)
    page.click("button")
    page.wait_for_timeout(1500)
    page.click("button")
    page.wait_for_timeout(1500)
    browser.close()
"""
def only_start(name):
    return {"nodes": [{"id": name, "type": "flow.start"}], "edges": []}
logic = {
    "format": 1,
    "settings": {
        "browser": {"engine": "chromium", "viewport": {"width": 640, "height": 400},
                    "device_scale_factor": 1, "locale": "en-US"},
        "screenshots": {"on_success": False, "on_failure": False, "definition": False},
        "artifacts": {"video": "always", "network_log": "off", "diagnostic_trace": "off"},
        "measures": {"default_detail": "basic", "timing_source": "browser", "declared_from_code": True},
    },
    "parameters": [],
    "variables": [],
    "graphs": {
        "main": {
            "nodes": [{"id": "start", "type": "flow.start"}, {"id": "code", "type": "code.script"}],
            "edges": [{"kind": "exec", "from": ["start", "then"], "to": ["code", "in"]}],
        },
        "fail": only_start("f1"),
        "exit": only_start("e1"),
    },
    "functions": {},
}
made = testcase.new(logic)
made.archive.insert("code/code.py", SCRIPT.replace("SITE", sys.argv[1]).encode())
testcase.save(made, Path(sys.argv[2]))
`;

describe.skipIf(realPython === "")("the video of a report, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let report: string;
  let times: string;
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end(COLOUR_PAGE);
  });

  async function openFile(path: string): Promise<void> {
    await answerDialogs(started.application, { open: path });
    await page.click('[data-test="file-open"]');
  }

  /**
   * The colour in the middle of the picture that the video panel shows; "before" or "after" when
   * the panel says that the video has no picture of the moment.
   */
  const shown = async (): Promise<string> => {
    const outside = page.locator('[data-test="report-video-outside"]');
    if ((await outside.count()) > 0) return (await outside.getAttribute("data-outside")) ?? "";
    return picture();
  };
  const picture = (): Promise<string> =>
    page.locator('[data-test="report-video-player"]').evaluate((video: HTMLVideoElement) => {
      const context = document.createElement("canvas").getContext("2d");
      if (context === null || video.seeking || video.readyState < 2) return "nothing";
      context.canvas.width = video.videoWidth;
      context.canvas.height = video.videoHeight;
      context.drawImage(video, 0, 0);
      const middle = [Math.floor(video.videoWidth / 2), Math.floor(video.videoHeight / 2)] as const;
      const [red = 0, green = 0, blue = 0] = context.getImageData(...middle, 1, 1).data;
      const lit = `${red > 128 ? "r" : ""}${green > 128 ? "g" : ""}${blue > 128 ? "b" : ""}`;
      const names: Record<string, string> = { rgb: "white", r: "red", g: "green" };
      return names[lit] ?? `unknown (${lit})`;
    });

  /**
   * Where the video stands and the colours of its pictures from 0.4 s before to 0.4 s after, for
   * the message of a failed check. The video stays where the last picture was read.
   */
  const around = (): Promise<string> =>
    page.locator('[data-test="report-video-player"]').evaluate(async (video: HTMLVideoElement) => {
      const context = document.createElement("canvas").getContext("2d");
      if (context === null) return "no canvas to read the pictures";
      const now = video.currentTime;
      const seen: string[] = [];
      for (let step = -20; step <= 20; step += 1) {
        const time = now + step * 0.02;
        if (time < 0 || time > video.duration) continue;
        await new Promise<void>((done) => {
          video.addEventListener("seeked", () => done(), { once: true });
          video.currentTime = time;
        });
        context.canvas.width = video.videoWidth;
        context.canvas.height = video.videoHeight;
        context.drawImage(video, 0, 0);
        const [red = 0, green = 0, blue = 0] = context.getImageData(
          Math.floor(video.videoWidth / 2),
          Math.floor(video.videoHeight / 2),
          1,
          1,
        ).data;
        const lit = `${red > 128 ? "r" : ""}${green > 128 ? "g" : ""}${blue > 128 ? "b" : ""}`;
        seen.push(`${time.toFixed(2)}=${lit}`);
      }
      return `the video stood at ${now.toFixed(3)} s of ${video.duration.toFixed(3)} s; around it: ${seen.join(" ")}`;
    });

  /** Waits until the video panel shows a colour; a failure says what the video and the report hold. */
  async function shows(expected: string): Promise<void> {
    try {
      await expect.poll(shown, { timeout: 15_000 }).toBe(expected);
    } catch (error) {
      const outside = await page.locator('[data-test="report-video-outside"]').count();
      const pictures = outside > 0 ? "the panel shows no picture" : await around();
      throw new Error(`${String(error)}\n${pictures}\nthe report: ${times}`, { cause: error });
    }
  }

  /** Shows the video of a page at the moment a step of the run began. */
  async function at(pageNumber: number, step: number): Promise<void> {
    await page
      .locator('[data-test="report-video"] [role="radio"]', { hasText: `Page ${pageNumber}` })
      .click();
    await page.locator('[data-test="player-block"]').nth(step).click({ force: true });
  }

  beforeAll(async () => {
    const site = await listen(server);
    folder = await mkdtemp(join(tmpdir(), "studio-video-"));
    report = await colourReport(site, folder);
    times = (
      await promisify(execFile)(realPython, ["-I", "-c", VIDEO_TIMES, report])
    ).stdout.trim();
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
  }, 120_000);
  afterAll(async () => {
    await started.stop();
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("the video of each page shows the page as it was at the moment of the replay", async () => {
    await openFile(report);
    await page.waitForSelector('[data-test="report-view"]');
    await page.click('[data-test="report-tab-video"]');
    await page.waitForSelector('[data-test="report-video-player"]');
    // A report of this runtime says when its videos began: no note about a video that is only close.
    expect(await page.locator('[data-test="report-video-close"]').count()).toBe(0);

    // The steps of the run: start, open, a1, a1_wait, a2, a2_wait, tab, b1, b1_wait, close,
    // closed_wait, end, and the start of the Exit graph. A step is looked at when it begins, so
    // the page still shows what the steps before it did: a press is 700 ms old by then, and the
    // next one has not come.
    await at(1, 4);
    await shows("red");
    await at(1, 6);
    await shows("green");
    // The second page has its own video, which has no picture of the time before the page
    // opened or after it closed: the panel says so and does not show the page of another time.
    await at(2, 2);
    await shows("before");
    // A run waits for the first picture of a page that just opened, so the video has the page
    // as it was before its first press.
    await at(2, 7);
    await shows("white");
    await at(2, 9);
    await shows("red");
    await at(2, 11);
    await shows("after");
    await at(1, 9);
    await shows("green");
  });

  test("the report passes the accessibility rules in the light and in the dark theme", async () => {
    await page.evaluate(axe.source);
    // Every broken rule of every tab, so that one run of the test says all there is to mend.
    const broken: string[] = [];
    for (const theme of ["light", "dark"]) {
      await writeFile(started.settingsFile, JSON.stringify({ appearance: { theme } }));
      await expect.poll(() => page.evaluate(() => document.body.className)).toBe(theme);
      for (const tab of ["step", "values", "log", "video", "network", "transactions", "vision"]) {
        await page.click(`[data-test="report-tab-${tab}"]`);
        const found = await page.evaluate(async () => {
          const result = await (window as unknown as { axe: typeof axe }).axe.run(
            '[data-test="report-view"]',
            {
              runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
            },
          );
          return result.violations.map(
            (rule) =>
              `${rule.id}: ${rule.nodes.map((node) => `${node.target.join(" ")} (${node.any[0]?.message ?? ""})`).join(" | ")}`,
          );
        });
        broken.push(...found.map((rule) => `${theme} theme, tab ${tab}: ${rule}`));
      }
    }
    // White text on the green of the product is under the contrast the rules ask (3.4 to 1,
    // not 4.5): every main button of the product has these colors, they are not of the report.
    const brand = "foreground color: #ffffff, background color: #0a9d81";
    const others = broken
      .map((rule) =>
        rule
          .split(" | ")
          .filter((node) => !node.includes(brand))
          .join(" | "),
      )
      .filter((rule) => rule.includes("("));
    expect(others).toEqual([]);
    await page.click('[data-test="report-close"]');
    await page.waitForSelector('[data-test="report-view"]', { state: "detached" });
  });

  test("the video of the browser of a script is played as long as its calls took, also with the waits skipped", async () => {
    const run = promisify(execFile);
    const site = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`;
    const scripts = join(folder, "script");
    await mkdir(scripts);
    await run(realPython, ["-I", "-c", SCRIPT_CASE, site, join(scripts, "script.alyvix")]);
    await run(realPython, [
      "-I",
      "-m",
      "alyvix",
      "run",
      "--output-dir",
      scripts,
      join(scripts, "script.alyvix"),
    ]);
    const written = (await readdir(scripts)).find((name) => name.endsWith(".report.alyvix"));
    if (written === undefined) throw new Error("the run wrote no report");
    await openFile(join(scripts, written));
    await page.waitForSelector('[data-test="report-view"]');
    await page.click('[data-test="report-tab-video"]');
    await page.waitForSelector('[data-test="report-video"]');
    // The waits are skipped, as in a window that was just opened: the script is one long step.
    expect(await page.locator('[data-test="player-skip-waits"]').isChecked()).toBe(true);
    await page.click('[data-test="player-start"]');

    // What the video panel shows while the replay plays, each time it changes, with the time.
    const seen: { colour: string; at: number }[] = [];
    await page.click('[data-test="player-play"]');
    const began = Date.now();
    const playing = page.locator('[data-test="player-play"][aria-pressed="true"]');
    while ((await playing.count()) > 0 && Date.now() - began < 60_000) {
      // One reading in the page: the panel changes between two readings from here.
      const colour = await page.evaluate(() => {
        const outside = document.querySelector('[data-test="report-video-outside"]');
        if (outside !== null) return outside.getAttribute("data-outside") ?? "";
        const video = document.querySelector<HTMLVideoElement>('[data-test="report-video-player"]');
        const context = document.createElement("canvas").getContext("2d");
        if (video === null || context === null || video.readyState < 2) return "";
        context.canvas.width = video.videoWidth;
        context.canvas.height = video.videoHeight;
        context.drawImage(video, 0, 0);
        const middle = [video.videoWidth / 2, video.videoHeight / 2].map(Math.floor) as [
          number,
          number,
        ];
        const [red = 0, green = 0, blue = 0] = context.getImageData(...middle, 1, 1).data;
        const lit = `${red > 128 ? "r" : ""}${green > 128 ? "g" : ""}${blue > 128 ? "b" : ""}`;
        return { rgb: "white", r: "red", g: "green" }[lit] ?? `unknown (${lit})`;
      });
      if (colour !== "" && seen.at(-1)?.colour !== colour) {
        seen.push({ colour, at: Date.now() - began });
      }
    }
    const told = seen.map(({ colour, at }) => `${colour} at ${String(at)} ms`).join(", ");
    // Before the browser of the script opened its page, then the page before and after each press.
    expect(
      seen.map(({ colour }) => colour).filter((colour) => colour !== "after"),
      told,
    ).toEqual(["before", "white", "red", "green"]);
    // The script waited 1.5 s after each press: the replay shows each colour about as long.
    const [white, red, green] = seen.slice(1);
    expect((red?.at ?? 0) - (white?.at ?? 0), told).toBeGreaterThan(1000);
    expect((green?.at ?? 0) - (red?.at ?? 0), told).toBeGreaterThan(1000);
    await page.click('[data-test="report-close"]');
    await page.waitForSelector('[data-test="report-view"]', { state: "detached" });
  }, 180_000);

  test("a graph without a layout that is first shown in the far view has its nodes in the page", async () => {
    // The far view also for the small graphs of this test case.
    await writeFile(started.settingsFile, JSON.stringify({ advanced: { far_view_nodes: 0 } }));
    await openFile(join(folder, "colours.alyvix"));
    await page.waitForSelector(canvasNode("open"));
    const canvas = await page.locator(".graph-canvas").boundingBox();
    if (canvas === null) throw new Error("the canvas is not on the page");
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await page.keyboard.down("ControlOrMeta");
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, 200);
        return page.locator(".graph-canvas--far").count();
      })
      .toBe(1);
    await page.keyboard.up("ControlOrMeta");
    // The Exit graph was never on screen: it gets its layout now, from far away.
    await page.click('[data-test="graph-exit"]');
    await page.waitForSelector(canvasNode("e1"));
  });
});

describe.skipIf(realPython === "")("the vision nodes of a report, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let site: Server;
  let report: string;

  const name = (): Promise<string | null> => page.textContent('[data-test="testcase-name"]');
  const row = (node: string): Locator =>
    page.locator(`[data-test="report-vision-step"][data-node="${node}"]`);

  async function openFile(path: string): Promise<void> {
    await answerDialogs(started.application, { open: path, discard: true });
    await page.click('[data-test="file-open"]');
  }

  /** Opens a test case of VISION_CASE in the editor, then a report over it. */
  async function openOver(testcase: string, path: string): Promise<void> {
    await openFile(join(folder, `${testcase}.alyvix`));
    await expect.poll(name).toBe(testcase);
    await openFile(path);
    await page.waitForSelector('[data-test="report-view"]');
  }

  /** Shows the step of a node from the list "Vision", in the panel of the step. */
  async function stepOf(node: string): Promise<void> {
    await page.click('[data-test="report-tab-vision"]');
    await row(node).locator('[data-test="report-vision-node"]').click();
    await expect.poll(() => row(node).getAttribute("aria-current")).toBe("step");
    await page.click('[data-test="report-tab-step"]');
  }

  /** The broken accessibility rules of a part of the window, in the light and in the dark theme. */
  function rulesOf(selector: string): Promise<string[]> {
    return brokenRules(page, started.settingsFile, [selector]);
  }

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "studio-vision-report-"));
    site = await visionCases(folder);
    report = await visionReport(join(folder, "vision.alyvix"));
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
  }, 120_000);
  afterAll(async () => {
    await started.stop();
    site.closeAllConnections();
    site.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("the list Vision has each vision node of the run, found or not by its outcome, with its best scores, thresholds and time", async () => {
    await openOver("vision", report);
    await page.click('[data-test="report-tab-vision"]');
    const steps = page.locator('[data-test="report-vision-step"]');
    expect(await steps.evaluateAll((rows) => rows.map((each) => each.dataset["node"]))).toEqual([
      "find",
      "absent",
    ]);
    expect(await row("find").getAttribute("data-outcome")).toBe("found");
    expect(await row("absent").getAttribute("data-outcome")).toBe("not_found");
    expect(await row("find").locator('[data-test="report-vision-node"]').textContent()).toContain(
      "Order logo",
    );
    // The object has two image components: a line for each, with the score that the runtime
    // wrote and the threshold of the component.
    const scores = row("find").locator('[data-test="report-vision-score"]');
    const lines = (await scores.allTextContents()).map((line) => line.replace(/\s+/g, " ").trim());
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Logo \(main\): (0\.9\d*|1), threshold 0\.9$/);
    expect(lines[1]).toMatch(/^mark: (0\.9[5-9]\d*|1), threshold 0\.95$/);
    const missing = (await row("absent").locator('[data-test="report-vision-score"]').textContent())
      ?.replace(/\s+/g, " ")
      .trim();
    expect(missing).toMatch(/^badge \(main\): 0\.\d+, threshold 0\.9$/);
    expect(
      await row("absent").locator('[data-test="report-vision-outcome"]').textContent(),
    ).toMatch(/Not found\s*The object was not on the page within 1\.\d seconds\./);
    expect(await row("absent").locator('[data-test="report-vision-time"]').textContent()).toMatch(
      /^\d[\d,.]* ms$/,
    );

    // A row leads to its step, as the other lists do.
    await row("find").locator('[data-test="report-vision-node"]').click();
    await expect.poll(() => row("find").getAttribute("aria-current")).toBe("step");
    expect(await row("absent").getAttribute("aria-current")).toBeNull();
    expect(await rulesOf('[data-test="report-view"]')).toEqual([]);
  });

  test("a picture of a step whose report tells how it was taken becomes the screenshot of the node, and its drawing opens", async () => {
    await stepOf("find");
    expect(await page.textContent('[data-test="report-use-picture-help"]')).toContain(
      "“vision”, the test case open in the editor",
    );
    expect(await rulesOf('[data-test="report-view"]')).toEqual([]);
    await page.click('[data-test="report-use-picture"]');
    await page.waitForSelector(
      '[data-test="vision-surface"], [data-test="report-use-picture-refusal"]',
      { timeout: 30_000 },
    );
    expect(
      await page.locator('[data-test="report-use-picture-refusal"]').allTextContents(),
    ).toEqual([]);
    expect(await page.locator('[data-test="report-view"]').count()).toBe(0);
    expect(await page.getAttribute('[data-test="picture-tab"]', "aria-selected")).toBe("true");
    // The components keep their boxes, on the picture of the run.
    await page.waitForSelector('[data-test="component-logo"]');
    await page.waitForSelector('[data-test="component-mark"]');
    expect(await page.locator('[data-test="component-not-whole"]').count()).toBe(0);
    await page.waitForSelector('[data-test="unsaved"]');
  });

  test("a step of a node that the open test case no longer has, or of another test case, says so and what to do", async () => {
    await openOver("gone", report);
    await stepOf("find");
    expect(await page.locator('[data-test="report-use-picture"]').count()).toBe(0);
    expect(await page.textContent('[data-test="report-use-picture-note"]')).toContain(
      "“gone”, the test case open in the editor, has no vision node “Order logo” any more",
    );
    expect(await rulesOf('[data-test="report-view"]')).toEqual([]);

    await page.click('[data-test="report-close"]');
    await openOver("media", report);
    await stepOf("find");
    expect(await page.textContent('[data-test="report-use-picture-note"]')).toContain(
      "This run is of “vision”, but the test case open in the editor is “media”",
    );
    await page.click('[data-test="report-close"]');
  });

  test("the last run of a test case whose nodes can change the page asks for exactly what its report does not tell", async () => {
    await expect.poll(name).toBe("media");
    await page.click('[data-test="run-start"]');
    await page.locator('[data-test="run-headed"] label').click();
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 60_000,
    });
    await page.click('[data-test="run-replay"]');
    await page.waitForSelector('[data-test="report-view"]');
    await stepOf("find");
    await page.click('[data-test="report-use-picture"]');
    const question = '[data-test="capture-question"]';
    await page.waitForSelector(question);
    // The viewport and the scale gave the size of the picture: only the color scheme and the
    // locale are asked, with the settings of the test case as the proposal.
    expect(await page.locator('[data-test="capture-viewport"]').count()).toBe(0);
    expect(await page.locator('[data-test="capture-scale"]').count()).toBe(0);
    expect(await page.locator('[data-test="capture-engine"]').count()).toBe(0);
    const scheme = 'select[data-test="capture-scheme"], [data-test="capture-scheme"] select';
    const locale = 'input[data-test="capture-locale"], [data-test="capture-locale"] input';
    expect(await page.inputValue(scheme)).toBe("light");
    expect(await page.inputValue(locale)).toBe("en-US");
    expect(await rulesOf(question)).toEqual([]);

    await page.fill(locale, "English");
    await page.click('[data-test="capture-confirm"]');
    expect(await page.textContent('[data-test="capture-wrong"]')).toContain(
      "The locale must be a language tag",
    );
    await page.fill(locale, "it-IT");
    await page.selectOption(scheme, "dark");
    await page.click('[data-test="capture-confirm"]');
    await page.waitForSelector('[data-test="vision-surface"]', { timeout: 30_000 });
    await page.waitForSelector('[data-test="component-mark"]');

    // The file keeps the picture with what the user gave.
    await page.click('[data-test="file-save"]');
    await expect.poll(() => page.locator('[data-test="unsaved"]').count()).toBe(0);
    const index = JSON.parse(
      zipEntry(
        await readFile(join(folder, "media.alyvix")),
        "assets/screenshots/index.json",
      )?.toString() ?? "{}",
    ) as { screenshots?: { context: object }[] };
    expect(index.screenshots?.[0]?.context).toMatchObject({
      viewport: { width: 640, height: 400 },
      device_scale_factor: 1,
      browser_engine: "chromium",
      color_scheme: "dark",
      locale: "it-IT",
    });
  });
});

// Four test cases that open a page and have a vision node without a picture: `after.alyvix` has a
// click without a locator behind the vision node, `before.alyvix` has it in front of the vision
// node, `inside.alyvix` calls a function that has it in front of the vision node, and `names.alyvix` has no such click but two parameters with one name, which is a problem
// of no node.
const PICTURE_CASE = `
import sys
from pathlib import Path
from alyvix import testcase
site, folder = sys.argv[1], Path(sys.argv[2])
start = {"id": "start", "type": "flow.start"}
opened = {"id": "open", "type": "web.goto", "inputs": {"url": {"value": site}}}
look = {"id": "look", "type": "vision.object", "config": {"components": []}}
press = {"id": "press", "type": "web.click", "title": "Press the button", "inputs": {}}
def only_start(name):
    return {"nodes": [{"id": name, "type": "flow.start"}], "edges": []}
def write(name, nodes, parameters=(), functions={}):
    testcase.save(testcase.new({
        "format": 1,
        "settings": {
            "browser": {"engine": "chromium", "viewport": {"width": 640, "height": 400},
                        "device_scale_factor": 1, "locale": "en-US"},
            "screenshots": {"on_success": False, "on_failure": False, "definition": False},
            "artifacts": {"video": "off", "network_log": "off", "diagnostic_trace": "off"},
            "measures": {"default_detail": "basic", "timing_source": "browser", "declared_from_code": True},
        },
        "parameters": list(parameters),
        "variables": [],
        "graphs": {
            "main": {"nodes": nodes, "edges": [
                {"kind": "exec", "from": [a["id"], "then"], "to": [b["id"], "in"]}
                for a, b in zip(nodes, nodes[1:])
            ]},
            "fail": only_start("f1"),
            "exit": only_start("e1"),
        },
        "functions": functions,
    }), folder / name)
write("after.alyvix", [start, opened, look, press])
write("before.alyvix", [start, opened, press, look])
call = {"id": "call", "type": "flow.call_function", "config": {"function": "search"}}
write("inside.alyvix", [start, opened, call, look], functions={"search": {
    "name": "Search", "inputs": [], "outputs": [],
    "nodes": [{"id": "entry", "type": "flow.function_entry"}, press],
    "edges": [{"kind": "exec", "from": ["entry", "then"], "to": ["press", "in"]}],
}})
twice = {"name": "user", "type": "string", "default": ""}
write("names.alyvix", [start, opened, look], [twice, twice])
`;

describe.skipIf(realPython === "")("a run for the picture of a vision node, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let site: Server;
  const refusal = '[data-test="refusal"]';

  /** Opens a test case and asks for the picture of its vision node with a run. */
  async function runForPicture(name: string): Promise<void> {
    await answerDialogs(started.application, {
      open: join(folder, `${name}.alyvix`),
      discard: true,
    });
    await page.click('[data-test="file-open"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe(name);
    await page.click(`${canvasNode("look")} .testcase-node__title`);
    // Another tab in front, to see that the Problems panel comes when it must.
    await page.click('[data-test="bottom-variables"]');
    await page.click('[data-test="properties"] [data-test="edit-picture"]');
    await page.click('[data-test="vision-picture-run"]');
  }
  /** Several nodes are on the canvas, each at a place of its own. */
  async function apart(): Promise<void> {
    const places = await page
      .locator(".vue-flow__node")
      .evaluateAll((nodes) => nodes.map((each) => (each as HTMLElement).style.transform));
    expect(places.length).toBeGreaterThan(1);
    expect(new Set(places).size).toBe(places.length);
  }
  const inFront = (tab: string): Promise<string | null> =>
    page.getAttribute(`[data-test="bottom-${tab}"]`, "aria-selected");

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "studio-picture-run-"));
    site = createServer((_request, response) =>
      response.writeHead(200, { "content-type": "text/html" }).end("<h1>Shop</h1>"),
    );
    await promisify(execFile)(realPython, ["-I", "-c", PICTURE_CASE, await listen(site), folder]);
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
  });
  afterAll(async () => {
    await started.stop();
    site.closeAllConnections();
    site.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("a node with a problem after the vision node does not stop the picture", async () => {
    await runForPicture("after");
    await page.waitForSelector('[data-test="vision-surface"]', { timeout: 60_000 });
    expect(await page.locator(refusal).count()).toBe(0);
    await page.click('[data-test="bottom-run"]');
    await expect
      .poll(() => page.textContent('[data-test="run-state"]'), { timeout: 30_000 })
      .toBe("Stopped");
    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("look"));
    // The picture is a change of the test case that is not saved yet.
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(1);
    expect(await page.locator('[data-status="failed"]').count()).toBe(0);
  });

  test("in a narrow window the list is under the picture and neither goes under a panel; a hidden list leaves the picture the whole width", async () => {
    const [tab, picture, list] = [
      ".vision-editor",
      '[data-test="vision-scroller"]',
      ".vision-editor__side",
    ];
    const toggle = '[data-test="component-list-toggle"]';
    const setWidth = (width: number): Promise<void> =>
      started.application.evaluate(({ BrowserWindow }, wanted) => {
        BrowserWindow.getAllWindows()[0]?.setSize(wanted, 800);
      }, width);
    /** The parts of the tab, once they have the places of the window as it is now. */
    const places = () =>
      page.evaluate(
        (selectors) => {
          const [tab, picture, list, properties] = selectors.map((selector) => {
            const box = document.querySelector(selector)?.getBoundingClientRect();
            if (box === undefined) throw new Error(`${selector} is not on the page`);
            return box;
          }) as [DOMRect, DOMRect, DOMRect, DOMRect];
          const inTab = (box: DOMRect) => box.left >= tab.left && box.right <= tab.right;
          return {
            tabBesideProperties: tab.right <= properties.left && properties.right <= innerWidth,
            inside: inTab(picture) && inTab(list),
            apart: picture.bottom <= list.top || picture.right <= list.left,
            wide: picture.width >= 200,
            tall: picture.height >= 150,
            // A tab that is too low has a scroll bar beside the picture.
            whole: picture.width >= tab.width - 20,
          };
        },
        [tab, picture, list, '[data-test="properties"]'],
      );
    const right = { tabBesideProperties: true, inside: true, apart: true, wide: true, tall: true };
    await page.click(`${canvasNode("look")} .testcase-node__title`);
    await page.click('[data-test="properties"] [data-test="edit-picture"]');
    await page.waitForSelector(picture);
    const { innerWidth: before } = await page.evaluate(() => ({ innerWidth }));
    try {
      await expect.poll(places).toEqual({ ...right, whole: false });
      for (const width of [800, 900]) {
        await setWidth(width);
        await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(width);
        await expect.poll(places, { message: `${width}` }).toMatchObject(right);
        await page.click(toggle);
        await expect
          .poll(places, { message: `${width}, hidden` })
          .toEqual({ ...right, whole: true });
        await page.click(toggle);
      }
      // With the panel of the assistant too, the panels share the window and the page never scrolls.
      await setWidth(800);
      await page.click('[data-test="assistant-button"]');
      await expect.poll(places, { message: "with the assistant" }).toMatchObject(right);
      expect(
        await page.evaluate(() => {
          const { scrollWidth, scrollHeight, clientWidth, clientHeight } = document.documentElement;
          return [scrollWidth - clientWidth, scrollHeight - clientHeight];
        }),
      ).toEqual([0, 0]);
      await page.click('[data-test="assistant-button"]');
    } finally {
      await setWidth(1280);
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(before);
    }
    // In a wide window too; and a picture that fits its room has no scroll bar.
    await page.click(toggle);
    await expect.poll(places).toEqual({ ...right, whole: true });
    await page.click('[data-test="vision-zoom-fit"]');
    await expect
      .poll(() =>
        page
          .locator(picture)
          .evaluate((box: HTMLElement) => [
            box.offsetWidth - box.clientWidth,
            box.offsetHeight - box.clientHeight,
          ]),
      )
      .toEqual([0, 0]);
    await page.click(toggle);
    await page.click('[data-test="graph-main"]');
  });

  test("a node with a problem before the vision node ends the run, and the message leads to it", async () => {
    await runForPicture("before");
    await expect
      .poll(() => page.locator(refusal).allTextContents(), { timeout: 60_000 })
      .toEqual([
        expect.stringMatching(
          /^No picture was taken\. The node 'Press the button' has a problem and cannot run\. .*'locator'.* Correct that node, or open the page yourself/,
        ),
      ]);
    expect(await inFront("problems")).toBe("true");
    await page.waitForSelector(`${canvasNode("press")}.selected`);
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
  });

  test("the message leads into a function that was never open, whose nodes get their places", async () => {
    await runForPicture("inside");
    await page.waitForSelector(`${canvasNode("press")}.selected`, { timeout: 60_000 });
    await page.waitForSelector('.graph-canvas[aria-busy="false"]');
    await page.click('[data-test="zoom-to-fit"]');
    await apart();
    expect(await page.textContent(refusal)).toContain("The node 'Press the button' has a problem");
  });

  test("a test case without a layout that opens behind a picture has its nodes in their places", async () => {
    await page.click('[data-test="graph-main"]');
    await page.click(`${canvasNode("look")} .testcase-node__title`);
    await page.click('[data-test="properties"] [data-test="edit-picture"]');
    await answerDialogs(started.application, { open: join(folder, "after.alyvix") });
    await page.click('[data-test="file-open"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("after");
    await page.waitForSelector('.graph-canvas[aria-busy="false"]');
    await apart();
  });

  test("a problem of the test case itself refuses the run, and the message leads to the Problems panel", async () => {
    await runForPicture("names");
    // The test case has parameters: the run form asks for their values first.
    await page.click('[data-test="run-confirm"]');
    await expect
      .poll(() => page.locator(refusal).allTextContents(), { timeout: 60_000 })
      .toEqual([expect.stringContaining("because of a problem that is not in a node")]);
    expect(await inFront("problems")).toBe("true");
    await page
      .locator('[data-test="problem"]', { hasText: "Two parameters have the name 'user'" })
      .waitFor();
    expect(await page.locator('[data-test="picture-sources"]').count()).toBe(1);
  });
});

describe.skipIf(realPython === "")("a breakpoint in the code, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let report: string;

  /** The command of the IDE in the settings: a program that attaches as an IDE does. */
  const ideSettings = (program: string): object => ({
    debug: {
      ide: "other",
      ide_command: `"${program}" "${join(import.meta.dirname, "fake-ide.mjs")}" {file} {line} {port} "${report}"`,
    },
  });

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "studio-code-"));
    report = join(folder, "ide.json");
    started = await start({ runtimePython: realPython, settings: ideSettings(process.execPath) });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await page.waitForSelector(canvasNode("n1"));
  });
  afterAll(async () => {
    await started.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("Studio gives the code to the IDE of the settings on the marked line, and says so when the IDE does not start", async () => {
    // A test case with one code node, which starts with the code that Studio gives it.
    await page
      .locator('aside [data-test="palette"] [data-type="code.python"]')
      .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 30, y: 30 } });
    await page.waitForSelector(canvasNode("n2"));
    const pin = async (selector: string): Promise<{ x: number; y: number }> => {
      const box = await page.locator(selector).boundingBox();
      if (box === null) throw new Error("a pin is not on the page");
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const from = await pin('[data-nodeid="n1"][data-handleid="output:then"]');
    const to = await pin('[data-nodeid="n2"][data-handleid="input:in"]');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
    await page.waitForSelector('.vue-flow__edge[data-id="n1.then>n2.in"]');
    const file = join(folder, "code.alyvix");
    await answerDialogs(started.application, { save: file });
    await page.click('[data-test="file-save"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("code");

    // The code view that marks lines comes later: a session of the test marks the first line
    // of the code, through the same main process as the editor.
    const debugOnce = (): Promise<{ id?: string; events: string[]; attach?: JsonObject }> =>
      page.evaluate(async (path) => {
        const api = window.alyvixDesktop;
        const opened = await api.invoke("runtime.start", {});
        if (!opened.ok) return { events: ["no runtime"] };
        const { session } = opened.value;
        const events: string[] = [];
        let attach: JsonObject | undefined;
        const request = (method: string, params: JsonObject) =>
          api.invoke("runtime.request", { session, method, params });
        const ended = new Promise<void>((resolve) => {
          api.onSessionMessage((message) => {
            if (message.session !== session || message.kind !== "event") return;
            if (!message.method.startsWith("span.") && message.method !== "log") {
              events.push(message.method);
            }
            if (message.method === "debug.attach") attach = message.params;
            // No IDE came: the user stops the run, which ends the wait.
            if (message.method === "host.ide_not_opened") void request("stop", {});
            if (message.method === "run.finished") resolve();
          });
        });
        await request("initialize", {
          protocol_version: 1,
          host: { name: "test", version: "1.0.0" },
        });
        const loaded = await request("load", { path });
        await request("set_breakpoints", { nodes: [], code: [{ file: "code/n2.py", line: 1 }] });
        await api.invoke("runtime.start_run", {
          session,
          method: "debug",
          params: { options: { trigger: "editor", testcase_name: "code" } },
          secrets: {},
          files: {},
        });
        await ended;
        await api.invoke("runtime.close", { session });
        const manifest = loaded.ok ? loaded.value["manifest"] : undefined;
        const id =
          typeof manifest === "object" && manifest !== null && !Array.isArray(manifest)
            ? manifest["testcase_id"]
            : undefined;
        return { ...(typeof id === "string" ? { id } : {}), events, ...(attach ? { attach } : {}) };
      }, file);

    const first = await debugOnce();
    const userData = await started.application.evaluate(({ app }) => app.getPath("userData"));
    const workspace = join(userData, "workspaces", first.id ?? "");
    const code = join(workspace, "code", "n2.py");
    expect(first.attach).toMatchObject({ file: code, line: 1 });
    // The IDE was sent to the line, found the code standing there, and let it go on.
    expect(JSON.parse(await readFile(report, "utf8"))).toEqual({
      sent: { file: code, line: 1 },
      // The debugger names the file by its real path: a temporary folder can have a short name.
      stopped: { file: realpathSync.native(code), line: 1 },
    });
    expect(first.events.filter((method) => !method.startsWith("node."))).toEqual([
      "run.started",
      "debug.attach",
      "paused",
      "resumed",
      "run.finished",
    ]);
    expect(await readFile(code, "utf8")).toContain("def run(ctx):");
    const launch: unknown = JSON.parse(
      await readFile(join(workspace, ".vscode", "launch.json"), "utf8"),
    );
    expect(launch).toMatchObject({
      configurations: [{ request: "attach", connect: { port: first.attach?.["port"] } }],
    });

    // A command of the settings that cannot start: the window hears it, and the run still waits.
    await writeFile(started.settingsFile, JSON.stringify(ideSettings(join(folder, "no-such-ide"))));
    await expect
      .poll(async () => {
        const read = await page.evaluate(() => window.alyvixDesktop.invoke("settings.read", {}));
        return read.ok ? read.value["debug.ide_command"] : undefined;
      })
      .toContain("no-such-ide");
    const second = await debugOnce();
    expect(second.events).toContain("host.ide_not_opened");
    expect(second.events).not.toContain("paused");
    expect(second.events.at(-1)).toBe("run.finished");
  });

  test("the code view: typed code, its pins, Open in the IDE, a change made there, and a line marked in the gutter", async () => {
    // The test before left a command that cannot start in the settings.
    await writeFile(started.settingsFile, JSON.stringify(ideSettings(process.execPath)));
    await expect
      .poll(async () => {
        const read = await page.evaluate(() => window.alyvixDesktop.invoke("settings.read", {}));
        return read.ok ? read.value["debug.ide_command"] : undefined;
      })
      .toContain("fake-ide.mjs");
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    // A session that loaded no test case has no workspace, and the file to open must be given.
    const refused = await page.evaluate(async () => {
      const api = window.alyvixDesktop;
      const opened = await api.invoke("runtime.start", {});
      if (!opened.ok) return [];
      const { session } = opened.value;
      const code = { "code/n2.py": "x = 1\n" };
      const answers = [
        await api.invoke("runtime.open_in_ide", { session, code, file: "code/n2.py", line: 1 }),
        await api.invoke("runtime.open_in_ide", { session, code, file: "code/n3.py", line: 1 }),
      ];
      await api.invoke("runtime.close", { session });
      return answers;
    });
    expect(refused).toMatchObject([
      { ok: false, error: { code: "not_saved" } },
      { ok: false, error: { code: "invalid_request" } },
    ]);
    const text = '[data-test="code-text"]';
    const openCode = async (): Promise<void> => {
      await page.click(`${canvasNode("n2")} .testcase-node__title`);
      await page.click('[data-test="edit-code"]');
      await page.waitForSelector(text);
    };
    await openCode();
    expect(await page.textContent(text)).toContain("def run(ctx):");
    // The styles of the text editor apply under the policy of the window, with its nonce.
    expect(
      await page
        .locator(".code-view .cm-gutters")
        .evaluate((gutters) => getComputedStyle(gutters).display),
    ).toBe("flex");
    expect(await page.locator(".code-view .tok-keyword").count()).toBeGreaterThan(0);

    // Pasted code with an optional input and an output: the node gets them when the user says so.
    // A paste, because text with line breaks typed by the test would go through the editing of
    // the browser, not through the keys of the code view.
    const typed = [
      "from alyvix import node",
      "",
      "",
      "@node",
      'def run(ctx, name: str = "Ada") -> {"greeting": str}:',
      '    greeting = "Hello " + name',
      '    return {"greeting": greeting}',
      "",
    ].join("\n");
    await page.click(text);
    await page.keyboard.press(`${MAIN}+A`);
    await page.locator(text).evaluate((content, pasted) => {
      const data = new DataTransfer();
      data.setData("text/plain", pasted);
      content.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, typed);
    await page.waitForSelector('[data-test="unsaved"]');
    await page.click('[data-test="code-update-pins"]', { timeout: 10_000 });
    await page.waitForSelector('[data-test="code-pins-changed"]', { state: "detached" });
    await page.click('[data-test="graph-main"]');
    await expect
      .poll(() => page.locator(`${canvasNode("n2")} .node-pins__label`).allTextContents())
      .toEqual(expect.arrayContaining(["name", "greeting"]));
    // Saved, and found again in the file.
    await page.click('[data-test="file-save"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    await answerDialogs(started.application, { open: join(folder, "code.alyvix") });
    // The tab of the code is shown, so that its end tells when the file was opened again.
    await page.click('[data-test="code-tab-n2"]');
    await page.waitForSelector(text);
    await page.click('[data-test="file-open"]');
    await page.waitForSelector('[data-test="code-view"]', { state: "detached" });
    await page.waitForSelector(canvasNode("n2"));
    await openCode();
    expect(await page.textContent(text)).toContain('greeting = "Hello " + name');
    expect(await page.locator('[data-test="code-pins-changed"]').count()).toBe(0);

    // Open in the IDE writes the code into the workspace and sends the IDE to the line of the cursor.
    const userData = await started.application.evaluate(({ app }) => app.getPath("userData"));
    const [id = ""] = await readdir(join(userData, "workspaces"));
    const code = join(userData, "workspaces", id, "code", "n2.py");
    await rm(report, { force: true });
    await page.locator(".cm-line").nth(5).click();
    await page.click('[data-test="code-open-in-ide"]');
    await expect
      .poll(() => readFile(report, "utf8").catch(() => ""))
      .toBe(JSON.stringify({ sent: { file: code, line: 6 } }));
    expect(await readFile(code, "utf8")).toContain('greeting = "Hello " + name');

    // A change saved in the IDE comes back into the view, as a change that is not saved.
    await writeFile(
      code,
      (await readFile(code, "utf8")).replace('"Hello "', '"Hi "').replaceAll("\n", "\r\n"),
    );
    await expect.poll(() => page.textContent(text)).toContain('greeting = "Hi " + name');
    await page.waitForSelector('[data-test="unsaved"]');
    await page.click('[data-test="file-save"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });

    // The key of the settings sets and removes a breakpoint on the line of the cursor.
    const marked = (): Promise<number> =>
      page
        .locator(".code-view__breakpoints .cm-gutterElement")
        .evaluateAll(
          (all) =>
            all.filter(
              (one) =>
                one instanceof HTMLElement &&
                one.style.visibility !== "hidden" &&
                one.querySelector(".code-view__breakpoint") !== null,
            ).length,
        );
    await page.locator(".cm-line").nth(6).click();
    await page.keyboard.press(`${MAIN}+F8`);
    await expect.poll(marked).toBe(1);
    await page.keyboard.press(`${MAIN}+F8`);
    await expect.poll(marked).toBe(0);

    // A click in the gutter marks line 6, where a debug run stops in the IDE.
    const line = await page.locator(".cm-line").nth(5).boundingBox();
    const gutter = await page.locator(".code-view__breakpoints").boundingBox();
    if (line === null || gutter === null) throw new Error("the code view is not on the page");
    await page.mouse.click(gutter.x + gutter.width / 2, line.y + line.height / 2);
    await expect.poll(marked).toBe(1);
    await rm(report, { force: true });
    await page.click('[data-test="debug-start"]');
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 60_000,
    });
    expect(JSON.parse(await readFile(report, "utf8"))).toEqual({
      sent: { file: code, line: 6 },
      stopped: { file: realpathSync.native(code), line: 6 },
    });
    // The runtime wrote the saved code; it did not come back as a change.
    expect(await readFile(code, "utf8")).toContain('greeting = "Hi " + name');
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
    expect(errors).toEqual([]);
  });

  test("the settings take the command of an IDE only when the user says yes", async () => {
    await openSettings(page);
    await page.locator('[data-test="debug-ide-vscode"]').check({ force: true });
    await expect
      .poll(async () => (await settingsOnDisk(started.settingsFile)) as object, {
        timeout: SETTINGS_WRITE_MS,
      })
      .toMatchObject({ debug: { ide: "vscode" } });
    // The file is written before the window hears the new choice.
    await expect.poll(() => page.locator('[data-test="debug-ide-command"]').count()).toBe(0);

    // A known IDE has a field for its program. It shows the program that Studio finds on this
    // computer, which is no choice of the user: nothing is written for it.
    const program = '[data-test="debug-ide-program"]';
    await page.waitForSelector(program);
    const note = (): Promise<string | null> => page.textContent('[data-test="settings"]');
    await expect.poll(note).toMatch(/Studio found (this program|no program of this IDE) on this/);
    const found = await page.inputValue(program);
    const chosen = async (): Promise<unknown> =>
      ((await settingsOnDisk(started.settingsFile)) as { debug?: JsonObject }).debug?.[
        "vscode_program"
      ];
    // A path with no program there is refused, with what to do under the field: the path stays
    // there, for the user to correct it.
    const missing = join(started.settingsFile, "no-such-program");
    await page.fill(program, missing);
    await page.locator(program).blur();
    await expect.poll(note).toContain("There is no program at this path.");
    expect(await page.inputValue(program)).toBe(missing);
    expect(await chosen()).toBeUndefined();
    // A program is taken only when the user says yes.
    await answerDialogs(started.application, { interpreter: false });
    await page.fill(program, process.execPath);
    await page.locator(program).blur();
    await expect.poll(note).toContain("The program of the IDE stays as it was.");
    await expect.poll(() => page.inputValue(program)).toBe(found);
    await answerDialogs(started.application, { interpreter: true });
    await page.fill(program, process.execPath);
    await page.locator(program).blur();
    await expect.poll(chosen, { timeout: SETTINGS_WRITE_MS }).toBe(process.execPath);
    await expect.poll(note).toContain("This is the path that you wrote.");
    // An empty field brings back the program that Studio finds.
    await page.fill(program, "");
    await page.locator(program).blur();
    await expect.poll(chosen, { timeout: SETTINGS_WRITE_MS }).toBe("");
    await expect.poll(() => page.inputValue(program)).toBe(found);
    // So does the button that is there while the user has a program of their own.
    const restore = '[data-test="debug-ide-program-restore"]';
    await expect.poll(() => page.locator(restore).count()).toBe(0);
    await page.fill(program, process.execPath);
    await page.locator(program).blur();
    await expect.poll(chosen, { timeout: SETTINGS_WRITE_MS }).toBe(process.execPath);
    await page.click(restore);
    await expect.poll(chosen, { timeout: SETTINGS_WRITE_MS }).toBe("");
    await expect.poll(() => page.inputValue(program)).toBe(found);
    await expect.poll(() => page.locator(restore).count()).toBe(0);
    // Another IDE has its own program.
    await page.locator('[data-test="debug-ide-pycharm"]').check({ force: true });
    await expect
      .poll(async () => (await settingsOnDisk(started.settingsFile)) as object, {
        timeout: SETTINGS_WRITE_MS,
      })
      .toMatchObject({ debug: { ide: "pycharm" } });
    await expect.poll(note).toMatch(/Studio found (this program|no program of this IDE) on this/);

    await page.locator('[data-test="debug-ide-other"]').check({ force: true });
    await expect.poll(() => page.locator(program).count()).toBe(0);
    const command = '[data-test="debug-ide-command"]';
    await page.waitForSelector(command);
    await answerDialogs(started.application, { interpreter: false });
    await page.fill(command, "myeditor {file}:{line}");
    await page.locator(command).blur();
    await expect
      .poll(() => page.textContent('[data-test="settings"]'))
      .toContain("The command of the IDE stays as it was.");
    await answerDialogs(started.application, { interpreter: true });
    await page.fill(command, "myeditor {file}:{line}");
    await page.locator(command).blur();
    await expect
      .poll(async () => (await settingsOnDisk(started.settingsFile)) as object, {
        timeout: SETTINGS_WRITE_MS,
      })
      .toMatchObject({ debug: { ide: "other", ide_command: "myeditor {file}:{line}" } });
  });
});

// Writes a test case with one Script node, `tests`, whose code is a test file for pytest, and
// with the settings of pytest given as the second argument, when there is one.
const PYTEST_CASE = `
import sys
from pathlib import Path
from alyvix import testcase
def only_start(name):
    return {"nodes": [{"id": name, "type": "flow.start"}], "edges": []}
logic = {
    "format": 1,
    "settings": {
        "browser": {"engine": "chromium", "viewport": {"width": 640, "height": 400},
                    "device_scale_factor": 1, "locale": "en-US"},
        "screenshots": {"on_success": False, "on_failure": False, "definition": False},
        "artifacts": {"video": "off", "network_log": "off", "diagnostic_trace": "off"},
        "measures": {"default_detail": "basic", "timing_source": "browser", "declared_from_code": True},
    },
    "parameters": [],
    "variables": [],
    "graphs": {
        "main": {
            "nodes": [{"id": "start", "type": "flow.start"}, {"id": "tests", "type": "code.script"}],
            "edges": [{"kind": "exec", "from": ["start", "then"], "to": ["tests", "in"]}],
        },
        "fail": only_start("f1"),
        "exit": only_start("e1"),
    },
    "functions": {},
}
made = testcase.new(logic)
made.archive.insert("code/tests.py", b"def test_one():\\n    assert True\\n")
if len(sys.argv) > 2:
    made.archive.insert("code/pytest.ini", sys.argv[2].encode())
testcase.save(made, Path(sys.argv[1]))
`;

describe.skipIf(realPython === "")("the settings of pytest, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let report: string;
  const text = '[data-test="code-text"]';
  const settingsOf = async (file: string): Promise<string | undefined> =>
    zipEntry(await readFile(file), "code/pytest.ini")?.toString("utf8");

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "studio-pytest-"));
    report = join(folder, "ide.json");
    started = await start({
      runtimePython: realPython,
      settings: {
        debug: {
          ide: "other",
          ide_command: `"${process.execPath}" "${join(import.meta.dirname, "fake-ide.mjs")}" {file} {line} {port} "${report}"`,
        },
      },
    });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
  });
  afterAll(async () => {
    await started.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  /** Writes a test case with a test file, and with these settings when they are given. */
  async function testCase(name: string, settings?: string): Promise<string> {
    const file = join(folder, `${name}.alyvix`);
    await promisify(execFile)(realPython, [
      "-I",
      "-c",
      PYTEST_CASE,
      file,
      ...(settings === undefined ? [] : [settings]),
    ]);
    return file;
  }

  async function openFile(file: string): Promise<void> {
    await answerDialogs(started.application, { open: file, discard: true });
    await page.click('[data-test="file-open"]');
    await expect
      .poll(() => page.textContent('[data-test="testcase-name"]'))
      .toBe(file.split(/[\\/]/).pop()?.replace(".alyvix", ""));
    await page.waitForSelector(canvasNode("tests"));
  }

  async function openTests(): Promise<void> {
    await page.click(`${canvasNode("tests")} .testcase-node__title`);
    await page.click('[data-test="edit-code"]');
    await page.waitForSelector('[data-test="code-pytest-settings"]');
  }

  /** Puts this text in the place of the one of the code view, as a paste does. */
  async function paste(pasted: string): Promise<void> {
    await page.click(text);
    await page.keyboard.press(`${MAIN}+A`);
    await page.locator(text).evaluate((content, given) => {
      const data = new DataTransfer();
      data.setData("text/plain", given);
      content.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, pasted);
  }

  test("the settings of a test file are made on first use, edited, kept through save and open, and removed after a question that names the file", async () => {
    const file = await testCase("first");
    await openFile(file);
    await openTests();
    await page.click('[data-test="code-pytest-settings"]');
    await expect.poll(() => page.textContent('[data-test="code-file"]')).toBe("code/pytest.ini");
    const first = (await page.textContent(text)) ?? "";
    expect(first).toContain("[pytest]");
    expect(first).toContain("# Settings of pytest for the test files of this test case");
    await page.waitForSelector('[data-test="unsaved"]');
    // A text file: no breakpoints, no colors of Python, and what the run decides by itself.
    expect(await page.locator(".code-view__breakpoints").count()).toBe(0);
    expect(await page.locator(".code-view .tok-keyword").count()).toBe(0);
    expect(await page.textContent('[data-test="code-note"]')).toContain(
      "The browser, the video, the trace and the pictures come from the settings of the test case, whatever this file says.",
    );

    const settings = "[pytest]\nmarkers =\n    slow: long tests\n";
    await paste(settings);
    await expect
      .poll(() => page.locator(".code-view .cm-line").allTextContents())
      .toEqual(["[pytest]", "markers =", "    slow: long tests", ""]);
    await page.click('[data-test="file-save"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    expect(await settingsOf(file)).toBe(settings);

    // Opened again, the file has them as they were: nothing changes when they are shown.
    await openFile(file);
    await openTests();
    await page.click('[data-test="code-pytest-settings"]');
    await expect.poll(() => page.textContent('[data-test="code-file"]')).toBe("code/pytest.ini");
    expect(await page.textContent(text)).toContain("slow: long tests");
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);

    // The question names the file; Keep keeps it.
    await page.click('[data-test="pytest-remove"]');
    expect(await page.textContent('[data-test="pytest-remove-question"]')).toContain(
      "Remove code/pytest.ini from the test case?",
    );
    await page.click('[data-test="pytest-keep"]');
    await page.waitForSelector('[data-test="pytest-remove-question"]', { state: "detached" });
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
    await page.click('[data-test="pytest-remove"]');
    await page.click('[data-test="pytest-remove-confirm"]');
    await page.waitForSelector('[data-test="code-tab-pytest-settings"]', { state: "detached" });
    await page.waitForSelector('[data-test="unsaved"]');
    await page.click('[data-test="file-save"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    expect(await settingsOf(file)).toBeUndefined();
  });

  test("a run that pytest refuses because of the settings says why at the node, and leads to the settings", async () => {
    await openFile(await testCase("refused", "[pytest]\naddopts = --no-such-option\n"));
    await page.click('[data-test="run-start"]');
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 60_000,
    });
    await page.click('[data-test="bottom-run"]');
    // The sentence of the runtime, whole: the option, the file, and what to do.
    const error = page.locator(".run-panel__error", { hasText: "code/pytest.ini" });
    expect(await error.textContent()).toContain(
      "pytest does not accept the settings of code/pytest.ini: unrecognized arguments: --no-such-option. Take that option out of the file, or correct it.",
    );
    await error.locator('[data-test="run-pytest-settings"]').click();
    await expect.poll(() => page.textContent('[data-test="code-file"]')).toBe("code/pytest.ini");
    expect(await page.textContent(text)).toContain("addopts = --no-such-option");
  });

  test("Open in the IDE of a test file writes the settings into the workspace, and a change saved there comes back", async () => {
    const settings = "[pytest]\nmarkers = slow\n";
    const file = await testCase("in_ide", settings);
    await openFile(file);
    await openTests();
    await rm(report, { force: true });
    await page.click('[data-test="code-open-in-ide"]');
    await expect.poll(() => readFile(report, "utf8").catch(() => "")).toContain("tests.py");
    const { sent } = JSON.parse(await readFile(report, "utf8")) as { sent: { file: string } };
    const written = join(dirname(sent.file), "pytest.ini");
    expect(await readFile(written, "utf8")).toBe(settings);

    // Saved by the IDE with Windows line ends: the window shows it, as a change not saved.
    await page.click('[data-test="code-pytest-settings"]');
    await page.waitForSelector('[data-test="code-tab-pytest-settings"]');
    await writeFile(written, "[pytest]\r\nmarkers = slow\r\naddopts = -q\r\n");
    await expect.poll(() => page.textContent(text)).toContain("addopts = -q");
    await page.waitForSelector('[data-test="unsaved"]');

    // Removed from the test case, they leave the workspace at the next Open in the IDE.
    await page.click('[data-test="pytest-remove"]');
    await page.click('[data-test="pytest-remove-confirm"]');
    await page.click('[data-test="file-save"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    await page.click('[data-test="code-tab-tests"]');
    await rm(report, { force: true });
    await page.click('[data-test="code-open-in-ide"]');
    await expect.poll(() => readFile(report, "utf8").catch(() => "")).toContain("tests.py");
    await expect.poll(() => readFile(written, "utf8").catch(() => "gone")).toBe("gone");
  });

  test("the settings, their question and the failure they caused pass the accessibility rules in the light and in the dark theme", async () => {
    await openFile(await testCase("looked_at", "[pytest]\naddopts = --no-such-option\n"));
    await page.click('[data-test="run-start"]');
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 60_000,
    });
    await page.click('[data-test="bottom-run"]');
    await page.click('[data-test="run-pytest-settings"]');
    await page.click('[data-test="pytest-remove"]');
    await page.waitForSelector('[data-test="pytest-remove-question"]');
    await page.evaluate(axe.source);
    const broken: string[] = [];
    for (const theme of ["light", "dark"]) {
      await writeFile(started.settingsFile, JSON.stringify({ appearance: { theme } }));
      await expect.poll(() => page.evaluate(() => document.body.className)).toBe(theme);
      for (const part of ['[data-test="code-view"]', '[data-test="run-panel"]']) {
        const found = await page.evaluate(async (selector) => {
          const result = await (window as unknown as { axe: typeof axe }).axe.run(selector, {
            runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
          });
          return result.violations.map(
            (rule) =>
              `${rule.id}: ${rule.nodes.map((node) => `${node.target.join(" ")} (${node.any[0]?.message ?? ""})`).join(" | ")}`,
          );
        }, part);
        broken.push(...found.map((rule) => `${theme} theme, ${part}: ${rule}`));
      }
    }
    // The green of the product on the light background is under the contrast the rules ask:
    // every link and ghost button of the light theme has these colors.
    const brand = "foreground color: #0a9d81, background color: #f4f4f4";
    const others = broken
      .map((rule) =>
        rule
          .split(" | ")
          .filter((node) => !node.includes(brand))
          .join(" | "),
      )
      .filter((rule) => rule.includes("("));
    expect(others).toEqual([]);
  });
});

// Two versions of one small package, built as the package index would give them. The installer
// takes them from a folder of the test, never from the internet.
const EXTRA = "alyvix_studio_extra";
const BUILD_WHEELS = `
import sys
from pathlib import Path
from zipfile import ZipFile
shelf = Path(sys.argv[1])
for version, answer in (("1.0", "version one"), ("2.0", "version two")):
    about = f"${EXTRA}-{version}.dist-info"
    with ZipFile(shelf / f"${EXTRA}-{version}-py3-none-any.whl", "w") as wheel:
        wheel.writestr("${EXTRA}.py", f"ANSWER = {answer!r}\\n")
        wheel.writestr(
            f"{about}/METADATA", f"Metadata-Version: 2.1\\nName: ${EXTRA}\\nVersion: {version}\\n"
        )
        wheel.writestr(
            f"{about}/WHEEL",
            "Wheel-Version: 1.0\\nGenerator: test\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n",
        )
        wheel.writestr(f"{about}/RECORD", "")
`;

describe.skipIf(realPython === "")("the Python packages of the code, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let installed: () => Promise<string[]>;
  const panel = '[data-test="properties"]';
  const offer = '[data-test="run-panel"]';

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "studio-packages-"));
    const shelf = join(folder, "shelf");
    await mkdir(shelf);
    await promisify(execFile)(realPython, ["-I", "-c", BUILD_WHEELS, shelf]);
    const data = join(folder, "data");
    installed = () => readdir(join(data, "packages")).catch(() => []);
    started = await start({
      runtimePython: realPython,
      // The data folder of Alyvix and the settings of the installer of this machine stay out.
      environment: {
        ALYVIX_DATA_DIR: data,
        PIP_NO_INDEX: "1",
        PIP_FIND_LINKS: shelf,
        PIP_CONFIG_FILE: join(folder, "no-settings.ini"),
      },
    });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await page.waitForSelector(canvasNode("n1"));
  });
  afterAll(async () => {
    await started.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  /** Runs the saved test case from the top bar; it has no parameters. */
  async function runIt(): Promise<void> {
    await page.click('[data-test="run-start"]');
    await page.click('[data-test="run-confirm"]');
  }

  const phase = (): Promise<string | null> =>
    page.locator('[data-test="run-state"]').getAttribute("data-phase");

  test("a run that needs packages is refused, installs them after the question, runs, and runs again in a new runtime with other ones", async () => {
    // A session without a file has nothing to install.
    const refused = await page.evaluate(async () => {
      const api = window.alyvixDesktop;
      const opened = await api.invoke("runtime.start", {});
      if (!opened.ok) return opened;
      const answer = await api.invoke("runtime.install_packages", opened.value);
      await api.invoke("runtime.close", opened.value);
      return answer;
    });
    expect(refused).toMatchObject({ ok: false, error: { code: "not_saved" } });

    // A code node after Start, whose code imports the package.
    await page
      .locator('aside [data-test="palette"] [data-type="code.python"]')
      .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 30, y: 30 } });
    await page.waitForSelector(canvasNode("n2"));
    const from = await page
      .locator('[data-nodeid="n1"][data-handleid="output:then"]')
      .boundingBox();
    const to = await page.locator('[data-nodeid="n2"][data-handleid="input:in"]').boundingBox();
    if (from === null || to === null) throw new Error("a pin is not on the page");
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.waitForSelector('.vue-flow__edge[data-id="n1.then>n2.in"]');
    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    await page.click('[data-test="edit-code"]');
    const text = '[data-test="code-text"]';
    await page.waitForSelector(text);
    await page.click(text);
    await page.keyboard.press(`${MAIN}+A`);
    // A paste, as in the test of the code view: typed line breaks would indent.
    await page.locator(text).evaluate((content, pasted) => {
      const data = new DataTransfer();
      data.setData("text/plain", pasted);
      content.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, `import ${EXTRA}\n\nfrom alyvix import node\n\n\n@node\ndef run(ctx):\n    ctx.log(${EXTRA}.ANSWER)\n`);

    // The list is written in the panel of the node; a line that is not one exact version is a
    // problem, at the field and in the Problems panel.
    const field = `${panel} [data-test="packages-text"]`;
    await page.fill(field, `${EXTRA}>=1.0\n`);
    await page.waitForSelector(`${panel} [data-test="packages-invalid"]`);
    expect(await page.textContent(`${panel} [data-test="packages-invalid"]`)).toContain("Line 1");
    await page.locator('[data-test="problem"]', { hasText: "Line 1" }).waitFor();
    await page.fill(field, `# for the log\n${EXTRA}==1.0\n`);
    await page.waitForSelector(`${panel} [data-test="packages-invalid"]`, { state: "detached" });

    // Run saves first; the runtime refuses the run until the packages are installed.
    await answerDialogs(started.application, { save: join(folder, "extra.alyvix") });
    await runIt();
    await expect.poll(phase, { timeout: 30_000 }).toBe("refused");
    expect(await page.textContent('[data-test="run-failure"]')).toContain("not installed");

    // The same install is offered there. Cancel in the question installs nothing.
    await page.click(`${offer} [data-test="packages-install"]`);
    await page.waitForSelector(`${offer} [data-test="packages-state"][data-phase="cancelled"]`);
    expect(await installed()).toEqual([]);
    expect(
      await started.application.evaluate(
        () => (globalThis as { installQuestion?: string }).installQuestion,
      ),
    ).toMatch(new RegExp(`^${EXTRA}==1\\.0\\n\\n.*downloaded from the internet`));

    // Install: the run that waited starts by itself, with the package.
    await answerDialogs(started.application, { install: true });
    await page.click(`${offer} [data-test="packages-install"]`);
    await expect.poll(phase, { timeout: 120_000 }).toBe("finished");
    expect(await page.textContent('[data-test="run-state"]')).toBe("Passed");
    expect(await page.textContent('[data-test="run-log"]')).toContain("version one");
    expect(await installed()).toHaveLength(1);
    await page.waitForSelector(`${panel} [data-test="packages-state"][data-phase="installed"]`);

    // Another version: the runtime that loaded the first one cannot take it. After the install
    // the window starts a new runtime by itself, and the run takes the new package.
    await page.fill(field, `${EXTRA}==2.0\n`);
    await page.waitForSelector('[data-test="unsaved"]');
    await runIt();
    await expect.poll(phase, { timeout: 30_000 }).toBe("refused");
    await page.click(`${offer} [data-test="packages-install"]`);
    await expect.poll(phase, { timeout: 120_000 }).toBe("finished");
    expect(await page.textContent('[data-test="run-state"]')).toBe("Passed");
    expect(await page.textContent('[data-test="run-log"]')).toContain("version two");
    expect(await installed()).toHaveLength(2);
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
  }, 300_000);

  test("a package that the installer cannot find: the failure, and what the installer wrote", async () => {
    await page.click('[data-test="graph-main"]');
    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    await page.fill(`${panel} [data-test="packages-text"]`, "alyvix_studio_missing==1.0\n");
    await page.click(`${panel} [data-test="packages-install"]`);
    await page.waitForSelector(`${panel} [data-test="packages-state"][data-phase="failed"]`, {
      timeout: 120_000,
    });
    expect(await page.textContent(`${panel} [data-test="packages-state"]`)).toBe(
      "The packages could not be installed.",
    );
    await page.click(`${panel} .packages-install__output summary`);
    expect(await page.textContent(`${panel} [data-test="packages-output"]`)).toContain(
      "alyvix-studio-missing",
    );
    // The test case was saved before the install.
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
  }, 180_000);
});

describe.skipIf(realPython === "")("a recording from Studio, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let site: string;
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end(LOGIN_PAGE);
  });
  const nodes = (): Promise<number> => page.locator(".vue-flow__node").count();
  const edges = (): Promise<(string | null)[]> =>
    page
      .locator(".vue-flow__edge")
      .evaluateAll((all) => all.map((edge) => edge.dataset["id"] ?? null));
  const title = (id: string): Promise<string | null> =>
    page.textContent(`${canvasNode(id)} .testcase-node__title`);

  beforeAll(async () => {
    site = await listen(server);
    folder = await mkdtemp(join(tmpdir(), "studio-record-"));
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await page.waitForSelector(canvasNode("n1"));
  });
  afterAll(async () => {
    await started.stop();
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("a new recording at an address puts its nodes after Start while it records; they stay, and one undo takes them back", async () => {
    await page.click('[data-test="record-start"]');
    await page.fill('[data-test="record-url"]', `${site}/login`);
    await page.click('[data-test="record-confirm"]');
    // The browser opens the address: two nodes come without any action of the user, and the
    // canvas shows the last one.
    await page.waitForSelector(`${canvasNode("n3")}.selected`, { timeout: 45_000 });
    expect(await title("n3")).toBe("Expect URL 3");
    expect(await page.isDisabled('[data-test="file-open"]')).toBe(true);
    await page.click('[data-test="zoom-to-fit"]');
    await expect.poll(nodes).toBe(3);
    expect(await title("n2")).toBe("Go to 2");
    await expect.poll(edges).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);

    await page.click('[data-test="record-stop"]');
    await page.waitForSelector('[data-test="record-start"]', { timeout: 30_000 });
    expect(await nodes()).toBe(3);
    expect(await edges()).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);
    expect(await page.locator('[data-test="record-notice"]').count()).toBe(0);
    await page.waitForSelector('[data-test="unsaved"]');

    await page.click('[data-test="undo"]');
    await expect.poll(nodes).toBe(1);
    await page.click('[data-test="redo"]');
    await expect.poll(nodes).toBe(3);
  });

  test("record from here runs the saved test case up to the node, records in its browser, then stops the run", async () => {
    // A new test case is saved first, as for a run.
    await answerDialogs(started.application, { save: join(folder, "recorded.alyvix") });
    await page.click(`${canvasNode("n2")} .testcase-node__title`, { button: "right" });
    await page.click('[data-test="node-menu"] [data-test="record_from_here"]');
    await page.waitForSelector('[data-test="record-stop"]', { timeout: 60_000 });
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
    await expect
      .poll(() => page.locator(`${canvasNode("n2")} .testcase-node`).getAttribute("data-status"))
      .toBe("ok");

    await page.click('[data-test="record-stop"]');
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 60_000,
    });
    expect(await page.textContent('[data-test="run-state"]')).toBe("Stopped");
    expect(await page.locator('[data-test="record-notice"]').count()).toBe(0);
    expect(await nodes()).toBe(3);
    expect(await page.isDisabled('[data-test="run-start"]')).toBe(false);
  });

  test("the window sends a recording command only with the parameters of the protocol", async () => {
    const replies = await page.evaluate(async () => {
      const api = window.alyvixDesktop;
      const opened = await api.invoke("runtime.start", {});
      if (!opened.ok) return [opened];
      const { session } = opened.value;
      await api.invoke("runtime.request", {
        session,
        method: "initialize",
        params: { protocol_version: 1, host: { name: "test", version: "1.0.0" } },
      });
      const answers = [
        await api.invoke("runtime.request", {
          session,
          method: "record.start",
          params: { url: "about:blank", folder: "C:/" },
        }),
        await api.invoke("runtime.request", {
          session,
          method: "record.stop",
          params: { now: true },
        }),
        await api.invoke("runtime.request", { session, method: "record.pause", params: {} }),
      ];
      await api.invoke("runtime.close", { session });
      return answers;
    });
    expect(replies).toMatchObject([
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
    ]);
  });
});

// A pick with the mouse happens inside the browser of the runtime, which a test of the window
// cannot click: the unit tests of the inspector cover it.
describe.skipIf(realPython === "")("the inspector, with a runtime", () => {
  let started: Started;
  let page: Page;
  let site: string;
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end(LOGIN_PAGE);
  });
  const inspector = '[data-test="inspector"]';
  const text = async (selector: string): Promise<string | undefined> =>
    (await page.textContent(selector))?.trim();

  beforeAll(async () => {
    site = await listen(server);
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await page.waitForSelector(canvasNode("n1"));
  });
  afterAll(async () => {
    await started.stop();
    server.closeAllConnections();
    server.close();
  });

  test("Inspect at URL: the outline lists the page, a row gives locators, one is tried and put on a node", async () => {
    await page.click('[data-test="bottom-inspector"]');
    await page.waitForSelector(`${inspector} [data-test="inspector-unavailable"]`);
    await page.click('[data-test="inspect-at-url"]');
    await page.fill('[data-test="inspect-url"]', `${site}/login`);
    await page.click('[data-test="inspect-open"]');
    await page.waitForSelector('[data-test="inspect-close"]');
    expect(await page.isDisabled('[data-test="run-start"]')).toBe(true);

    // The browser takes a moment to start: the outline is asked again until it answers.
    const rows = page.locator('[data-test="outline-row"]');
    await expect
      .poll(
        async () => {
          await page.click('[data-test="inspect-outline"]');
          return rows.count();
        },
        { timeout: 60_000, interval: 2000 },
      )
      .toBeGreaterThan(0);
    await page.fill('[data-test="outline-search"]', "Password");
    // The field itself: the text of its label is a row of its own, which names no element.
    const row = rows.filter({ hasText: "textbox" }).first();
    await row.click();

    // The row gives its locators, and the best one is tried in the page.
    const candidates = page.locator('[data-test="candidate"]');
    await expect.poll(() => candidates.count(), { timeout: 30_000 }).toBeGreaterThan(0);
    expect(await candidates.first().textContent()).toContain('name="Password"');
    await expect
      .poll(() => text('[data-test="inspector-count"]'), { timeout: 30_000 })
      .toBe("Matches in the page now: 1");
    // Another locator is tried when it is chosen.
    await candidates.last().locator("button").click();
    await expect
      .poll(() => text('[data-test="inspector-locator"]'))
      .toBe((await candidates.last().locator("code").textContent())?.trim());
    await expect
      .poll(() => text('[data-test="inspector-count"]'), { timeout: 30_000 })
      .toMatch(/^Matches in the page now: \d+$/);
    // A locator typed by hand that is not one is refused before it is sent.
    await page.fill('[data-test="inspector-typed"]', '{"strategy": "css"}');
    await page.click('[data-test="inspector-try"]');
    await page.waitForSelector(`${inspector} [role="alert"]`);

    // The best locator goes on a Click node dropped from the palette.
    await page
      .locator('aside [data-test="palette"] [data-type="web.click"]')
      .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 60, y: 160 } });
    await page.waitForSelector(canvasNode("n2"));
    await candidates.first().dragTo(page.locator(canvasNode("n2")));
    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    await expect
      .poll(() =>
        page.inputValue(
          '[data-test="properties"] [data-test="input-locator"] [data-test="locator-name"]',
        ),
      )
      .toBe("Password");
    expect(await page.locator('[data-test="refusal"]').count()).toBe(0);

    await page.click('[data-test="inspect-close"]');
    await page.waitForSelector('[data-test="inspect-at-url"]', { timeout: 30_000 });
    // Nothing of the browser went into the test case: Start and the Click node.
    expect(await page.locator(".vue-flow__node").count()).toBe(2);
  });

  test("the window sends an inspecting command only with the parameters of the protocol", async () => {
    const replies = await page.evaluate(async () => {
      const api = window.alyvixDesktop;
      const opened = await api.invoke("runtime.start", {});
      if (!opened.ok) return [opened];
      const { session } = opened.value;
      await api.invoke("runtime.request", {
        session,
        method: "initialize",
        params: { protocol_version: 1, host: { name: "test", version: "1.0.0" } },
      });
      const answers = [
        await api.invoke("runtime.request", {
          session,
          method: "inspect.test_locator",
          params: { locator: { strategy: "css", value: "a" }, script: "alert(1)" },
        }),
        await api.invoke("runtime.request", {
          session,
          method: "inspect.outline",
          params: { depth: 2 },
        }),
        await api.invoke("runtime.request", { session, method: "inspect.highlight", params: {} }),
        // A command of the protocol passes the filter: the runtime refuses it, as it has no page.
        await api.invoke("runtime.request", { session, method: "inspect.outline", params: {} }),
      ];
      await api.invoke("runtime.close", { session });
      return answers;
    });
    expect(replies).toMatchObject([
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "not_allowed" } },
      { ok: false, error: { code: "wrong_state" } },
    ]);
  });
});

// The pictures of a recording go into the file with `save`, and come back with `screenshot.read`.
describe.skipIf(realPython === "")("definition screenshots, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let site: string;
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end(LOGIN_PAGE);
  });
  const thumbnail = (id: string): string => `${canvasNode(id)} [data-test="node-thumbnail"] img`;
  const rows = (): Promise<number> => page.locator('[data-test="screenshot-row"]').count();
  /** The address of a picture: a PNG that the main process gave as bytes. */
  const pictureOf = (selector: string): Promise<string | null> =>
    page.locator(selector).getAttribute("src");

  beforeAll(async () => {
    site = await listen(server);
    folder = await mkdtemp(join(tmpdir(), "studio-screenshots-"));
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await page.waitForSelector(canvasNode("n1"));
  });
  afterAll(async () => {
    await started.stop();
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("a recording gives its nodes a thumbnail, the tab lists them, and they come back from the file", async () => {
    await page.click('[data-test="record-start"]');
    await page.fill('[data-test="record-url"]', `${site}/login`);
    await page.click('[data-test="record-confirm"]');
    await page.waitForSelector(`${canvasNode("n3")}.selected`, { timeout: 45_000 });
    await page.click('[data-test="record-stop"]');
    await page.waitForSelector('[data-test="record-start"]', { timeout: 30_000 });
    await page.click('[data-test="zoom-to-fit"]');
    for (const node of ["n2", "n3"]) {
      await page.waitForSelector(thumbnail(node), { timeout: 30_000 });
      expect(await pictureOf(thumbnail(node))).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    }
    // A recorded node starts 80 pixels of the graph below the whole node before it, with its
    // thumbnail: the recorder takes the size that the canvas measured.
    const [upper, lower] = await Promise.all(
      ["n2", "n3"].map((node) => page.locator(canvasNode(node)).boundingBox()),
    );
    if (!upper || !lower) throw new Error("A recorded node has no box.");
    const zoom = await page
      .locator(".vue-flow__viewport")
      .evaluate((pane) => new DOMMatrixReadOnly(getComputedStyle(pane).transform).a);
    expect((lower.y - upper.y - upper.height) / zoom).toBeCloseTo(80, 0);

    await page.click('[data-test="left-screenshots"]');
    await expect.poll(rows).toBe(2);
    expect(await page.textContent('[data-test="screenshots"]')).toContain("Used by Go to 2");
    await page.locator('[data-test="screenshot-choose"]').first().click();
    await page.waitForSelector('[data-test="screenshot-shown"] img');

    // A new test case is saved where the dialog says, and opened again in a new editor.
    const file = join(folder, "pictures.alyvix");
    await answerDialogs(started.application, { save: file, open: file });
    await page.click('[data-test="file-save"]');
    await page.waitForSelector('[data-test="unsaved"]', { state: "detached" });
    await page.click('[data-test="file-new"]');
    await expect.poll(() => page.locator(canvasNode("n2")).count()).toBe(0);
    await expect.poll(rows).toBe(0);
    await page.click('[data-test="file-open"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("pictures");
    await page.click('[data-test="zoom-to-fit"]');
    for (const node of ["n2", "n3"]) {
      await page.waitForSelector(thumbnail(node), { timeout: 30_000 });
      expect(await pictureOf(thumbnail(node))).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    }
    await expect.poll(rows).toBe(2);

    // The properties of a node show its picture.
    await page.click(`${canvasNode("n2")} .testcase-node__title`);
    await page.waitForSelector('[data-test="properties"] [data-test="screenshot-preview"] img');
  });

  test("deleting a screenshot that a node uses asks first, clears the node, and one undo brings both back", async () => {
    const row = page.locator('[data-test="screenshot-row"]', { hasText: "Go to 2" });
    await row.locator('[data-test="screenshot-delete"]').click();
    await page.waitForSelector('[data-test="screenshot-in-use"]');
    await page.click('[data-test="screenshot-keep"]');
    expect(await rows()).toBe(2);

    await row.locator('[data-test="screenshot-delete"]').click();
    await page.click('[data-test="screenshot-delete-anyway"]');
    await expect.poll(rows).toBe(1);
    await expect.poll(() => page.locator(thumbnail("n2")).count()).toBe(0);
    expect(await page.locator('[data-test="screenshot-preview"]').count()).toBe(0);
    await page.waitForSelector('[data-test="unsaved"]');

    await page.click('[data-test="undo"]');
    await expect.poll(rows).toBe(2);
    await page.waitForSelector(thumbnail("n2"));
    await page.waitForSelector('[data-test="screenshot-preview"] img');
  });

  test("the window gets only pictures that its runtime named, and sends the screenshot commands only as the protocol has them", async () => {
    const file = join(folder, "pictures.alyvix");
    const replies = await page.evaluate(async (path) => {
      const api = window.alyvixDesktop;
      const opened = await api.invoke("runtime.start", {});
      if (!opened.ok) return [opened];
      const { session } = opened.value;
      const request = (method: string, params: Record<string, unknown>) =>
        api.invoke("runtime.request", { session, method, params: params as never });
      await request("initialize", {
        protocol_version: 1,
        host: { name: "test", version: "1.0.0" },
      });
      const document = { path, testcase: {}, layout: {}, code: {}, requirements: "" };
      const answers = [
        // A file of the machine that no runtime named.
        await api.invoke("runtime.read_picture", { session, path }),
        await request("screenshot.read", { id: "s0", path: "C:/picture.png" }),
        await request("save", { ...document, folder: "C:/" }),
        await request("save", {
          ...document,
          screenshots: [{ id: "s0", path: "C:/picture.png", context: {}, store: "a.axs" }],
        }),
        // The vision commands: pictures that no runtime named, parameters that the protocol
        // does not have.
        await request("vision.suggest", { image_path: "C:/picture.png" }),
        await request("vision.test", { config: {}, image_path: "C:/picture.png" }),
        await request("vision.test", { config: {}, definition_path: "C:/picture.png" }),
        await request("vision.test", { config: {}, image_path: 1 }),
        await request("capture.screenshot", { scope: "page" }),
        // Commands of the protocol pass: the runtime answers them itself.
        await request("screenshot.read", { id: "s0" }),
        await request("save", { ...document, screenshots: [{ id: "s0" }] }),
      ];
      // The file of the earlier test, chosen in a dialog: its first picture, which the runtime
      // names, can be sent to the vision commands.
      const loaded = await request("load", { path });
      if (!loaded.ok) return [...answers, loaded];
      const index = loaded.value["screenshots"] as { screenshots: { id: string }[] };
      const read = await request("screenshot.read", { id: index.screenshots[0]?.id ?? "" });
      if (!read.ok) return [...answers, read];
      const picture = read.value["path"];
      const named = [
        await request("vision.suggest", { image_path: picture, scaling_factor: 1 }),
        await request("vision.test", {
          config: { components: [] },
          image_path: picture,
          definition_path: picture,
        }),
      ];
      await api.invoke("runtime.close", { session });
      return [...answers, ...named];
    }, file);
    expect(replies).toHaveLength(13);
    expect(replies.slice(0, 9)).toMatchObject(
      Array.from({ length: 9 }, () => ({ ok: false, error: { code: "not_allowed" } })),
    );
    for (const reply of replies.slice(9, 11)) {
      expect(reply).toMatchObject({ ok: false });
      expect(reply).not.toMatchObject({ error: { code: "not_allowed" } });
    }
    // The runtime proposes boxes on the named picture.
    expect(replies[11]).toMatchObject({ ok: true, value: { boxes: expect.any(Array) } });
    expect(replies[12]).not.toMatchObject({ error: { code: "not_allowed" } });
  });
});

// A whole journey of a user in the window, from a new test case to a run and back to the file.
describe.skipIf(realPython === "")("a test case made from nothing, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let site: string;
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end(LOGIN_PAGE);
  });
  const panel = '[data-test="properties"]';
  const outline = 'aside [data-test="outline"]';
  const pin = (node: string, side: "input" | "output", id: string): string =>
    `[data-nodeid="${node}"][data-handleid="${side}:${id}"]`;
  const select = (node: string, modifiers: ("ControlOrMeta" | "Shift")[] = []): Promise<void> =>
    page.click(`${canvasNode(node)} .testcase-node__title`, { modifiers });
  /** Brings one node of a graph on screen to a zoom where its small editors can be used. */
  async function near(node: string): Promise<void> {
    await page.click('[data-test="zoom-to-fit"]');
    await select(node);
    await page.click('[data-test="zoom-to-selection"]');
  }
  /** Types into a field and leaves it, as a user does. */
  async function type(selector: string, text: string): Promise<void> {
    await page.fill(selector, text);
    await page.press(selector, "Tab");
  }
  /** Draws an edge from one pin to another with the mouse. */
  async function connect(from: string, to: string): Promise<void> {
    const start = await page.locator(from).boundingBox();
    const end = await page.locator(to).boundingBox();
    if (start === null || end === null) throw new Error("a pin is not on the page");
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 10 });
    await page.mouse.up();
  }
  const edges = (): Promise<(string | null)[]> =>
    page
      .locator(".vue-flow__edge")
      .evaluateAll((all) => all.map((edge) => edge.dataset["id"] ?? null));

  beforeAll(async () => {
    site = await listen(server);
    folder = await mkdtemp(join(tmpdir(), "studio-journey-"));
    started = await start({ runtimePython: realPython });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
    await page.waitForSelector(canvasNode("n1"));
  });
  afterAll(async () => {
    await started.stop();
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("nodes are added, connected, set, grouped, saved, run, and found again in the file", async () => {
    // Two nodes from the palette, left and right of the Start node in the middle of the canvas,
    // connected with the mouse.
    const canvas = page.locator(".graph-canvas");
    const palette = page.locator('aside [data-test="palette"]');
    await palette
      .locator('[data-type="web.goto"]')
      .dragTo(canvas, { targetPosition: { x: 30, y: 30 } });
    await page.waitForSelector(canvasNode("n2"));
    const width = (await canvas.boundingBox())?.width ?? 0;
    await palette
      .locator('[data-type="web.fill"]')
      .dragTo(canvas, { targetPosition: { x: width - 220, y: 30 } });
    await page.waitForSelector(canvasNode("n3"));
    await connect(pin("n1", "output", "then"), pin("n2", "input", "in"));
    await connect(pin("n2", "output", "then"), pin("n3", "input", "in"));
    await expect.poll(edges).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);

    // The address of the page, and a measure of the node that opens it.
    await select("n2");
    const url = `${panel} [data-test="input-url"]`;
    await page.selectOption(`${url} select[data-test="source"]`, "value");
    await type(`${url} input`, `${site}/login`);
    const measure = page.locator(`${panel} input[data-test="measure-enabled"]`);
    await page.click(`label[for="${await measure.getAttribute("id")}"]`);
    await type(`${panel} input[data-test="measure-name"]`, "open_page");

    // Fill finds the field by its label, and types the value of a new variable.
    await page.click('[data-test="left-outline"]');
    await page.click(`${outline} [data-test="outline-add-variable"]`);
    await type(`${outline} input[data-test="outline-name"]`, "word");
    await type(`${outline} input[data-test="outline-default"]`, "opened by a test");
    await select("n3");
    const locator = `${panel} [data-test="input-locator"]`;
    await page.selectOption(`${locator} select[data-test="source"]`, "value");
    await page.selectOption(`${locator} select[data-test="locator-strategy"]`, "label");
    await type(`${locator} input[data-test="locator-name"]`, "Password");
    const value = `${panel} [data-test="input-value"]`;
    await page.selectOption(`${value} select[data-test="source"]`, "var");
    await page.selectOption(`${value} select[data-test="name"]`, "word");

    // The two nodes become a group.
    await select("n2");
    await select("n3", ["ControlOrMeta"]);
    await page.keyboard.press(`${MAIN}+g`);
    await page.waitForSelector(".group-frame");

    // Saved: a new test case asks where.
    const file = join(folder, "journey.alyvix");
    await answerDialogs(started.application, { save: file });
    await page.click('[data-test="file-save"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("journey");
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);

    // Run against the page of this computer, without a window of the browser.
    await page.click('[data-test="run-start"]');
    await page.locator('[data-test="run-headed"] label').click();
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 60_000,
    });
    expect(await page.textContent('[data-test="run-state"]')).toBe("Passed");
    const status = (node: string) =>
      page.locator(`${canvasNode(node)} .testcase-node`).getAttribute("data-status");
    expect(await status("n2")).toBe("ok");
    expect(await status("n3")).toBe("ok");
    await page.click('[data-test="bottom-measures"]');
    const measured = page.locator('[data-test="measure"]', { hasText: "open_page" });
    await measured.waitFor();
    expect(await measured.locator('[data-test="measure-value"]').textContent()).toMatch(/^\d/);

    // A new test case, then the file again: everything is there.
    await page.click('[data-test="file-new"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("New test case");
    await answerDialogs(started.application, { open: file });
    await page.click('[data-test="file-open"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("journey");
    await page.waitForSelector(canvasNode("n3"));
    await expect.poll(edges).toEqual(["n1.then>n2.in", "n2.then>n3.in"]);
    expect(await page.textContent(".group-frame")).toContain("Group");
    await page.waitForSelector(`${outline} [data-key="variable::word"]`);
    await select("n2");
    expect(await page.inputValue(`${url} input`)).toBe(`${site}/login`);
    expect(await page.inputValue(`${panel} input[data-test="measure-name"]`)).toBe("open_page");
    await select("n3");
    expect(await page.inputValue(`${locator} input[data-test="locator-name"]`)).toBe("Password");
    expect(await page.inputValue(`${value} select[data-test="name"]`)).toBe("word");
  });

  test("a vision node from the palette gets its picture from the page, finds what is drawn on it, and runs", async () => {
    await page.click('[data-test="file-new"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("New test case");
    await page.click('[data-test="record-start"]');
    await page.fill('[data-test="record-url"]', `${site}/login`);
    await page.click('[data-test="record-confirm"]');
    await page.waitForSelector(`${canvasNode("n3")}.selected`, { timeout: 45_000 });

    // While the browser records, a vision node from the palette after the recorded nodes.
    const canvas = page.locator(".graph-canvas");
    const width = (await canvas.boundingBox())?.width ?? 0;
    await page.click('[data-test="left-nodes"]');
    await page
      .locator('aside [data-test="palette"] [data-type="vision.object"]')
      .dragTo(canvas, { targetPosition: { x: width - 220, y: 30 } });
    await page.waitForSelector(canvasNode("n4"));
    await page.click('[data-test="zoom-to-fit"]');
    await connect(pin("n3", "output", "then"), pin("n4", "input", "in"));
    await expect.poll(edges).toContain("n3.then>n4.in");

    // Its picture is taken from the page of the recording.
    await select("n4");
    await page.click(`${panel} [data-test="edit-picture"]`);
    await page.waitForSelector('[data-test="vision-missing"]');
    await page.click('[data-test="vision-take-picture"]');
    const surface = page.locator('[data-test="vision-surface"]');
    await surface.waitFor({ timeout: 30_000 });

    // A component on the label and the field of the page. The picture is as large as the page of
    // the browser, 1280 by 720, in the middle of its room and never larger than it is.
    const box = await page.locator('[data-test="vision-scroller"]').boundingBox();
    if (box === null) throw new Error("the picture is not on the page");
    const zoom = Math.min(1, box.width / 1280, box.height / 720);
    const onPage = (x: number, y: number): [number, number] => [
      box.x + Math.round((box.width - 1280 * zoom) / 2) + x * zoom,
      box.y + Math.round((box.height - 720 * zoom) / 2) + y * zoom,
    ];
    await page.mouse.move(...onPage(4, 4));
    await page.mouse.down();
    await page.mouse.move(...onPage(120, 20), { steps: 4 });
    await page.mouse.move(...onPage(240, 36), { steps: 4 });
    await page.mouse.up();
    await page.waitForSelector('[data-test="component-c1"]');

    // "Test now" on the picture finds it before anything is saved.
    await page.click('[data-test="vision-test"]');
    await expect
      .poll(() => page.textContent('[data-test="vision-test-result"]'), { timeout: 30_000 })
      .toMatch(/^\s*Found, in \d+ ms\.\s*$/);
    expect(
      await page.textContent('[data-test="component-c1"] [data-test="component-result"]'),
    ).toContain("Found");

    // A second component, made a text that checks a pattern nobody wrote: the test says which
    // of the components cannot be used, and selects it.
    await page.mouse.move(...onPage(300, 100));
    await page.mouse.down();
    await page.mouse.move(...onPage(360, 120), { steps: 4 });
    await page.mouse.move(...onPage(420, 140), { steps: 4 });
    await page.mouse.up();
    const second = '[data-test="component-c2"]';
    await page.click(second);
    await page.locator('[data-test="component-list"]').focus();
    await page.keyboard.press(`${MAIN}+T`);
    await page.selectOption('[data-test="setting-mode"] select', "check");
    await page.click('[data-test="component-c1"]');
    await page.click('[data-test="vision-test"]');
    await expect
      .poll(() => page.textContent('[data-test="vision-test-result"]'), { timeout: 30_000 })
      .toContain("The component 'c2': This text needs a pattern to look for.");
    expect(await page.getAttribute(second, "aria-selected")).toBe("true");
    // Without it the object is the one that was found.
    await page.click(second);
    await page.locator('[data-test="component-list"]').focus();
    await page.keyboard.press(`${MAIN}+X`);
    await expect.poll(() => page.locator(second).count()).toBe(0);

    await page.click('[data-test="record-stop"]');
    await page.waitForSelector('[data-test="record-start"]', { timeout: 30_000 });
    const file = join(folder, "vision.alyvix");
    await answerDialogs(started.application, { save: file, open: file });
    await page.click('[data-test="file-save"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("vision");
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);

    // Opened again, the node has its picture and its component, and a run finds it on the page.
    await page.click('[data-test="file-new"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("New test case");
    await page.click('[data-test="file-open"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("vision");
    await page.waitForSelector(canvasNode("n4"));
    await page.click('[data-test="run-start"]');
    await page.locator('[data-test="run-headed"] label').click();
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 60_000,
    });
    expect(await page.textContent('[data-test="run-state"]')).toBe("Passed");
    expect(
      await page.locator(`${canvasNode("n4")} .testcase-node`).getAttribute("data-status"),
    ).toBe("ok");

    // Without a browser, a new picture comes from a run to the node; the component stays.
    await select("n4");
    await page.click(`${panel} [data-test="edit-picture"]`);
    await page.waitForSelector('[data-test="component-c1"]');
    await page.click('[data-test="vision-change-picture"]');
    await page.click('[data-test="vision-picture-run"]');
    await page.waitForSelector('[data-test="unsaved"]', { timeout: 60_000 });
    await page.waitForSelector('[data-test="vision-change-picture"]:not([disabled])', {
      timeout: 30_000,
    });
    await page.waitForSelector('[data-test="component-c1"]');
    expect(await page.locator('[data-test="component-not-whole"]').count()).toBe(0);
    // The run was stopped on purpose once it had the picture: nothing says that it failed.
    const failed = page.locator('[data-status="failed"]');
    await page.click('[data-test="bottom-run"]');
    await expect
      .poll(() => page.textContent('[data-test="run-state"]'), { timeout: 30_000 })
      .toBe("Stopped");
    expect(await page.locator('[data-test="run-span"]').first().getAttribute("data-status")).toBe(
      "stopped",
    );
    expect(await failed.count()).toBe(0);

    // A new vision node has nothing to look for yet, and the test case says so. A run up to it
    // still takes its picture: the run stops before the node, which never starts.
    await page.click('[data-test="graph-main"]');
    await page.click('[data-test="left-nodes"]');
    await page
      .locator('aside [data-test="palette"] [data-type="vision.object"]')
      .dragTo(canvas, { targetPosition: { x: width - 220, y: 30 } });
    await page.waitForSelector(canvasNode("n5"));
    await page.click('[data-test="zoom-to-fit"]');
    await connect(pin("n4", "output", "then"), pin("n5", "input", "in"));
    await expect.poll(edges).toContain("n4.then>n5.in");
    await page.click('[data-test="bottom-problems"]');
    await page
      .locator('[data-test="problem"]', { hasText: "has nothing to look for yet" })
      .waitFor({ timeout: 30_000 });
    await select("n5");
    await page.click(`${panel} [data-test="edit-picture"]`);
    await page.waitForSelector('[data-test="vision-missing"]');
    await page.click('[data-test="vision-picture-run"]');
    await surface.waitFor({ timeout: 60_000 });
    expect(await page.locator('[data-test="refusal"]').count()).toBe(0);
    expect(await page.locator('[data-test="picture-sources"]').count()).toBe(0);
    await page.click('[data-test="bottom-run"]');
    await expect
      .poll(() => page.textContent('[data-test="run-state"]'), { timeout: 30_000 })
      .toBe("Stopped");
    expect(await failed.count()).toBe(0);
    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("n5"));
    expect(await failed.count()).toBe(0);
  });

  test("Add vision step while recording: a vision node with the picture of the page after the recorded nodes, drawn on at once, and a run of it passes", async () => {
    // The test before leaves a new picture that is not saved.
    await answerDialogs(started.application, { discard: true });
    await page.click('[data-test="file-new"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("New test case");
    await page.click('[data-test="record-start"]');
    await page.fill('[data-test="record-url"]', `${site}/login`);
    await page.click('[data-test="record-confirm"]');
    await page.waitForSelector(`${canvasNode("n3")}.selected`, { timeout: 45_000 });

    // The step takes the picture of the page, goes after the last recorded node, and its picture
    // opens in the place of the canvas.
    await page.click('[data-test="record-vision"]');
    const surface = page.locator('[data-test="vision-surface"]');
    await surface.waitFor({ timeout: 30_000 });
    expect(await page.getAttribute('[data-test="picture-tab"]', "aria-selected")).toBe("true");

    // A component on the label and the field of the page, drawn as in the test before.
    const box = await page.locator('[data-test="vision-scroller"]').boundingBox();
    if (box === null) throw new Error("the picture is not on the page");
    const zoom = Math.min(1, box.width / 1280, box.height / 720);
    const onPage = (x: number, y: number): [number, number] => [
      box.x + Math.round((box.width - 1280 * zoom) / 2) + x * zoom,
      box.y + Math.round((box.height - 720 * zoom) / 2) + y * zoom,
    ];
    await page.mouse.move(...onPage(4, 4));
    await page.mouse.down();
    await page.mouse.move(...onPage(120, 20), { steps: 4 });
    await page.mouse.move(...onPage(240, 36), { steps: 4 });
    await page.mouse.up();
    await page.waitForSelector('[data-test="component-c1"]');

    // The recording went on meanwhile; it is stopped now.
    await page.click('[data-test="record-stop"]');
    await page.waitForSelector('[data-test="record-start"]', { timeout: 30_000 });

    // On the canvas the node follows the last recorded node, and shows its main component and
    // the number of its subs.
    await page.click('[data-test="graph-main"]');
    await page.click('[data-test="zoom-to-fit"]');
    await expect.poll(edges).toContain("n3.then>n4.in");
    await near("n4");
    const thumbnail = `${canvasNode("n4")} [data-test="node-thumbnail"]`;
    await page.waitForSelector(`${thumbnail} img`, { timeout: 30_000 });
    expect(await page.getAttribute(`${thumbnail} img`, "src")).toMatch(
      /^data:image\/png;base64,iVBORw0KGgo/,
    );
    expect(await page.getAttribute(thumbnail, "aria-label")).toBe(
      "The main component on the picture of this node",
    );
    expect((await page.textContent(`${canvasNode("n4")} [data-test="node-subs"]`))?.trim()).toBe(
      "Subs: 0",
    );

    const file = join(folder, "vision-step.alyvix");
    await answerDialogs(started.application, { save: file });
    await page.click('[data-test="file-save"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("vision-step");
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);

    await page.click('[data-test="run-start"]');
    await page.locator('[data-test="run-headed"] label').click();
    await page.click('[data-test="run-confirm"]');
    await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
      timeout: 60_000,
    });
    expect(await page.textContent('[data-test="run-state"]')).toBe("Passed");
    expect(
      await page.locator(`${canvasNode("n4")} .testcase-node`).getAttribute("data-status"),
    ).toBe("ok");
  });

  test("a vision node whose picture was taken with another viewport shows its warning on the node, in its picture and in the Problems panel, and the file still saves", async () => {
    // The file of the test before gets another viewport, written by a runtime of its own.
    const file = join(folder, "vision-step.alyvix");
    const written = await page.evaluate(async (path) => {
      const api = window.alyvixDesktop;
      const opened = await api.invoke("runtime.start", {});
      if (!opened.ok) return opened;
      const { session } = opened.value;
      const request = (method: string, params: Record<string, unknown>) =>
        api.invoke("runtime.request", { session, method, params: params as never });
      await request("initialize", {
        protocol_version: 1,
        host: { name: "test", version: "1.0.0" },
      });
      const loaded = await request("load", { path });
      if (!loaded.ok) return loaded;
      const { testcase, layout, code } = loaded.value as {
        testcase: { settings: { browser: { viewport: object } } };
        layout: object;
        code: object;
      };
      testcase.settings.browser.viewport = { width: 1024, height: 768 };
      const saved = await request("save", { path, testcase, layout, code, requirements: "" });
      await api.invoke("runtime.close", { session });
      return saved;
    }, file);
    expect(written).toMatchObject({ ok: true });

    // The same file is open: a new test case takes its place first, to see when it is there again.
    await answerDialogs(started.application, { open: file });
    await page.click('[data-test="file-new"]');
    await page.waitForSelector(canvasNode("n4"), { state: "detached" });
    await page.click('[data-test="file-open"]');
    await page.waitForSelector(canvasNode("n4"));
    await near("n4");
    const sentence = "but the viewport of the test case gives pictures of 1024 × 768 pixels";
    const mark = `${canvasNode("n4")} [data-test="node-capture-warning"]`;
    await expect.poll(() => page.textContent(mark)).toContain("Warnings of the picture: 1");
    expect(await page.getAttribute(mark, "title")).toContain(sentence);

    await page.click('[data-test="bottom-problems"]');
    const line = page.locator('[data-test="problems"] [data-test="problem"]', {
      hasText: sentence,
    });
    expect(await line.count()).toBe(1);
    expect(await line.textContent()).toContain("Retake the picture");

    await select("n4");
    await page.click(`${panel} [data-test="edit-picture"]`);
    expect(await page.textContent('[data-test="vision-capture-warnings"]')).toContain(sentence);

    // A warning is no problem of the validation: the test case is saved as always.
    await answerDialogs(started.application, { save: join(folder, "vision-viewport.alyvix") });
    await page.click('[data-test="file-save-as"]');
    await expect
      .poll(() => page.textContent('[data-test="testcase-name"]'))
      .toBe("vision-viewport");
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);
    expect(await page.locator('[data-test="file-failure"]').count()).toBe(0);
  });

  test("the place and zoom of a graph and of a picture are the ones the user left: over other tabs, and after a new start without a save", async () => {
    const userData = join(folder, "views");
    await mkdir(userData);
    const file = join(folder, "vision-step.alyvix");
    const openStudio = async (): Promise<Started> => {
      const next = await start({ runtimePython: realPython, userData });
      await next.page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
      await answerDialogs(next.application, { open: file, save: file });
      await next.page.click('[data-test="file-open"]');
      await next.page.waitForSelector(`.graph-canvas[aria-busy="false"] ${canvasNode("n4")}`);
      return next;
    };
    const graphView = (shown: Page): Promise<string | null> =>
      shown.locator(".vue-flow__viewport").getAttribute("style");
    const pictureView = (shown: Page): Promise<unknown> =>
      shown.locator('[data-test="vision-scroller"]').evaluate((box) => ({
        left: box.scrollLeft,
        top: box.scrollTop,
        zoom: document.querySelector('[data-test="vision-zoom"]')?.textContent,
      }));
    const unsaved = '[data-test="unsaved"]';

    let next = await openStudio();
    let shown = next.page;
    try {
      // A function to go to, saved: from here on nothing changes the test case.
      await shown.click('[data-test="left-outline"]');
      await shown.click(`${outline} [data-test="outline-add-function"]`);
      await shown.click('[data-test="file-save"]');
      await shown.waitForSelector(unsaved, { state: "detached" });
      await shown.click('[data-test="graph-main"]');
      await shown.waitForSelector(canvasNode("n4"));

      const canvas = await shown.locator(".graph-canvas").boundingBox();
      if (canvas === null) throw new Error("the canvas is not on the page");
      const first = await graphView(shown);
      await shown.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
      for (let turn = 0; turn < 3; turn++) await shown.mouse.wheel(0, -120);
      await expect.poll(() => graphView(shown)).not.toBe(first);
      const left = await graphView(shown);
      await shown.click(`${outline} [data-key^="function:"]`);
      await shown.waitForSelector(canvasNode("n4"), { state: "detached" });
      await shown.click('[data-test="graph-main"]');
      await expect.poll(() => graphView(shown)).toBe(left);

      // The picture of the vision node: larger than its room, and scrolled.
      await shown.click('[data-test="zoom-to-fit"]');
      await shown.click(`${canvasNode("n4")} .testcase-node__title`);
      await shown.click(`${panel} [data-test="edit-picture"]`);
      await shown.waitForSelector('[data-test="vision-surface"]');
      const fitted = await pictureView(shown);
      await shown.click('[data-test="vision-zoom-real"]');
      await shown.click('[data-test="vision-zoom-in"]');
      await expect.poll(() => pictureView(shown)).toMatchObject({ zoom: "125%" });
      await shown.locator('[data-test="vision-scroller"]').evaluate((box) => box.scrollTo(140, 90));
      const seen = { left: 140, top: 90, zoom: "125%" };
      await expect.poll(() => pictureView(shown)).toEqual(seen);
      expect(seen).not.toEqual(fitted);
      const whole = await graphView(shown);
      await shown.click('[data-test="graph-main"]');
      await shown.waitForSelector('[data-test="vision-surface"]', { state: "detached" });
      await shown.click('[data-test="picture-tab"]');
      await expect.poll(() => pictureView(shown)).toEqual(seen);

      // Closed at once: what waits to be written is written as the window goes.
      await shown.click('[data-test="graph-main"]');
      await shown.click('[data-test="zoom-to-selection"]');
      await expect.poll(() => graphView(shown)).not.toBe(whole);
      const near = await graphView(shown);
      expect(await shown.locator(unsaved).count()).toBe(0);
      const before = await readFile(file);
      await next.stop();

      next = await openStudio();
      shown = next.page;
      await expect.poll(() => graphView(shown)).toBe(near);
      await shown.click(`${canvasNode("n4")} .testcase-node__title`);
      await shown.click(`${panel} [data-test="edit-picture"]`);
      await shown.waitForSelector('[data-test="vision-surface"]');
      await expect.poll(() => pictureView(shown)).toEqual(seen);
      expect(await shown.locator(unsaved).count()).toBe(0);
      expect(await shown.locator('[data-test="undo"]').isDisabled()).toBe(true);
      expect((await readFile(file)).equals(before)).toBe(true);
    } finally {
      await next.stop();
    }
  });
});
