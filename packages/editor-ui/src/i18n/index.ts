// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import i18next, { type i18n } from "i18next";
import english from "./en.json" with { type: "json" };

/** English first: every sentence of the editor is a key of `en.json`. */
export const DEFAULT_LANGUAGE = "en";

/** A translator of its own for each editor, so that a host page keeps its own one. */
export function createTranslator(): i18n {
  const translator = i18next.createInstance();
  // The texts are already here, so the translator is ready when `init` returns.
  void translator.init({
    lng: DEFAULT_LANGUAGE,
    fallbackLng: DEFAULT_LANGUAGE,
    resources: { [DEFAULT_LANGUAGE]: { translation: english } },
    initAsync: false,
    // Vue escapes every text it puts in the page; escaping here too would show `&amp;`.
    interpolation: { escapeValue: false },
  });
  return translator;
}
