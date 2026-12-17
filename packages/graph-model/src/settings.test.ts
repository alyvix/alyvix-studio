// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The command that changes the settings of a test case: each part, each refusal, undo and redo,
// and the secret parameter that the HTTP credentials name.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { TestcaseEditor, TestcaseModel, type Command, type SettingsChanges } from "./index.js";

const fixtures = join(
  import.meta.dirname,
  ...["..", "..", "..", "alyvix-alpha", "alyvix", "spec", "fixtures", "testcases"],
);
const fixture = (file: string): unknown =>
  JSON.parse(readFileSync(join(fixtures, "portal_login", file), "utf8"));

/** The fixture portal_login: Chromium 1280 x 800, the parameters base_url and password (secret). */
function editor(): TestcaseEditor {
  return new TestcaseEditor(TestcaseModel.load(fixture("testcase.json"), fixture("layout.json")));
}

const update = (changes: SettingsChanges): Command => ({ type: "update_settings", changes });

/** The sentence of a refusal; the model does not change. */
function refusal(target: TestcaseEditor, changes: SettingsChanges): string {
  const before = target.model;
  const result = target.execute(update(changes));
  expect(target.model, "a refused command changed the model").toBe(before);
  if (result.ok) throw new Error("the command was accepted");
  return result.message;
}

const valid = (target: TestcaseEditor) =>
  TestcaseModel.load(target.model.testcase, target.model.layout);

test("each part of the settings changes, as one step that undo and redo move over", () => {
  const target = editor();
  const before = target.model.testcase.settings;
  expect(
    target.execute(
      update({
        browser: {
          engine: "firefox",
          viewport: { width: 1920, height: 1080 },
          device_scale_factor: 1.5,
          locale: "it-IT",
          timezone: "Europe/Rome",
          color_scheme: "dark",
          ignore_certificate_errors: true,
          user_agent: "Monitoring",
          log_page_messages: true,
        },
        screenshots: { on_success: true },
        artifacts: { video: "always", diagnostic_trace: "on_failure" },
        measures: { default_detail: "full", timing_source: "wall", warning_ms: 2000 },
      }),
    ),
  ).toEqual({ ok: true, created: [] });
  expect(target.model.testcase.settings).toEqual({
    browser: {
      engine: "firefox",
      viewport: { width: 1920, height: 1080 },
      device_scale_factor: 1.5,
      locale: "it-IT",
      timezone: "Europe/Rome",
      color_scheme: "dark",
      ignore_certificate_errors: true,
      user_agent: "Monitoring",
      log_page_messages: true,
    },
    screenshots: { on_success: true, on_failure: true, definition: true },
    artifacts: { video: "always", network_log: "on_failure", diagnostic_trace: "on_failure" },
    measures: {
      default_detail: "full",
      timing_source: "wall",
      declared_from_code: true,
      warning_ms: 2000,
    },
  });
  valid(target);

  // Null takes an optional setting away; a part that is not named stays the same object.
  const changed = target.model.testcase.settings;
  expect(target.execute(update({ browser: { timezone: null, user_agent: null } })).ok).toBe(true);
  expect(target.model.testcase.settings.browser).not.toHaveProperty("timezone");
  expect(target.model.testcase.settings.browser).not.toHaveProperty("user_agent");
  expect(target.model.testcase.settings.measures).toBe(changed.measures);

  expect(target.undo()).toBe(true);
  expect(target.model.testcase.settings).toBe(changed);
  expect(target.undo()).toBe(true);
  expect(target.model.testcase.settings).toBe(before);
  expect(target.redo()).toBe(true);
  expect(target.model.testcase.settings).toBe(changed);
});

test("a value that is not valid is refused with a sentence that says what is accepted", () => {
  const target = editor();
  const viewport =
    "The width and the height of the viewport are whole numbers of pixels, 1 or more: for example 1280 and 720.";
  expect(refusal(target, { browser: { viewport: { width: 0, height: 800 } } })).toBe(viewport);
  expect(refusal(target, { browser: { viewport: { width: 1280, height: 600.5 } } })).toBe(viewport);
  const scale =
    "The device scale factor must be a number above 0: 1 for a common screen, 2 for a high-density one.";
  expect(refusal(target, { browser: { device_scale_factor: 0 } })).toBe(scale);
  expect(refusal(target, { browser: { device_scale_factor: -1 } })).toBe(scale);
  expect(refusal(target, { browser: { locale: "en_US" } })).toBe(
    "The locale is not a language tag: write one such as en-US or it-IT.",
  );
  expect(refusal(target, { browser: { timezone: "Mars/Base" } })).toBe(
    "The time zone is not known: write a name such as Europe/Rome or America/New_York.",
  );
  const credentials = (origin: string) => ({
    browser: { http_credentials: { username: "admin", password_parameter: "password", origin } },
  });
  expect(refusal(target, credentials("https://Intranet.example.com/login"))).toBe(
    "The origin of the HTTP credentials is only a scheme, a host and a port: write https://intranet.example.com.",
  );
  expect(refusal(target, credentials("intranet"))).toBe(
    "The origin of the HTTP credentials is a scheme, a host and a port when needed, for example https://intranet.example.com:8443.",
  );
  // What the schema refuses without a sentence of its own: an empty text, a value not listed.
  expect(refusal(target, { browser: { user_agent: "" } })).toContain("/browser/user_agent");
  const engine = { engine: "opera" } as unknown as NonNullable<SettingsChanges["browser"]>;
  expect(refusal(target, { browser: engine })).toContain("/browser/engine");
  // A required setting cannot be taken away.
  const required = { engine: null } as unknown as NonNullable<SettingsChanges["browser"]>;
  expect(refusal(target, { browser: required })).toContain("engine");
  expect(target.canUndo).toBe(false);
});

test("the password of the HTTP credentials is a secret parameter of the test case", () => {
  const target = editor();
  expect(
    refusal(target, {
      browser: { http_credentials: { username: "admin", password_parameter: "nothing" } },
    }),
  ).toBe(
    "The password of the HTTP credentials names nothing, which is not a parameter of the test case. Choose a secret parameter, or add one first.",
  );
  expect(
    refusal(target, {
      browser: { http_credentials: { username: "admin", password_parameter: "base_url" } },
    }),
  ).toBe(
    "The password of the HTTP credentials must be a secret parameter, and base_url is of type string. Choose a secret parameter, or add one first.",
  );
  expect(
    target.execute(
      update({
        browser: {
          http_credentials: {
            username: "admin",
            password_parameter: "password",
            origin: "https://intranet.example.com:8443",
          },
        },
      }),
    ).ok,
  ).toBe(true);
  valid(target);

  // A new name of the parameter follows into the settings; a removal is refused while they use it.
  expect(
    target.execute({
      type: "update_parameter",
      parameter: "password",
      changes: { name: "intranet_password" },
    }).ok,
  ).toBe(true);
  expect(target.model.testcase.settings.browser.http_credentials).toEqual({
    username: "admin",
    password_parameter: "intranet_password",
    origin: "https://intranet.example.com:8443",
  });
  target.execute({ type: "remove_nodes", graph: { kind: "event", id: "main" }, nodes: ["n3"] });
  const removal = target.execute({ type: "remove_parameter", parameter: "intranet_password" });
  expect(removal).toMatchObject({ ok: false, reason: "parameter_in_use" });

  // Another change of the settings is not refused for credentials it does not touch.
  expect(target.execute(update({ artifacts: { video: "always" } })).ok).toBe(true);
  // Without the credentials the parameter can go.
  expect(
    target.execute(update({ browser: { http_credentials: null } }), {
      type: "remove_parameter",
      parameter: "intranet_password",
    }).ok,
  ).toBe(true);
  expect(target.model.testcase.settings.browser).not.toHaveProperty("http_credentials");
  valid(target);
});
