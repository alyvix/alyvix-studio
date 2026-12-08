// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The check of a literal: a value written into a data input of a node, against the type of its
// pin. It follows the checks of the runtime (alyvix/flow/values.py), so that a value the editor
// accepts is one the runtime accepts too.

import { parseDataType } from "./data-types.js";
import { isLocator } from "./documents.js";

/** Why a literal cannot be written into an input. */
export type LiteralProblem =
  /** A secret is never written into a test case: it comes from a parameter. */
  | "secret"
  /** The input lists the values it takes, and this is not one of them. */
  | "not_listed"
  | "wrong_type";

// ISO 8601 with a time zone, as the runtime reads it (datetime.fromisoformat, then a zone needed).
const dateTime =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2}(?::\d{2})?)$/;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fitsScalar(element: string, value: unknown): boolean {
  switch (element) {
    case "boolean":
      return typeof value === "boolean";
    case "integer":
      return Number.isSafeInteger(value);
    case "float":
    case "duration":
      return typeof value === "number" && Number.isFinite(value);
    case "string":
      return typeof value === "string";
    case "datetime":
      return typeof value === "string" && dateTime.test(value) && !Number.isNaN(Date.parse(value));
    case "locator":
      return isLocator(value);
    default:
      // any, image, rect, point, measure and type variables: the runtime does not check them.
      return true;
  }
}

/**
 * Why a literal cannot be the value of an input of this type, or undefined when it can. `listed`
 * are the values the descriptor of the input allows, when it names them.
 */
export function literalProblem(
  type: string,
  value: unknown,
  listed?: readonly string[],
): LiteralProblem | undefined {
  const { container, element } = parseDataType(type);
  if (element === "secret") return "secret";
  if (listed !== undefined && !(typeof value === "string" && listed.includes(value))) {
    return "not_listed";
  }
  const fits =
    container === "list"
      ? Array.isArray(value) && value.every((item) => fitsScalar(element, item))
      : container === "map"
        ? isRecord(value) && Object.values(value).every((item) => fitsScalar(element, item))
        : fitsScalar(element, value);
  return fits ? undefined : "wrong_type";
}
