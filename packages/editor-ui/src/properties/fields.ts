// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { MeasureSettings } from "@alyvix/graph-model";

/** The longest name the format allows for a node, a group, a function or a measure. */
export const MAX_NAME_LENGTH = 200;

/**
 * The measure settings with one of them changed; `undefined` takes an optional setting away. The
 * command that writes them checks them against the schema.
 */
export function measureWith(
  measure: MeasureSettings | undefined,
  field: keyof MeasureSettings,
  value: unknown,
): MeasureSettings {
  const rest = Object.fromEntries(
    Object.entries(measure ?? {}).filter(([other]) => other !== field),
  );
  return {
    enabled: false,
    ...rest,
    ...(value === undefined ? {} : { [field]: value }),
  } as MeasureSettings;
}

/** Why a text cannot be the name of a group or a function, which always have one. */
export function nameProblem(name: string): "needed" | "too_long" | undefined {
  if (name.trim() === "") return "needed";
  return name.length > MAX_NAME_LENGTH ? "too_long" : undefined;
}
