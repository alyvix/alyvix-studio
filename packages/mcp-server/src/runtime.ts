// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { JsonObject } from "@alyvix/editor-ui/host";

/** What the tool server hears from its runtime process. */
export interface RuntimeListeners {
  /** An event of the session protocol: a run, a recording. */
  event(method: string, params: JsonObject): void;
  /** Called once, when the process has ended. */
  closed(): void;
}

/** A runtime process that speaks the session protocol. */
export interface RuntimeConnection {
  /**
   * Sends a command and waits for its answer, for a limited time. Rejects with a `HostError` of
   * `@alyvix/editor-ui/host`: the code of the protocol and a message that is safe to show.
   */
  request(method: string, params: JsonObject): Promise<JsonObject>;
  /** Ends the process, with every browser it started. */
  close(): Promise<void>;
}

/**
 * Starts a runtime process, as the program that hosts the tool server finds it. Rejects with a
 * `HostError` that says why the process could not start.
 */
export type StartRuntime = (listeners: RuntimeListeners) => Promise<RuntimeConnection>;
