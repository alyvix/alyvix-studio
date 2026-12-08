// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import {
  actionOf,
  DEFAULT_SHORTCUTS,
  keyOf,
  SHORTCUT_ACTIONS,
  shortcutsOf,
  withShortcut,
} from "./shortcuts.js";

const press = (key: string, held: Partial<KeyboardEvent> = {}): KeyboardEvent =>
  ({
    key,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...held,
  }) as KeyboardEvent;

test("a key press is written with its modifiers in a fixed order", () => {
  expect(keyOf(press("z", { ctrlKey: true }))).toBe("Control+Z");
  expect(keyOf(press("Z", { shiftKey: true, ctrlKey: true }))).toBe("Control+Shift+Z");
  expect(keyOf(press(" ", { altKey: true }))).toBe("Alt+Space");
  expect(keyOf(press("F2", { metaKey: true }))).toBe("Meta+F2");
  expect(keyOf(press("Control", { ctrlKey: true }))).toBeUndefined();
  expect(keyOf(press("Dead"))).toBeUndefined();
});

test("every default key belongs to one action", () => {
  const keys = SHORTCUT_ACTIONS.map((action) => DEFAULT_SHORTCUTS[action]);
  expect(new Set(keys).size).toBe(keys.length);
  expect(actionOf(DEFAULT_SHORTCUTS, press("g", { ctrlKey: true }))).toBe("group");
  expect(actionOf(DEFAULT_SHORTCUTS, press("o"))).toBe("turn");
  expect(actionOf(DEFAULT_SHORTCUTS, press("q"))).toBeUndefined();
});

test("the keys of the user win, unless two actions would share one key", () => {
  expect(shortcutsOf(undefined)).toEqual(DEFAULT_SHORTCUTS);
  expect(shortcutsOf(["Control+Z"])).toEqual(DEFAULT_SHORTCUTS);
  // A key that is free, and a key whose action moved to another key first.
  const table = shortcutsOf({ copy: "Control+K", turn: "P", group: "O", unknown: "Q", cut: 3 });
  expect(table.copy).toBe("Control+K");
  expect(table.turn).toBe("P");
  expect(table.group).toBe("O");
  expect(table.cut).toBe(DEFAULT_SHORTCUTS.cut);
  // A key that another action keeps goes back to the default.
  expect(shortcutsOf({ copy: "Control+V" }).copy).toBe("Control+C");
  // Two actions of the user with one key: the first one goes back.
  const both = shortcutsOf({ copy: "Control+K", cut: "Control+K" });
  expect([both.copy, both.cut]).toEqual(["Control+C", "Control+K"]);
});

test("the setting keeps only the keys that differ from the defaults", () => {
  const table = shortcutsOf({ turn: "P" });
  expect(withShortcut(table, "copy", "Control+K")).toEqual({ turn: "P", copy: "Control+K" });
  expect(withShortcut(table, "turn", "O")).toEqual({});
});
