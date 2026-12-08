// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { inject, type InjectionKey } from "vue";
import type { HostBridge } from "../host/index.js";

export const HOST: InjectionKey<HostBridge> = Symbol("host");

/** The host of the editor, for a component. */
export function useHost(): HostBridge {
  const host = inject(HOST);
  if (host === undefined) throw new Error("The editor was mounted without its host.");
  return host;
}
