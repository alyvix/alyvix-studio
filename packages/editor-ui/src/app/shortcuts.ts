// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The keyboard shortcuts of the editor: one table of actions with their default keys. The user can
// give an action another key in the settings (`editor.shortcuts`, only the keys that differ).

import type { JsonObject, JsonValue } from "../host/index.js";
import { MAC } from "../platform.js";

/**
 * Every action that has a key, with its default key. A key is written as the modifiers held down
 * (Control, Alt, Shift, Meta, in this order) and the key, joined by "+": `Control+Shift+Z`.
 * On macOS the keys that have Control elsewhere have Command (`Meta`), as every program there.
 */
export function defaultShortcuts(mac: boolean) {
  const main = mac ? "Meta" : "Control";
  return {
    undo: `${main}+Z`,
    redo: mac ? "Shift+Meta+Z" : "Control+Y",
    find: `${main}+F`,
    copy: `${main}+C`,
    cut: `${main}+X`,
    paste: `${main}+V`,
    add_node: "Tab",
    turn: "O",
    group: `${main}+G`,
    group_inside: mac ? "Shift+Meta+G" : "Control+Shift+G",
    leave_group: mac ? "Shift+Meta+U" : "Control+Shift+U",
    zoom_to_fit: "Home",
    zoom_to_selection: "F",
    align_left: "Shift+A",
    align_right: "Shift+D",
    align_top: "Shift+W",
    align_bottom: "Shift+S",
    align_centers: "Shift+C",
    align_middles: "Shift+M",
    distribute_horizontally: "Shift+H",
    distribute_vertically: "Shift+V",
    tidy_up: "Shift+T",
    // The keys of a run that waits are the ones of PyCharm, which leave F11 (full screen) alone.
    debug_continue: "F9",
    debug_step_over: "F8",
    debug_step_into: "F7",
    debug_step_out: "Shift+F8",
    debug_pause: "F6",
    debug_stop: `${main}+F2`,
    // In the code view, on the line of the cursor.
    debug_toggle_breakpoint: `${main}+F8`,
    assistant: mac ? "Shift+Meta+A" : "Control+Shift+A",
  };
}

/** The default keys on this system. */
export const DEFAULT_SHORTCUTS = defaultShortcuts(MAC);

export type ShortcutAction = keyof typeof DEFAULT_SHORTCUTS;

/** The key of every action. */
export type Shortcuts = Readonly<Record<ShortcutAction, string>>;

export const SHORTCUT_ACTIONS = Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[];

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "AltGraph", "CapsLock"]);

/** The key that a key press means, written as the table writes keys; undefined for a modifier alone. */
export function keyOf(event: KeyboardEvent): string | undefined {
  const { key } = event;
  if (MODIFIER_KEYS.has(key) || key === "Dead" || key === "Unidentified") return undefined;
  const name = key === " " ? "Space" : key.length === 1 ? key.toUpperCase() : key;
  const held = [
    event.ctrlKey ? "Control" : "",
    event.altKey ? "Alt" : "",
    event.shiftKey ? "Shift" : "",
    event.metaKey ? "Meta" : "",
  ];
  return [...held.filter((modifier) => modifier !== ""), name].join("+");
}

/** The action that has a key, except `except`. */
export function actionWithKey(
  shortcuts: Shortcuts,
  key: string,
  except?: ShortcutAction,
): ShortcutAction | undefined {
  return SHORTCUT_ACTIONS.find((action) => action !== except && shortcuts[action] === key);
}

/** The action of a key press, when it has one. */
export function actionOf(shortcuts: Shortcuts, event: KeyboardEvent): ShortcutAction | undefined {
  const key = keyOf(event);
  return key === undefined ? undefined : actionWithKey(shortcuts, key);
}

/**
 * The keys of the user (the value of the setting `editor.shortcuts`) over the default keys. A key
 * of an action the editor does not know, or a key that another action already has, is left out:
 * the action keeps its default key.
 */
export function shortcutsOf(chosen: JsonValue | undefined): Shortcuts {
  const table: Record<ShortcutAction, string> = { ...DEFAULT_SHORTCUTS };
  if (typeof chosen !== "object" || chosen === null || Array.isArray(chosen)) return table;
  for (const action of SHORTCUT_ACTIONS) {
    const key = (chosen as JsonObject)[action];
    if (typeof key === "string") table[action] = key;
  }
  // Two actions with one key: the key of the user goes back to the default until none is left.
  // Each round takes one key of the user away, so this ends.
  let clash = true;
  while (clash) {
    clash = false;
    for (const action of SHORTCUT_ACTIONS) {
      const key = table[action];
      if (key !== DEFAULT_SHORTCUTS[action] && actionWithKey(table, key, action) !== undefined) {
        table[action] = DEFAULT_SHORTCUTS[action];
        clash = true;
      }
    }
  }
  return table;
}

/** The value of the setting `editor.shortcuts` once an action has a new key. */
export function withShortcut(chosen: Shortcuts, action: ShortcutAction, key: string): JsonObject {
  const changed: JsonObject = {};
  for (const other of SHORTCUT_ACTIONS) {
    const value = other === action ? key : chosen[other];
    if (value !== DEFAULT_SHORTCUTS[other]) changed[other] = value;
  }
  return changed;
}
