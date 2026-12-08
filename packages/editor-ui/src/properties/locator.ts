// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The fields of a locator (chapter 1.6 of the format, `locator` in common.schema.json) that the
// locator editor shows for each strategy.

export const LOCATOR_STRATEGIES = [
  "role",
  "text",
  "label",
  "placeholder",
  "alt",
  "title",
  "test_id",
  "css",
  "xpath",
  "frame",
] as const;

export type LocatorStrategy = (typeof LOCATOR_STRATEGIES)[number];

/** The states a role locator can ask for; missing means "any". */
export const ROLE_STATES = [
  "checked",
  "disabled",
  "selected",
  "expanded",
  "pressed",
  "include_hidden",
] as const;

export type LocatorField =
  "role" | "name" | "exact" | "level" | "value" | "locator" | (typeof ROLE_STATES)[number];

/** The fields of each strategy, in the order the editor shows them; the first ones are required. */
const strategyFields: Readonly<Record<LocatorStrategy, readonly LocatorField[]>> = {
  role: ["role", "name", "exact", "level", ...ROLE_STATES],
  text: ["name", "exact"],
  label: ["name", "exact"],
  placeholder: ["name", "exact"],
  alt: ["name", "exact"],
  title: ["name", "exact"],
  test_id: ["value"],
  css: ["value"],
  xpath: ["value"],
  // The frame is found with the selector, and the element inside it with the child locator.
  frame: ["value", "locator"],
};

const requiredFields: Readonly<Record<LocatorStrategy, readonly LocatorField[]>> = {
  role: ["role"],
  text: ["name"],
  label: ["name"],
  placeholder: ["name"],
  alt: ["name"],
  title: ["name"],
  test_id: ["value"],
  css: ["value"],
  xpath: ["value"],
  frame: ["value", "locator"],
};

const everyStrategyField = new Set<string>(Object.values(strategyFields).flat());

export type Locator = Readonly<Record<string, unknown>>;

export function isStrategy(value: unknown): value is LocatorStrategy {
  return LOCATOR_STRATEGIES.some((strategy) => strategy === value);
}

export function strategyOf(locator: Locator): LocatorStrategy {
  return isStrategy(locator["strategy"]) ? locator["strategy"] : "role";
}

export function fieldsOf(strategy: LocatorStrategy): readonly LocatorField[] {
  return strategyFields[strategy];
}

/** The required fields of the strategy of a locator that have no value yet. */
export function missingFields(locator: Locator): LocatorField[] {
  return requiredFields[strategyOf(locator)].filter((field) => {
    const value = locator[field];
    return value === undefined || value === "";
  });
}

/**
 * The locator with another strategy. The fields the new strategy has are kept, the fields only
 * the old one had go; fields of no strategy (`nth`, filters) stay as they are.
 */
export function withStrategy(locator: Locator, strategy: LocatorStrategy): Locator {
  const kept = new Set<string>(strategyFields[strategy]);
  return {
    ...Object.fromEntries(
      Object.entries(locator).filter(([key]) => !everyStrategyField.has(key) || kept.has(key)),
    ),
    strategy,
  };
}

/** The locator with one field changed; undefined or an empty text takes the field away. */
export function withField(locator: Locator, field: string, value: unknown): Locator {
  const rest = Object.fromEntries(Object.entries(locator).filter(([key]) => key !== field));
  return value === undefined || value === "" ? rest : { ...rest, [field]: value };
}
