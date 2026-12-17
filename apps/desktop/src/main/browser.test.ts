// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { BrowserState } from "@alyvix/editor-ui/host";
import { BrowserDownload, failureOf, progressOf } from "./browser.js";

const fake = fileURLToPath(new URL("./fake-browsers.ts", import.meta.url));

function downloadFor(mode: string): { download: BrowserDownload; states: BrowserState[] } {
  const download = new BrowserDownload(process.execPath, ["--experimental-strip-types", fake], {
    ...process.env,
    FAKE_BROWSERS: mode,
  });
  const states: BrowserState[] = [];
  download.watch((state) => states.push(state));
  return { download, states };
}

describe("the lines of the download", () => {
  test("give the share and the size of the file", () => {
    expect(progressOf("|■■■■■■■■         |  76% of 172.6 MiB")).toEqual({
      percent: 76,
      size: "172.6 MiB",
    });
    expect(progressOf("Downloading Chrome for Testing 159.0 from https://cdn.example")).toBe(
      undefined,
    );
  });

  test("tell why it failed", () => {
    expect(failureOf("Error: ENOSPC: no space left on device, write", {})).toBe("disk_full");
    expect(failureOf("Error: getaddrinfo ENOTFOUND cdn.playwright.dev", {})).toBe("no_network");
    expect(failureOf("Error: connect ECONNREFUSED 127.0.0.1:9", {})).toBe("no_network");
    expect(
      failureOf("Error: connect ECONNREFUSED 127.0.0.1:9", { HTTPS_PROXY: "http://127.0.0.1:9" }),
    ).toBe("proxy");
    expect(failureOf("Error: 407 Proxy Authentication Required", { http_proxy: "http://p" })).toBe(
      "proxy",
    );
    expect(failureOf("Error: the archive is damaged", {})).toBe("failed");
  });
});

describe("getting the browser ready", () => {
  test("a browser that is there needs no download, and is not checked again", async () => {
    const { download, states } = downloadFor("there");
    await download.ensure();
    await download.ensure();
    expect(states).toEqual([{ kind: "checking" }, { kind: "ready" }]);
  });

  test("a missing browser is downloaded once for every window that asks", async () => {
    const { download, states } = downloadFor("missing");
    const first = download.ensure();
    expect(download.ensure()).toBe(first);
    await first;
    expect(states).toEqual([
      { kind: "checking" },
      { kind: "downloading" },
      { kind: "downloading", percent: 10, size: "172.6 MiB" },
      { kind: "downloading", percent: 50, size: "172.6 MiB" },
      { kind: "downloading", percent: 100, size: "172.6 MiB" },
      { kind: "ready" },
    ]);
  });

  test("a runtime without the check goes on with the download", async () => {
    const { download, states } = downloadFor("old");
    await download.ensure();
    expect(states.at(-1)).toEqual({ kind: "ready" });
  });

  test("a download without network fails with its reason, and can be tried again", async () => {
    const { download, states } = downloadFor("offline");
    await expect(download.ensure()).rejects.toMatchObject({
      code: "browser_not_ready",
      data: { reason: "no_network" },
    });
    expect(states.at(-1)).toEqual({ kind: "failed", reason: "no_network" });
    await expect(download.ensure()).rejects.toMatchObject({ data: { reason: "no_network" } });
  });

  test("Cancel ends the download", async () => {
    const { download, states } = downloadFor("slow");
    const waiting = download.ensure();
    while (!states.some((state) => state.kind === "downloading" && state.percent === 10)) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    download.cancel();
    await expect(waiting).rejects.toMatchObject({ data: { reason: "cancelled" } });
    expect(states.at(-1)).toEqual({ kind: "failed", reason: "cancelled" });
  });
});
