// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The browser of web pages for the private Python of the standard installer. Before the first
// action that needs it, the runtime says whether it is there; when it is not, its command
// downloads it. One check or download serves every window of this Studio process, and every
// window that waits for it learns how it goes. See docs/installers.md, "The browser".

import { spawn, type ChildProcess } from "node:child_process";
import { HostError, type BrowserFailure, type BrowserState } from "@alyvix/editor-ui/host";
import { endProcessTree } from "./runtime/process.js";

/** How long the check may take: it reads a few files. */
const CHECK_TIMEOUT_MS = 60_000;
/** A download that writes nothing for this long has stalled. */
const STALL_TIMEOUT_MS = 3 * 60_000;
/** The longest a whole download may take, on a slow connection too. */
const DOWNLOAD_TIMEOUT_MS = 60 * 60_000;
/** The last lines of the download that are kept to tell why it failed. */
const KEPT_LINES = 40;

/** The installer of the browser library writes a line for every tenth of a file. */
const PROGRESS = /(\d{1,3})% of (\d+(?:\.\d+)? [KMG]i?B)/u;

/** The share and size of the file being downloaded, when the line tells them. */
export function progressOf(line: string): { percent: number; size: string } | undefined {
  const found = PROGRESS.exec(line);
  if (found === null) return undefined;
  return { percent: Math.min(100, Number(found[1])), size: found[2] ?? "" };
}

/** The names of the variables of a proxy, as the browser library reads them. */
const PROXY_VARIABLES = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY"];

/** Why a download failed, from the last lines it wrote. */
export function failureOf(output: string, environment: NodeJS.ProcessEnv): BrowserFailure {
  if (/ENOSPC|no space left/iu.test(output)) return "disk_full";
  const proxied = PROXY_VARIABLES.some((name) => (environment[name] ?? "") !== "");
  if (proxied && /proxy|tunnel|407|ECONNREFUSED|ECONNRESET|socket hang up/iu.test(output)) {
    return "proxy";
  }
  if (
    /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|getaddrinfo|socket hang up|timed? ?out/iu.test(
      output,
    )
  ) {
    return "no_network";
  }
  return "failed";
}

/** The check and the download for one interpreter; a later call after a success is free. */
export class BrowserDownload {
  private ready = false;
  private running: Promise<void> | undefined;
  private child: ChildProcess | undefined;
  private cancelled = false;
  private state: BrowserState = { kind: "checking" };
  private readonly listeners = new Set<(state: BrowserState) => void>();

  private readonly python: string;
  /** What comes before the command of the runtime: the tests give a program of their own. */
  private readonly launch: readonly string[];
  private readonly environment: NodeJS.ProcessEnv;

  constructor(
    python: string,
    launch: readonly string[] = ["-P", "-m", "alyvix"],
    environment: NodeJS.ProcessEnv = process.env,
  ) {
    this.python = python;
    this.launch = launch;
    this.environment = environment;
  }

  /** Tells `listener` how the check or the download goes, starting with how it goes now. */
  watch(listener: (state: BrowserState) => void): () => void {
    this.listeners.add(listener);
    if (this.running !== undefined) listener(this.state);
    return () => this.listeners.delete(listener);
  }

  /** Resolves once the browser is there. Rejects with `browser_not_ready` and its reason. */
  ensure(): Promise<void> {
    if (this.ready) return Promise.resolve();
    this.running ??= this.getReady().finally(() => {
      this.running = undefined;
      this.child = undefined;
    });
    return this.running;
  }

  /** Ends the check or the download that goes on. */
  cancel(): void {
    if (this.child === undefined) return;
    this.cancelled = true;
    endProcessTree(this.child);
  }

  private async getReady(): Promise<void> {
    this.cancelled = false;
    this.show({ kind: "checking" });
    // 0: there; 1: missing. Any other answer comes from a runtime older than the command: the
    // download command then also serves as the check, and ends at once when the browser is there.
    const checked = await this.runtime(["browsers", "installed"], CHECK_TIMEOUT_MS, () => {});
    if (checked.code !== 0 && !this.cancelled) {
      this.show({ kind: "downloading" });
      const downloaded = await this.runtime(["browsers", "install"], STALL_TIMEOUT_MS, (line) => {
        const progress = progressOf(line);
        if (progress !== undefined) this.show({ kind: "downloading", ...progress });
      });
      if (downloaded.code !== 0) {
        const reason: BrowserFailure = this.cancelled
          ? "cancelled"
          : downloaded.stalled
            ? "stalled"
            : failureOf(downloaded.output, this.environment);
        if (reason !== "cancelled") {
          console.error(`The browser could not be downloaded (${reason}):\n${downloaded.output}`);
        }
        this.show({ kind: "failed", reason });
        throw new HostError("browser_not_ready", "The browser of web pages is not there.", {
          reason,
        });
      }
    }
    if (this.cancelled) {
      this.show({ kind: "failed", reason: "cancelled" });
      throw new HostError("browser_not_ready", "The browser of web pages is not there.", {
        reason: "cancelled",
      });
    }
    this.ready = true;
    this.show({ kind: "ready" });
  }

  /**
   * Runs a command of the runtime. Its lines go to `line`; it is ended when it writes nothing for
   * `quietMs`, or after DOWNLOAD_TIMEOUT_MS in all.
   */
  private runtime(
    args: readonly string[],
    quietMs: number,
    line: (text: string) => void,
  ): Promise<{ code: number | null; output: string; stalled: boolean }> {
    return new Promise((resolve) => {
      const lines: string[] = [];
      let stalled = false;
      const child = spawn(this.python, [...this.launch, ...args], {
        stdio: ["ignore", "pipe", "pipe"],
        env: this.environment,
        windowsHide: true,
        // Elsewhere than on Windows the command leads a group of its own: Cancel ends the
        // installer of the browser library with it.
        detached: process.platform !== "win32",
      });
      this.child = child;
      const stall = (): NodeJS.Timeout =>
        setTimeout(() => {
          stalled = true;
          endProcessTree(child);
        }, quietMs);
      let quiet = stall();
      const whole = setTimeout(() => {
        stalled = true;
        endProcessTree(child);
      }, DOWNLOAD_TIMEOUT_MS);
      let rest = "";
      const read = (chunk: Buffer): void => {
        clearTimeout(quiet);
        quiet = stall();
        const parts = (rest + chunk.toString("utf8")).split(/\r?\n|\r/u);
        rest = parts.pop() ?? "";
        for (const part of parts) {
          if (part.trim() === "") continue;
          lines.push(part);
          if (lines.length > KEPT_LINES) lines.shift();
          line(part);
        }
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      const done = (code: number | null): void => {
        clearTimeout(quiet);
        clearTimeout(whole);
        if (rest.trim() !== "") lines.push(rest);
        resolve({ code, output: lines.join("\n"), stalled });
      };
      child.once("error", (error) => {
        lines.push(String(error));
        done(null);
      });
      child.once("close", done);
    });
  }

  private show(state: BrowserState): void {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}
