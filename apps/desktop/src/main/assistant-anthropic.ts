// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The providers that speak the Messages API, through the official package. The panel owns the
// loop of tool calls, so this is one streamed request: its text as it comes, its tool calls once
// the message is whole. The whole content of the answer, thinking blocks with their signatures
// included, is the state of the message and goes back unchanged in the next request of the turn.

import Anthropic from "@anthropic-ai/sdk";
import type { AssistantMessage, JsonObject, JsonValue } from "@alyvix/editor-ui/host";
import { UnusableAnswer } from "./assistant-failures.js";
import { MAX_MODELS } from "./assistant-openai.js";
import {
  protocolFetch,
  type ProviderCall,
  type ProviderClient,
  type StreamEnd,
} from "./assistant-provider.js";

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The content blocks that a state holds, when it holds a list of blocks with a type. */
function blocksOf(state: JsonObject | undefined): Anthropic.ContentBlockParam[] | undefined {
  const content: JsonValue | undefined = state?.["content"];
  if (!Array.isArray(content) || content.length === 0) return undefined;
  if (!content.every((block) => isObject(block) && typeof block["type"] === "string")) {
    return undefined;
  }
  // The blocks are the ones the provider gave: they go back exactly as they came.
  return content as unknown as Anthropic.ContentBlockParam[];
}

/**
 * The messages of the protocol for a conversation of the panel. The results of the tool calls of
 * one answer go in one user message, with the text of the user that follows them.
 */
export function messagesOf(messages: readonly AssistantMessage[]): Anthropic.MessageParam[] {
  const result: Anthropic.MessageParam[] = [];
  let open: Anthropic.ContentBlockParam[] | undefined;
  for (const message of messages) {
    if (message.role === "assistant") {
      open = undefined;
      const content: Anthropic.ContentBlockParam[] = blocksOf(message.state) ?? [
        ...(message.text === "" ? [] : [{ type: "text" as const, text: message.text }]),
        ...message.toolCalls.map((call) => ({
          type: "tool_use" as const,
          id: call.id,
          name: call.name,
          input: call.input,
        })),
      ];
      if (content.length > 0) result.push({ role: "assistant", content });
      continue;
    }
    const block: Anthropic.ContentBlockParam =
      message.role === "tool"
        ? {
            type: "tool_result",
            tool_use_id: message.callId,
            content: message.content,
            ...(message.error ? { is_error: true } : {}),
          }
        : { type: "text", text: message.text };
    if (open === undefined) {
      open = [];
      result.push({ role: "user", content: open });
    }
    open.push(block);
  }
  return result;
}

/** The body of a streamed request. */
export function messageParams(
  call: ProviderCall,
  request: Parameters<ProviderClient["stream"]>[1],
): Anthropic.MessageStreamParams {
  return {
    model: call.model,
    max_tokens: request.maxTokens,
    system: request.instructions,
    messages: messagesOf(request.messages),
    ...(request.tools.length > 0
      ? {
          tools: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: { ...tool.inputSchema, type: "object" as const },
          })),
        }
      : {}),
    // The default of the provider sends nothing; a level asks for adaptive thinking at it.
    ...(call.effort === "default"
      ? {}
      : { thinking: { type: "adaptive" as const }, output_config: { effort: call.effort } }),
  };
}

function client(call: ProviderCall): Anthropic {
  return new Anthropic({
    baseURL: call.baseUrl,
    apiKey: call.key ?? "none",
    fetch: protocolFetch(call.fetch),
    fetchOptions: { redirect: "error" },
    timeout: call.firstByteMs,
    maxRetries: 1,
    logLevel: "off",
  });
}

export const anthropicClient: ProviderClient = {
  async stream(call, request, emit): Promise<StreamEnd> {
    const stream = client(call).messages.stream(messageParams(call, request), {
      signal: call.signal,
    });
    stream.on("streamEvent", () => call.heard());
    stream.on("text", (text) => emit({ kind: "text", text }));
    const message = await stream.finalMessage();
    switch (message.stop_reason) {
      case "refusal":
        return { reason: "refused" };
      case "model_context_window_exceeded":
        return { reason: "too_long" };
      // A tool call cut at the longest length is not whole: none is done, and the text alone
      // goes back, since a call without its result would be refused.
      case "max_tokens":
        return { reason: "max_length" };
      default:
        break;
    }
    for (const block of message.content) {
      if (block.type !== "tool_use") continue;
      if (!isObject(block.input)) {
        throw new UnusableAnswer("the model wrote a tool call without an input.");
      }
      emit({ kind: "tool_call", call: { id: block.id, name: block.name, input: block.input } });
    }
    return { reason: "complete", state: { content: message.content as unknown as JsonValue } };
  },

  async models(call): Promise<string[]> {
    const ids: string[] = [];
    for await (const model of client(call).models.list({}, { signal: call.signal })) {
      ids.push(model.id);
      if (ids.length >= MAX_MODELS) break;
    }
    return ids;
  },
};
