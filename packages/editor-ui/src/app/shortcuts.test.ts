// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { shownKey } from "../platform.js";
import {
  actionOf,
  DEFAULT_SHORTCUTS,
  defaultShortcuts,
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

test("on macOS the default keys have Command where the other systems have Control", () => {
  const mac = defaultShortcuts(true);
  expect(mac.copy).toBe("Meta+C");
  expect(mac.redo).toBe("Shift+Meta+Z");
  expect(mac.debug_stop).toBe("Meta+F2");
  expect(mac.turn).toBe(DEFAULT_SHORTCUTS.turn);
  expect(SHORTCUT_ACTIONS.filter((action) => mac[action].includes("Control"))).toEqual([]);
  expect(new Set(Object.values(mac)).size).toBe(SHORTCUT_ACTIONS.length);
  // A redo is written as a key press writes it.
  const press = { key: "z", ctrlKey: false, altKey: false, shiftKey: true, metaKey: true };
  expect(keyOf(press as KeyboardEvent)).toBe(mac.redo);
});

test("macOS reads the names of its own keys", () => {
  expect(shownKey("Shift+Meta+Z", true)).toBe("Shift+Command+Z");
  expect(shownKey("Alt+F2", true)).toBe("Option+F2");
  expect(shownKey("Alt+Meta+F2", false)).toBe("Alt+Meta+F2");
  expect(shownKey("Delete", false)).toBe("Del");
});
