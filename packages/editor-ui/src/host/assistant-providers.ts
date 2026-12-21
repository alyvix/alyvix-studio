// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The providers of assistants that the settings offer. Nearly every provider speaks one of two
// wire protocols: Chat Completions (`openai`) or the Messages API (`anthropic`), so a provider is
// a row of this table, not a client of its own. The addresses and the quirks come from the
// documentation of each provider (docs/assistant.md, "The providers"). Nothing about models is
// fixed here but a suggestion, which is chosen first only when the provider lists it.

/** The wire protocol of a provider. */
export type AssistantProtocol = "openai" | "anthropic";

/** How deep the model thinks; `default` sends nothing, so the provider decides. */
export type AssistantEffort = "default" | "low" | "medium" | "high";

/**
 * How a provider takes the effort:
 * - `reasoning_effort`: the member of Chat Completions with the level.
 * - `reasoning`: `reasoning: { effort }` (OpenRouter).
 * - `thinking`: a switch, `thinking: { type: "enabled" | "disabled" }`; low turns it off, high on.
 * - `output_config`: `output_config.effort` with adaptive thinking (Messages API).
 */
export type EffortStyle = "reasoning_effort" | "reasoning" | "thinking" | "output_config";

export interface ProviderPreset {
  readonly id: string;
  /** What the user sees. */
  readonly name: string;
  readonly protocol: AssistantProtocol;
  /** The base address of the API; the key goes to its origin only. */
  readonly baseUrl: string;
  /** The page of the provider where a user makes a key. */
  readonly keyPage?: string;
  /** False for a program on this computer, which takes no key unless the user turned one on. */
  readonly needsKey: boolean;
  /** Missing: the provider has no effort that Studio can set. */
  readonly effort?: EffortStyle;
  /**
   * The model chosen first when the list of the provider holds it (`suggestedIn`); empty when
   * the provider has none to suggest.
   */
  readonly suggestedModel: string;
}

/** The presets, the common ones first. */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com",
    keyPage: "https://platform.claude.com/keys/api-keys",
    needsKey: true,
    effort: "output_config",
    suggestedModel: "claude-opus-5-5",
  },
  {
    id: "openai",
    name: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    keyPage: "https://platform.openai.com/api-keys",
    needsKey: true,
    effort: "reasoning_effort",
    suggestedModel: "gpt-6.3-astra",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    protocol: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyPage: "https://aistudio.google.com/apikey",
    needsKey: true,
    effort: "reasoning_effort",
    suggestedModel: "gemini-helium",
  },
  {
    id: "xai",
    name: "xAI (Grok)",
    protocol: "openai",
    baseUrl: "https://api.grok.com/v1",
    keyPage: "https://console.x.ai/team/default/api-keys",
    needsKey: true,
    effort: "reasoning_effort",
    suggestedModel: "grok-4.7",
  },
  {
    id: "mistral",
    name: "Mistral",
    protocol: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    keyPage: "https://console.mistral.ai/api-keys",
    needsKey: true,
    effort: "reasoning_effort",
    suggestedModel: "mistral-large-4-0",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com",
    keyPage: "https://platform.deepseek.com/api_keys",
    needsKey: true,
    effort: "reasoning_effort",
    suggestedModel: "deepseek-flash",
  },
  {
    id: "zai",
    name: "Z.ai (GLM)",
    protocol: "openai",
    baseUrl: "https://api.z.ai/api/paas/v4",
    keyPage: "https://z.ai/manage-apikey/apikey-list",
    needsKey: true,
    effort: "thinking",
    suggestedModel: "glm-5.4",
  },
  {
    id: "groq",
    name: "Groq",
    protocol: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    keyPage: "https://console.groq.com/keys",
    needsKey: true,
    effort: "reasoning_effort",
    suggestedModel: "openai/gpt-oss-120b",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    keyPage: "https://openrouter.ai/keys",
    needsKey: true,
    effort: "reasoning",
    suggestedModel: "",
  },
  {
    id: "ollama",
    name: "Ollama (on this computer)",
    protocol: "openai",
    baseUrl: "http://localhost:11434/v1",
    needsKey: false,
    effort: "reasoning_effort",
    suggestedModel: "",
  },
  {
    id: "lmstudio",
    name: "LM Studio (on this computer)",
    protocol: "openai",
    baseUrl: "http://localhost:1234/v1",
    needsKey: false,
    suggestedModel: "",
  },
];

/** The provider that the user describes: a name, a protocol and a base address. */
export const CUSTOM_PROVIDER = "custom";

/** The levels of effort a provider takes, after `default`. */
export function effortLevels(style: EffortStyle | undefined): readonly AssistantEffort[] {
  if (style === undefined) return [];
  return style === "thinking" ? ["low", "high"] : ["low", "medium", "high"];
}

/** The style of effort of a protocol, for a provider that the user describes. */
export const PROTOCOL_EFFORT: Readonly<Record<AssistantProtocol, EffortStyle>> = {
  openai: "reasoning_effort",
  anthropic: "output_config",
};

/**
 * The model that the form chooses first among the models a provider lists: the suggestion of its
 * preset, only when the list holds it, so that a suggestion never names a model the provider
 * refuses. Empty when nothing is chosen: the user chooses.
 */
export function suggestedIn(provider: string, models: readonly string[]): string {
  const suggested = presetOf(provider)?.suggestedModel ?? "";
  return suggested !== "" && models.includes(suggested) ? suggested : "";
}

export function presetOf(provider: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find(({ id }) => id === provider);
}
