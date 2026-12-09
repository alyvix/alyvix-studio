// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The values of a run that waits at a node: its variables, which the user can change, and the
// values of the data pins of the node where it waits. They are read again at every wait.

import type { TestcaseEditor } from "@alyvix/graph-model";
import { ref, shallowRef, watch, type Ref, type ShallowRef } from "vue";
import { HostError, type JsonObject, type JsonValue, type RuntimeSession } from "../host/index.js";
import type { PausedAt, RunState } from "./run-record.js";
import { graphOfProblem } from "./testcase-file.js";

/** A variable as `get_variables` gives it. A secret is `***`, a picture is null. */
export interface RunVariable {
  readonly name: string;
  readonly type: string;
  readonly value: JsonValue;
  /** The function of a variable of the function where the run waits. */
  readonly function?: string | undefined;
}

/** A data pin of the node where the run waits, with its value, or why it has none. */
export interface PinValue {
  readonly pin: string;
  readonly direction: "input" | "output";
  readonly type?: string | undefined;
  readonly value?: JsonValue | undefined;
  /** The sentence of the runtime when the pin has no value (yet). */
  readonly missing?: string | undefined;
}

/** The variables of an answer of `get_variables`; undefined when it has another shape. */
export function variablesOf(value: JsonValue | undefined): RunVariable[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const variables: RunVariable[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return undefined;
    const { name, type, function: owner } = item;
    if (typeof name !== "string" || typeof type !== "string" || !("value" in item)) {
      return undefined;
    }
    if (owner !== undefined && typeof owner !== "string") return undefined;
    variables.push({ name, type, value: item["value"] ?? null, function: owner });
  }
  return variables;
}

/** The answer of `evaluate_pin`, or the sentence of the runtime that refused it. */
async function pinValue(
  runtime: RuntimeSession,
  at: PausedAt,
  pin: string,
  direction: PinValue["direction"],
): Promise<PinValue> {
  try {
    const answer = await runtime.request("evaluate_pin", {
      graph: at.graph,
      node: at.node,
      pin,
      direction,
    });
    const type = answer["type"];
    return {
      pin,
      direction,
      type: typeof type === "string" ? type : undefined,
      value: answer["value"] ?? null,
    };
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    return { pin, direction, missing: error.message };
  }
}

export interface RunVariables {
  readonly variables: ShallowRef<readonly RunVariable[]>;
  readonly pins: ShallowRef<readonly PinValue[]>;
  /** Why the values could not be read, or why the last change was refused. */
  readonly notice: Ref<string>;
  /** Gives a variable a new value of its type, then reads the values again. */
  change(variable: RunVariable, value: JsonValue): Promise<void>;
  /** The runtime to use from now on; undefined while there is none. */
  useSession(session: RuntimeSession | undefined): void;
  dispose(): void;
}

/** The values of the run of `run` while it waits; nothing while it does not. */
export function useRunVariables(
  editor: ShallowRef<TestcaseEditor>,
  run: Readonly<ShallowRef<RunState | undefined>>,
): RunVariables {
  const variables = shallowRef<readonly RunVariable[]>([]);
  const pins = shallowRef<readonly PinValue[]>([]);
  const notice = ref("");
  let session: RuntimeSession | undefined;
  /** Counts the readings: the answers of an older one are left out. */
  let reading = 0;

  /** The data pins of the node where the run waits, as the test case has them. */
  function dataPins(at: PausedAt): { pin: string; direction: PinValue["direction"] }[] {
    const model = editor.value.model;
    const graph = graphOfProblem({ graph: at.graph }, model);
    const found = graph === undefined ? undefined : model.graph(graph)?.pins(at.node);
    if (found?.found !== true) return [];
    return found.pins
      .filter((pin) => pin.kind === "data")
      .map((pin) => ({ pin: pin.id, direction: pin.side }));
  }

  async function read(at: PausedAt | undefined): Promise<void> {
    const mine = ++reading;
    const runtime = session;
    variables.value = [];
    pins.value = [];
    // A run that waits in the IDE is still running: it takes no question about its values.
    if (runtime === undefined || at === undefined || at.reason === "code_breakpoint") return;
    try {
      const answer = await runtime.request("get_variables", {});
      const values = await Promise.all(
        dataPins(at).map(({ pin, direction }) => pinValue(runtime, at, pin, direction)),
      );
      if (mine !== reading) return;
      variables.value = variablesOf(answer["variables"]) ?? [];
      pins.value = values;
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      if (mine === reading) notice.value = error.message;
    }
  }

  const stopWatching = watch(
    () => run.value?.paused,
    (at) => {
      notice.value = "";
      void read(at);
    },
  );

  async function change(variable: RunVariable, value: JsonValue): Promise<void> {
    const runtime = session;
    const at = run.value?.paused;
    if (runtime === undefined || at === undefined) return;
    notice.value = "";
    const params: JsonObject = { name: variable.name, value };
    if (variable.function !== undefined) params["function"] = variable.function;
    try {
      await runtime.request("set_variable", params);
    } catch (error) {
      // A value of another type, a secret, or a run that does not wait any more: the runtime
      // says which in a sentence for the user.
      if (!(error instanceof HostError)) throw error;
      notice.value = error.message;
      return;
    }
    await read(at);
  }

  return {
    variables,
    pins,
    notice,
    change,
    useSession: (next) => {
      session = next;
      void read(run.value?.paused);
    },
    dispose: stopWatching,
  };
}
