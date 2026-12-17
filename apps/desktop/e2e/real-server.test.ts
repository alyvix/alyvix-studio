// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The whole chain with the real products and nothing in between: the built application, the
// runtime of ALYVIX_STUDIO_PYTHON, and an Alyvix Server with a runner. A user records a page,
// edits the test case, runs it on this computer, saves it to the server with a schedule, runs it
// once there and replays the runs of the server; a pipeline uploads a run of the same test case.
// Each step is checked on what the window shows, and where it matters on the server by its API.
//
// Skipped unless the environment names a server. The workflow "Containers" of the server
// repository starts one with packaging/container/check/end-to-end.sh, which writes these
// variables, and runs this file:
//
//   ALYVIX_E2E_SERVER            the address of the server, https://...
//   ALYVIX_E2E_TENANT            the tenant of the test
//   ALYVIX_E2E_TOKEN_FILE        a file with a personal access token of the role editor of the tenant
//   ALYVIX_E2E_CERTIFICATE_FILE  the certificate that the server shows (PEM), which Studio asks to trust
//   ALYVIX_E2E_SITE              the page to record, at an address that the runners of the tenant open too
//   ALYVIX_E2E_RUNNER_ID         optional: the runner that must run the schedule
//   ALYVIX_E2E_COLLECTOR_FILE    optional: the file where the OpenTelemetry collector of the tenant writes
//   ALYVIX_E2E_EVIDENCE_DIR      optional: where a failed step leaves its evidence (see keepEvidence)
//   ALYVIX_E2E_PACKAGE           optional: name==version of a package of the allow list of the tenant,
//                                which the runners install from their index; without it the steps
//                                of the packages are skipped
//
// The page is recorded with the pointer and the keyboard of the system, through xdotool on X11:
// the recorder takes only what a user does, never the events of a script. The page of the site
// has a large field and a large button at fixed places, so the pointer finds them.

import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { get } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Locator, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  RUNTIME_PYTHON_VARIABLE,
  answerDialogs,
  answerServerQuestions,
  canvasNode,
  reportStatus,
  start,
  vaultReady,
  type Started,
} from "./studio.js";

const variable = (name: string): string => process.env[name] ?? "";
const server = variable("ALYVIX_E2E_SERVER").replace(/\/+$/, "");
const tenant = variable("ALYVIX_E2E_TENANT");
const tokenFile = variable("ALYVIX_E2E_TOKEN_FILE");
const certificateFile = variable("ALYVIX_E2E_CERTIFICATE_FILE");
const site = variable("ALYVIX_E2E_SITE");
const runnerId = variable("ALYVIX_E2E_RUNNER_ID");
const collectorFile = variable("ALYVIX_E2E_COLLECTOR_FILE");
const evidence = variable("ALYVIX_E2E_EVIDENCE_DIR");
const allowedPackage = variable("ALYVIX_E2E_PACKAGE");
const realPython = variable(RUNTIME_PYTHON_VARIABLE);
const ready = [server, tenant, tokenFile, certificateFile, site, realPython].every(
  (value) => value !== "",
);

const PROFILE = "Check";
/** The text typed into the field of the page while it is recorded. */
const TYPED = "Ada Lovelace";
/** The title of the page of the site: the window of the browser that records it has it. */
const PAGE_TITLE = "Order form of the check";
/** The name of the test case on the server. */
const ON_SERVER = "order end to end";
/** The measure of the click that sends the order, and the two names of its node. */
const MEASURE = "send_order";
const TITLE = "Send the order";
const NEW_TITLE = "Send the order, second revision";
/** On Linux the window of a headed browser of the library is this much taller than its page. */
const BROWSER_FRAME = 85;
const panel = '[data-test="properties"]';
const runRows = '[data-test="server-run"]';
const runRow = (id: string): string => `${runRows}[data-run-id="${id}"]`;

/** A package that no allow list has. */
const REFUSED_PACKAGE = "alyvix-check-refused==1.0";

/** The recorded test case set to Firefox, on the server. The runner of the check has Chromium only. */
const FIREFOX_CASE = "order in Firefox";
/** What the server says of a test case set to Firefox when no runner has it. */
const NO_FIREFOX =
  'No runner of the tenant has the browser Firefox. An administrator can add it to a runner (the container image is built with the browsers of BROWSERS, for example "chromium firefox"), or the test case can use another browser: its settings, Browser engine.';

const run = promisify(execFile);

/**
 * Writes a test case whose code node imports a module and asks for a package: the arguments are
 * the file, the package (`name==version`) and the module. Studio has no way to type a whole
 * package list in a test: the file is made as a pipeline would make it, and Studio opens it.
 */
const PACKAGE_CASE = `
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
            "nodes": [{"id": "start", "type": "flow.start"}, {"id": "greet", "type": "code.script"}],
            "edges": [{"kind": "exec", "from": ["start", "then"], "to": ["greet", "in"]}],
        },
        "fail": only_start("f1"),
        "exit": only_start("e1"),
    },
    "functions": {},
}
file, package, module = sys.argv[1:4]
made = testcase.new(logic)
made.archive.insert("code/greet.py", f"import {module}\\nassert {module}.WORD\\n".encode())
made.archive.insert("requirements.txt", f"{package}\\n".encode())
testcase.save(made, Path(file))
`;

interface ServerRun {
  readonly id: string;
  readonly revision_id: string;
  readonly trigger: "schedule" | "manual" | "upload";
  readonly runner_id: number | null;
  readonly started_at: string;
  readonly exit: "ok" | "warning" | "critical" | "failed";
  readonly error_code: string | null;
  readonly error_message: string | null;
}
interface ServerRevision {
  readonly id: string;
  readonly parent_revision_id: string | null;
  readonly origin: string;
}
interface ServerTestcase {
  readonly id: string;
  readonly name: string;
  readonly head_revision_id: string | null;
}
interface ServerSchedule {
  readonly testcase_id: string;
  readonly interval_minutes: number;
  readonly enabled: boolean;
}
interface CanvasNode {
  readonly id: string;
  readonly title: string;
}

describe.skipIf(!ready)("the chain with a real server, with a runtime", () => {
  let started: Started;
  let page: Page;
  let folder: string;
  let token: string;
  let certificate: string;
  /** The test case file of this computer, which Run saved. */
  let localFile: string;
  /** The recorded nodes after Start, in the order of the graph. */
  let recorded: CanvasNode[] = [];
  /** The node of the click that leads to the second page, which gets a name and a measure. */
  let measured = "";
  let testcaseId = "";
  let firstRevision = "";
  let uploadedRun = "";
  let onceRun = "";
  let scheduledRun = "";
  /** The first step that failed: the steps after it are skipped. */
  let failedStep = "";

  /** A GET of the API of the tenant, with the token of the user. */
  function api<T>(path: string): Promise<T> {
    const address = `${server}/alpha/v1/${encodeURIComponent(tenant)}${path}`;
    return new Promise((resolve, reject) => {
      const request = get(
        address,
        {
          ca: certificate,
          headers: { authorization: `Bearer ${token}`, accept: "application/json" },
          timeout: 30_000,
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () => {
            const body = Buffer.concat(chunks).toString("utf8");
            if (response.statusCode === 200) resolve(JSON.parse(body) as T);
            else reject(new Error(`GET ${path} answered ${response.statusCode ?? 0}: ${body}`));
          });
        },
      );
      request.on("timeout", () => request.destroy(new Error(`GET ${path}: no answer in 30 s`)));
      request.on("error", reject);
    });
  }

  const runsOfTestcase = async (id = testcaseId): Promise<ServerRun[]> =>
    (await api<{ runs: ServerRun[] }>(`/runs?testcase_id=${id}&limit=100`)).runs;
  const revisions = async (): Promise<ServerRevision[]> =>
    (await api<{ revisions: ServerRevision[] }>(`/testcases/${testcaseId}/revisions`)).revisions;

  /** Asks `check` every 2 seconds until it gives a value, for at most `seconds`. */
  async function until<T>(
    what: string,
    seconds: number,
    check: () => Promise<T | undefined>,
  ): Promise<T> {
    const deadline = Date.now() + seconds * 1000;
    for (;;) {
      const found = await check();
      if (found !== undefined) return found;
      if (Date.now() > deadline) throw new Error(`${what}: not within ${seconds} s`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  /** The newest run of the schedule that `wanted` accepts; a scheduled run that failed ends the wait. */
  async function scheduledRunWhere(
    what: string,
    wanted: (run: ServerRun) => boolean,
  ): Promise<ServerRun> {
    return until(what, 300, async () => {
      const runs = (await runsOfTestcase()).filter((each) => each.trigger === "schedule");
      const failed = runs.find((each) => each.exit === "failed");
      if (failed !== undefined) {
        throw new Error(
          `the scheduled run ${failed.id} failed: ${failed.error_code ?? ""} ${failed.error_message ?? ""}`,
        );
      }
      return runs.find(wanted);
    });
  }

  /** The nodes of the canvas of the editor after Start, in the order of their ids. */
  async function canvasNodes(): Promise<CanvasNode[]> {
    const nodes = await page.locator(".vue-flow__node").evaluateAll((all) =>
      all.map((node) => ({
        id: (node as HTMLElement).dataset["id"] ?? "",
        title: node.querySelector(".testcase-node__title > span")?.textContent?.trim() ?? "",
      })),
    );
    return nodes
      .filter((node) => node.id !== "n1")
      .sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  }

  const reportTitle = (id: string): Promise<string | null> =>
    page.textContent(
      `[data-test="report-view"] ${canvasNode(id)} .testcase-node__title > span:first-of-type`,
    );

  /** Every recorded node passed in the report open over the editor. */
  async function allPassed(): Promise<void> {
    for (const node of recorded) {
      await expect
        .poll(() => reportStatus(page, node.id), {
          message: `the state of ${node.title} (${node.id}) in the report`,
        })
        .toBe("ok");
    }
  }

  async function xdotool(...args: string[]): Promise<string> {
    return (await run("xdotool", args)).stdout.trim();
  }

  /** The window of the browser that shows the page of the site, with its size. */
  async function browserWindow(): Promise<{ id: string; width: number; height: number }> {
    return until("the browser of the recording shows the page of the site", 60, async () => {
      let found: string;
      try {
        found = await xdotool("search", "--onlyvisible", "--name", PAGE_TITLE);
      } catch (error) {
        // xdotool says that nothing matches with the exit code 1.
        if ((error as { code?: unknown }).code === 1) return undefined;
        throw error;
      }
      const windows = [];
      for (const id of found.split("\n")) {
        const shape = Object.fromEntries(
          (await xdotool("getwindowgeometry", "--shell", id))
            .split("\n")
            .map((line) => line.split("=")),
        ) as Record<string, string>;
        windows.push({ id, width: Number(shape["WIDTH"]), height: Number(shape["HEIGHT"]) });
      }
      // The largest one: a browser keeps small windows of its own.
      return windows.sort((a, b) => b.width * b.height - a.width * a.height)[0];
    });
  }

  /** Moves the pointer of the system over a point of a window, a little further, and clicks. */
  async function clickAt(window: string, x: number, y: number): Promise<void> {
    await xdotool("mousemove", "--window", window, String(x), String(y));
    await xdotool("mousemove", "--window", window, String(x + 4), String(y + 4));
    await xdotool("click", "1");
  }

  /**
   * After a failed step: the pictures of the window and of the screen, the nodes that the step
   * read, and the test case as Studio holds it. A recording is stopped first, since Save as waits
   * for its end; the steps after a failed one are skipped anyway.
   */
  async function keepEvidence(title: string): Promise<void> {
    if (evidence === "") return;
    await mkdir(evidence, { recursive: true });
    const name = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    try {
      await page.screenshot({ path: join(evidence, `${name}-window.png`) });
    } catch (error) {
      console.error(`No picture of the window of Studio: ${String(error)}`);
    }
    if (process.platform === "linux") {
      try {
        await run("scrot", [join(evidence, `${name}-screen.png`)]);
      } catch (error) {
        console.error(`No picture of the screen: ${String(error)}`);
      }
    }
    try {
      const nodes = JSON.stringify(await canvasNodes(), null, 2);
      await writeFile(join(evidence, `${name}-nodes.json`), nodes);
      if ((await page.locator('[data-test="record-stop"]').count()) === 1) {
        await page.click('[data-test="record-stop"]');
        await page.waitForSelector('[data-test="record-start"]', { timeout: 30_000 });
      }
      await answerDialogs(started.application, { save: join(evidence, `${name}.alyvix`) });
      await page.click('[data-test="file-save-as"]', { timeout: 10_000 });
      await page.waitForSelector('[data-test="unsaved"]', { state: "detached", timeout: 30_000 });
    } catch (error) {
      console.error(`No copy of the test case: ${String(error)}`);
    }
  }

  /**
   * One step of the chain. A failed step names itself, says the alerts that the window shows,
   * and leaves its pictures; the steps after it are skipped, since each one needs the one before.
   * A step with `runs` false is skipped: the deployment does not give what it needs.
   */
  function step(title: string, seconds: number, body: () => Promise<void>, runs = true): void {
    test.skipIf(!runs)(
      title,
      async (context) => {
        if (failedStep !== "") context.skip(`the step "${failedStep}" failed`);
        try {
          await body();
        } catch (error) {
          failedStep = title;
          const alerts = (await page.locator('[role="alert"]').allTextContents())
            .map((text) => text.trim())
            .filter((text) => text !== "");
          await keepEvidence(title);
          if (error instanceof Error) {
            error.message = `${title}: ${error.message}${
              alerts.length === 0 ? "" : `\nThe window shows: ${alerts.join(" | ")}`
            }`;
          }
          throw error;
        }
      },
      seconds * 1000,
    );
  }

  beforeAll(async () => {
    token = (await readFile(tokenFile, "utf8")).trim();
    certificate = await readFile(certificateFile, "utf8");
    folder = await mkdtemp(join(tmpdir(), "studio-chain-"));
    localFile = join(folder, "order.alyvix");
    // Every node stays in the page, not only those on screen: the steps read the whole graph.
    started = await start({
      runtimePython: realPython,
      settings: { advanced: { only_visible_nodes: false } },
    });
    page = started.page;
    await page.waitForSelector('[data-test="file-open"]', { timeout: 30_000 });
  });
  afterAll(async () => {
    await started.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  step(
    "1. Profile: the user trusts the certificate of the server and signs in with a token",
    120,
    async () => {
      await vaultReady(page);
      await answerServerQuestions(started.application, { trust: true });
      await page.click('[data-test="server-add"]');
      await page.fill('[data-test="server-name"]', PROFILE);
      await page.fill('[data-test="server-url"]', server);
      await page.fill('[data-test="server-tenant"]', tenant);
      const radio = await page.getAttribute('[data-test="server-method-token"]', "id");
      await page.click(`label[for="${radio ?? ""}"]`);
      await page.click('[data-test="server-save"]');
      const profile = `[data-test="server-${PROFILE}"]`;
      await page.click(`${profile} [data-test="server-sign-in"]`);
      await page.fill('[data-test="server-token"]', token);
      await page.click('[data-test="server-send-token"]');
      await page.waitForSelector(`${profile} [data-test="server-state"][data-signed-in="true"]`, {
        timeout: 30_000,
      });
      // The question and the profile show the fingerprint of the certificate of the server.
      const fingerprint = new X509Certificate(certificate).fingerprint256;
      const question = await started.application.evaluate(
        () => (globalThis as { trustQuestion?: string }).trustQuestion,
      );
      expect(question, "the question about the certificate").toContain(fingerprint);
      expect(await page.textContent(`${profile} [data-test="server-certificate"]`)).toContain(
        fingerprint,
      );
      expect((await page.content()).includes(token), "the token in the page").toBe(false);
      await page.click('[data-test="settings-button"]');
      await page.waitForSelector('[data-test="settings"]', { state: "detached" });
    },
  );

  step(
    "2. Record: a text typed and a click that leads to a second page become nodes",
    180,
    async () => {
      await page.click('[data-test="record-start"]');
      await page.fill('[data-test="record-url"]', site);
      await page.click('[data-test="record-confirm"]');
      // The browser opens the address: Go to and Expect URL come without any action of the user.
      await page.waitForSelector(`${canvasNode("n3")}.selected`, { timeout: 60_000 });

      const browser = await browserWindow();
      await xdotool("windowraise", browser.id);
      await xdotool("windowfocus", browser.id);
      const content = browser.height - BROWSER_FRAME;
      // The field covers the left part of the top of the page, the button its bottom half.
      await clickAt(
        browser.id,
        Math.round(browser.width * 0.24),
        Math.round(BROWSER_FRAME + content * 0.22),
      );
      await xdotool("type", "--delay", "120", TYPED);
      await until("a Fill node for the typed text", 30, async () =>
        (await canvasNodes()).some((node) => node.title === "Fill") ? true : undefined,
      );
      await clickAt(
        browser.id,
        Math.round(browser.width / 2),
        Math.round(BROWSER_FRAME + content * 0.75),
      );
      await until("an Expect URL node for the second page, after the click", 30, async () => {
        const nodes = await canvasNodes();
        const arrivals = nodes.filter((node) => node.title === "Expect URL");
        return arrivals.length >= 2 && nodes.at(-1)?.title === "Expect URL" ? true : undefined;
      });

      await page.click('[data-test="record-stop"]');
      await page.waitForSelector('[data-test="record-start"]', { timeout: 30_000 });
      await page.waitForSelector('[data-test="unsaved"]');
      expect(await page.locator('[data-test="record-notice"]').count()).toBe(0);
      // Every node in view, so that a click finds it.
      await page.click('[data-test="zoom-to-fit"]');
      recorded = await canvasNodes();
      const titles = recorded.map((node) => node.title);
      expect(titles.slice(0, 2), "the nodes of the start address").toEqual(["Go to", "Expect URL"]);
      expect(titles.slice(-2), "the nodes of the click and of the second page").toEqual([
        "Click",
        "Expect URL",
      ]);
      expect(titles).toContain("Fill");

      // The typed text, and the address of the second page.
      const fill = recorded.find((node) => node.title === "Fill");
      await page.click(`${canvasNode(fill?.id ?? "")} .testcase-node__title`);
      expect(await page.inputValue(`${panel} [data-test="input-value"] input`)).toBe(TYPED);
      await page.click(`${canvasNode(recorded.at(-1)?.id ?? "")} .testcase-node__title`);
      expect(await page.inputValue(`${panel} [data-test="input-url"] input`)).toContain("/sent/");
      measured = recorded.at(-2)?.id ?? "";
    },
  );

  /** Types into a field of the properties and leaves it, as a user does. */
  async function type(field: string, text: string): Promise<void> {
    const selector = `${panel} input[data-test="${field}"]`;
    await page.fill(selector, text);
    await page.press(selector, "Tab");
  }

  /** The choice "Video of each page" of the test case, in its open section Recordings. */
  async function videoSetting(): Promise<Locator> {
    // A graph that opens again has nothing selected: the panel shows the test case.
    await page.click('[data-test="graph-exit"]');
    await page.click('[data-test="graph-main"]');
    const video = page.locator('select[data-test="testcase-video"]');
    if (!(await video.isVisible())) await page.click('[data-test="testcase-recordings"] > button');
    await video.waitFor();
    return video;
  }

  step(
    "3. Edit: the click gets a name and a measure, the test case a video always",
    60,
    async () => {
      await page.click(`${canvasNode(measured)} .testcase-node__title`);
      await type("node-title", TITLE);
      const enabled = page.locator(`${panel} input[data-test="measure-enabled"]`);
      await page.click(`label[for="${(await enabled.getAttribute("id")) ?? ""}"]`);
      await type("measure-name", MEASURE);
      await type("measure-warning", "20000");
      await type("measure-critical", "30000");
      await expect
        .poll(() => page.textContent(`${canvasNode(measured)} .testcase-node__title > span`))
        .toBe(TITLE);

      // A video of each page in every run, also in the runs that pass.
      const video = await videoSetting();
      await video.selectOption("always");
      expect(await video.inputValue()).toBe("always");
    },
  );

  step(
    "4. Run on this computer: it passes, the panel shows the measure, the report replays",
    180,
    async () => {
      // A new test case: Run saves it first, and asks where.
      await answerDialogs(started.application, { save: localFile });
      await page.click('[data-test="run-start"]');
      // Without a window of the browser.
      await page.locator('[data-test="run-headed"] label').click();
      await page.click('[data-test="run-confirm"]');
      await page.waitForSelector('[data-test="run-state"][data-phase="finished"]', {
        timeout: 120_000,
      });
      expect(await page.textContent('[data-test="run-state"]')).toBe("Passed");
      expect(await page.textContent('[data-test="testcase-name"]')).toBe("order");

      await page.click('[data-test="bottom-measures"]');
      const measure = page.locator('[data-test="measure"]', { hasText: MEASURE });
      await measure.waitFor();
      expect(await measure.locator('[data-test="measure-value"]').textContent()).toMatch(/^\d/);

      // Replay is in the tab Run of the bottom panel, as a user finds it.
      await page.click('[data-test="bottom-run"]');
      await page.click('[data-test="run-replay"]');
      await page.waitForSelector('[data-test="report-view"]');
      await allPassed();
      expect(await reportTitle(measured)).toBe(TITLE);
      await page.click('[data-test="report-close"]');
      await page.waitForSelector('[data-test="report-view"]', { state: "detached" });
    },
  );

  step("5. Save to the server, enabled for execution every minute", 90, async () => {
    await page.click('[data-test="file-save-to-server"]');
    await page.waitForSelector('[data-test="server-save-name"]');
    await page.fill('[data-test="server-save-name"]', ON_SERVER);
    const toggle = await page.getAttribute('input[data-test="server-save-enabled"]', "id");
    await page.click(`label[for="${toggle ?? ""}"]`);
    await page.fill('[data-test="server-save-interval"]', "1");
    await page.click('[data-test="server-save-confirm"]');
    await page.waitForSelector('[data-test="server-save"]', { state: "detached", timeout: 30_000 });
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe(ON_SERVER);
    expect(await page.textContent('[data-test="server-status"]')).toContain(`On ${PROFILE}`);
    expect(await page.locator('[data-test="unsaved"]').count()).toBe(0);

    const { testcases } = await api<{ testcases: ServerTestcase[] }>("/testcases");
    const saved = testcases.find((each) => each.name === ON_SERVER);
    expect(saved, `the test case ${ON_SERVER} on the server`).toBeDefined();
    testcaseId = saved?.id ?? "";
    const saves = await revisions();
    expect(saves).toHaveLength(1);
    firstRevision = saves[0]?.id ?? "";
    expect(saved?.head_revision_id).toBe(firstRevision);
    const { schedules } = await api<{ schedules: ServerSchedule[] }>("/schedules");
    expect(schedules.filter((each) => each.testcase_id === testcaseId)).toEqual([
      expect.objectContaining({ enabled: true, interval_minutes: 1 }),
    ]);
  });

  step(
    "6. Upload: the command line runs the file of this computer and sends its report",
    180,
    async () => {
      // A pipeline: the token comes from the environment, the certificate of the server from a file.
      let printed: string;
      try {
        ({ stdout: printed } = await run(
          realPython,
          [
            "-I",
            "-m",
            "alyvix",
            "run",
            localFile,
            "--server",
            server,
            "--tenant",
            tenant,
            "--ca-file",
            certificateFile,
          ],
          { env: { ...process.env, ALYVIX_SERVER_TOKEN: token }, timeout: 150_000 },
        ));
      } catch (error) {
        const { stdout = "", stderr = "" } = error as { stdout?: string; stderr?: string };
        throw new Error(`alyvix run --server did not end well:\n${stdout}\n${stderr}`, {
          cause: error,
        });
      }
      const stored = /The run ([0-9a-f-]{36}) is stored on the server/.exec(printed);
      expect(stored, `what alyvix run printed:\n${printed}`).not.toBeNull();
      uploadedRun = stored?.[1] ?? "";
      const uploaded = await api<ServerRun>(`/runs/${uploadedRun}`);
      expect(uploaded).toMatchObject({ trigger: "upload", exit: "ok", runner_id: null });
      // The logic of the file is the one of the revision saved from Studio: no revision is added.
      expect(uploaded.revision_id).toBe(firstRevision);
      expect(await revisions()).toHaveLength(1);
    },
  );

  /** Opens the runs of the test case of the editor, asks for Run once and waits for its end. */
  async function runOnce(): Promise<void> {
    await page.click('[data-test="file-server-runs"]');
    await page.waitForSelector('[data-test="server-runs"]');
    await page.click('[data-test="server-run-once"]');
    await until("the run once finished on the server", 300, async () => {
      const state = await page.getAttribute('[data-test="server-run-state"]', "data-state");
      if (state === "not_started" || state === "not_stored") {
        throw new Error(
          `the run did not end well: ${(await page.textContent('[data-test="server-run-state"]')) ?? ""}`,
        );
      }
      return state === "finished" ? true : undefined;
    });
  }

  step(
    "7. Run once: the request goes from the queue to the runner, and its run opens",
    360,
    async () => {
      await runOnce();
      const manual = (await runsOfTestcase()).find((each) => each.trigger === "manual");
      expect(manual, "a run with the trigger manual").toBeDefined();
      onceRun = manual?.id ?? "";
      expect(manual).toMatchObject({ exit: "ok", revision_id: firstRevision });
      if (runnerId !== "") expect(manual?.runner_id).toBe(Number(runnerId));

      await page.click('[data-test="server-run-open"]');
      await page.waitForSelector('[data-test="report-view"]', { timeout: 60_000 });
      await allPassed();
      expect(await reportTitle(measured)).toBe(TITLE);
      await page.click('[data-test="report-close"]');
      await page.waitForSelector('[data-test="server-runs"]');
    },
  );

  /** Reads the list of the runs again until it shows the run, and gives its row. */
  async function rowOf(id: string): Promise<string> {
    await until(`the run ${id} in the list of the runs`, 60, async () => {
      await page.click('[data-test="server-runs-refresh"]');
      await page.waitForSelector('[data-test="server-runs-refresh"]:not([disabled])');
      return (await page.locator(runRow(id)).count()) === 1 ? true : undefined;
    });
    return runRow(id);
  }

  step(
    "8. Scheduled run: on the runner of the check, in the list, its measure in the collector",
    420,
    async () => {
      const scheduled = await scheduledRunWhere(
        "a run of the schedule, on the runner of the check",
        (each) => each.exit === "ok" && (runnerId === "" || each.runner_id === Number(runnerId)),
      );
      scheduledRun = scheduled.id;
      expect(scheduled.revision_id).toBe(firstRevision);
      expect(await page.textContent(await rowOf(scheduledRun))).toContain(
        "Started by its schedule",
      );

      if (collectorFile === "") return;
      await until(
        "the trace and the gauge of the scheduled run in the collector",
        120,
        async () => {
          const received = await readFile(collectorFile, "utf8").catch((error: unknown) => {
            if ((error as { code?: unknown }).code === "ENOENT") return "";
            throw error;
          });
          return [scheduledRun, "alyvix.measure.duration", MEASURE].every((text) =>
            received.includes(text),
          )
            ? true
            : undefined;
        },
      );
    },
  );

  step(
    "9. Replay: the scheduled run opens with the nodes as edited, their states and the video",
    180,
    async () => {
      await page.click(`${runRow(scheduledRun)} [data-test="server-run-report"]`);
      await page.waitForSelector('[data-test="report-view"]', { timeout: 60_000 });
      await allPassed();
      expect(await reportTitle(measured)).toBe(TITLE);
      await page.click('[data-test="report-tab-video"]');
      // The video that step 3 asked for, recorded by the runner: it loads and has a length.
      await page.waitForSelector('[data-test="report-video-player"]', { timeout: 30_000 });
      expect(await page.locator('[data-test="report-no-video"]').count()).toBe(0);
      await expect
        .poll(
          () =>
            page
              .locator('[data-test="report-video-player"]')
              .evaluate((video: HTMLVideoElement) => video.readyState >= 1 && video.duration > 0),
          { message: "the video of the scheduled run loads and has a length" },
        )
        .toBe(true);
      await page.click('[data-test="report-close"]');
      await page.waitForSelector('[data-test="server-runs"]');
    },
  );

  step(
    "10. A new revision: the next scheduled run has the new name, the old run keeps the old one",
    480,
    async () => {
      await page.click('[data-test="server-runs-close"]');
      await page.waitForSelector('[data-test="server-runs"]', { state: "detached" });
      // Every node in view again, so that a click finds the node of the click.
      await page.click('[data-test="zoom-to-fit"]');
      await page.click(`${canvasNode(measured)} .testcase-node__title`);
      await type("node-title", NEW_TITLE);
      await page.waitForSelector('[data-test="unsaved"]');
      await page.click('[data-test="file-save"]');
      await page.waitForSelector('[data-test="unsaved"]', { state: "detached", timeout: 30_000 });
      const saves = await revisions();
      expect(saves, "the revisions after the second save").toHaveLength(2);
      const secondRevision = saves[0]?.id ?? "";
      expect(saves[0]?.parent_revision_id).toBe(firstRevision);
      // The new revision keeps the settings of the test case.
      expect(await (await videoSetting()).inputValue()).toBe("always");

      const later = await scheduledRunWhere(
        "a run of the schedule of the new revision",
        (each) => each.revision_id === secondRevision,
      );
      expect(later.exit).toBe("ok");
      await page.click('[data-test="file-server-runs"]');
      await page.waitForSelector('[data-test="server-runs"]');
      await page.click(`${await rowOf(later.id)} [data-test="server-run-report"]`);
      await page.waitForSelector('[data-test="report-view"]', { timeout: 60_000 });
      expect(await reportTitle(measured)).toBe(NEW_TITLE);
      await page.click('[data-test="report-close"]');
      await page.waitForSelector('[data-test="server-runs"]');

      await page.click(`${await rowOf(scheduledRun)} [data-test="server-run-report"]`);
      await page.waitForSelector('[data-test="report-view"]', { timeout: 60_000 });
      expect(await reportTitle(measured)).toBe(TITLE);
      await page.click('[data-test="report-close"]');
      await page.waitForSelector('[data-test="server-runs"]');

      // The server stored the test case at the two saves only, not at the runs nor at the upload.
      const all = await revisions();
      expect(all.map((each) => each.id)).toEqual([secondRevision, firstRevision]);
      expect(all.map((each) => each.origin)).toEqual(["editor", "editor"]);
    },
  );

  step("11. The list of the runs names the three triggers as Studio says them", 90, async () => {
    const said: [string, string][] = [
      [uploadedRun, "Run elsewhere and uploaded"],
      [onceRun, "Started with Run once"],
      [scheduledRun, "Started by its schedule"],
    ];
    for (const [id, words] of said) {
      expect(await page.textContent(await rowOf(id)), `the row of the run ${id}`).toContain(words);
    }
    await page.click('[data-test="server-runs-close"]');
  });

  /** Opens a new test case file whose code node imports the module of `wanted` (`name==version`). */
  async function packageCase(name: string, wanted: string): Promise<void> {
    const file = join(folder, `${name}.alyvix`);
    const module = (wanted.split("==")[0] ?? "").replaceAll("-", "_");
    await run(realPython, ["-I", "-c", PACKAGE_CASE, file, wanted, module]);
    await answerDialogs(started.application, { open: file });
    await page.click('[data-test="file-open"]');
    await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe(name);
  }

  /** Asks to save the test case of the editor to the server, with a new name. */
  async function saveToServer(name: string): Promise<void> {
    await page.click('[data-test="file-save-to-server"]');
    await page.waitForSelector('[data-test="server-save-name"]');
    await page.fill('[data-test="server-save-name"]', name);
    await page.click('[data-test="server-save-confirm"]');
  }

  const namesOnServer = async (): Promise<ServerTestcase[]> =>
    (await api<{ testcases: ServerTestcase[] }>("/testcases")).testcases;

  step(
    "12. Packages: a test case that asks for a package that is not on the allow list is refused, and says why",
    90,
    async () => {
      await packageCase("refused", REFUSED_PACKAGE);
      await saveToServer("packages refused");
      const refusal = page.locator('[data-test="server-save-refusal"]');
      await refusal.waitFor({ timeout: 30_000 });
      const said = await refusal.textContent();
      expect(said).toContain("does not allow these Python packages of the test case");
      expect(said).toContain(REFUSED_PACKAGE.split("==")[0]);
      await page.click('[data-test="server-save-cancel"]');
      await page.waitForSelector('[data-test="server-save"]', { state: "detached" });
      expect((await namesOnServer()).map((each) => each.name)).not.toContain("packages refused");
    },
    allowedPackage !== "",
  );

  step(
    "13. Packages: a code node imports a package of the allow list, which the runner installs from its index",
    420,
    async () => {
      await packageCase("greeting", allowedPackage);
      await saveToServer("packages from the index");
      await page.waitForSelector('[data-test="server-save"]', {
        state: "detached",
        timeout: 30_000,
      });
      const saved = (await namesOnServer()).find((each) => each.name === "packages from the index");
      expect(saved, "the test case with the package on the server").toBeDefined();

      await runOnce();
      const [ran] = await runsOfTestcase(saved?.id ?? "");
      expect({ trigger: ran?.trigger, exit: ran?.exit, error: ran?.error_message }).toEqual({
        trigger: "manual",
        exit: "ok",
        error: null,
      });
      if (runnerId !== "") expect(ran?.runner_id).toBe(Number(runnerId));
      await page.click('[data-test="server-run-open"]');
      await page.waitForSelector('[data-test="report-view"]', { timeout: 60_000 });
      await expect.poll(() => reportStatus(page, "greet")).toBe("ok");
      await page.click('[data-test="report-close"]');
      await page.click('[data-test="server-runs-close"]');
    },
    allowedPackage !== "",
  );

  step(
    "14. Browsers: a test case set to Firefox is warned at each save and does not run, since the runner has Chromium only",
    240,
    async () => {
      // The recorded test case of this computer, with another browser in its settings.
      await answerDialogs(started.application, { open: localFile });
      await page.click('[data-test="file-open"]');
      await expect.poll(() => page.textContent('[data-test="testcase-name"]')).toBe("order");
      await page.click('[data-test="graph-exit"]');
      await page.click('[data-test="graph-main"]');
      const engine = page.locator('select[data-test="testcase-engine"]');
      if (!(await engine.isVisible())) await page.click('[data-test="testcase-browser"] > button');
      await engine.selectOption("firefox");
      await page.waitForSelector('[data-test="unsaved"]');

      // The server has the test case of this file: it goes there as a new one, with a schedule.
      await saveToServer(FIREFOX_CASE);
      await page.click('[data-test="server-save-as_new"]', { timeout: 30_000 });
      const notice = page.locator('[data-test="server-save-notice"]');
      await notice.waitFor({ timeout: 30_000 });
      expect(await notice.textContent()).toContain(NO_FIREFOX);
      await page.click('[data-test="server-save-close"]');
      await page.waitForSelector('[data-test="server-save"]', { state: "detached" });
      const saved = (await namesOnServer()).find((each) => each.name === FIREFOX_CASE);
      expect(saved, "the test case set to Firefox on the server").toBeDefined();
      const { schedules } = await api<{ schedules: ServerSchedule[] }>("/schedules");
      expect(schedules.filter((each) => each.testcase_id === saved?.id)).toEqual([
        expect.objectContaining({ enabled: true }),
      ]);

      // Run once does not start, and says the same.
      await page.click('[data-test="file-server-runs"]');
      await page.waitForSelector('[data-test="server-runs"]');
      await page.click('[data-test="server-run-once"]');
      const state = page.locator('[data-test="server-run-state"][data-state="not_started"]');
      await state.waitFor({ timeout: 120_000 });
      expect(await state.textContent()).toContain(NO_FIREFOX);
      const ran = (await runsOfTestcase(saved?.id ?? "")).find((each) => each.trigger === "manual");
      expect({ exit: ran?.exit, code: ran?.error_code, message: ran?.error_message }).toEqual({
        exit: "failed",
        code: "capability_missing",
        message: NO_FIREFOX,
      });
      await page.click('[data-test="server-runs-close"]');
      await page.waitForSelector('[data-test="server-runs"]', { state: "detached" });

      // A later save that leaves the schedule alone says it again, and the schedule stays.
      await page.locator('select[data-test="testcase-color-scheme"]').selectOption("dark");
      await page.waitForSelector('[data-test="unsaved"]');
      await page.click('[data-test="file-save"]');
      await page
        .locator('[data-test="server-notice"]', { hasText: NO_FIREFOX })
        .waitFor({ timeout: 60_000 });
      // Only what a save may not change: a turn of the scheduler in between moves the times.
      const after = await api<{ schedules: ServerSchedule[] }>("/schedules");
      const kept = (all: readonly ServerSchedule[]): unknown[] =>
        all
          .filter((each) => each.testcase_id === saved?.id)
          .map((each) => [each.interval_minutes, each.enabled]);
      expect(kept(after.schedules)).toEqual(kept(schedules));
    },
  );
});
