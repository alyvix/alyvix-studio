// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { HostError, type HostBridge, type RuntimeSession } from "../host/index.js";
import editorPackage from "../../package.json" with { type: "json" };

/** The version of the session protocol that this editor speaks. */
export const PROTOCOL_VERSION = 1;

export interface OpenRuntime {
  readonly session: RuntimeSession;
  readonly runtimeVersion: string;
}

/** Starts a runtime and agrees with it on the protocol. A runtime that does not agree is closed. */
export async function openRuntime(host: HostBridge): Promise<OpenRuntime> {
  const session = await host.runtime.startSession();
  try {
    const answer = await session.request("initialize", {
      protocol_version: PROTOCOL_VERSION,
      host: { name: "Alyvix Studio", version: editorPackage.version },
    });
    const runtimeVersion = answer["runtime_version"];
    if (answer["protocol_version"] !== PROTOCOL_VERSION || typeof runtimeVersion !== "string") {
      throw new HostError(
        "protocol_version_not_supported",
        "This Alyvix runtime and this version of Studio do not work together.",
      );
    }
    return { session, runtimeVersion };
  } catch (error) {
    await session.close().catch(() => undefined);
    throw error;
  }
}
