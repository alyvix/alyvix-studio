// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What a provider answered, as a failure the user can act on. The two packages of the providers
// throw errors of the same shape; neither their message nor the body of the provider reaches the
// user: they may quote a part of the key or of the request. The log gets the status and the codes
// of the provider, never a message, a header or a body.

import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { AssistantFailure } from "@alyvix/editor-ui/host";

export interface Failure {
  readonly code: AssistantFailure;
  /** What happened and what to do, in words for the user. */
  readonly message: string;
}

/** The request went on too long without a word of the provider. */
export class SilentProvider extends Error {
  constructor(readonly seconds: number) {
    super(`The provider said nothing for ${seconds} seconds.`);
  }
}

/** The answer of the provider could not be used, such as a tool call that is not JSON. */
export class UnusableAnswer extends Error {}

/** What a request needs to say about a failure: where the provider is and what it was sent. */
export interface FailureContext {
  /** The host of the provider, as the user may recognise it. */
  readonly host: string;
  /** An effort other than the default of the provider was sent. */
  readonly effortSent: boolean;
  /** The provider runs on this computer. */
  readonly local: boolean;
  /** The user is in the settings of the assistant (Test, the list of models), not in the panel. */
  readonly inSettings: boolean;
}

/** Where the user changes the assistant, from where the failure is read. */
function changeIt(context: FailureContext): string {
  return context.inSettings ? "Choose Change" : "Open Settings, Assistant,";
}

/** An answer of a provider with an error status, from either package. */
type ProviderError = InstanceType<typeof OpenAI.APIError> | InstanceType<typeof Anthropic.APIError>;

/** The codes of the body of an error, from either package, for the log and the mapping. */
function codesOf(error: ProviderError): string[] {
  const codes =
    error instanceof OpenAI.APIError
      ? [error.code, error.type, error.param]
      : [error.type, error.errorCode];
  return codes
    .filter((code): code is string => typeof code === "string")
    .map((code) => code.slice(0, 64));
}

/** The text of the provider about the error: read here to choose a sentence, never shown. */
function providerText(error: ProviderError): string {
  return (
    error instanceof Anthropic.APIError ? (error.apiMessage ?? "") : error.message
  ).toLowerCase();
}

/**
 * The failure of a request to a provider. A cancel is not a failure: the caller checks its own
 * signal first. Writes what support needs to the log.
 */
export function failureOf(error: unknown, context: FailureContext): Failure {
  const { host } = context;
  if (error instanceof SilentProvider) {
    return {
      code: "offline",
      message: `${host} stopped answering for ${error.seconds} seconds, so Studio ended the request. Try again; if it happens again, the provider may be busy.`,
    };
  }
  if (error instanceof UnusableAnswer) {
    return {
      code: "failed",
      message: `The answer of ${host} could not be used: ${error.message} Try again.`,
    };
  }
  if (
    error instanceof OpenAI.APIConnectionTimeoutError ||
    error instanceof Anthropic.APIConnectionTimeoutError
  ) {
    console.error(`A request to ${host} timed out.`);
    return {
      code: "offline",
      message: `${host} did not answer in time. Try again; if it happens again, the provider may be busy.`,
    };
  }
  if (error instanceof OpenAI.APIConnectionError || error instanceof Anthropic.APIConnectionError) {
    console.error(`A request to ${host} did not reach it.`);
    return {
      code: "offline",
      message: context.local
        ? `Studio could not reach ${host}. Start the program of the models on this computer, then try again.`
        : `Studio could not reach ${host}. Check the network of this computer, then try again.`,
    };
  }
  if (!(error instanceof OpenAI.APIError) && !(error instanceof Anthropic.APIError)) throw error;
  const status = error.status ?? 0;
  const codes = codesOf(error);
  console.error(
    `${host} answered ${status}${codes.length > 0 ? ` (${codes.join(", ")})` : ""}${error.requestID ? `, request ${error.requestID}` : ""}.`,
  );
  const text = providerText(error);
  const has = (...wanted: string[]): boolean => codes.some((code) => wanted.includes(code));
  if (status === 401 || (status === 403 && has("authentication_error", "invalid_api_key"))) {
    return {
      code: "key_refused",
      message: `${host} refused the key. ${changeIt(context)} and enter the key again.`,
    };
  }
  if (
    status === 402 ||
    has("insufficient_quota", "credit_balance_exhausted", "billing_error") ||
    /credit balance|insufficient balance|quota/u.test(text)
  ) {
    return {
      code: "no_credit",
      message: `${host} says that the account has no credit or quota left. Add credit at the provider, then try again.`,
    };
  }
  if (status === 403) {
    return {
      code: "key_refused",
      message: `${host} does not let this key use the model. ${changeIt(context)} and check the key and the model.`,
    };
  }
  if (status === 404) {
    return {
      code: "model_unavailable",
      message: `${host} does not offer this model. ${changeIt(context)} and choose another model.`,
    };
  }
  if (status === 429) {
    return {
      code: "rate_limited",
      message: `${host} takes no more requests for now. Wait a minute, then try again.`,
    };
  }
  if (
    status === 413 ||
    has("context_length_exceeded", "request_too_large") ||
    /context length|context window|prompt is too long|too many tokens|maximum context/u.test(text)
  ) {
    return {
      code: "too_long",
      message: `The conversation is too long for the model of ${host}. Start a new conversation.`,
    };
  }
  if (
    (status === 400 || status === 422) &&
    context.effortSent &&
    /effort|thinking|reasoning/u.test(text)
  ) {
    return {
      code: "failed",
      message: `${host} says that this model does not take the effort that is set. ${changeIt(context)} and choose "Provider default" as the effort, or another model.`,
    };
  }
  if (status >= 500) {
    return {
      code: "failed",
      message: `${host} had an error of its own (${status}). Try again in a minute.`,
    };
  }
  return {
    code: "failed",
    message: `${host} refused the request (${status}). Try again; if it fails again, ${context.inSettings ? "choose Change" : "open Settings, Assistant,"} and check the model.`,
  };
}

/** The failure of a model that the safety system of the provider stopped. */
export function refusal(host: string): Failure {
  return {
    code: "refused",
    message: `The safety system of ${host} declined to answer. Write the request in other words, or start a new conversation.`,
  };
}
