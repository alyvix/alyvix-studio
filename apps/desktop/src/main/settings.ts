// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The settings of the user: one JSON file in the user data folder of Studio, which the user may
// also edit by hand. Every value is checked against the schema of its setting when the file is
// read; a value that is missing or not valid is read as its default, and the rest of the file is
// still used.

import { randomUUID } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import { open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { Validator } from "@cfworker/json-schema";
import {
  HostError,
  SETTING_DEFINITIONS,
  type JsonObject,
  type JsonValue,
} from "@alyvix/editor-ui/host";

export const SETTINGS_FILE_NAME = "settings.json";

/** How long the file must stay quiet before it is read again: an editor may write it in steps. */
const RELOAD_DELAY_MS = 100;

const settings = [...SETTING_DEFINITIONS].map(([name, definition]) => {
  const [section = "", key = ""] = name.split(".");
  const validator = new Validator(definition.schema, "2020-12");
  return { name, section, key, fallback: definition.default, validator };
});

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The value of every setting in the content of a settings file: its own when valid, else the default. */
export function effectiveSettings(file: JsonObject): JsonObject {
  const values: JsonObject = {};
  for (const { name, section, key, fallback, validator } of settings) {
    const sectionValues = file[section];
    const value = isObject(sectionValues) ? sectionValues[key] : undefined;
    values[name] = value !== undefined && validator.validate(value).valid ? value : fallback;
  }
  return values;
}

/**
 * The content of a settings file with `changes` made, by dotted name; null removes a value, so
 * that its default applies. Everything else of the file stays as it is, keys that Studio does
 * not know included.
 */
export function withChanges(file: JsonObject, changes: JsonObject): JsonObject {
  const next = { ...file };
  for (const [name, value] of Object.entries(changes)) {
    const [section = "", key = ""] = name.split(".");
    const current = next[section];
    const sectionValues: JsonObject = isObject(current) ? { ...current } : {};
    if (value === null) Reflect.deleteProperty(sectionValues, key);
    else sectionValues[key] = value;
    if (Object.keys(sectionValues).length > 0) next[section] = sectionValues;
    else Reflect.deleteProperty(next, section);
  }
  return next;
}

/**
 * The content of the settings file: empty when there is none, null when it cannot be read or is
 * not a JSON object. The reason goes to the log; the user sees the defaults.
 */
async function readSettingsFile(file: string): Promise<JsonObject | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    console.error("The settings file cannot be read; the defaults are used.", error);
    return null;
  }
  try {
    const content: unknown = JSON.parse(text);
    if (isObject(content)) return content;
  } catch (error) {
    console.error("The settings file is not valid JSON; the defaults are used.", error);
    return null;
  }
  console.error("The settings file does not hold a JSON object; the defaults are used.");
  return null;
}

/** Writes the whole file or nothing: a crash leaves the old file or the new one, never half. */
async function writeAtomically(file: string, text: string): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx");
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await replace(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** How often a file is tried again, and the first pause in milliseconds; each pause is longer. */
const REPLACE_TRIES = 10;
const REPLACE_PAUSE_MS = 20;

/**
 * Puts one file in the place of another. Windows refuses this while another program has the old
 * file open (a virus scanner, an editor, Studio itself reading it after a change), so it is tried
 * again for about a second.
 */
async function replace(source: string, target: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(source, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const inUse = code === "EPERM" || code === "EACCES" || code === "EBUSY";
      if (!inUse || attempt === REPLACE_TRIES) throw error;
      await pause(attempt * REPLACE_PAUSE_MS);
    }
  }
}

export class SettingsStore {
  readonly #file: string;
  readonly #changed: (changes: JsonObject) => void;
  #values: JsonObject;
  #writing: Promise<void> = Promise.resolve();
  #watcher: FSWatcher | undefined;
  #reloadTimer: NodeJS.Timeout | undefined;

  private constructor(file: string, values: JsonObject, changed: (changes: JsonObject) => void) {
    this.#file = file;
    this.#values = values;
    this.#changed = changed;
  }

  /**
   * Reads the settings file of `folder` and watches it. `changed` gets the new values of the
   * settings that changed, also when the file was edited by hand.
   */
  static async open(
    folder: string,
    changed: (changes: JsonObject) => void,
  ): Promise<SettingsStore> {
    const file = join(folder, SETTINGS_FILE_NAME);
    const store = new SettingsStore(
      file,
      effectiveSettings((await readSettingsFile(file)) ?? {}),
      changed,
    );
    // The folder is watched, not the file: saving by renaming replaces the file.
    store.#watcher = watch(folder, (_event, name) => {
      if (name !== null && name !== SETTINGS_FILE_NAME) return;
      clearTimeout(store.#reloadTimer);
      store.#reloadTimer = setTimeout(() => void store.#reload(), RELOAD_DELAY_MS);
    });
    store.#watcher.on("error", (error) =>
      console.error("Changes of the settings file are not seen any more.", error),
    );
    return store;
  }

  /** The value of every setting, by dotted name. */
  get values(): JsonObject {
    return this.#values;
  }

  /** Writes changes already checked against the schemas; null brings a setting to its default. */
  write(changes: JsonObject): Promise<void> {
    // One write at a time, each on the file as the one before left it.
    const done = this.#writing.then(() => this.#write(changes));
    this.#writing = done.catch(() => undefined);
    return done;
  }

  close(): void {
    clearTimeout(this.#reloadTimer);
    this.#watcher?.close();
  }

  async #write(changes: JsonObject): Promise<void> {
    // Read again just before writing, so that what the user changed by hand is kept.
    const file = await readSettingsFile(this.#file);
    if (file === null) {
      throw new HostError(
        "settings_file_invalid",
        "The settings file has an error. Correct it or delete it, then try again.",
      );
    }
    const next = withChanges(file, changes);
    try {
      await writeAtomically(this.#file, `${JSON.stringify(next, null, 2)}\n`);
    } catch (error) {
      console.error("The settings file could not be written.", error);
      throw new HostError(
        "settings_not_saved",
        "Studio could not save the settings file. Close any program that has it open, then try again.",
      );
    }
    this.#update(effectiveSettings(next));
  }

  async #reload(): Promise<void> {
    this.#update(effectiveSettings((await readSettingsFile(this.#file)) ?? {}));
  }

  #update(values: JsonObject): void {
    const changes: JsonObject = {};
    for (const [name, value] of Object.entries(values)) {
      if (!sameValue(value, this.#values[name])) changes[name] = value;
    }
    this.#values = values;
    if (Object.keys(changes).length > 0) this.#changed(changes);
  }
}

function sameValue(left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
