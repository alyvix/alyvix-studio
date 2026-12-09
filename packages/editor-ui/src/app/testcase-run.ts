// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Runs the open test case through the runtime session and follows the run from its events. The
// runtime runs the test case it loaded or saved last, so the window saves before it runs.

import type { TestcaseEditor } from "@alyvix/graph-model";
import { computed, shallowRef, watch, type ComputedRef, type ShallowRef } from "vue";
import { HostError, type Disposable, type JsonObject, type RuntimeSession } from "../host/index.js";
import {
  isActive,
  newRun,
  runEvent,
  runRefused,
  runStarted,
  runtimeLost,
  stopRequested,
  withoutNodeStates,
  type RunState,
} from "./run-record.js";

/** What the user chose before the run. */
export interface RunRequest {
  /** The values of the parameters that are not secrets, by name. */
  readonly arguments: JsonObject;
  /** The values of the secret parameters, typed for this run only. */
  readonly secrets: Readonly<Record<string, string>>;
  /** The file of each file parameter, by the id the host gave when the user chose it. */
  readonly files: Readonly<Record<string, string>>;
  /** The browser shows its window. */
  readonly headed: boolean;
  /** The run waits after this node until it is stopped: "record from here". */
  readonly until?: { readonly graph: string; readonly node: string };
}

/** The longest name the protocol takes for the test case in the report. */
const MAX_NAME_LENGTH = 100;

export interface TestcaseRun {
  /** The run that is going on, or the last one; undefined before the first. */
  readonly state: ShallowRef<RunState | undefined>;
  /** A run is going on. */
  readonly active: ComputedRef<boolean>;
  /** Starts a run of the test case that the runtime keeps; `name` goes into the report. */
  start(name: string, request: RunRequest): Promise<void>;
  /** Asks the runtime to end the run; it still runs the exit graph. */
  stop(): Promise<void>;
  /** The runtime to use from now on; undefined while there is none. */
  useSession(session: RuntimeSession | undefined): void;
  dispose(): void;
}

/**
 * The runs of the test case of `editor`. Another test case forgets the last run; a change of the
 * test case takes the states of the nodes away, because they no longer describe it.
 */
export function useTestcaseRun(editor: ShallowRef<TestcaseEditor>): TestcaseRun {
  const state = shallowRef<RunState>();
  const active = computed(() => isActive(state.value));
  let session: RuntimeSession | undefined;
  let listening: Disposable | undefined;

  const stopWatching = watch(
    editor,
    (current, before, onCleanup) => {
      if (before !== undefined) state.value = undefined;
      onCleanup(
        current.onChange(() => {
          if (state.value !== undefined) state.value = withoutNodeStates(state.value);
        }),
      );
    },
    { immediate: true },
  );

  async function start(
    name: string,
    { arguments: values, secrets, files, headed, until }: RunRequest,
  ): Promise<void> {
    const runtime = session;
    if (runtime === undefined || active.value) return;
    state.value = newRun();
    try {
      const answer = await runtime.start(
        "run",
        {
          trigger: "editor",
          testcase_name: name.slice(0, MAX_NAME_LENGTH),
          arguments: values,
          headed,
          ...(until === undefined ? {} : { until }),
        },
        // The values go to the host only here, and are kept nowhere in the page.
        Object.fromEntries(Object.entries(secrets).map(([key, value]) => [key, { value }])),
        files,
      );
      const runId = answer["run_id"];
      if (state.value !== undefined && typeof runId === "string") {
        state.value = runStarted(state.value, runId);
      }
    } catch (error) {
      // Whatever went wrong, the run did not start and the test case can be changed again.
      if (state.value !== undefined) {
        state.value = runRefused(
          state.value,
          error instanceof HostError ? error.message : undefined,
        );
      }
      if (!(error instanceof HostError)) throw error;
    }
  }

  async function stop(): Promise<void> {
    const runtime = session;
    if (runtime === undefined || state.value === undefined || !active.value) return;
    state.value = stopRequested(state.value);
    try {
      await runtime.request("stop", {});
    } catch (error) {
      // The run ended meanwhile (`wrong_state`), or the runtime went away: its events say so.
      if (!(error instanceof HostError)) throw error;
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
    start,
    stop,
    useSession,
    dispose: () => {
      stopWatching();
      listening?.dispose();
    },
  };
}
