// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The pins of a `code.python` node as the function in its file has them (`code_pins` in the
// answer to `validate`), against the pins that the config of the node repeats. The editor never
// writes them by itself: half-typed code would take edges away. The user chooses "Update the
// pins".

import type { Command, GraphRef, Node } from "@alyvix/graph-model";
import type { JsonObject, JsonValue } from "../host/index.js";

/** The pins of the function of one code node: the `inputs` and `outputs` of its config. */
export interface CodePins {
  /** `main`, `fail`, `exit` or the id of a function. */
  readonly graph: string;
  readonly node: string;
  readonly inputs: readonly JsonObject[];
  readonly outputs: readonly JsonObject[];
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function objects(value: JsonValue | undefined): JsonObject[] | undefined {
  return Array.isArray(value) && value.every(isObject) ? value : undefined;
}

/** The pins in an answer of the runtime. An item of another shape is left out. */
export function codePinsOf(value: JsonValue | undefined): CodePins[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): CodePins[] => {
    if (!isObject(item)) return [];
    const { graph, node } = item;
    const inputs = objects(item["inputs"]);
    const outputs = objects(item["outputs"]);
    if (typeof graph !== "string" || typeof node !== "string") return [];
    return inputs === undefined || outputs === undefined ? [] : [{ graph, node, inputs, outputs }];
  });
}

interface ConfigPin {
  readonly id?: unknown;
  readonly type?: unknown;
  readonly optional?: unknown;
  readonly description?: unknown;
}

/** The items of a list of pins in a config, which does not have to follow its schema. */
function configPins(items: unknown): ConfigPin[] {
  return (Array.isArray(items) ? (items as unknown[]) : []).map((item) =>
    typeof item === "object" && item !== null ? item : {},
  );
}

/** Pins as the runtime compares them: id, type, and whether an input is optional. */
function compared(items: unknown): string {
  return JSON.stringify(
    configPins(items).map(({ id, type, optional }) =>
      optional === true ? { id, type, optional } : { id, type },
    ),
  );
}

/** The pins of the code of a node, when the config of the node has other ones. */
export function changedPins(
  found: readonly CodePins[],
  graph: string,
  node: Node | undefined,
): CodePins | undefined {
  if (node?.type !== "code.python") return undefined;
  const pins = found.find((one) => one.graph === graph && one.node === node.id);
  const config = node.config ?? {};
  return pins !== undefined &&
    (compared(config["inputs"]) !== compared(pins.inputs) ||
      compared(config["outputs"]) !== compared(pins.outputs))
    ? pins
    : undefined;
}

/**
 * The command that writes the pins of the code into the config of the node, as one step of
 * undo; the edges of pins that are gone go with them. A pin keeps the description it had.
 */
export function updatePins(graph: GraphRef, node: Node, pins: CodePins): Command {
  const config = node.config ?? {};
  const described = (side: "inputs" | "outputs", pin: JsonObject): JsonObject => {
    const kept = configPins(config[side]).find((one) => one.id === pin["id"]);
    return typeof kept?.description === "string" ? { ...pin, description: kept.description } : pin;
  };
  return {
    type: "update_node",
    graph,
    node: node.id,
    changes: {
      config: {
        ...config,
        inputs: pins.inputs.map((pin) => described("inputs", pin)),
        outputs: pins.outputs.map((pin) => described("outputs", pin)),
      },
    },
  };
}
