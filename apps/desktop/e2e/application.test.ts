// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Starts the built application and looks at it from inside its window. Build it first:
// `npm run test:e2e` does both.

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

interface Started {
  readonly application: ElectronApplication;
  readonly page: Page;
}

async function start(runtimePython: string | undefined): Promise<Started> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== RUNTIME_PYTHON_VARIABLE) env[name] = value;
  }
  if (runtimePython !== undefined) env[RUNTIME_PYTHON_VARIABLE] = runtimePython;
  const application = await electron.launch({ args: [applicationFolder], env });
  return { application, page: await application.firstWindow() };
}

describe("the window", () => {
  let started: Started;
  let page: Page;
  beforeAll(async () => {
    started = await start(undefined);
    page = started.page;
    await page.waitForSelector("h1");
  });
  afterAll(() => started.application.close());

  test("shows the editor, from the address of the application", async () => {
    expect(await page.textContent("h1")).toBe("Alyvix Studio");
    expect(page.url()).toBe("alyvix-studio://app/index.html");
  });

  test("says how to tell Studio where the runtime is, when it does not know", async () => {
    await expect.poll(() => page.textContent(status)).toContain(RUNTIME_PYTHON_VARIABLE);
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
      api: ["invoke", "onSessionMessage"],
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
      };
    });
    expect(replies.noPayload).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    expect(replies.badSession).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    expect(replies.unknownSession).toMatchObject({ ok: false, error: { code: "runtime_closed" } });
    expect(replies.unknownChannel).toBe("refused");
  });
});

test("a page that is not the editor gets nothing from the main process", async () => {
  const { application } = await start(undefined);
  try {
    const reply = await application.evaluate(
      async ({ BrowserWindow }, preload) => {
        const other = new BrowserWindow({ show: false, webPreferences: { preload } });
        try {
          await other.loadURL("data:text/html,<p>another page</p>");
          return await other.webContents.executeJavaScript(
            'window.alyvixDesktop.invoke("runtime.start", {})',
          );
        } finally {
          other.destroy();
        }
      },
      join(applicationFolder, "dist", "preload", "preload.cjs"),
    );
    expect(reply).toMatchObject({ ok: false, error: { code: "not_allowed" } });
  } finally {
    await application.close();
  }
});

// Needs a real runtime: set the variable to the Python of an environment that has `alyvix`.
describe.skipIf(process.env[RUNTIME_PYTHON_VARIABLE] === undefined)("with a runtime", () => {
  test("the editor starts the runtime and shows its version", async () => {
    const { application, page } = await start(process.env[RUNTIME_PYTHON_VARIABLE]);
    try {
      await expect
        .poll(() => page.textContent(status), { timeout: 30_000 })
        .toMatch(/^Alyvix runtime \d+\.\d+/);
    } finally {
      await application.close();
    }
  });
});
