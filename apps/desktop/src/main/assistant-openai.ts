// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The providers that speak Chat Completions, through the official package with the base address
// of the provider. A conversation of the panel becomes the messages of the protocol, and the
// stream of the answer becomes the events of the panel. What a model gives back that it needs
// again in the next request of a turn (`reasoning_content`, `reasoning_details`, the parts of a
// content list, the `extra_content` of a tool call) goes into the state of the message.

import OpenAI from "openai";
import type {
  AssistantMessage,
  AssistantTool,
  JsonObject,
  JsonValue,
} from "@alyvix/editor-ui/host";
import { UnusableAnswer } from "./assistant-failures.js";
import {
  protocolFetch,
  type ProviderCall,
  type ProviderClient,
  type StreamEnd,
} from "./assistant-provider.js";

/** The members of the body that some providers take, beyond the ones the package knows. */
type StreamParams = OpenAI.Chat.ChatCompletionCreateParamsStreaming & {
  thinking?: { type: "enabled" | "disabled" };
  reasoning?: { effort: string };
};

/** An assistant message with the members of the providers that think. */
type AssistantParam = Omit<OpenAI.Chat.ChatCompletionAssistantMessageParam, "content"> & {
  reasoning_content?: string;
  reasoning_details?: JsonValue[];
  content: string | JsonValue[] | null;
};

/** The state of an assistant message of this protocol: each member is sent back as it came. */
interface OpenAiState {
  reasoning_content?: string;
  reasoning_details?: JsonValue[];
  /** The content as a list of parts, when the provider gave one (thinking parts among them). */
  content_parts?: JsonValue[];
  /** The `extra_content` of each tool call, by id: a thought signature, for one. */
  tool_extra?: Record<string, JsonObject>;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A member of an object that the package does not type. */
function member(value: object, name: string): unknown {
  return Reflect.get(value, name);
}

function stateOf(state: JsonObject | undefined): OpenAiState {
  if (state === undefined) return {};
  const { reasoning_content, reasoning_details, content_parts, tool_extra } = state;
  return {
    ...(typeof reasoning_content === "string" ? { reasoning_content } : {}),
    ...(Array.isArray(reasoning_details) ? { reasoning_details } : {}),
    ...(Array.isArray(content_parts) ? { content_parts } : {}),
    ...(isObject(tool_extra)
      ? {
          tool_extra: Object.fromEntries(
            Object.entries(tool_extra).filter((entry): entry is [string, JsonObject] =>
              isObject(entry[1]),
            ),
          ),
        }
      : {}),
  };
}

/** The messages of the protocol for a conversation of the panel. */
export function chatMessages(
  instructions: string,
  messages: readonly AssistantMessage[],
): OpenAI.Chat.ChatCompletionMessageParam[] {
  const result: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: instructions },
  ];
  for (const message of messages) {
    switch (message.role) {
      case "user":
        result.push({ role: "user", content: message.text });
        break;
      case "tool":
        result.push({ role: "tool", tool_call_id: message.callId, content: message.content });
        break;
      case "assistant": {
        const state = stateOf(message.state);
        const param: AssistantParam = {
          role: "assistant",
          content:
            state.content_parts !== undefined
              ? state.content_parts
              : message.text === ""
                ? null
                : message.text,
          ...(message.toolCalls.length > 0
            ? {
                tool_calls: message.toolCalls.map((call) => ({
                  id: call.id,
                  type: "function" as const,
                  function: { name: call.name, arguments: JSON.stringify(call.input) },
                  ...(state.tool_extra?.[call.id] === undefined
                    ? {}
                    : { extra_content: state.tool_extra[call.id] }),
                })),
              }
            : {}),
          ...(state.reasoning_content === undefined
            ? {}
            : { reasoning_content: state.reasoning_content }),
          ...(state.reasoning_details === undefined
            ? {}
            : { reasoning_details: state.reasoning_details }),
        };
        // The members the package does not know go as they are, as the providers ask.
        result.push(param as OpenAI.Chat.ChatCompletionAssistantMessageParam);
        break;
      }
    }
  }
  return result;
}

/** The body of a streamed request. */
export function streamParams(
  call: ProviderCall,
  instructions: string,
  messages: readonly AssistantMessage[],
  tools: readonly AssistantTool[],
): StreamParams {
  const params: StreamParams = {
    model: call.model,
    stream: true,
    messages: chatMessages(instructions, messages),
    ...(tools.length > 0
      ? {
          tools: tools.map((tool) => ({
            type: "function" as const,
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.inputSchema,
            },
          })),
        }
      : {}),
  };
  if (call.effort === "default") return params;
  switch (call.effortStyle) {
    case "reasoning_effort":
      return { ...params, reasoning_effort: call.effort };
    case "reasoning":
      return { ...params, reasoning: { effort: call.effort } };
    case "thinking":
      return { ...params, thinking: { type: call.effort === "low" ? "disabled" : "enabled" } };
    default:
      return params;
  }
}

interface PendingCall {
  id: string;
  name: string;
  arguments: string;
  extra?: JsonObject;
}

function client(call: ProviderCall): OpenAI {
  return new OpenAI({
    baseURL: call.baseUrl,
    // A program on this computer takes any key; the package always sends one.
    apiKey: call.key ?? "none",
    adminAPIKey: null,
    organization: null,
    project: null,
    fetch: protocolFetch(call.fetch),
    fetchOptions: { redirect: "error" },
    timeout: call.firstByteMs,
    maxRetries: 1,
    logLevel: "off",
  });
}

export const openAiClient: ProviderClient = {
  async stream(call, request, emit): Promise<StreamEnd> {
    const { instructions, messages, tools } = request;
    const stream = await client(call).chat.completions.create(
      streamParams(call, instructions, messages, tools),
      { signal: call.signal },
    );
    const state: OpenAiState = {};
    const pending: PendingCall[] = [];
    let finish: string | null = null;
    for await (const chunk of stream) {
      call.heard();
      const choice = chunk.choices[0];
      if (choice === undefined) continue;
      finish = choice.finish_reason ?? finish;
      const delta = choice.delta;
      const content: unknown = member(delta, "content");
      if (typeof content === "string" && content !== "") emit({ kind: "text", text: content });
      if (Array.isArray(content)) {
        // A list of parts: thinking parts go back as they came, text parts are the answer.
        for (const part of content as JsonValue[]) {
          state.content_parts = [...(state.content_parts ?? []), part];
          if (isObject(part) && part["type"] === "text" && typeof part["text"] === "string") {
            emit({ kind: "text", text: part["text"] });
          }
        }
      }
      const reasoning: unknown = member(delta, "reasoning_content");
      if (typeof reasoning === "string") {
        state.reasoning_content = (state.reasoning_content ?? "") + reasoning;
      }
      const details: unknown = member(delta, "reasoning_details");
      if (Array.isArray(details)) {
        state.reasoning_details = [...(state.reasoning_details ?? []), ...(details as JsonValue[])];
      }
      for (const piece of delta.tool_calls ?? []) {
        const index: unknown = member(piece, "index");
        // Without an index, a piece with an id starts a call, and one without goes on the last.
        const slot =
          typeof index === "number"
            ? index
            : Math.max(
                0,
                pending.length - (typeof piece.id === "string" && piece.id !== "" ? 0 : 1),
              );
        const target = (pending[slot] ??= { id: "", name: "", arguments: "" });
        if (typeof piece.id === "string" && piece.id !== "") target.id = piece.id;
        target.name += piece.function?.name ?? "";
        target.arguments += piece.function?.arguments ?? "";
        const extra: unknown = member(piece, "extra_content");
        if (isObject(extra)) target.extra = extra;
      }
    }
    // The stream of the package ends quietly when it is cancelled: a cut answer is no answer.
    call.signal.throwIfAborted();
    if (finish === "content_filter") return { reason: "refused" };
    if (finish === "length") return { reason: "max_length", state: { ...state } };
    for (const [position, each] of pending.entries()) {
      if (each === undefined) continue;
      let input: unknown;
      try {
        input = each.arguments.trim() === "" ? {} : JSON.parse(each.arguments);
      } catch {
        throw new UnusableAnswer("the model wrote a tool call that is not JSON.");
      }
      if (!isObject(input) || each.name === "") {
        throw new UnusableAnswer("the model wrote a tool call without a tool or an input.");
      }
      // A provider that names no call gets a name of Studio, which the next request repeats.
      const id = each.id === "" ? `call_${position}` : each.id;
      if (each.extra !== undefined) state.tool_extra = { ...state.tool_extra, [id]: each.extra };
      emit({ kind: "tool_call", call: { id, name: each.name, input } });
    }
    return { reason: "complete", state: { ...state } };
  },

  async models(call): Promise<string[] | null> {
    try {
      const ids: string[] = [];
      for await (const model of client(call).models.list({ signal: call.signal })) {
        ids.push(model.id);
        if (ids.length >= MAX_MODELS) break;
      }
      return ids;
    } catch (error) {
      // A provider without the route has no list: the user types the model.
      if (
        error instanceof OpenAI.NotFoundError ||
        (error instanceof OpenAI.APIError && error.status === 405)
      ) {
        return null;
      }
      throw error;
    }
  },
};

/** The most models of a list that the settings show. */
export const MAX_MODELS = 1000;
