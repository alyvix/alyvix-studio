// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The type system of chapter 1.3 of the format: scalar types, list<T> and map<string,T>, and the
// type variables of the descriptors (one capital letter).

import { scalarTypes } from "./generated/spec-data.js";

/** A data type split into its container and the type it holds. */
export interface DataType {
  readonly container: "list" | "map" | undefined;
  /** A scalar type, or a type variable such as T. */
  readonly element: string;
}

/** How a value of one type reaches an input of another type. */
export type TypeFit = "same" | "integer_to_float";

const listPattern = /^list<([A-Za-z]+)>$/;
const mapPattern = /^map<string,([A-Za-z]+)>$/;

export function parseDataType(text: string): DataType {
  const list = listPattern.exec(text);
  if (list?.[1] !== undefined) return { container: "list", element: list[1] };
  const map = mapPattern.exec(text);
  if (map?.[1] !== undefined) return { container: "map", element: map[1] };
  return { container: undefined, element: text };
}

export function formatDataType(type: DataType): string {
  switch (type.container) {
    case "list":
      return `list<${type.element}>`;
    case "map":
      return `map<string,${type.element}>`;
    case undefined:
      return type.element;
  }
}

export function isTypeVariable(element: string): boolean {
  return /^[A-Z]$/.test(element);
}

/** Whether the type holds a scalar type of the specification or a type variable. */
export function isKnownDataType(type: DataType): boolean {
  return isTypeVariable(type.element) || scalarTypes.includes(type.element);
}

const everyType: readonly DataType[] = (["list", "map", undefined] as const).flatMap((container) =>
  scalarTypes.map((element) => ({ container, element })),
);

/**
 * The concrete types a pin type can take. A type variable takes the types its descriptor allows,
 * or every type when the descriptor does not limit it.
 */
function concreteTypes(type: DataType, limits: readonly string[] | undefined): DataType[] {
  if (!isTypeVariable(type.element)) return [type];
  const allowed = limits?.map(parseDataType) ?? everyType;
  if (type.container === undefined) return [...allowed];
  // list<T> and map<string,T>: T is one level deep, so it can only be a scalar type.
  return allowed
    .filter((candidate) => candidate.container === undefined)
    .map((candidate) => ({ container: type.container, element: candidate.element }));
}

/** Chapter 1.3: integer to float is the only implicit conversion; a secret stays a secret. */
function fitOfConcrete(source: DataType, target: DataType): TypeFit | undefined {
  if (source.container === target.container && source.element === target.element) return "same";
  // A secret becomes text only through util.reveal_secret, and an any pin could pass it on as text.
  if (source.element === "secret") return undefined;
  if (target.container === undefined && target.element === "any") return "same";
  if (source.container === undefined && source.element === "any") return "same";
  if (
    source.container === target.container &&
    (source.element === "any" || target.element === "any")
  ) {
    return "same";
  }
  if (
    source.container === undefined &&
    target.container === undefined &&
    source.element === "integer" &&
    target.element === "float"
  ) {
    return "integer_to_float";
  }
  return undefined;
}

/**
 * The type a node reads from a parameter of this type. A file parameter is read as a text: the
 * path of the copy of the file that the run keeps.
 */
export function parameterReadType(type: string): string {
  return type === "file" ? "string" : type;
}

/** Whether a value of the source type can go into an input of the target type, for example a parameter. */
export function typeFits(source: string, target: string): boolean {
  return fitOf(parseDataType(source), undefined, parseDataType(target), undefined) !== undefined;
}

/**
 * Whether a value of the source type can go into an input of the target type. Type variables that
 * are still free may take any type their limits allow; the best fit is returned.
 */
export function fitOf(
  source: DataType,
  sourceLimits: readonly string[] | undefined,
  target: DataType,
  targetLimits: readonly string[] | undefined,
): TypeFit | undefined {
  let best: TypeFit | undefined;
  for (const from of concreteTypes(source, sourceLimits)) {
    for (const to of concreteTypes(target, targetLimits)) {
      const fit = fitOfConcrete(from, to);
      if (fit === "same") return fit;
      best ??= fit;
    }
  }
  return best;
}
