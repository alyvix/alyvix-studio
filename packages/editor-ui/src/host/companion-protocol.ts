// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { JsonObject } from "./json.js";

/**
 * Messages of the pairing between an editor in a web page and the local companion.
 * See docs/companion-pairing.md.
 */

export const COMPANION_PROTOCOL_VERSION = 1;

/** Loopback ports the companion may listen on; the page tries them in this order. */
export const COMPANION_PORTS = [47231, 47232, 47233, 47234, 47235] as const;

/** Length of the code the user compares in the two windows. */
export const PAIRING_CODE_DIGITS = 6;

// ------------------------------------------------------------------------- page to companion

/** First message of a connection that is not paired yet. */
export interface PairHello {
  readonly type: "hello";
  readonly protocol: number;
  /** The random value the page put in the `alyvix://` link that started the companion. */
  readonly request: string;
  readonly client: { readonly name: string; readonly version: string };
}

/** First message of a connection that was paired before, in the same companion session. */
export interface PairResume {
  readonly type: "resume";
  readonly protocol: number;
  readonly token: string;
}

/** A command of the session protocol, sent to the runtime the companion drives. */
export interface CompanionCommand {
  readonly type: "command";
  readonly id: number;
  readonly method: string;
  readonly params: JsonObject;
}

export type PageMessage = PairHello | PairResume | CompanionCommand;

// ------------------------------------------------------------------------- companion to page

/** The code both windows show. The user confirms in the companion that they are equal. */
export interface PairChallenge {
  readonly type: "challenge";
  readonly code: string;
}

export interface PairAccepted {
  readonly type: "paired";
  /** Secret of this pairing, for `resume`. It is valid until the companion closes. */
  readonly token: string;
  readonly runtimeVersion: string;
}

export interface PairRejected {
  readonly type: "rejected";
  readonly reason: PairRejectionReason;
}

export type PairRejectionReason =
  | "protocol_not_supported"
  | "origin_not_approved"
  | "request_unknown"
  | "refused_by_user"
  | "timed_out"
  | "token_invalid";

export interface CompanionResult {
  readonly type: "result";
  readonly id: number;
  readonly result: JsonObject;
}

export interface CompanionFailure {
  readonly type: "error";
  readonly id: number;
  readonly code: string;
  readonly message: string;
}

/** An event of the session protocol, from the runtime the companion drives. */
export interface CompanionEvent {
  readonly type: "event";
  readonly method: string;
  readonly params: JsonObject;
}

export type CompanionMessage =
  PairChallenge | PairAccepted | PairRejected | CompanionResult | CompanionFailure | CompanionEvent;

/**
 * Commands a paired page may send. Everything else is refused: a page never makes the companion
 * read or write a file of the machine. The vision commands read pictures, but the runtime reads
 * only pictures of the folder of its session.
 */
export const COMPANION_ALLOWED_METHODS = [
  "validate",
  "run",
  "debug",
  "pause",
  "resume",
  "step_over",
  "step_into",
  "step_out",
  "stop",
  "break",
  "set_breakpoints",
  "get_variables",
  "set_variable",
  "evaluate_pin",
  "record.start",
  "record.stop",
  "inspect.start",
  "inspect.stop",
  "inspect.pick",
  "inspect.test_locator",
  "inspect.outline",
  "capture.screenshot",
  "vision.suggest",
  "vision.test",
] as const;
