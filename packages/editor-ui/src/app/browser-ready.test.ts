// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TestcaseModel } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import {
  HostError,
  type BrowserState,
  type HostBridge,
  type JsonObject,
  type RuntimeSession,
} from "../host/index.js";
import { needsBrowser, useBrowserReady } from "./browser-ready.js";

const fixtures = join(import.meta.dirname, "..", "..", "..", "..", "alyvix-alpha", "alyvix");
const fixture = (file: string): JsonObject =>
  JSON.parse(
    readFileSync(join(fixtures, "spec", "fixtures", "testcases", "portal_login", file), "utf8"),
  ) as JsonObject;

/** A host whose browser answers with `outcome` after telling `states`. */
function hostWith(
  outcome: () => Promise<void>,
  states: readonly BrowserState[] = [],
): { host: HostBridge; asked: string[] } {
  const asked: string[] = [];
  const host = {
    browser: {
      ensure: async () => {
        asked.push("ensure");
        for (const state of states) listener?.(state);
        await outcome();
      },
      cancel: () => {
        asked.push("cancel");
        return Promise.resolve();
      },
      onState: (given: (state: BrowserState) => void) => {
        listener = given;
        return { dispose: () => (listener = undefined) };
      },
    },
  } as unknown as HostBridge;
  let listener: ((state: BrowserState) => void) | undefined;
  return { host, asked };
}

function sessionThatRecords(sent: string[]): RuntimeSession {
  return {
    request: (method: string) => {
      sent.push(method);
      return Promise.resolve({});
    },
    start: (method: string) => {
      sent.push(method);
      return Promise.resolve({ run_id: "r1" });
    },
  } as unknown as RuntimeSession;
}

test("a test case needs the browser when it has web nodes or scripts of the browser library", () => {
  expect(needsBrowser(TestcaseModel.blank())).toBe(false);
  expect(needsBrowser(TestcaseModel.load(fixture("testcase.json"), fixture("layout.json")))).toBe(
    true,
  );
});

test("a recording and a run of web nodes wait for the browser; other commands do not", async () => {
  const { host, asked } = hostWith(() => Promise.resolve());
  const sent: string[] = [];
  let web = false;
  const session = useBrowserReady(host).guard(sessionThatRecords(sent), () => web, "Not there.");
  await session.request("validate", {});
  await session.start("run", {}, {}, {});
  expect(asked).toEqual([]);
  await session.request("record.start", {});
  web = true;
  await session.start("run", {}, {}, {});
  expect(asked).toEqual(["ensure", "ensure"]);
  expect(sent).toEqual(["validate", "run", "record.start", "run"]);
});

test("a browser that is not there refuses the action, and the dialog keeps the reason", async () => {
  const failed: BrowserState = { kind: "failed", reason: "proxy" };
  const { host } = hostWith(
    () => Promise.reject(new HostError("browser_not_ready", "Not there.", { reason: "proxy" })),
    [{ kind: "downloading", percent: 10, size: "172.6 MiB" }, failed],
  );
  const browser = useBrowserReady(host);
  const sent: string[] = [];
  const session = browser.guard(sessionThatRecords(sent), () => true, "It did not start.");
  await expect(session.request("record.start", {})).rejects.toMatchObject({
    code: "browser_not_ready",
    message: "It did not start.",
  });
  expect(sent).toEqual([]);
  expect(browser.shown.value).toEqual(failed);
  browser.close();
  expect(browser.shown.value).toBeUndefined();
});

test("a stop while the browser downloads cancels the download, and the action does not start", async () => {
  // The download goes on until it is cancelled, as the host does.
  const downloads: (() => void)[] = [];
  const asked: string[] = [];
  const host = {
    browser: {
      ensure: () => {
        asked.push("ensure");
        return new Promise<void>((_resolve, reject) =>
          downloads.push(() =>
            reject(new HostError("browser_not_ready", "Cancelled.", { reason: "cancelled" })),
          ),
        );
      },
      cancel: () => {
        asked.push("cancel");
        for (const end of downloads.splice(0)) end();
        return Promise.resolve();
      },
      onState: () => ({ dispose: () => undefined }),
    },
  } as unknown as HostBridge;
  const browser = useBrowserReady(host);
  const sent: string[] = [];
  const session = browser.guard(sessionThatRecords(sent), () => true, "It did not start.");
  const recording = session.request("record.start", {});
  const running = session.start("run", {}, {}, {});
  await expect.poll(() => asked).toEqual(["ensure", "ensure"]);
  expect(await session.request("record.stop", {})).toEqual({});
  // Not a failure: the user stopped it.
  await expect(recording).rejects.toMatchObject({ code: "browser_stopped" });
  await expect(running).rejects.toMatchObject({ code: "browser_stopped" });
  expect(asked).toEqual(["ensure", "ensure", "cancel"]);
  expect(browser.shown.value).toBeUndefined();
  // Nothing reached the runtime; a stop with nothing to wait for goes to it as before.
  expect(sent).toEqual([]);
  await session.request("stop", {});
  expect(sent).toEqual(["stop"]);
});

test("a user who cancels sees no dialog any more, and Try again ends with the browser ready", async () => {
  let reason = "cancelled";
  const { host, asked } = hostWith(
    () =>
      reason === ""
        ? Promise.resolve()
        : Promise.reject(new HostError("browser_not_ready", "Not there.", { reason })),
    [{ kind: "downloading" }],
  );
  const browser = useBrowserReady(host);
  expect(await browser.ensure()).toBe(false);
  expect(browser.shown.value).toBeUndefined();
  await browser.cancel();
  reason = "";
  await browser.retry();
  expect(browser.shown.value).toEqual({ kind: "ready" });
  expect(asked).toEqual(["ensure", "cancel", "ensure"]);
});

test("a host without a browser to get ready lets every action go", async () => {
  const browser = useBrowserReady({} as HostBridge);
  expect(await browser.ensure()).toBe(true);
});
