// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { scryptSync } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { HostError, type AssistantEvent, type AssistantRequest } from "@alyvix/editor-ui/host";
import { Assistants, customAddress, keyScope } from "./assistants.js";
import { chatStream, FakeProvider } from "./fake-provider.js";
import { SETTINGS_FILE_NAME, SettingsStore } from "./settings.js";
import { Vault, type DeriveKey, type SystemCipher } from "./vault.js";

const KEY = "sk-test-0123456789";
const PASSPHRASE = "a passphrase of the user";
const CHAT = "POST /v1/chat/completions";

/** A system that encrypts by reversing the bytes, or that cannot protect anything. */
function system(available: boolean): SystemCipher {
  return {
    available: () => available,
    encrypt: (text: string) => Buffer.from(text, "utf8").reverse(),
    decrypt: (data: Buffer) => Buffer.from(data).reverse().toString("utf8"),
  };
}
const derive: DeriveKey = (passphrase, parameters) =>
  Promise.resolve(scryptSync(passphrase, JSON.stringify(parameters), 32));

let folder: string;
let settings: SettingsStore;
let vault: Vault;
let provider: FakeProvider;
let assistants: Assistants;
const logged: string[] = [];

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "studio-assistants-"));
  settings = await SettingsStore.open(folder, () => undefined);
  vault = await Vault.open(folder, system(true), derive);
  provider = await FakeProvider.start();
  assistants = new Assistants(settings, vault, (input, init) => fetch(input, init), {
    firstByteMs: 3000,
    silentMs: 1500,
  });
  logged.length = 0;
  vi.spyOn(console, "error").mockImplementation((...parts: unknown[]) => {
    logged.push(parts.map(String).join(" "));
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  settings.close();
  await provider.close();
  await rm(folder, { recursive: true, force: true });
});

/** An assistant of another service, at the fake provider. */
function gateway(more: object = {}): Parameters<Assistants["save"]>[0] {
  return {
    provider: "custom",
    name: "Gateway",
    protocol: "openai",
    baseUrl: `${provider.url}/v1/`,
    model: "model-1",
    effort: "default",
    ...more,
  };
}

function ask(model: string, text = "Hi"): AssistantRequest {
  return { model, instructions: "Be short.", messages: [{ role: "user", text }], tools: [] };
}

async function answer(
  request: AssistantRequest,
  signal = new AbortController().signal,
): Promise<AssistantEvent[]> {
  const events: AssistantEvent[] = [];
  await assistants.request(request, (event) => events.push(event), signal);
  return events;
}

function failureOf(
  events: readonly AssistantEvent[],
): Extract<AssistantEvent, { kind: "failure" }> {
  const last = events.at(-1);
  if (last?.kind !== "failure") throw new Error(`No failure: ${JSON.stringify(events)}`);
  return last;
}

test("the base address of another service: https, or http on this computer only", () => {
  expect(customAddress("https://ai.example.com/v1/")).toBe("https://ai.example.com/v1");
  expect(customAddress(" http://localhost:1234/v1 ")).toBe("http://localhost:1234/v1");
  expect(customAddress("http://127.0.0.1:11434/v1")).toBe("http://127.0.0.1:11434/v1");
  for (const wrong of [
    "http://ai.example.com/v1",
    "https://user:password@ai.example.com/v1",
    "https://ai.example.com/v1?key=1",
    "https://ai.example.com/v1#part",
    "ftp://ai.example.com",
    "ai.example.com",
  ]) {
    expect(customAddress(wrong)).toBeNull();
  }
});

test("the key goes into the vault with its address, never into the settings; the window learns only that it is there", async () => {
  const id = await assistants.save(gateway(), KEY);
  expect(await readFile(join(folder, SETTINGS_FILE_NAME), "utf8")).not.toContain(KEY);
  expect(settings.values["assistant.list"]).toEqual([
    {
      id,
      provider: "custom",
      name: "Gateway",
      protocol: "openai",
      base_url: `${provider.url}/v1`,
      model: "model-1",
      effort: "default",
    },
  ]);
  expect(await vault.value(keyScope(id), "key")).toBe(KEY);
  expect(await assistants.setups()).toEqual([
    {
      id,
      provider: "custom",
      name: "Gateway",
      protocol: "openai",
      baseUrl: `${provider.url}/v1`,
      model: "model-1",
      effort: "default",
      hasKey: true,
    },
  ]);
  expect(JSON.stringify(await assistants.setups())).not.toContain(KEY);
  expect(assistants.models()).toEqual([{ id, name: "Gateway — model-1" }]);

  provider.answer(CHAT, {
    stream: chatStream([
      { choices: [{ index: 0, delta: { content: "Hello." }, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ]),
  });
  expect(await answer(ask(id))).toEqual([
    { kind: "text", text: "Hello." },
    { kind: "end", reason: "complete", state: {} },
  ]);
  expect(provider.requests[0]?.headers["authorization"]).toBe(`Bearer ${KEY}`);
});

test("another address without a new key drops the key: it never goes to the new address", async () => {
  const id = await assistants.save(gateway(), KEY);
  const other = await FakeProvider.start();
  try {
    await assistants.save({ ...gateway({ baseUrl: `${other.url}/v1` }), id });
    expect(await vault.value(keyScope(id), "key")).toBeUndefined();
    expect((await assistants.setups())[0]?.hasKey).toBe(false);
    other.answer(CHAT, { status: 401, json: { error: { message: "No key", type: "auth" } } });
    await answer(ask(id));
    expect(other.requests[0]?.headers["authorization"]).not.toContain(KEY);
  } finally {
    await other.close();
  }
});

test("a key of a preset that needs one is asked for, and checked before anything is kept", async () => {
  await expect(
    assistants.save({ provider: "zai", model: "glm-5.4", effort: "high" }),
  ).rejects.toMatchObject({ code: "key_missing" });
  await expect(
    assistants.save({ provider: "zai", model: "glm-5.4", effort: "medium" }, KEY),
  ).rejects.toMatchObject({ code: "effort_unknown" });
  await expect(
    assistants.save(gateway({ baseUrl: "http://ai.example.com/v1" }), KEY),
  ).rejects.toMatchObject({
    code: "invalid_address",
  });
  await expect(assistants.save(gateway({ model: "two words" }), KEY)).rejects.toMatchObject({
    code: "invalid_model",
  });
  await expect(assistants.save(gateway(), "sk-one two")).rejects.toMatchObject({
    code: "invalid_key",
  });
  await expect(assistants.save(gateway({ name: "x".repeat(65) }), KEY)).rejects.toMatchObject({
    code: "name_too_long",
  });
  expect(settings.values["assistant.list"]).toEqual([]);
});

test("an assistant without a model is kept for its list of models, but the panel does not offer it", async () => {
  provider.answer("GET /v1/models", {
    json: { object: "list", data: [{ id: "model-1", object: "model", created: 1, owned_by: "x" }] },
  });
  const id = await assistants.save(gateway({ model: "" }), KEY);
  expect(assistants.models()).toEqual([]);
  expect(await assistants.providerModels(id)).toEqual(["model-1"]);
  expect(failureOf(await answer(ask(id))).code).toBe("not_set_up");
});

test("Remove removes the key too; a locked vault keeps both and says why", async () => {
  const id = await assistants.save(gateway(), KEY);
  await assistants.remove(id);
  expect(settings.values["assistant.list"]).toEqual([]);
  expect(await vault.value(keyScope(id), "key")).toBeUndefined();

  // A vault with a passphrase, after a new start: locked until the passphrase is typed.
  await rm(join(folder, "vault.json"), { force: true });
  const protectedVault = await Vault.open(folder, system(false), derive);
  await protectedVault.unlock(PASSPHRASE);
  const open = new Assistants(settings, protectedVault, (input, init) => fetch(input, init));
  const kept = await open.save({ provider: "zai", model: "glm-5.4", effort: "high" }, KEY);
  const locked = new Assistants(
    settings,
    await Vault.open(folder, system(false), derive),
    (input, init) => fetch(input, init),
  );
  expect((await locked.setups())[0]?.hasKey).toBe(false);
  await expect(locked.remove(kept)).rejects.toBeInstanceOf(HostError);
  expect(settings.values["assistant.list"]).toHaveLength(1);
  const events: AssistantEvent[] = [];
  await locked.request(ask(kept), (event) => events.push(event), new AbortController().signal);
  expect(failureOf(events).message).toContain("passphrase");
});

test("each answer of a provider becomes a failure that says what to do, and the log never holds the key", async () => {
  const id = await assistants.save(gateway({ effort: "high" }), KEY);
  const cases: [number, object, string, string][] = [
    [
      401,
      {
        error: {
          message: `Incorrect API key ${KEY}`,
          type: "invalid_request_error",
          code: "invalid_api_key",
        },
      },
      "key_refused",
      "Open Settings, Assistant, and enter the key again",
    ],
    [
      402,
      { error: { message: "Insufficient Balance", type: "unknown_error" } },
      "no_credit",
      "Add credit",
    ],
    [
      429,
      { error: { message: "Insufficient quota", code: "insufficient_quota" } },
      "no_credit",
      "Add credit",
    ],
    [
      404,
      { error: { message: "The model does not exist", code: "model_not_found" } },
      "model_unavailable",
      "choose another model",
    ],
    [
      429,
      { error: { message: "Rate limit reached", type: "requests" } },
      "rate_limited",
      "Wait a minute",
    ],
    [
      400,
      {
        error: { message: "Unsupported value: 'reasoning_effort'", type: "invalid_request_error" },
      },
      "failed",
      "Provider default",
    ],
    [
      400,
      { error: { message: "This model's maximum context length is 8192 tokens" } },
      "too_long",
      "new conversation",
    ],
    [503, { error: { message: "Overloaded" } }, "failed", "Try again in a minute"],
  ];
  for (const [status, json, code, words] of cases) {
    // The package retries once what may pass later; the provider here says it would not.
    provider.answer(CHAT, { status, json, headers: { "x-should-retry": "false" } });
    const failure = failureOf(await answer(ask(id)));
    expect(failure.code, `${status} ${JSON.stringify(json)}`).toBe(code);
    expect(failure.message).toContain(words);
    expect(failure.message).toContain("Gateway");
    expect(failure.message).not.toContain(KEY);
  }
  expect(logged.length).toBeGreaterThan(0);
  expect(logged.join("\n")).not.toContain(KEY);
  expect(logged.join("\n")).not.toContain("Incorrect API key");
});

test("a program on this computer that does not run, and a provider that stops talking", async () => {
  const gone = { ...gateway(), baseUrl: `http://127.0.0.1:${new URL(provider.url).port}/v1` };
  await provider.close();
  const id = await assistants.save(gone);
  const failure = failureOf(await answer(ask(id)));
  expect(failure.code).toBe("offline");
  expect(failure.message).toContain("Start the program");

  provider = await FakeProvider.start();
  const silent = await assistants.save(gateway());
  provider.answer(CHAT, {
    stream: chatStream([
      { choices: [{ index: 0, delta: { content: "Hm" }, finish_reason: null }] },
    ]).slice(0, 1),
    hold: true,
  });
  const events = await answer(ask(silent));
  expect(events[0]).toEqual({ kind: "text", text: "Hm" });
  expect(failureOf(events)).toMatchObject({ code: "offline" });
  expect(failureOf(events).message).toContain("stopped answering");
  await expect.poll(() => provider.requests[0]?.closedEarly).toBe(true);
});

test("Stop aborts the request, and nothing comes after it", async () => {
  const id = await assistants.save(gateway());
  provider.answer(CHAT, {
    stream: chatStream([
      { choices: [{ index: 0, delta: { content: "Wait" }, finish_reason: null }] },
    ]).slice(0, 1),
    hold: true,
  });
  const stop = new AbortController();
  const events: AssistantEvent[] = [];
  await assistants.request(
    ask(id),
    (event) => {
      events.push(event);
      stop.abort();
    },
    stop.signal,
  );
  expect(events).toEqual([{ kind: "text", text: "Wait" }]);
  await expect.poll(() => provider.requests[0]?.closedEarly).toBe(true);
});

test("a state larger than the limit ends the conversation before anything is sent", async () => {
  const id = await assistants.save(gateway());
  const events = await answer({
    ...ask(id),
    messages: [
      { role: "user", text: "Hi" },
      {
        role: "assistant",
        text: "",
        toolCalls: [],
        state: { reasoning_content: "x".repeat(2_000_001) },
      },
      { role: "user", text: "Again" },
    ],
  });
  expect(failureOf(events).code).toBe("too_long");
  expect(provider.requests).toEqual([]);
});

test("Test sends one tiny request and says what is wrong", async () => {
  const id = await assistants.save(gateway(), KEY);
  provider.answer(CHAT, {
    stream: chatStream([
      { choices: [{ index: 0, delta: { content: "OK" }, finish_reason: "stop" }] },
    ]),
  });
  await assistants.test(id);
  expect(provider.requests[0]?.body).toMatchObject({
    messages: [{ role: "system" }, { role: "user", content: "Answer with the single word OK." }],
  });
  provider.answer(CHAT, { status: 401, json: { error: { message: "Bad key" } } });
  // Test is pressed in the settings: the sentence says what to do there.
  await expect(assistants.test(id)).rejects.toMatchObject({
    code: "key_refused",
    message: expect.stringContaining("refused the key. Choose Change and enter the key again."),
  });
});
