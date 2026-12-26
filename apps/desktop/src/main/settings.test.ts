// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdtemp, open as openFile, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { JsonObject } from "@alyvix/editor-ui/host";
import { effectiveSettings, SETTINGS_FILE_NAME, SettingsStore, withChanges } from "./settings.js";

const DEFAULTS = {
  "appearance.theme": "system",
  "editor.minimap": true,
  "editor.panels": { left: 256, right: 352, bottom: 192, assistant: 384 },
  "editor.shortcuts": {},
  "recorder.group_by_page": false,
  "recorder.screenshots": true,
  "updates.check": true,
  "runtime.python": "",
  "debug.ide": "folder",
  "debug.ide_command": "",
  "debug.vscode_program": "",
  "debug.cursor_program": "",
  "debug.pycharm_program": "",
  "advanced.far_view": true,
  "advanced.far_view_nodes": 200,
  "advanced.far_view_zoom": 0.35,
  "advanced.only_visible_nodes": true,
  "advanced.far_view_keeps_all_nodes": true,
  "assistant.list": [],
};

test("the list of assistants takes only what the settings know, never a key", () => {
  const assistant = {
    id: "0f8fad5b-d9cb-469f-a165-70867728950e",
    provider: "zai",
    model: "glm-5.4",
    effort: "high",
  };
  expect(effectiveSettings({ assistant: { list: [assistant] } })["assistant.list"]).toEqual([
    assistant,
  ]);
  for (const wrong of [
    { ...assistant, key: "secret" },
    { ...assistant, provider: "elsewhere" },
    { ...assistant, id: "../vault" },
    { ...assistant, model: "two words" },
    { ...assistant, provider: "custom", base_url: "ftp://ai.example.com" },
  ]) {
    expect(effectiveSettings({ assistant: { list: [wrong] } })["assistant.list"]).toEqual([]);
  }
});

test("a missing or wrong value is read as its default, and the rest of the file is used", () => {
  expect(effectiveSettings({})).toEqual(DEFAULTS);
  expect(
    effectiveSettings({
      appearance: { theme: "blue" },
      runtime: { python: "/opt/alyvix/bin/python" },
      advanced: { far_view: false, far_view_zoom: 7, only_visible_nodes: "no" },
    }),
  ).toEqual({
    ...DEFAULTS,
    "runtime.python": "/opt/alyvix/bin/python",
    "advanced.far_view": false,
  });
  expect(effectiveSettings({ advanced: [false] })).toEqual(DEFAULTS);
  expect(effectiveSettings({ advanced: { far_view_nodes: 0 } })["advanced.far_view_nodes"]).toBe(0);
  for (const wrong of [-1, 12.5, "200"]) {
    expect(effectiveSettings({ advanced: { far_view_nodes: wrong } })).toEqual(DEFAULTS);
  }
});

test("a change keeps every other key of the file; null removes a value and an empty section", () => {
  const file = {
    $comment: "mine",
    appearance: { theme: "dark", my_note: 1 },
    advanced: { far_view: false },
  };
  expect(
    withChanges(file, {
      "appearance.theme": "light",
      "advanced.far_view": null,
      "runtime.python": "C:\\envs\\a\\python.exe",
    }),
  ).toEqual({
    $comment: "mine",
    appearance: { theme: "light", my_note: 1 },
    runtime: { python: "C:\\envs\\a\\python.exe" },
  });
  expect(withChanges({ advanced: "broken" }, { "advanced.far_view": false })).toEqual({
    advanced: { far_view: false },
  });
});

let folder: string;
let store: SettingsStore | undefined;
const heard: JsonObject[] = [];
const settingsFile = (): string => join(folder, SETTINGS_FILE_NAME);

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "studio-settings-"));
  heard.length = 0;
});

afterEach(async () => {
  store?.close();
  store = undefined;
  await rm(folder, { recursive: true, force: true });
});

async function open(): Promise<SettingsStore> {
  store = await SettingsStore.open(folder, (changes) => heard.push(changes));
  return store;
}

test("without a file every setting has its default, and a write creates the file", async () => {
  const settings = await open();
  expect(settings.values).toEqual(DEFAULTS);
  await settings.write({ "appearance.theme": "dark" });
  expect(JSON.parse(await readFile(settingsFile(), "utf8"))).toEqual({
    appearance: { theme: "dark" },
  });
  expect(settings.values["appearance.theme"]).toBe("dark");
  expect(heard).toEqual([{ "appearance.theme": "dark" }]);
  // Nothing of the write is left next to the file.
  expect(await readdir(folder)).toEqual([SETTINGS_FILE_NAME]);
});

test("a write keeps what the user wrote by hand, and null brings the default back", async () => {
  await writeFile(
    settingsFile(),
    JSON.stringify({ appearance: { theme: "light", later: "x" }, advanced: { far_view: false } }),
  );
  const settings = await open();
  expect(settings.values["advanced.far_view"]).toBe(false);
  await settings.write({ "advanced.far_view": null, "advanced.far_view_zoom": 0.5 });
  expect(JSON.parse(await readFile(settingsFile(), "utf8"))).toEqual({
    appearance: { theme: "light", later: "x" },
    advanced: { far_view_zoom: 0.5 },
  });
  expect(heard).toEqual([{ "advanced.far_view": true, "advanced.far_view_zoom": 0.5 }]);
});

test("a change made by hand is noticed and told", async () => {
  await open();
  await writeFile(settingsFile(), JSON.stringify({ appearance: { theme: "dark" } }));
  await expect.poll(() => heard).toEqual([{ "appearance.theme": "dark" }]);
});

test("a file that is not JSON gives the defaults and is not overwritten", async () => {
  await writeFile(settingsFile(), "{ appearance: ");
  const settings = await open();
  expect(settings.values).toEqual(DEFAULTS);
  await expect(settings.write({ "appearance.theme": "dark" })).rejects.toMatchObject({
    code: "settings_file_invalid",
  });
  expect(await readFile(settingsFile(), "utf8")).toBe("{ appearance: ");
});

test("a write waits while another program has the file open", async () => {
  const settings = await open();
  await settings.write({ "appearance.theme": "dark" });
  // Windows does not let a file be replaced while it is open; elsewhere this changes nothing.
  const reader = await openFile(settingsFile(), "r");
  const written = settings.write({ "advanced.far_view": false });
  try {
    await pause(60);
  } finally {
    await reader.close();
  }
  await written;
  expect(JSON.parse(await readFile(settingsFile(), "utf8"))).toEqual({
    appearance: { theme: "dark" },
    advanced: { far_view: false },
  });
});
