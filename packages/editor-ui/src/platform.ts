// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What differs between the operating systems for the user of the editor: macOS has the Command
// key (`Meta` in a key event) where the other systems have Control.

/** True when the editor is shown on macOS. */
export const MAC = typeof navigator !== "undefined" && navigator.userAgent.includes("Macintosh");

/** The modifier of the usual shortcuts on this system, as the shortcuts write it. */
export const MAIN_MODIFIER = MAC ? "Meta" : "Control";

/** True when the modifier of the usual shortcuts is held down. */
export function mainModifierHeld(event: KeyboardEvent | MouseEvent): boolean {
  return MAC ? event.metaKey : event.ctrlKey;
}

/**
 * A key as the user reads it: on macOS the keys are named Command and Option. The Delete key is
 * written short, as on the key itself and next to a menu entry that is called Delete.
 */
export function shownKey(key: string, mac = MAC): string {
  const short = key.replace("Delete", "Del");
  return mac ? short.replace("Meta", "Command").replace("Alt", "Option") : short;
}
