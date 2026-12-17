// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Before a recording, the inspector or a run of a test case with web nodes, the host gets the
// browser of web pages ready (`HostBridge.browser`). The window shows how the check or the
// download goes, with Cancel, and why it failed.

import { computed, shallowRef, type ComputedRef, type ShallowRef } from "vue";
import type { TestcaseModel } from "@alyvix/graph-model";
import {
  HostError,
  type BrowserState,
  type HostBridge,
  type RuntimeSession,
} from "../host/index.js";

/**
 * A check shorter than this is not shown: the user sees no dialog that flashes. The check of the
 * runtime takes about 1.5 s; a download is shown at once.
 */
export const CHECK_SHOWN_AFTER_MS = 2000;

/**
 * The code of the refusal of an action whose browser the user stopped getting ready (Cancel in
 * the dialog, or a stop while it waited): not a failure, and each action says it in its words.
 */
export const BROWSER_STOPPED = "browser_stopped";

/** The nodes that drive a browser: those of web pages, and scripts of the browser library. */
export function needsBrowser(model: TestcaseModel): boolean {
  return model.graphs.some((graph) =>
    graph.nodes.some((node) => node.type.startsWith("web.") || node.type === "code.script"),
  );
}

export interface BrowserReady {
  /** What the dialog shows; undefined when it is closed. */
  readonly shown: ComputedRef<BrowserState | undefined>;
  /** True once the browser is there; false when it is not, and the dialog says why. */
  ensure(): Promise<boolean>;
  cancel(): Promise<void>;
  /** "Try again" after a failure: the dialog then says that the browser is ready. */
  retry(): Promise<void>;
  close(): void;
  /**
   * The session for the parts that need the browser: `record.start` (the recording and the
   * inspector) and a run of a test case for which `needed` is true wait for it first, and are
   * refused with `browser_not_ready` (and `refusal` as message) when it is not there. A stop
   * (`record.stop`, `stop`) while they wait cancels the check or the download instead: nothing
   * has started in the runtime yet. An action whose wait the user ended so, or with Cancel in
   * the dialog, is refused with `BROWSER_STOPPED`.
   */
  guard(session: RuntimeSession, needed: () => boolean, refusal: string): RuntimeSession;
}

export function useBrowserReady(host: HostBridge): BrowserReady {
  const state: ShallowRef<BrowserState | undefined> = shallowRef();
  const checkingLong = shallowRef(false);
  const shown = computed(() =>
    state.value?.kind === "checking" && !checkingLong.value ? undefined : state.value,
  );

  /** Whether the browser is there, or why not: the user stopped it, or it failed. */
  async function readiness(): Promise<"ready" | "stopped" | "failed"> {
    const browser = host.browser;
    if (browser === undefined) return "ready";
    checkingLong.value = false;
    const timer = setTimeout(() => (checkingLong.value = true), CHECK_SHOWN_AFTER_MS);
    const listening = browser.onState((next) => (state.value = next));
    try {
      await browser.ensure();
      state.value = undefined;
      return "ready";
    } catch (error) {
      if (!(error instanceof HostError) || error.code !== "browser_not_ready") throw error;
      // The dialog stays with the reason; the user who cancelled needs none.
      if (error.data?.["reason"] !== "cancelled") return "failed";
      state.value = undefined;
      return "stopped";
    } finally {
      clearTimeout(timer);
      listening.dispose();
    }
  }

  async function ensure(): Promise<boolean> {
    return (await readiness()) === "ready";
  }

  async function cancel(): Promise<void> {
    await host.browser?.cancel();
  }

  function guard(session: RuntimeSession, needed: () => boolean, refusal: string): RuntimeSession {
    let waiting = 0;
    async function ready(): Promise<void> {
      waiting += 1;
      try {
        const ready = await readiness();
        if (ready === "stopped") {
          throw new HostError(BROWSER_STOPPED, "Getting the browser ready was stopped.");
        }
        if (ready === "failed") throw new HostError("browser_not_ready", refusal);
      } finally {
        waiting -= 1;
      }
    }
    return {
      request: async (method, params) => {
        if ((method === "record.stop" || method === "stop") && waiting > 0) {
          await cancel();
          return {};
        }
        if (method === "record.start") await ready();
        return session.request(method, params);
      },
      start: async (method, params, secrets, files) => {
        if (needed()) await ready();
        return session.start(method, params, secrets, files);
      },
      readPicture: (path) => session.readPicture(path),
      videoAddress: (name) => session.videoAddress(name),
      openInIde: (code, file, line) => session.openInIde(code, file, line),
      onCodeChanged: (listener) => session.onCodeChanged(listener),
      installPackages: () => session.installPackages(),
      cancelInstall: () => session.cancelInstall(),
      onEvent: (listener) => session.onEvent(listener),
      onClosed: (listener) => session.onClosed(listener),
      close: () => session.close(),
    };
  }

  return {
    shown,
    ensure,
    cancel,
    retry: async () => {
      if (await ensure()) state.value = { kind: "ready" };
    },
    close: () => (state.value = undefined),
    guard,
  };
}
