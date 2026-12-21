// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The assistants the user set up, and the requests to their providers. The list is the setting
// `assistant.list`, which only this process writes; the key of each assistant is in the vault,
// scope `assistant:<id>`, with the base address it was given for: it is never sent to another
// address, and no channel gives it to a window.

import { randomUUID } from "node:crypto";
import {
  CUSTOM_PROVIDER,
  HostError,
  MAX_ASSISTANTS,
  PROTOCOL_EFFORT,
  effortLevels,
  presetOf,
  type AssistantEvent,
  type AssistantModel,
  type AssistantProtocol,
  type AssistantRequest,
  type AssistantSetup,
  type AssistantSetupFields,
  type EffortStyle,
  type JsonObject,
} from "@alyvix/editor-ui/host";
import { MAX_ASSISTANT_STATE } from "../shared/ipc.js";
import { anthropicClient } from "./assistant-anthropic.js";
import { failureOf, refusal, SilentProvider, type Failure } from "./assistant-failures.js";
import { openAiClient } from "./assistant-openai.js";
import type { Fetch, ProviderCall, ProviderClient } from "./assistant-provider.js";
import type { SettingsStore } from "./settings.js";
import { serverAddress } from "./sign-in.js";
import type { Vault } from "./vault.js";

/** An assistant as the settings file keeps it. */
interface StoredSetup {
  readonly id: string;
  readonly provider: string;
  readonly name?: string;
  readonly protocol?: AssistantProtocol;
  readonly base_url?: string;
  readonly model: string;
  readonly effort: AssistantSetupFields["effort"];
}

/** Where the requests of an assistant go, and how. */
interface Target {
  readonly name: string;
  readonly protocol: AssistantProtocol;
  readonly baseUrl: string;
  readonly effortStyle: EffortStyle | undefined;
  readonly needsKey: boolean;
}

/** An assistant that a request can go to. */
interface Ready {
  readonly stored: StoredSetup;
  readonly target: Target;
  readonly key: string | undefined;
}

export interface AssistantLimits {
  /** The longest wait for the first byte of an answer. */
  readonly firstByteMs: number;
  /** The longest silence of a stream once it started. */
  readonly silentMs: number;
}

const LIMITS: AssistantLimits = { firstByteMs: 60_000, silentMs: 300_000 };

/** The most tokens of one answer of a provider that needs a number. */
const MAX_ANSWER_TOKENS = 32_000;

/** The request of the test: the smallest one that shows that key, model and effort work. */
const TEST_TEXT = "Answer with the single word OK.";
const TEST_MAX_TOKENS = 1024;

const CLIENTS: Readonly<Record<AssistantProtocol, ProviderClient>> = {
  openai: openAiClient,
  anthropic: anthropicClient,
};

/** The longest name of a service of the user, as the settings take it. */
const MAX_NAME = 64;

/** The vault keeps the key of an assistant in a scope that a window cannot name. */
export const keyScope = (id: string): string => `assistant:${id}`;

const notFound = (): HostError =>
  new HostError(
    "not_set_up",
    "This assistant is not set up any more. Choose another one, or add it again in Settings, Assistant.",
  );

/**
 * The base address of a provider that the user describes: `https`, or `http` on this computer
 * only, with no user name, password, query or fragment; without the slash at its end. Null when
 * it is not one.
 */
export function customAddress(text: string): string | null {
  const url = serverAddress(text.trim());
  return url === null ? null : url.href.replace(/\/+$/u, "");
}

function isLoopback(address: string): boolean {
  return new URL(address).protocol === "http:";
}

export class Assistants {
  readonly #settings: SettingsStore;
  readonly #vault: Vault;
  readonly #fetch: Fetch;
  readonly #limits: AssistantLimits;

  constructor(
    settings: SettingsStore,
    vault: Vault,
    fetch: Fetch,
    limits: AssistantLimits = LIMITS,
  ) {
    this.#settings = settings;
    this.#vault = vault;
    this.#fetch = fetch;
    this.#limits = limits;
  }

  /** The models for the panel, in the order of the user; one without a model is not ready yet. */
  models(): AssistantModel[] {
    return this.#stored().flatMap((stored) => {
      const target = this.#target(stored);
      return target === undefined || stored.model === ""
        ? []
        : [{ id: stored.id, name: `${target.name} — ${stored.model}` }];
    });
  }

  /** The assistants for the settings, with whether a key is kept for the address of each. */
  async setups(): Promise<AssistantSetup[]> {
    return Promise.all(
      this.#stored().map(async (stored) => {
        const target = this.#target(stored);
        return {
          id: stored.id,
          provider: stored.provider,
          ...(stored.name === undefined ? {} : { name: stored.name }),
          ...(stored.protocol === undefined ? {} : { protocol: stored.protocol }),
          ...(stored.base_url === undefined ? {} : { baseUrl: stored.base_url }),
          model: stored.model,
          effort: stored.effort,
          hasKey: target !== undefined && (await this.#keyFor(stored.id, target)) !== undefined,
        };
      }),
    );
  }

  /**
   * Adds an assistant, or changes the one with `id`, and gives its id. A typed key goes into the
   * vault with the base address; another provider or address without a new key drops the key.
   */
  async save(
    fields: AssistantSetupFields & { readonly id?: string },
    key?: string,
  ): Promise<string> {
    const all = this.#stored();
    const before = fields.id === undefined ? undefined : all.find(({ id }) => id === fields.id);
    if (fields.id !== undefined && before === undefined) throw notFound();
    if (before === undefined && all.length >= MAX_ASSISTANTS) {
      throw new HostError(
        "too_many_assistants",
        `Studio keeps at most ${MAX_ASSISTANTS} assistants. Remove one you no longer use, then add this one.`,
      );
    }
    const stored = this.#checked(fields.id ?? randomUUID(), fields);
    const target = this.#target(stored);
    if (target === undefined) throw notFound();
    const scope = keyScope(stored.id);
    const typed = key?.trim() ?? "";
    if (!/^[\x21-\x7e]*$/u.test(typed)) {
      throw new HostError(
        "invalid_key",
        "The key has spaces or characters that a key does not have. Copy it again from the page of the provider, then paste it.",
      );
    }
    if (typed !== "") {
      await this.#vault.removeScope(scope);
      await this.#vault.store(scope, "url", target.baseUrl);
      await this.#vault.store(scope, "key", typed);
    } else if (before !== undefined && this.#target(before)?.baseUrl !== target.baseUrl) {
      await this.#vault.removeScope(scope);
    } else if (before === undefined && target.needsKey) {
      throw new HostError(
        "key_missing",
        `Enter the key that ${target.name} gave you. "Where do I get a key" opens the page where the provider gives one.`,
      );
    }
    await this.#settings.write({
      "assistant.list": (before === undefined
        ? [...all, stored]
        : all.map((other) => (other === before ? stored : other))) as unknown as JsonObject[],
    });
    return stored.id;
  }

  /** Removes an assistant and its key; a vault that is locked keeps both, and says why. */
  async remove(id: string): Promise<void> {
    const all = this.#stored();
    if (!all.some((stored) => stored.id === id)) throw notFound();
    await this.#vault.removeScope(keyScope(id));
    await this.#settings.write({
      "assistant.list": all.filter((stored) => stored.id !== id) as unknown as JsonObject[],
    });
  }

  /** The models the provider of an assistant lists; null when it has no list. */
  async providerModels(id: string): Promise<string[] | null> {
    const { stored, target, key } = await this.#ready(id);
    const signal = AbortSignal.timeout(this.#limits.firstByteMs);
    try {
      return await CLIENTS[target.protocol].models(this.#call(stored, target, key, signal));
    } catch (error) {
      const { code, message } = failureOf(error, this.#context(target, stored, true));
      throw new HostError(code, message);
    }
  }

  /** One tiny request: resolves when the provider answered, else says what is wrong. */
  async test(id: string): Promise<void> {
    let failure: Failure | undefined;
    await this.request(
      {
        model: id,
        instructions: TEST_TEXT,
        messages: [{ role: "user", text: TEST_TEXT }],
        tools: [],
      },
      (event) => {
        if (event.kind === "failure") {
          failure = { code: event.code, message: event.message ?? "" };
        }
      },
      new AbortController().signal,
      true,
    );
    if (failure !== undefined) throw new HostError(failure.code, failure.message);
  }

  /**
   * Sends a request of the panel; `emit` gets its answer, last an `end` or a `failure`. When
   * `signal` aborts, nothing more comes. `test`: the Test of the settings, which takes a short
   * answer and whose failures say what to do in the settings.
   */
  async request(
    request: AssistantRequest,
    emit: (event: AssistantEvent) => void,
    signal: AbortSignal,
    test = false,
  ): Promise<void> {
    const fail = ({ code, message }: Failure): void => {
      if (!signal.aborted) emit({ kind: "failure", code, message });
    };
    const tooLarge = request.messages.some(
      (message) =>
        message.role === "assistant" &&
        message.state !== undefined &&
        JSON.stringify(message.state).length > MAX_ASSISTANT_STATE,
    );
    if (tooLarge) {
      fail({
        code: "too_long",
        message: "The conversation is too long for this model. Start a new conversation.",
      });
      return;
    }
    let ready: Ready;
    try {
      ready = await this.#ready(request.model);
      if (ready.stored.model === "") {
        throw new HostError(
          "not_set_up",
          "Choose the model of this assistant in Settings, Assistant, then try again.",
        );
      }
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      fail({
        code: error.code === "not_set_up" ? "not_set_up" : "key_refused",
        message: error.message,
      });
      return;
    }
    const { stored, target, key } = ready;
    const silence = new AbortController();
    const { silentMs } = this.#limits;
    let timer = setTimeout(() => silence.abort(), silentMs);
    const call: ProviderCall = {
      ...this.#call(stored, target, key, AbortSignal.any([signal, silence.signal])),
      heard: () => {
        clearTimeout(timer);
        timer = setTimeout(() => silence.abort(), silentMs);
      },
    };
    try {
      const end = await CLIENTS[target.protocol].stream(
        call,
        {
          instructions: request.instructions,
          messages: request.messages,
          tools: request.tools,
          maxTokens: test ? TEST_MAX_TOKENS : MAX_ANSWER_TOKENS,
        },
        (event) => {
          if (!signal.aborted) emit(event);
        },
      );
      if (signal.aborted) return;
      switch (end.reason) {
        case "refused":
          fail(refusal(target.name));
          return;
        case "too_long":
          fail({
            code: "too_long",
            message: "The conversation is too long for this model. Start a new conversation.",
          });
          return;
        default:
          emit({
            kind: "end",
            reason: end.reason,
            ...(end.state === undefined ? {} : { state: end.state }),
          });
      }
    } catch (error) {
      if (signal.aborted) return;
      const cause = silence.signal.aborted
        ? new SilentProvider(Math.round(silentMs / 1000))
        : error;
      fail(failureOf(cause, this.#context(target, stored, test)));
    } finally {
      clearTimeout(timer);
    }
  }

  /** The page of a preset where a user makes a key; undefined for one without. */
  keyPage(provider: string): string | undefined {
    return presetOf(provider)?.keyPage;
  }

  #stored(): StoredSetup[] {
    // The settings module checked the list against its schema: any other value is the default.
    return this.#settings.values["assistant.list"] as unknown as StoredSetup[];
  }

  /** An assistant to keep, from what a window sent; refuses what the settings would not take. */
  #checked(id: string, fields: AssistantSetupFields): StoredSetup {
    // Without a model yet, the assistant is kept so that its provider can list the models.
    const model = fields.model.trim();
    if (/\s/u.test(model)) {
      throw new HostError(
        "invalid_model",
        "The name of a model has no spaces. Choose one from the list, or type it again.",
      );
    }
    let style: EffortStyle | undefined;
    let custom: Pick<StoredSetup, "name" | "protocol" | "base_url"> = {};
    if (fields.provider === CUSTOM_PROVIDER) {
      const name = fields.name?.replace(/\s+/gu, " ").trim() ?? "";
      const address = customAddress(fields.baseUrl ?? "");
      if (name === "" || fields.protocol === undefined) {
        throw new HostError("fields_missing", "Give the service a name and choose its protocol.");
      }
      if (name.length > MAX_NAME) {
        throw new HostError(
          "name_too_long",
          `Give the service a name of at most ${MAX_NAME} characters.`,
        );
      }
      if (address === null) {
        throw new HostError(
          "invalid_address",
          "Type the base address of the service with https://, for example https://ai.example.com/v1. Plain http:// is taken only for this computer (localhost, 127.0.0.1).",
        );
      }
      custom = { name, protocol: fields.protocol, base_url: address };
      style = PROTOCOL_EFFORT[fields.protocol];
    } else {
      const preset = presetOf(fields.provider);
      if (preset === undefined) throw notFound();
      style = preset.effort;
    }
    if (fields.effort !== "default" && !effortLevels(style).includes(fields.effort)) {
      throw new HostError(
        "effort_unknown",
        "This provider does not take this effort. Choose another one.",
      );
    }
    return { id, provider: fields.provider, ...custom, model, effort: fields.effort };
  }

  #target(stored: StoredSetup): Target | undefined {
    if (stored.provider === CUSTOM_PROVIDER) {
      const address = customAddress(stored.base_url ?? "");
      if (address === null || stored.protocol === undefined || stored.name === undefined) {
        return undefined;
      }
      return {
        name: stored.name,
        protocol: stored.protocol,
        baseUrl: address,
        effortStyle: PROTOCOL_EFFORT[stored.protocol],
        // A service of a company or of this computer may take no key.
        needsKey: false,
      };
    }
    const preset = presetOf(stored.provider);
    return (
      preset && {
        name: preset.name,
        protocol: preset.protocol,
        baseUrl: preset.baseUrl,
        effortStyle: preset.effort,
        needsKey: preset.needsKey,
      }
    );
  }

  /** The key kept for an assistant, when it was given for the base address it has now. */
  async #keyFor(id: string, target: Target): Promise<string | undefined> {
    const scope = keyScope(id);
    try {
      const [key, url] = await Promise.all([
        this.#vault.value(scope, "key"),
        this.#vault.value(scope, "url"),
      ]);
      return url === target.baseUrl ? key : undefined;
    } catch (error) {
      // A vault that is locked or cannot be read holds no key that can be used.
      if (error instanceof HostError) return undefined;
      throw error;
    }
  }

  /** The assistant, where its requests go, and its key; refuses when a key is needed and missing. */
  async #ready(id: string): Promise<Ready> {
    const stored = this.#stored().find((each) => each.id === id);
    const target = stored === undefined ? undefined : this.#target(stored);
    if (stored === undefined || target === undefined) throw notFound();
    // The vault says itself when it is locked: that is what the user must do first. A preset that
    // takes no key works with the vault locked; a service of the user may have a key in it.
    if (target.needsKey || stored.provider === CUSTOM_PROVIDER) {
      await this.#vault.has(keyScope(id), "key");
    }
    const key = await this.#keyFor(id, target);
    if (key === undefined && target.needsKey) {
      throw new HostError(
        "key_missing",
        `Studio has no key of ${target.name} for this assistant. Open Settings, Assistant, and enter the key again.`,
      );
    }
    return { stored, target, key };
  }

  #call(
    stored: StoredSetup,
    target: Target,
    key: string | undefined,
    signal: AbortSignal,
  ): ProviderCall {
    return {
      baseUrl: target.baseUrl,
      key,
      model: stored.model,
      effort: stored.effort,
      effortStyle: target.effortStyle,
      fetch: this.#fetch,
      signal,
      firstByteMs: this.#limits.firstByteMs,
      heard: () => undefined,
    };
  }

  #context(
    target: Target,
    stored: StoredSetup,
    inSettings: boolean,
  ): Parameters<typeof failureOf>[1] {
    return {
      host: target.name,
      inSettings,
      effortSent: stored.effort !== "default",
      local: isLoopback(target.baseUrl),
    };
  }
}
