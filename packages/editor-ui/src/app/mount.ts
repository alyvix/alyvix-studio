// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import "@alyvix/theme/styles.scss";
import CarbonVue from "@carbon/vue";
import I18NextVue from "i18next-vue";
import { createApp } from "vue";
import type { HostBridge } from "../host/index.js";
import { createTranslator } from "../i18n/index.js";
import EditorApp from "./EditorApp.vue";
import { HOST } from "./host.js";

// Only the Carbon components the editor uses are registered.
export const CARBON_COMPONENTS = [
  "CvAccordion",
  "CvAccordionItem",
  "CvButton",
  "CvCheckbox",
  "CvNumberInput",
  "CvRadioButton",
  "CvRadioGroup",
  "CvSearch",
  "CvSelect",
  "CvSelectOption",
  "CvTextArea",
  "CvTextInput",
];

/** Shows the editor in the element that `selector` names. The host is all it knows of the outside. */
export function mountEditor(selector: string, host: HostBridge): void {
  createApp(EditorApp)
    .provide(HOST, host)
    .use(I18NextVue, { i18next: createTranslator() })
    // A CommonJS package: as in Node.js, its default export is the whole module.
    .use(CarbonVue.default, CARBON_COMPONENTS)
    .mount(selector);
}
