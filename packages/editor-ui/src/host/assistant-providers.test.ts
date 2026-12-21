// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { PROVIDER_PRESETS, suggestedIn } from "./assistant-providers.js";

test("the suggestion of a preset is chosen only when the provider lists it", () => {
  expect(suggestedIn("zai", ["glm-5.3-flash", "glm-5.4"])).toBe("glm-5.4");
  // A list without it, an empty list: nothing is chosen, so the user chooses.
  expect(suggestedIn("zai", ["glm-5.3-flash"])).toBe("");
  expect(suggestedIn("zai", [])).toBe("");
  // A preset without a suggestion and a service the user describes choose nothing.
  expect(suggestedIn("ollama", ["llama3.2"])).toBe("");
  expect(suggestedIn("custom", ["glm-5.4"])).toBe("");
});

test("every preset has a safe address and a model id without spaces", () => {
  for (const preset of PROVIDER_PRESETS) {
    const address = new URL(preset.baseUrl);
    expect(address.protocol === "https:" || address.hostname === "localhost", preset.id).toBe(true);
    expect(preset.suggestedModel).toMatch(/^\S*$/u);
  }
});
