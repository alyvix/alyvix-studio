// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The two clients against a provider on this computer that answers with the shapes of the
// documentation of the providers: Chat Completions (OpenAI, and the members that DeepSeek, Z.ai,
// OpenRouter and Gemini add) and the Messages API.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AssistantEvent, AssistantMessage, AssistantTool } from "@alyvix/editor-ui/host";
import { anthropicClient, messagesOf } from "./assistant-anthropic.js";
import { UnusableAnswer } from "./assistant-failures.js";
import { chatMessages, openAiClient, streamParams } from "./assistant-openai.js";
import type { ProviderCall, ProviderRequest } from "./assistant-provider.js";
import { chatStream, FakeProvider, messageStream } from "./fake-provider.js";

let provider: FakeProvider;
beforeEach(async () => {
  provider = await FakeProvider.start();
});
afterEach(() => provider.close());

const KEY = "test-key-123";

function callOf(baseUrl: string, more: Partial<ProviderCall> = {}): ProviderCall {
  return {
    baseUrl,
    key: KEY,
    model: "model-1",
    effort: "default",
    effortStyle: "reasoning_effort",
    fetch: (input, init) => fetch(input, init),
    signal: new AbortController().signal,
    firstByteMs: 5000,
    heard: () => undefined,
    ...more,
  };
}

const tool: AssistantTool = {
  name: "add_node",
  description: "Adds a node.",
  inputSchema: { type: "object", properties: { id: { type: "string" } } },
};

function request(messages: readonly AssistantMessage[]): ProviderRequest {
  return { instructions: "Be short.", messages, tools: [tool], maxTokens: 1000 };
}

type Emitted = Extract<AssistantEvent, { kind: "text" | "tool_call" }>;

function chunk(delta: object, finish: string | null = null): object {
  return {
    id: "chatcmpl-1",
    object: "chat.completion.chunk",
    created: 1,
    model: "model-1",
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
}

const CHAT = "POST /v1/chat/completions";

test("Chat Completions: text comes as it is written, with the key and the instructions", async () => {
  provider.answer(CHAT, {
    stream: chatStream([
      chunk({ role: "assistant", content: "Hello" }),
      chunk({ content: ", world." }),
      chunk({}, "stop"),
    ]),
  });
  const events: Emitted[] = [];
  const heard: number[] = [];
  const end = await openAiClient.stream(
    callOf(`${provider.url}/v1`, { heard: () => heard.push(1) }),
    request([{ role: "user", text: "Hi" }]),
    (event) => events.push(event),
  );
  expect(events).toEqual([
    { kind: "text", text: "Hello" },
    { kind: "text", text: ", world." },
  ]);
  expect(end).toEqual({ reason: "complete", state: {} });
  expect(heard.length).toBe(3);
  const [sent] = provider.requests;
  expect(sent?.headers["authorization"]).toBe(`Bearer ${KEY}`);
  expect(sent?.body).toMatchObject({
    model: "model-1",
    stream: true,
    messages: [
      { role: "system", content: "Be short." },
      { role: "user", content: "Hi" },
    ],
    tools: [{ type: "function", function: { name: "add_node", description: "Adds a node." } }],
  });
  expect(sent?.body).not.toHaveProperty("reasoning_effort");
});

test("Chat Completions: several tool calls, each split over pieces, come whole and in order", async () => {
  provider.answer(CHAT, {
    stream: chatStream([
      chunk({
        tool_calls: [
          { index: 0, id: "call_a", type: "function", function: { name: "add_", arguments: "" } },
        ],
      }),
      chunk({ tool_calls: [{ index: 0, function: { name: "node", arguments: '{"id":' } }] }),
      chunk({
        tool_calls: [
          {
            index: 1,
            id: "call_b",
            type: "function",
            function: { name: "validate", arguments: "" },
          },
        ],
      }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: '"open"}' } }] }),
      chunk({}, "tool_calls"),
    ]),
  });
  const events: Emitted[] = [];
  const end = await openAiClient.stream(
    callOf(`${provider.url}/v1`),
    request([{ role: "user", text: "Add it" }]),
    (event) => events.push(event),
  );
  expect(events).toEqual([
    { kind: "tool_call", call: { id: "call_a", name: "add_node", input: { id: "open" } } },
    { kind: "tool_call", call: { id: "call_b", name: "validate", input: {} } },
  ]);
  expect(end.reason).toBe("complete");
});

test("Chat Completions: a tool call that is not JSON is not done", async () => {
  provider.answer(CHAT, {
    stream: chatStream([
      chunk({
        tool_calls: [
          { index: 0, id: "c", type: "function", function: { name: "add_node", arguments: "{" } },
        ],
      }),
      chunk({}, "tool_calls"),
    ]),
  });
  await expect(
    openAiClient.stream(callOf(`${provider.url}/v1`), request([]), () => undefined),
  ).rejects.toBeInstanceOf(UnusableAnswer);
});

test("Chat Completions: what a thinking model gives back goes into the state and back as it came", async () => {
  provider.answer(CHAT, {
    stream: chatStream([
      chunk({ reasoning_content: "The user wants " }),
      chunk({ reasoning_content: "a node." }),
      chunk({ reasoning_details: [{ type: "reasoning.encrypted", data: "abc" }] }),
      chunk({
        tool_calls: [
          {
            index: 0,
            id: "call_1",
            type: "function",
            function: { name: "add_node", arguments: "{}" },
            extra_content: { google: { thought_signature: "sig" } },
          },
        ],
      }),
      chunk({}, "tool_calls"),
    ]),
  });
  const events: Emitted[] = [];
  const end = await openAiClient.stream(callOf(`${provider.url}/v1`), request([]), (event) =>
    events.push(event),
  );
  const state = {
    reasoning_content: "The user wants a node.",
    reasoning_details: [{ type: "reasoning.encrypted", data: "abc" }],
    tool_extra: { call_1: { google: { thought_signature: "sig" } } },
  };
  expect(end).toEqual({ reason: "complete", state });

  const messages = chatMessages("Be short.", [
    { role: "user", text: "Add a node" },
    {
      role: "assistant",
      text: "",
      toolCalls: [{ id: "call_1", name: "add_node", input: {} }],
      state,
    },
    { role: "tool", callId: "call_1", content: "{}", error: false },
  ]);
  expect(messages[2]).toEqual({
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id: "call_1",
        type: "function",
        function: { name: "add_node", arguments: "{}" },
        extra_content: { google: { thought_signature: "sig" } },
      },
    ],
    reasoning_content: "The user wants a node.",
    reasoning_details: [{ type: "reasoning.encrypted", data: "abc" }],
  });
  // A tool result has no name: some providers refuse one.
  expect(messages[3]).toEqual({ role: "tool", tool_call_id: "call_1", content: "{}" });
});

test("Chat Completions: a content given as parts goes back as parts, and its text is the answer", async () => {
  const thinking = { type: "thinking", thinking: [{ type: "text", text: "hmm" }] };
  provider.answer(CHAT, {
    stream: chatStream([
      chunk({ content: [thinking] }),
      chunk({ content: [{ type: "text", text: "Done." }] }),
      chunk({}, "stop"),
    ]),
  });
  const events: Emitted[] = [];
  const end = await openAiClient.stream(callOf(`${provider.url}/v1`), request([]), (event) =>
    events.push(event),
  );
  expect(events).toEqual([{ kind: "text", text: "Done." }]);
  const parts = [thinking, { type: "text", text: "Done." }];
  expect(end).toEqual({ reason: "complete", state: { content_parts: parts } });
  expect(
    chatMessages("", [
      { role: "assistant", text: "Done.", toolCalls: [], state: { content_parts: parts } },
    ])[1],
  ).toEqual({ role: "assistant", content: parts });
});

test("Chat Completions: a cut answer and a filtered one end as such", async () => {
  provider.answer(CHAT, { stream: chatStream([chunk({ content: "Long" }), chunk({}, "length")]) });
  provider.answer(CHAT, { stream: chatStream([chunk({}, "content_filter")]) });
  const call = callOf(`${provider.url}/v1`);
  expect(await openAiClient.stream(call, request([]), () => undefined)).toEqual({
    reason: "max_length",
    state: {},
  });
  expect(await openAiClient.stream(call, request([]), () => undefined)).toEqual({
    reason: "refused",
  });
});

test("the effort goes as each provider wants it, and the default sends nothing", () => {
  const params = (more: Partial<ProviderCall>): object =>
    streamParams(callOf("http://127.0.0.1:1/v1", more), "", [], []);
  expect(params({ effort: "high", effortStyle: "reasoning_effort" })).toMatchObject({
    reasoning_effort: "high",
  });
  expect(params({ effort: "low", effortStyle: "reasoning" })).toMatchObject({
    reasoning: { effort: "low" },
  });
  expect(params({ effort: "low", effortStyle: "thinking" })).toMatchObject({
    thinking: { type: "disabled" },
  });
  expect(params({ effort: "high", effortStyle: "thinking" })).toMatchObject({
    thinking: { type: "enabled" },
  });
  for (const style of ["reasoning_effort", "reasoning", "thinking"] as const) {
    const sent = params({ effort: "default", effortStyle: style });
    expect(sent).not.toHaveProperty("reasoning_effort");
    expect(sent).not.toHaveProperty("reasoning");
    expect(sent).not.toHaveProperty("thinking");
  }
  // A preset without effort sends none, whatever the setting says.
  expect(params({ effort: "high", effortStyle: undefined })).not.toHaveProperty("reasoning_effort");
});

test("Chat Completions: the models of the list, and null where the provider has no list", async () => {
  provider.answer("GET /v1/models", {
    json: {
      object: "list",
      data: [
        { id: "glm-5.4", object: "model", created: 1, owned_by: "z" },
        { id: "glm-5.3", object: "model", created: 1, owned_by: "z" },
      ],
    },
  });
  const call = callOf(`${provider.url}/v1`);
  expect(await openAiClient.models(call)).toEqual(["glm-5.4", "glm-5.3"]);
  expect(await openAiClient.models(call)).toBeNull();
});

test("a redirect is never followed: the key does not go to another address", async () => {
  provider.answer(CHAT, { status: 307, headers: { location: `${provider.url}/elsewhere` } });
  await expect(
    openAiClient.stream(callOf(`${provider.url}/v1`), request([]), () => undefined),
  ).rejects.toThrow();
  expect(provider.requests.map((each) => each.path)).not.toContain("/elsewhere");
});

test("a cancel aborts the HTTP request in the middle of the stream", async () => {
  provider.answer(CHAT, {
    stream: chatStream([chunk({ content: "Wait" })]).slice(0, 1),
    hold: true,
  });
  const cancel = new AbortController();
  const events: Emitted[] = [];
  const streaming = openAiClient.stream(
    callOf(`${provider.url}/v1`, { signal: cancel.signal }),
    request([]),
    (event) => {
      events.push(event);
      cancel.abort();
    },
  );
  await expect(streaming).rejects.toThrow();
  expect(events).toEqual([{ kind: "text", text: "Wait" }]);
  await expect.poll(() => provider.requests[0]?.closedEarly).toBe(true);
});

const MESSAGES = "POST /v1/messages";

function messageStart(): { type: string } {
  return {
    type: "message_start",
    message: {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 1 },
    },
  } as { type: string };
}

function messageEnd(reason: string): { type: string }[] {
  return [
    {
      type: "message_delta",
      delta: { stop_reason: reason, stop_sequence: null },
      usage: { output_tokens: 5 },
    } as {
      type: string;
    },
    { type: "message_stop" },
  ];
}

test("Messages API: text, a thinking block and a split tool call; the content goes back unchanged", async () => {
  provider.answer(MESSAGES, {
    stream: messageStream([
      messageStart(),
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "thinking", thinking: "", signature: "" },
      } as { type: string },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: "A click." },
      } as { type: string },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "signature_delta", signature: "sig-1" },
      } as { type: string },
      { type: "content_block_stop", index: 0 } as { type: string },
      { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } } as {
        type: string;
      },
      {
        type: "content_block_delta",
        index: 1,
        delta: { type: "text_delta", text: "I add it." },
      } as { type: string },
      { type: "content_block_stop", index: 1 } as { type: string },
      {
        type: "content_block_start",
        index: 2,
        content_block: { type: "tool_use", id: "toolu_1", name: "add_node", input: {} },
      } as { type: string },
      {
        type: "content_block_delta",
        index: 2,
        delta: { type: "input_json_delta", partial_json: '{"id":' },
      } as { type: string },
      {
        type: "content_block_delta",
        index: 2,
        delta: { type: "input_json_delta", partial_json: '"login"}' },
      } as { type: string },
      { type: "content_block_stop", index: 2 } as { type: string },
      ...messageEnd("tool_use"),
    ]),
  });
  const events: Emitted[] = [];
  const end = await anthropicClient.stream(
    callOf(provider.url, {
      effort: "high",
      effortStyle: "output_config",
      model: "claude-opus-5-5",
    }),
    request([{ role: "user", text: "Add a node that clicks Login" }]),
    (event) => events.push(event),
  );
  expect(events).toEqual([
    { kind: "text", text: "I add it." },
    { kind: "tool_call", call: { id: "toolu_1", name: "add_node", input: { id: "login" } } },
  ]);
  const content = [
    { type: "thinking", thinking: "A click.", signature: "sig-1" },
    { type: "text", text: "I add it." },
    { type: "tool_use", id: "toolu_1", name: "add_node", input: { id: "login" } },
  ];
  expect(end.reason).toBe("complete");
  expect(end).toMatchObject({ state: { content } });

  const [sent] = provider.requests;
  // The package sends an API key as a bearer token, the first header of the Messages API; the
  // key goes nowhere else.
  expect(sent?.headers["authorization"]).toBe(`Bearer ${KEY}`);
  expect(sent?.headers["x-api-key"]).toBeUndefined();
  expect(sent?.headers["anthropic-version"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(sent?.body).toMatchObject({
    model: "claude-opus-5-5",
    max_tokens: 1000,
    system: "Be short.",
    stream: true,
    thinking: { type: "adaptive" },
    output_config: { effort: "high" },
    tools: [{ name: "add_node", description: "Adds a node.", input_schema: { type: "object" } }],
  });
  for (const sampling of ["temperature", "top_p", "top_k"]) {
    expect(sent?.body).not.toHaveProperty(sampling);
  }

  // The next request of the turn: the blocks of the state, then the result and the next text.
  if (!("state" in end) || end.state === undefined) throw new Error("The answer kept no state.");
  const state = end.state;
  expect(
    messagesOf([
      { role: "user", text: "Add a node that clicks Login" },
      {
        role: "assistant",
        text: "I add it.",
        toolCalls: [{ id: "toolu_1", name: "add_node", input: { id: "login" } }],
        state,
      },
      { role: "tool", callId: "toolu_1", content: "{}", error: false },
      { role: "user", text: "Thanks" },
    ]),
  ).toEqual([
    { role: "user", content: [{ type: "text", text: "Add a node that clicks Login" }] },
    { role: "assistant", content },
    {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_1", content: "{}" },
        { type: "text", text: "Thanks" },
      ],
    },
  ]);
});

test("headers and keys of the environment of the computer do not go to the provider", async () => {
  vi.stubEnv("ANTHROPIC_CUSTOM_HEADERS", "x-company-secret: abc");
  vi.stubEnv("OPENAI_CUSTOM_HEADERS", "x-company-secret: abc");
  vi.stubEnv("OPENAI_ADMIN_KEY", "admin-key");
  provider.answer("GET /v1/models", {
    json: { data: [], has_more: false, first_id: null, last_id: null },
  });
  provider.answer("GET /v1/models", { json: { object: "list", data: [] } });
  try {
    await anthropicClient.models(callOf(provider.url));
    await openAiClient.models(callOf(`${provider.url}/v1`));
  } finally {
    vi.unstubAllEnvs();
  }
  expect(provider.requests).toHaveLength(2);
  for (const sent of provider.requests) {
    expect(sent.headers).not.toHaveProperty("x-company-secret");
    expect(sent.headers["authorization"]).toBe(`Bearer ${KEY}`);
  }
});

test("Messages API: the default effort sends no thinking setting; refusal and cuts end as such", async () => {
  const short = (reason: string): string[] =>
    messageStream([
      messageStart(),
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } as {
        type: string;
      },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hm" } } as {
        type: string;
      },
      { type: "content_block_stop", index: 0 } as { type: string },
      ...messageEnd(reason),
    ]);
  provider.answer(MESSAGES, { stream: short("refusal") });
  provider.answer(MESSAGES, { stream: short("max_tokens") });
  provider.answer(MESSAGES, { stream: short("model_context_window_exceeded") });
  const call = callOf(provider.url, { effortStyle: "output_config" });
  expect(await anthropicClient.stream(call, request([]), () => undefined)).toEqual({
    reason: "refused",
  });
  expect(await anthropicClient.stream(call, request([]), () => undefined)).toEqual({
    reason: "max_length",
  });
  expect(await anthropicClient.stream(call, request([]), () => undefined)).toEqual({
    reason: "too_long",
  });
  expect(provider.requests[0]?.body).not.toHaveProperty("thinking");
  expect(provider.requests[0]?.body).not.toHaveProperty("output_config");
});

test("Messages API: the models of every page of the list", async () => {
  provider.answer("GET /v1/models", {
    json: {
      data: [
        {
          type: "model",
          id: "claude-opus-5-5",
          display_name: "Opus",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
      has_more: true,
      first_id: "claude-opus-5-5",
      last_id: "claude-opus-5-5",
    },
  });
  provider.answer("GET /v1/models", {
    json: {
      data: [
        {
          type: "model",
          id: "claude-haiku-5-5",
          display_name: "Haiku",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
      has_more: false,
      first_id: "claude-haiku-5-5",
      last_id: "claude-haiku-5-5",
    },
  });
  expect(await anthropicClient.models(callOf(provider.url))).toEqual([
    "claude-opus-5-5",
    "claude-haiku-5-5",
  ]);
  expect(provider.requests[1]?.path).toContain("after_id=claude-opus-5-5");
});
