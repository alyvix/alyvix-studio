// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

/** The theme the user chose: one of the two themes, or the one of the operating system. */
export type ThemeChoice = "light" | "dark" | "system";

/** The classes of `styles.scss` that switch the Carbon tokens. */
export type ThemeClass = "light" | "dark";

/**
 * Puts the class of the chosen theme on `element`. With `system` the class follows the operating
 * system also when it changes later. Returns the function that stops following it.
 */
export function applyTheme(element: HTMLElement, choice: ThemeChoice): () => void {
  const darkSystem = window.matchMedia("(prefers-color-scheme: dark)");
  const update = (): void => {
    const theme: ThemeClass =
      choice === "system" ? (darkSystem.matches ? "dark" : "light") : choice;
    element.classList.remove("light", "dark");
    element.classList.add(theme);
  };
  update();
  if (choice !== "system") return () => undefined;
  darkSystem.addEventListener("change", update);
  return () => darkSystem.removeEventListener("change", update);
}
