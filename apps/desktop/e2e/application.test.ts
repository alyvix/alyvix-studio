// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Starts the built application and looks at it from inside its window. Build it first:
// `npm run test:e2e` does both.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DesktopApi } from "../src/shared/ipc.js";

declare global {
  interface Window {
    readonly alyvixDesktop: DesktopApi;
    scriptRan?: boolean;
  }
}

const RUNTIME_PYTHON_VARIABLE = "ALYVIX_STUDIO_PYTHON";
const applicationFolder = join(import.meta.dirname, "..");
const status = '[data-test="runtime-status"]';
const canvasNode = (id: string): string => `.vue-flow__node[data-id="${id}"]`;

/** Opens the settings, once the canvas behind them is drawn. */
async function openSettings(page: Page): Promise<void> {
  await page.waitForSelector(".vue-flow__node");
  await page.click('[data-test="settings-button"]');
  await page.waitForSelector('[data-test="settings"]');
}

interface Started {
  readonly application: ElectronApplication;
  readonly page: Page;
  /** The settings file of this start, in a user data folder of its own. */
  readonly settingsFile: string;
  /** Closes the application and removes its user data folder. */
  stop(): Promise<void>;
}

interface StartOptions {
  readonly runtimePython?: string;
  /** The content of the settings file before the start. */
  readonly settings?: object;
}

async function start({ runtimePython, settings }: StartOptions = {}): Promise<Started> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== RUNTIME_PYTHON_VARIABLE) env[name] = value;
  }
  if (runtimePython !== undefined) env[RUNTIME_PYTHON_VARIABLE] = runtimePython;
  // Never the settings of the person who runs the tests.
  const userData = await mkdtemp(join(tmpdir(), "studio-e2e-"));
  const settingsFile = join(userData, "settings.json");
  if (settings !== undefined) await writeFile(settingsFile, JSON.stringify(settings));
  const application = await electron.launch({
    args: [applicationFolder, `--user-data-dir=${userData}`],
    env,
  });
  return {
    application,
    page: await application.firstWindow(),
    settingsFile,
    stop: async () => {
      await application.close();
      await rm(userData, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

async function settingsOnDisk(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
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

    await page.click(`${canvasNode("f1")} .testcase-node__title`);
    await page.keyboard.press("Delete");
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(0);
    await page.click('[data-test="undo"]');
    await page.waitForSelector(canvasNode("f1"));
    await page.click('[data-test="redo"]');
    await expect.poll(() => page.locator(".vue-flow__node").count()).toBe(0);
    expect(await page.isDisabled('[data-test="redo"]')).toBe(true);
  });

  test("the palette of the left panel adds a node where it is dropped, as one step", async () => {
    await page.click('[data-test="graph-main"]');
    await page.waitForSelector(canvasNode("n1"));
    const palette = page.locator('aside [data-test="palette"]');
    await palette
      .locator('[data-type="web.goto"]')
      .dragTo(page.locator(".graph-canvas"), { targetPosition: { x: 60, y: 60 } });
    await page.waitForSelector(canvasNode("n2"));
    expect(await page.textContent(`${canvasNode("n2")} .testcase-node__title`)).toBe("Go to");

    await page.click('[data-test="undo"]');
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
    await titles.getByText("Function", { exact: true }).dblclick();
    const tab = page.locator('[role="tab"][data-test^="function-"]');
    await expect.poll(() => tab.getAttribute("aria-selected")).toBe("true");
    expect(await tab.textContent()).toContain("Function");
    expect(await page.getAttribute('[data-test="graph-main"]', "aria-selected")).toBe("false");
    await expect
      .poll(async () => (await titles.allTextContents()).sort())
      .toEqual(["Function entry", "Go to", "Return"]);

    // Closed, the tab leaves the main graph in the window; the function is still there.
    await page.click('[data-test^="close-function-"]');
    expect(await tab.count()).toBe(0);
    expect(await page.getAttribute('[data-test="graph-main"]', "aria-selected")).toBe("true");
    await titles.getByText("Function", { exact: true }).dblclick();
    await expect.poll(() => tab.count()).toBe(1);

    // Without the function there is nothing to show in its tab.
    await page.click('[data-test="undo"]');
    await expect.poll(() => tab.count()).toBe(0);
    expect(await page.getAttribute('[data-test="graph-main"]', "aria-selected")).toBe("true");
    await expect
      .poll(async () => (await titles.allTextContents()).sort())
      .toEqual(["Go to", "Start"]);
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

  test("says how to tell Studio where the runtime is, when it does not know", async () => {
    await expect.poll(() => page.textContent(status)).toContain("In the settings, under Runtime");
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
      api: ["invoke", "onSessionMessage", "onSettingsChanged"],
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
      .poll(() => settingsOnDisk(started.settingsFile))
      .toEqual({
        appearance: { theme: "dark" },
        mine: { kept: true },
      });
    await expect.poll(bodyLook).toMatchObject({ theme: "dark" });
  });

  test("the Advanced section can be changed and brought back to its defaults", async () => {
    await page.locator('label[for="' + (await idOf('input[data-test="far-view"]')) + '"]').click();
    await page.fill('[data-test="far-view-zoom"]', "0.5");
    await expect
      .poll(
        async () =>
          ((await settingsOnDisk(started.settingsFile)) as { advanced?: object }).advanced,
      )
      .toEqual({ far_view: false, far_view_zoom: 0.5 });

    await page.click('[data-test="restore-advanced"]');
    await expect
      .poll(
        async () =>
          ((await settingsOnDisk(started.settingsFile)) as { advanced?: object }).advanced,
      )
      .toBeUndefined();
    expect(await page.isChecked('input[data-test="far-view"]')).toBe(true);
    expect(await page.inputValue('[data-test="far-view-zoom"]')).toBe("0.35");
  });

  test("the canvas follows the Advanced section", async () => {
    // With the highest level, the first step of zooming out is already the far view.
    await page.fill('[data-test="far-view-zoom"]', "1");
    await expect
      .poll(
        async () =>
          ((await settingsOnDisk(started.settingsFile)) as { advanced?: object }).advanced,
      )
      .toEqual({ far_view_zoom: 1 });
    await page.click('[data-test="settings-button"]');
    await page.waitForSelector(".graph-canvas:not(.graph-canvas--far)");
    const canvas = await page.locator(".graph-canvas").boundingBox();
    if (canvas === null) throw new Error("the canvas is not on the page");
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await page.mouse.wheel(0, 200);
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

  test("a runtime chosen in the settings starts at once", async () => {
    const { page, settingsFile, stop } = await start();
    try {
      await expect.poll(() => page.textContent(status)).toContain("In the settings");
      await openSettings(page);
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
});
