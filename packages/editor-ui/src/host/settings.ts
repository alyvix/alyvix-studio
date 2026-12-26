// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { CUSTOM_PROVIDER, PROVIDER_PRESETS } from "./assistant-providers.js";
import type { JsonValue } from "./json.js";

/** One setting: the JSON schema of its value, and the value used when there is no valid one. */
export interface SettingDefinition {
  readonly schema: object;
  readonly default: JsonValue;
  /** Only the host writes it: a request of a window to change it is refused. */
  readonly hostOnly?: boolean;
}

// An empty string, or a path that starts at the root of a drive, a share or the file system.
const ABSOLUTE_PATH_OR_EMPTY = "^$|^(?:/|[A-Za-z]:[\\\\/]|\\\\\\\\)";

const PANEL_SIZE = { type: "number", minimum: 0, maximum: 10000 };

/** The most assistants a user sets up. */
export const MAX_ASSISTANTS = 20;

/**
 * One assistant the user set up. Its key is in the vault of the host, never here. `name`,
 * `protocol` and `base_url` belong to a provider of its own (`custom`); the host checks that
 * address again before any request.
 */
const ASSISTANT_SETUP = {
  type: "object",
  properties: {
    id: {
      type: "string",
      pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    },
    provider: { enum: [...PROVIDER_PRESETS.map(({ id }) => id), CUSTOM_PROVIDER] },
    name: { type: "string", pattern: "^\\S(.*\\S)?$", maxLength: 64 },
    protocol: { enum: ["openai", "anthropic"] },
    base_url: { type: "string", pattern: "^https?://", maxLength: 2048 },
    // Empty until the user chose a model from the list of the provider.
    model: { type: "string", pattern: "^\\S*$", maxLength: 256 },
    effort: { enum: ["default", "low", "medium", "high"] },
  },
  required: ["id", "provider", "model", "effort"],
  additionalProperties: false,
} as const;

/**
 * The settings of the user, by section and name, as they are written in the settings file. A new
 * setting is one more entry here: hosts check the file and every change against these schemas.
 */
export const SETTINGS = {
  appearance: {
    theme: { schema: { enum: ["light", "dark", "system"] }, default: "system" },
  },
  editor: {
    /** The small map of the graph in a corner of the canvas. */
    minimap: { schema: { type: "boolean" }, default: true },
    /**
     * The sizes of the panels around the canvas in CSS pixels: the width of the left and of the
     * right one, the height of the bottom one, the width of the panel of the assistant when it
     * is open. 0 hides a panel.
     */
    panels: {
      schema: {
        type: "object",
        properties: {
          left: PANEL_SIZE,
          right: PANEL_SIZE,
          bottom: PANEL_SIZE,
          assistant: PANEL_SIZE,
        },
        additionalProperties: false,
      },
      default: { left: 256, right: 352, bottom: 192, assistant: 384 },
    },
    /**
     * Keys the user chose for actions of the editor, by action; an action that is not here has
     * its default key (`DEFAULT_SHORTCUTS` of the editor).
     */
    shortcuts: {
      schema: {
        type: "object",
        maxProperties: 100,
        additionalProperties: { type: "string", minLength: 1, maxLength: 64 },
      },
      default: {},
    },
  },
  recorder: {
    /** A group of the new nodes for each page of the site; else they stay flat. */
    group_by_page: { schema: { type: "boolean" }, default: false },
    /** A definition screenshot for each recorded action. */
    screenshots: { schema: { type: "boolean" }, default: true },
  },
  updates: {
    /** The host looks for a newer version of Studio at start (`UpdateAccess`). */
    check: { schema: { type: "boolean" }, default: true },
  },
  runtime: {
    /** The Python interpreter of an environment where the alyvix package is installed. */
    python: {
      schema: { type: "string", maxLength: 4096, pattern: ABSOLUTE_PATH_OR_EMPTY },
      default: "",
    },
  },
  debug: {
    /**
     * The IDE that opens a code file when a debug run stops on one of its lines. `folder`: no
     * IDE, the file is shown in its folder. The program that the operating system has for a
     * Python file is not offered: on Windows it is often Python itself, which would run the file.
     */
    ide: {
      schema: { enum: ["folder", "vscode", "cursor", "pycharm", "other"] },
      default: "folder",
    },
    /**
     * The command of the IDE `other`: a program and its arguments, where `{file}`, `{line}`,
     * `{workspace}` and `{port}` stand for the stop.
     */
    ide_command: { schema: { type: "string", maxLength: 1024 }, default: "" },
    /**
     * The program of each IDE that Studio knows, when the user chose it. Empty: the program
     * that the host finds on the computer (`SettingsAccess.foundIdeProgram`).
     */
    vscode_program: {
      schema: { type: "string", maxLength: 4096, pattern: ABSOLUTE_PATH_OR_EMPTY },
      default: "",
    },
    cursor_program: {
      schema: { type: "string", maxLength: 4096, pattern: ABSOLUTE_PATH_OR_EMPTY },
      default: "",
    },
    pycharm_program: {
      schema: { type: "string", maxLength: 4096, pattern: ABSOLUTE_PATH_OR_EMPTY },
      default: "",
    },
  },
  assistant: {
    /**
     * The assistants the user set up, in the order of the user. Only the host changes it, with
     * the key it keeps in its vault: a window cannot write it.
     */
    list: {
      schema: { type: "array", maxItems: MAX_ASSISTANTS, items: ASSISTANT_SETUP },
      default: [],
      hostOnly: true,
    },
  },
  // The rendering of large graphs. A wrong value here can make a large graph slow.
  advanced: {
    /**
     * Below `far_view_zoom` a graph of more than `far_view_nodes` nodes is drawn without its
     * texts, pictures and data edges.
     */
    far_view: { schema: { type: "boolean" }, default: true },
    far_view_nodes: { schema: { type: "integer", minimum: 0 }, default: 200 },
    far_view_zoom: { schema: { type: "number", exclusiveMinimum: 0, maximum: 1 }, default: 0.35 },
    /** At a working zoom, only the nodes on screen are in the page. */
    only_visible_nodes: { schema: { type: "boolean" }, default: true },
    /** In the far view, every node stays in the page. */
    far_view_keeps_all_nodes: { schema: { type: "boolean" }, default: true },
  },
} as const satisfies Record<string, Record<string, SettingDefinition>>;

type Sections = typeof SETTINGS;

/** The dotted name of a setting, for example `appearance.theme`. */
export type SettingName = {
  [Section in keyof Sections]: `${Section}.${keyof Sections[Section] & string}`;
}[keyof Sections];

/** Every setting by its dotted name. */
export const SETTING_DEFINITIONS: ReadonlyMap<SettingName, SettingDefinition> = new Map(
  Object.entries(SETTINGS).flatMap(([section, settings]) =>
    Object.entries(settings).map(([name, definition]): [SettingName, SettingDefinition] => [
      `${section}.${name}` as SettingName,
      definition,
    ]),
  ),
);
