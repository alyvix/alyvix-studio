// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Whether an edge may be drawn between two pins, from the descriptors and the rules of chapter 1.2
// and 1.3 of the format. The editor asks this while the user drags an edge; the full validation of
// a test case is the `validate` command of the runtime.

import {
  fitOf,
  formatDataType,
  isTypeVariable,
  parseDataType,
  type DataType,
  type TypeFit,
} from "./data-types.js";
import type { GraphView, PinAddress } from "./model.js";

export type ConnectionRefusal =
  "unknown_pin" | "wrong_direction" | "exec_and_data" | "type_mismatch" | "pin_full";

export type ConnectionCheck =
  | { readonly allowed: true; readonly kind: "exec" }
  | { readonly allowed: true; readonly kind: "data"; readonly fit: TypeFit }
  | { readonly allowed: false; readonly reason: ConnectionRefusal; readonly message: string };

function refuse(reason: ConnectionRefusal, message: string): ConnectionCheck {
  return { allowed: false, reason, message };
}

/**
 * The type a type variable of a node takes from the data edges already connected to it, found by
 * following the edges until a concrete type is reached.
 */
function boundType(
  graph: GraphView,
  nodeId: string,
  variable: string,
  visiting: Set<string>,
): DataType | undefined {
  if (visiting.has(nodeId)) return undefined;
  visiting.add(nodeId);
  for (const edge of graph.edgesOfNode(nodeId)) {
    if (edge.kind !== "data") continue;
    const ends = [
      { here: edge.to, there: edge.from, side: "input", otherSide: "output" },
      { here: edge.from, there: edge.to, side: "output", otherSide: "input" },
    ] as const;
    for (const { here, there, side, otherSide } of ends) {
      if (here[0] !== nodeId) continue;
      const own = graph.pin({ node: nodeId, pin: here[1], side });
      if (own?.kind !== "data") continue;
      const ownType = parseDataType(own.type);
      if (ownType.element !== variable) continue;
      const other = graph.pin({ node: there[0], pin: there[1], side: otherSide });
      if (other?.kind !== "data") continue;
      const otherType = resolvedType(graph, there[0], other.type, visiting);
      if (isTypeVariable(otherType.element)) continue;
      if (ownType.container === undefined) return otherType;
      if (ownType.container === otherType.container) {
        return { container: undefined, element: otherType.element };
      }
    }
  }
  return undefined;
}

/** The type of a pin, with its type variable replaced when the connected pins decide it. */
function resolvedType(
  graph: GraphView,
  nodeId: string,
  pinType: string,
  visiting: Set<string>,
): DataType {
  const type = parseDataType(pinType);
  if (!isTypeVariable(type.element)) return type;
  const bound = boundType(graph, nodeId, type.element, visiting);
  if (bound === undefined) return type;
  if (type.container === undefined) return bound;
  return bound.container === undefined
    ? { container: type.container, element: bound.element }
    : type;
}

/** The types a free type variable of a node may take, from its descriptor. */
function limitsOf(graph: GraphView, nodeId: string, type: DataType): readonly string[] | undefined {
  if (!isTypeVariable(type.element)) return undefined;
  const pins = graph.pins(nodeId);
  return pins.found ? pins.descriptor.type_variables?.[type.element] : undefined;
}

/**
 * The type of a data pin as its graph decides it: a type variable is replaced when the pins
 * connected to it fix it. Undefined for a pin that is not a data pin.
 */
export function dataTypeOfPin(graph: GraphView, address: PinAddress): string | undefined {
  const pin = graph.pin(address);
  if (pin?.kind !== "data") return undefined;
  return formatDataType(resolvedType(graph, address.node, pin.type, new Set()));
}

export interface ConnectionOptions {
  /** True: the new edge takes the place of the edge that fills a pin, so a full pin is no refusal. */
  readonly replacing?: boolean;
}

/**
 * Whether an edge from the pin `from` to the pin `to` may be added to the graph, and when not, why,
 * in words the editor can show while the user drags the edge.
 */
export function checkConnection(
  graph: GraphView,
  from: PinAddress,
  to: PinAddress,
  { replacing = false }: ConnectionOptions = {},
): ConnectionCheck {
  const source = graph.pin(from);
  const target = graph.pin(to);
  if (source === undefined || target === undefined) {
    return refuse("unknown_pin", "The editor does not know this pin.");
  }
  if (from.side !== "output" || to.side !== "input") {
    return refuse("wrong_direction", "An edge goes from an output to an input.");
  }
  if (source.kind === "exec" && target.kind === "exec") {
    if (!replacing && graph.edgesOf(from).length > 0) {
      return refuse("pin_full", "An execution output can have only one edge.");
    }
    return { allowed: true, kind: "exec" };
  }
  if (source.kind !== "data" || target.kind !== "data") {
    return refuse(
      "exec_and_data",
      "An execution pin connects only to an execution pin, and a data pin only to a data pin.",
    );
  }
  if (!replacing && graph.edgesOf(to).length > 0) {
    return refuse("pin_full", "A data input can have only one source.");
  }

  const sourceType = resolvedType(graph, from.node, source.type, new Set());
  const targetType = resolvedType(graph, to.node, target.type, new Set());
  const fit = fitOf(
    sourceType,
    limitsOf(graph, from.node, sourceType),
    targetType,
    limitsOf(graph, to.node, targetType),
  );
  if (fit !== undefined) return { allowed: true, kind: "data", fit };
  if (sourceType.element === "secret" && targetType.element !== "secret") {
    return refuse("type_mismatch", "A secret can become text only through the Reveal secret node.");
  }
  return refuse(
    "type_mismatch",
    `A value of type ${formatDataType(sourceType)} cannot go into an input of type ${formatDataType(targetType)}.`,
  );
}
