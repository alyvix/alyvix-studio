// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { HostError, type HostBridge, type RuntimeSession } from "../host/index.js";
import { operatingSystemOf, type OperatingSystem } from "../vision/capture-context.js";
import editorPackage from "../../package.json" with { type: "json" };

/** The version of the session protocol that this editor speaks. */
export const PROTOCOL_VERSION = 1;

/** What a runtime says of itself when it agrees on the protocol. */
export interface RuntimeAgreement {
  readonly runtimeVersion: string;
  /** The operating system the runtime runs on; undefined when it named one Studio does not know. */
  readonly platform: OperatingSystem | undefined;
}

export interface OpenRuntime extends RuntimeAgreement {
  readonly session: RuntimeSession;
}

/**
 * Agrees on the protocol with a runtime that has just started: `initialize` is its first command.
 * Throws a HostError when the runtime does not agree.
 */
export async function agreeOnProtocol(
  session: Pick<RuntimeSession, "request">,
): Promise<RuntimeAgreement> {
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
  return { runtimeVersion, platform: operatingSystemOf(answer["platform"]) };
}

/** Starts a runtime and agrees with it on the protocol. A runtime that does not agree is closed. */
export async function openRuntime(host: HostBridge): Promise<OpenRuntime> {
  const session = await host.runtime.startSession();
  try {
    return { session, ...(await agreeOnProtocol(session)) };
  } catch (error) {
    await session.close().catch(() => undefined);
    throw error;
  }
}
