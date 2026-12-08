// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Keys of the keyboard nodes. A key is written as the browser library names it, with the
// modifiers held down before it: `Enter`, `Control+Shift+A`. The modifiers are those the runtime
// knows (alyvix/web/actions.py).

export const MODIFIERS = ["Alt", "Control", "ControlOrMeta", "Meta", "Shift"] as const;

export type Modifier = (typeof MODIFIERS)[number];

function isModifier(text: string): text is Modifier {
  return MODIFIERS.some((modifier) => modifier === text);
}

/** A key with its modifiers, from its text. A part that is not a modifier stays in the key. */
export function splitKey(text: string): { modifiers: Modifier[]; key: string } {
  const modifiers: Modifier[] = [];
  let rest = text;
  for (;;) {
    const plus = rest.indexOf("+");
    // A plus at the start is the key "+" itself.
    if (plus <= 0) break;
    const part = rest.slice(0, plus);
    if (!isModifier(part) || modifiers.includes(part)) break;
    modifiers.push(part);
    rest = rest.slice(plus + 1);
  }
  return { modifiers, key: rest };
}

/** The text of a key with its modifiers, the modifiers in a fixed order. */
export function joinKey(modifiers: readonly string[], key: string): string {
  return [...MODIFIERS.filter((modifier) => modifiers.includes(modifier)), key].join("+");
}
