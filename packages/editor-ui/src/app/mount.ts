// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { createApp } from "vue";
import type { HostBridge } from "../host/index.js";
import EditorApp from "./EditorApp.vue";
import { HOST } from "./host.js";

/** Shows the editor in the element that `selector` names. The host is all it knows of the outside. */
export function mountEditor(selector: string, host: HostBridge): void {
  createApp(EditorApp).provide(HOST, host).mount(selector);
}
