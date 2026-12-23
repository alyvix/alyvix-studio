// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Runs the open test case through the runtime session and follows the run from its events. The
// runtime runs the test case it loaded or saved last, so the window saves before it runs. A debug
// run waits at the breakpoints; any run can be paused, and a run that waits goes on step by step.

import type { TestcaseEditor } from "@alyvix/graph-model";
import { computed, shallowRef, watch, type ComputedRef, type ShallowRef } from "vue";
import {
  HostError,
  type Disposable,
  type JsonObject,
  type RunSecret,
  type RuntimeSession,
} from "../host/index.js";
import { BROWSER_STOPPED } from "./browser-ready.js";
import {
  isActive,
  isWaiting,
  newRun,
  resumeRequested,
  runEvent,
  runRefused,
  runStarted,
  runtimeLost,
  stopRequested,
  withoutNodeStates,
  type NodeReference,
  type RunState,
} from "./run-record.js";

/** What the user chose before the run. */
export interface RunRequest {
  /** The values of the parameters that are not secrets, by name. */
  readonly arguments: JsonObject;
  /** The secret parameters: a value typed for this run only, or where the vault keeps one. */
  readonly secrets: Readonly<Record<string, RunSecret>>;
  /** The file of each file parameter, by the id the host gave when the user chose it. */
  readonly files: Readonly<Record<string, string>>;
  /** The browser shows its window. */
  readonly headed: boolean;
  /** The run waits after this node until it is stopped: "record from here". */
  readonly until?: NodeReference;
  /** The run waits before the node of `until` and never starts it: the picture of a vision node. */
  readonly untilBefore?: boolean;
  /** A debug run: it waits at the breakpoints, and with `stopOnEntry` before its first node. */
  readonly debug?: { readonly stopOnEntry: boolean };
}

/** The parameters the last run got: the values of the plain ones, only the names of the others. */
export interface SentParameters {
  readonly arguments: JsonObject;
  readonly secrets: readonly string[];
  readonly files: readonly string[];
}

/** The commands that let a run that waits go on. */
export type GoOnCommand = "resume" | "step_over" | "step_into" | "step_out";

/** The longest name the protocol takes for the test case in the report. */
const MAX_NAME_LENGTH = 100;

export interface TestcaseRun {
  /** The run that is going on, or the last one; undefined before the first. */
  readonly state: ShallowRef<RunState | undefined>;
  /** A run is going on. */
  readonly active: ComputedRef<boolean>;
  /** What the last run got as parameters; the runtime does not list them with the variables. */
  readonly parameters: ShallowRef<SentParameters | undefined>;
  /**
   * Starts a run of the test case that the runtime keeps; `name` goes into the report. Resolves
   * with the code of the HostError when the run was refused (`packages_missing`, for example).
   */
  start(name: string, request: RunRequest): Promise<string | undefined>;
  /** Asks the runtime to end the run; it still runs the exit graph. */
  stop(): Promise<void>;
  /** Asks the run to wait before its next node. */
  pause(): Promise<void>;
  /** Lets the run that waits go on; the run waits until the event `resumed` comes. */
  goOn(command: GoOnCommand): Promise<void>;
  /** The runtime to use from now on; undefined while there is none. */
  useSession(session: RuntimeSession | undefined): void;
  dispose(): void;
}

/**
 * The runs of the test case of `editor`. Another test case forgets the last run; a change of what
 * the test case does takes the states of the nodes away, because they no longer describe it.
 * Another place of a node is no such change: also the editor gives places, to the nodes of a
 * graph that is opened for the first time.
 */
export function useTestcaseRun(editor: ShallowRef<TestcaseEditor>): TestcaseRun {
  const state = shallowRef<RunState>();
  const active = computed(() => isActive(state.value));
  const parameters = shallowRef<SentParameters>();
  let session: RuntimeSession | undefined;
  let listening: Disposable | undefined;

  const stopWatching = watch(
    editor,
    (current, before, onCleanup) => {
      if (before !== undefined) {
        state.value = undefined;
        parameters.value = undefined;
      }
      let logic = current.model.testcase;
      onCleanup(
        current.onChange(({ testcase }) => {
          if (testcase === logic) return;
          logic = testcase;
          if (state.value !== undefined) state.value = withoutNodeStates(state.value);
        }),
      );
    },
    { immediate: true },
  );

  async function start(
    name: string,
    { arguments: values, secrets, files, headed, until, untilBefore, debug }: RunRequest,
  ): Promise<string | undefined> {
    const runtime = session;
    if (runtime === undefined || active.value) return undefined;
    state.value = newRun();
    parameters.value = {
      arguments: values,
      secrets: Object.keys(secrets),
      files: Object.keys(files),
    };
    const options = {
      trigger: "editor",
      testcase_name: name.slice(0, MAX_NAME_LENGTH),
      arguments: values,
      headed,
      ...(until === undefined ? {} : { until }),
      ...(untilBefore === true && { until_before: true }),
    };
    try {
      const answer = await runtime.start(
        debug === undefined ? "run" : "debug",
        debug === undefined ? options : { options, stop_on_entry: debug.stopOnEntry },
        // Typed values go to the host only here, and are kept nowhere in the page.
        secrets,
        files,
      );
      const runId = answer["run_id"];
      if (state.value !== undefined && typeof runId === "string") {
        state.value = runStarted(state.value, runId);
      }
      return undefined;
    } catch (error) {
      // Whatever went wrong, the run did not start and the test case can be changed again.
      if (state.value !== undefined) {
        state.value =
          error instanceof HostError && error.code === BROWSER_STOPPED
            ? runRefused(state.value, undefined, true)
            : runRefused(state.value, error instanceof HostError ? error.message : undefined);
      }
      if (!(error instanceof HostError)) throw error;
      return error.code;
    }
  }

  /** Sends a command of a run; one that the runtime refuses changes nothing. */
  async function send(runtime: RuntimeSession, method: string): Promise<boolean> {
    try {
      await runtime.request(method, {});
      return true;
    } catch (error) {
      // The run ended or went on meanwhile (`wrong_state`), or the runtime went away: its events
      // say so.
      if (!(error instanceof HostError)) throw error;
      return false;
    }
  }

  async function stop(): Promise<void> {
    const runtime = session;
    if (runtime === undefined || state.value === undefined || !active.value) return;
    state.value = stopRequested(state.value);
    await send(runtime, "stop");
  }

  async function pause(): Promise<void> {
    const runtime = session;
    if (runtime === undefined || state.value?.phase !== "running") return;
    if (state.value.paused !== undefined) return;
    await send(runtime, "pause");
  }

  async function goOn(command: GoOnCommand): Promise<void> {
    const runtime = session;
    if (runtime === undefined || state.value === undefined || !isWaiting(state.value)) return;
    state.value = resumeRequested(state.value);
    if (!(await send(runtime, command)) && state.value?.resuming === true) {
      state.value = { ...state.value, resuming: false };
    }
  }

  function useSession(next: RuntimeSession | undefined): void {
    listening?.dispose();
    listening = undefined;
    session = next;
    if (state.value !== undefined) state.value = runtimeLost(state.value);
    listening = next?.onEvent((event) => {
      if (state.value !== undefined) state.value = runEvent(state.value, event);
    });
  }

  return {
    state,
    active,
    parameters,
    start,
    stop,
    pause,
    goOn,
    useSession,
    dispose: () => {
      stopWatching();
      listening?.dispose();
    },
  };
}
