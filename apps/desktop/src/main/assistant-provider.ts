// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What a client of a wire protocol gets for one request, and what it gives back.

import type {
  AssistantEffort,
  AssistantEvent,
  AssistantMessage,
  AssistantTool,
  EffortStyle,
  JsonObject,
} from "@alyvix/editor-ui/host";

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/**
 * The headers a request to a provider may carry. Both packages add the headers of an environment
 * variable (`OPENAI_CUSTOM_HEADERS`, `ANTHROPIC_CUSTOM_HEADERS`) to every request: those are for
 * other programs of the computer, not for the provider of the user.
 */
const SENT_HEADER =
  /^(accept|anthropic-[a-z-]+|authorization|content-type|user-agent|x-stainless-[a-z-]+)$/u;

/** `fetch`, sending only the headers of the protocols. */
export function protocolFetch(fetch: Fetch): Fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    for (const name of [...headers.keys()]) {
      if (!SENT_HEADER.test(name)) headers.delete(name);
    }
    return fetch(input, { ...init, headers });
  };
}

/** One call to a provider: where, with which key and model, and how it is cancelled. */
export interface ProviderCall {
  /** The base address of the API; the key goes to its origin only. */
  readonly baseUrl: string;
  /** Undefined for a program on this computer that takes none. */
  readonly key: string | undefined;
  readonly model: string;
  readonly effort: AssistantEffort;
  readonly effortStyle: EffortStyle | undefined;
  /** Every request of the packages goes through it. */
  readonly fetch: Fetch;
  /** Cancels the call: the user stopped, or the provider was silent too long. */
  readonly signal: AbortSignal;
  /** The longest wait for the first byte of an answer. */
  readonly firstByteMs: number;
  /** Called at each piece of the stream: the provider still talks. */
  heard(): void;
}

export interface ProviderRequest {
  readonly instructions: string;
  readonly messages: readonly AssistantMessage[];
  readonly tools: readonly AssistantTool[];
  /** The most tokens of the answer, for a provider that needs a number. */
  readonly maxTokens: number;
}

/** How an answer ended; `refused` when the safety system of the provider stopped it. */
export type StreamEnd =
  | { readonly reason: "complete" | "max_length"; readonly state?: JsonObject }
  | { readonly reason: "refused" }
  | { readonly reason: "too_long" };

export interface ProviderClient {
  /**
   * Streams the answer to a request: `emit` gets the text as it comes and the tool calls once
   * they are whole. Throws the errors of the package, which the caller turns into failures.
   */
  stream(
    call: ProviderCall,
    request: ProviderRequest,
    emit: (event: Extract<AssistantEvent, { kind: "text" | "tool_call" }>) => void,
  ): Promise<StreamEnd>;
  /** The ids of the models the provider lists; null when it has no list. */
  models(call: ProviderCall): Promise<string[] | null>;
}
