// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The inspector of the runtime session (section "Inspecting" of the session protocol): it picks
// elements of the open page, tries locators on it, and reads its outline. "Inspect at URL" opens
// a browser with a recording that waits for the user and is never put into the test case.

import { ref, shallowRef, type Ref, type ShallowRef } from "vue";
import {
  HostError,
  type Disposable,
  type JsonObject,
  type RuntimeSession,
  type SessionEvent,
} from "../host/index.js";
import { BROWSER_STOPPED } from "./browser-ready.js";
import { inspectedOf, matchCountOf, outlineOf, type Inspected, type Outline } from "./inspector.js";
import type { Translate } from "./testcase-file.js";

export interface TestcaseInspector {
  /** The browser of "Inspect at URL" is open, from `open` until the recording of it ends. */
  readonly browser: Ref<boolean>;
  /** A click in the page picks an element. */
  readonly picking: Ref<boolean>;
  /** The element picked last, or chosen in the outline. */
  readonly inspected: ShallowRef<Inspected | undefined>;
  readonly outline: ShallowRef<Outline | undefined>;
  /** Why the last command did not work, in a short sentence; empty when it worked. */
  readonly message: Ref<string>;
  /** "Inspect at URL": a browser at `url` that records nothing. */
  open(url: string): Promise<void>;
  /** Closes the browser of "Inspect at URL". */
  close(): Promise<void>;
  setPicking(on: boolean): Promise<void>;
  readOutline(): Promise<void>;
  /** The candidates of a row of the outline; undefined when the runtime gave none. */
  pickRow(ref: string): Promise<Inspected | undefined>;
  /** How many elements a locator matches now; the page highlights them. */
  test(locator: JsonObject): Promise<number | undefined>;
  /** The runtime to use from now on; undefined while there is none. */
  useSession(session: RuntimeSession | undefined): void;
  dispose(): void;
}

/** `browserOf` gives the browser settings of the test case in the editor, for "Inspect at URL". */
export function useTestcaseInspector(t: Translate, browserOf: () => JsonObject): TestcaseInspector {
  const browser = ref(false);
  const picking = ref(false);
  const inspected = shallowRef<Inspected>();
  const outline = shallowRef<Outline>();
  const message = ref("");
  let session: RuntimeSession | undefined;
  let listening: Disposable | undefined;

  function messageOf(error: HostError): string {
    switch (error.code) {
      case "wrong_state":
        return t("inspector.wrong_state");
      case "browser_not_ready":
        return t("inspector.browser_not_ready");
      case BROWSER_STOPPED:
        // The user closed the dialog or stopped the inspector: the panel is as before.
        return "";
      case "locator_invalid":
        return t("inspector.locator_invalid");
      default:
        // The messages of the host and of the runtime are safe to show.
        return error.message;
    }
  }

  /** Sends a command; a refusal becomes the message of the panel, and the answer undefined. */
  async function ask(method: string, params: JsonObject): Promise<JsonObject | undefined> {
    const runtime = session;
    if (runtime === undefined) return undefined;
    message.value = "";
    try {
      return await runtime.request(method, params);
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      message.value = messageOf(error);
      return undefined;
    }
  }

  /** The page went away or changed: the picking ends, and the rows of the outline are stale. */
  function pageGone(): void {
    picking.value = false;
    outline.value = undefined;
  }

  function heard({ method, params }: SessionEvent): void {
    switch (method) {
      case "inspect.candidates": {
        const found = inspectedOf(params);
        if (found !== undefined) inspected.value = found;
        return;
      }
      case "record.finished": {
        pageGone();
        if (!browser.value) return;
        browser.value = false;
        const failure = params["error_message"];
        if (params["reason"] === "failed") {
          message.value = typeof failure === "string" ? failure : t("inspector.browser_failed");
        }
        return;
      }
      case "run.finished":
        pageGone();
        return;
    }
  }

  async function open(url: string): Promise<void> {
    if (session === undefined || browser.value) return;
    browser.value = true;
    const answer = await ask("record.start", {
      ...(url === "" ? {} : { url }),
      wait_for_user: true,
      screenshots: false,
      browser: browserOf(),
    });
    if (answer === undefined) browser.value = false;
  }

  async function close(): Promise<void> {
    // The browser closes with `record.finished`.
    if (browser.value) await ask("record.stop", {});
  }

  async function setPicking(on: boolean): Promise<void> {
    const answer = await ask(on ? "inspect.start" : "inspect.stop", {});
    // A stop that the runtime refuses still ends the picking: the page is gone.
    picking.value = on && answer !== undefined;
  }

  async function readOutline(): Promise<void> {
    const answer = await ask("inspect.outline", {});
    if (answer === undefined) return;
    outline.value = outlineOf(answer);
    if (outline.value === undefined) message.value = t("inspector.unreadable");
  }

  async function pickRow(ref: string): Promise<Inspected | undefined> {
    const answer = await ask("inspect.pick", { ref });
    if (answer === undefined) return undefined;
    const found = inspectedOf(answer);
    if (found === undefined) message.value = t("inspector.unreadable");
    else inspected.value = found;
    return found;
  }

  async function test(locator: JsonObject): Promise<number | undefined> {
    const answer = await ask("inspect.test_locator", { locator });
    if (answer === undefined) return undefined;
    const count = matchCountOf(answer);
    if (count === undefined) message.value = t("inspector.unreadable");
    return count;
  }

  function useSession(next: RuntimeSession | undefined): void {
    listening?.dispose();
    session = next;
    browser.value = false;
    pageGone();
    listening = next?.onEvent(heard);
  }

  return {
    browser,
    picking,
    inspected,
    outline,
    message,
    open,
    close,
    setPicking,
    readOutline,
    pickRow,
    test,
    useSession,
    dispose: () => listening?.dispose(),
  };
}
