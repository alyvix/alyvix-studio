// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the window and the main process say to each other. The main process checks every request
// against the schema of its channel before it does anything.

import {
  SETTING_DEFINITIONS,
  SETTINGS,
  type AssistantEvent,
  type AssistantModel,
  type AssistantRequest,
  type AssistantSetup,
  type AssistantSetupFields,
  type BrowserState,
  type UpdateNotice,
  type ExecutionSaved,
  type FoundRecoveryCopy,
  type JsonObject,
  type RevisionGraph,
  type RunFile,
  type RunSecret,
  type RuntimeInterpreter,
  type SecretKey,
  type ServerCopy,
  type ServerExecution,
  type ServerProfile,
  type ServerProfileFields,
  type ServerRunPage,
  type ServerRunRequest,
  type ServerTestcase,
  type SessionCloseReason,
  type TestCaseLocation,
  type UnsavedAnswer,
  type VaultState,
} from "@alyvix/editor-ui/host";

/** The requests of the window, by channel: what is sent and what comes back. */
export interface HostRequests {
  "testcases.pick_to_open": { payload: Record<string, never>; value: TestCaseLocation | null };
  "testcases.pick_script": { payload: Record<string, never>; value: TestCaseLocation | null };
  /**
   * A file that the user dropped on the window. Only the preload script sends it, with the path of
   * the dropped file: `invoke` of the window refuses this channel (`DROPPED_CHANNEL`).
   */
  "testcases.dropped": { payload: { path: string }; value: TestCaseLocation | null };
  /** The file that this window was opened for: a test case that the user opened with Studio. */
  "testcases.given_file": { payload: Record<string, never>; value: TestCaseLocation | null };
  "testcases.pick_to_save": { payload: { suggestedName: string }; value: TestCaseLocation | null };
  /** `path`: the report of the last run of this window. False when the user cancelled. */
  "testcases.save_report": { payload: { path: string }; value: boolean };
  "testcases.display_name": { payload: { path: string }; value: string };
  "testcases.ask_about_changes": { payload: Record<string, never>; value: UnsavedAnswer };
  /** The answer to a message on `SAVE_CHANNEL`: whether the test case is saved now. */
  "testcases.save_done": { payload: { saved: boolean }; value: null };
  "testcases.set_unsaved": { payload: { unsaved: boolean }; value: null };
  "runtime.start": { payload: Record<string, never>; value: { session: string } };
  "runtime.request": {
    payload: { session: string; method: string; params: JsonObject };
    value: JsonObject;
  };
  "runtime.start_run": {
    payload: {
      session: string;
      method: "run" | "debug";
      params: JsonObject;
      secrets: Record<string, RunSecret>;
      /** For each file parameter, the id of a file that `runtime.pick_run_file` gave. */
      files: Record<string, string>;
    };
    value: JsonObject;
  };
  "runtime.pick_run_file": { payload: Record<string, never>; value: RunFile | null };
  "runtime.interpreter": { payload: Record<string, never>; value: RuntimeInterpreter };
  /** A picture that the runtime of the session named, as a `data:image/png;base64,` address. */
  "runtime.read_picture": { payload: { session: string; path: string }; value: string };
  /**
   * The address where the window plays a video of the report that the session loaded last, by
   * the name of the artifact (`video.webm`). The main process serves the file there.
   */
  "runtime.video_address": { payload: { session: string; name: string }; value: string };
  "runtime.close": { payload: { session: string }; value: null };
  /**
   * Writes the code files into the workspace of the test case of the session, and opens `file`
   * there at `line` in the IDE of the settings.
   */
  "runtime.open_in_ide": {
    payload: { session: string; code: Record<string, string>; file: string; line: number };
    value: null;
  };
  /**
   * Installs the Python packages of the test case file that the session loaded or saved last,
   * after the user said yes in a question of the main process.
   */
  "runtime.install_packages": { payload: { session: string }; value: null };
  /** Ends the install of the packages of the session, when one is going on. */
  "runtime.cancel_install": { payload: { session: string }; value: null };
  /** Resolves once the browser of web pages is there; the state comes on `BROWSER_CHANNEL`. */
  "browser.ensure": { payload: Record<string, never>; value: null };
  "browser.cancel": { payload: Record<string, never>; value: null };
  "updates.current": { payload: Record<string, never>; value: UpdateNotice | null };
  "updates.install": { payload: Record<string, never>; value: null };
  "updates.open_release_page": { payload: Record<string, never>; value: null };
  "updates.later": { payload: Record<string, never>; value: null };
  /** Shows the folder of the log file in the file manager of the system. */
  "logs.open_folder": { payload: Record<string, never>; value: null };
  "settings.read": { payload: Record<string, never>; value: JsonObject };
  "settings.write": { payload: { changes: JsonObject }; value: null };
  /** The program that the main process finds for a known IDE; an empty text when it finds none. */
  "settings.found_ide_program": {
    payload: { ide: "vscode" | "cursor" | "pycharm" };
    value: string;
  };
  "clipboard.read_text": { payload: Record<string, never>; value: string };
  "clipboard.write_text": { payload: { text: string }; value: null };
  "recovery.keep": {
    payload: {
      name: string;
      /** A file that a dialog of the main process gave to this window. */
      path?: string;
      testcase: JsonObject;
      layout: JsonObject;
      code: Record<string, string>;
      requirements?: string;
    };
    value: null;
  };
  "recovery.find": { payload: Record<string, never>; value: FoundRecoveryCopy | null };
  "recovery.discard": { payload: Record<string, never>; value: null };
  /** The answer to a message on `KEEP_CHANNEL`: the copy of the window is written, if it has one. */
  "recovery.kept": { payload: Record<string, never>; value: null };
  /** A window names only the secrets of the parameters of test cases. */
  "secrets.store": { payload: SecretKey & { value: string }; value: null };
  "secrets.has": { payload: SecretKey; value: boolean };
  "secrets.remove": { payload: SecretKey; value: null };
  "secrets.state": { payload: Record<string, never>; value: VaultState };
  "secrets.unlock": { payload: { passphrase: string }; value: null };
  /** Deletes the vault after the user said yes in a question of the main process. */
  "secrets.reset": { payload: Record<string, never>; value: null };
  "servers.profiles": { payload: Record<string, never>; value: ServerProfile[] };
  "servers.save_profile": { payload: ServerProfileFields; value: null };
  "servers.remove_profile": { payload: { profile: string }; value: null };
  /** `token`: the personal access token the user typed, for a profile with that method. */
  "servers.sign_in": { payload: { profile: string; token?: string }; value: null };
  "servers.cancel_sign_in": { payload: { profile: string }; value: null };
  "servers.sign_out": { payload: { profile: string }; value: null };
  "servers.forget_certificate": { payload: { profile: string }; value: null };
  // The test cases of a server: the window names a profile and a test case, never an address.
  "servers.testcases": { payload: { profile: string }; value: ServerTestcase[] };
  "servers.open_testcase": {
    payload: { profile: string; testcaseId: string; edit: boolean };
    value: ServerCopy;
  };
  "servers.new_copy": { payload: Record<string, never>; value: string };
  /** `path`: a file that `servers.new_copy` gave to this window. */
  "servers.create_testcase": {
    payload: { profile: string; name: string; path: string };
    value: ServerCopy;
  };
  /** `path`: a file that `servers.new_copy` gave to this window; `name`: rename it first. */
  "servers.save_as_revision": {
    payload: { profile: string; testcaseId: string; headId: string; path: string; name?: string };
    value: ServerCopy;
  };
  "servers.save_testcase": { payload: { onTop: boolean }; value: ServerCopy };
  "servers.newer_graph": { payload: Record<string, never>; value: RevisionGraph };
  "servers.set_execution": { payload: ServerExecution; value: ExecutionSaved };
  // The runs of the open test case of the window on its server.
  "servers.runs": { payload: { offset: number }; value: ServerRunPage };
  /** The report file of a run, which the runtime of the window may load as a file of a dialog. */
  "servers.open_run": { payload: { runId: string }; value: string };
  "servers.close_run": { payload: Record<string, never>; value: null };
  "servers.locations": { payload: Record<string, never>; value: string[] };
  /** The id of the request of the run. */
  "servers.run_once": { payload: { location?: string }; value: string };
  "servers.run_request": { payload: { requestId: string }; value: ServerRunRequest };
  "servers.close_testcase": { payload: Record<string, never>; value: null };
  /** The models of assistants that the user set up. */
  "assistant.models": { payload: Record<string, never>; value: AssistantModel[] };
  /**
   * Sends a request to a model. `request` is a number the window chose for it, unique in the
   * window: the answer comes on `ASSISTANT_CHANNEL` with it.
   */
  "assistant.request": { payload: AssistantRequest & { request: number }; value: null };
  /** Cancels a request of the window: nothing more of its answer comes. */
  "assistant.cancel": { payload: { request: number }; value: null };
  /** The assistants the user set up, with whether the main process keeps a key for each. */
  "assistant.setups": { payload: Record<string, never>; value: AssistantSetup[] };
  /**
   * Adds or changes an assistant; `key`: the key the user typed, which goes into the vault and
   * never comes back. The id of the assistant comes back.
   */
  "assistant.save": {
    payload: { setup: AssistantSetupFields & { id?: string }; key?: string };
    value: string;
  };
  /** Removes an assistant and its key, after the user said yes in a question of the main process. */
  "assistant.remove": { payload: { id: string }; value: null };
  /** The models the provider of an assistant lists; null when it lists none. */
  "assistant.provider_models": { payload: { id: string }; value: string[] | null };
  /** One tiny request to the provider of an assistant. */
  "assistant.test": { payload: { id: string }; value: null };
  /** Opens the page of a provider where a user makes a key, in the browser of the system. */
  "assistant.open_key_page": { payload: { provider: string }; value: null };
}

export type HostChannel = keyof HostRequests;

const sessionId = { type: "string", format: "uuid" } as const;

/** The longest text that goes to the clipboard: far more than any copied graph. */
const MAX_CLIPBOARD_TEXT = 20_000_000;

/**
 * The name of a code file in a test case, as the runtime has it (`CODE_FILE`): a Python file
 * of `code` or `code/lib`, or the settings of pytest, `code/pytest.ini`.
 */
export const CODE_FILE_PATTERN = "^code/((lib/)?[A-Za-z0-9_]+\\.py|pytest\\.ini)$";

/** The name of a Python file of the code: the files that have lines to stop on. */
export const PYTHON_FILE_PATTERN = "^code/(lib/)?[A-Za-z0-9_]+\\.py$";

/** The largest code file that goes into or comes back from the workspace of a test case. */
export const MAX_CODE_FILE_BYTES = 1024 * 1024;

/** The most code files that the window gives for the IDE at once. */
const MAX_CODE_FILES = 500;

const codeFile = { type: "string", pattern: CODE_FILE_PATTERN } as const;

/** The name of a video in a report: the runtime stores one for each page, at most 99. */
const VIDEO_NAME_PATTERN = "^video(-[0-9]{1,2})?\\.webm$";

/** A recovery copy as the window sends it; the main process adds when it was written. */
export const RECOVERY_COPY_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string", maxLength: 255 },
    path: { type: "string", minLength: 1 },
    testcase: { type: "object" },
    layout: { type: "object" },
    code: { type: "object", additionalProperties: { type: "string" } },
    // Missing in copies of a version of Studio that did not keep the list.
    requirements: { type: "string" },
  },
  required: ["name", "testcase", "layout", "code"],
  additionalProperties: false,
} as const;

/**
 * A secret of the vault that a window may name: a secret parameter of a test case, by the id of
 * the test case and the name of the parameter. The tokens of the servers are out of its reach.
 */
const parameterSecret = {
  scope: { type: "string", pattern: "^parameter:[0-9A-Fa-f-]{1,64}$" },
  name: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$", maxLength: 64 },
} as const;

/** The name, address and tenant of a server profile, as a window sends them. */
export const PROFILE_FIELDS_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string", pattern: "^\\S(.*\\S)?$", maxLength: 64 },
    url: { type: "string", minLength: 1, maxLength: 2048 },
    // The name of a tenant is a part of the addresses of the API.
    tenant: { type: "string", pattern: "^[^/\\\\\\u0000-\\u001f]+$", maxLength: 255 },
    method: { enum: ["token", "identity_provider"] },
  },
  required: ["name", "url", "tenant", "method"],
  additionalProperties: false,
} as const;

/**
 * The name of a test case on a server, as the server takes it: 1 to 100 characters, with no
 * slash, backslash or control character.
 */
const TESTCASE_NAME_SCHEMA = {
  type: "string",
  pattern: "^[^/\\\\\\u0000-\\u001f\\u007f-\\u009f]+$",
  maxLength: 100,
} as const;

/** The label of a place of a server where test cases run, as the server takes it. */
export const LOCATION_PATTERN = "^[A-Za-z0-9._-]{1,64}$";

/** The largest `offset` of a list of a server. */
const MAX_OFFSET = 4_294_967_295;

/** The longest interval between two runs on a server that Studio offers: one year. */
const MAX_INTERVAL_MINUTES = 366 * 24 * 60;

/** The longest secret a window stores, and the longest passphrase of the vault. */
const MAX_SECRET_LENGTH = 65_536;
const MAX_PASSPHRASE_LENGTH = 1024;

const onlyProfile = {
  type: "object",
  properties: { profile: PROFILE_FIELDS_SCHEMA.properties.name },
  required: ["profile"],
  additionalProperties: false,
} as const;

const noProperties = { type: "object", additionalProperties: false } as const;
const onlySession = {
  type: "object",
  properties: { session: sessionId },
  required: ["session"],
  additionalProperties: false,
} as const;

/** The number of a request of an assistant, which the window chose. */
const assistantRequestId = {
  type: "integer",
  minimum: 1,
  maximum: Number.MAX_SAFE_INTEGER,
} as const;

/** The longest text of one message of a conversation with an assistant. */
export const MAX_ASSISTANT_TEXT = 1_000_000;
/**
 * The largest state of an assistant message as JSON text: the thinking of a model that goes back
 * to it. The main process measures it; the schema only says that it is an object.
 */
export const MAX_ASSISTANT_STATE = 2_000_000;
/** The most messages of a conversation, and the most tools, that go to an assistant at once. */
export const MAX_ASSISTANT_MESSAGES = 5000;
const MAX_ASSISTANT_TOOLS = 200;

const assistantToolCall = {
  type: "object",
  properties: {
    id: { type: "string", minLength: 1, maxLength: 256 },
    name: { type: "string", minLength: 1, maxLength: 128 },
    input: { type: "object" },
  },
  required: ["id", "name", "input"],
  additionalProperties: false,
} as const;

/** A request of the window to an assistant: the messages, the tools and the instructions. */
const ASSISTANT_REQUEST_SCHEMA = {
  type: "object",
  properties: {
    request: assistantRequestId,
    model: { type: "string", minLength: 1, maxLength: 256 },
    instructions: { type: "string", maxLength: MAX_ASSISTANT_TEXT },
    messages: {
      type: "array",
      maxItems: MAX_ASSISTANT_MESSAGES,
      items: {
        oneOf: [
          {
            type: "object",
            properties: {
              role: { const: "user" },
              text: { type: "string", maxLength: MAX_ASSISTANT_TEXT },
            },
            required: ["role", "text"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: {
              role: { const: "assistant" },
              text: { type: "string", maxLength: MAX_ASSISTANT_TEXT },
              toolCalls: { type: "array", maxItems: MAX_ASSISTANT_TOOLS, items: assistantToolCall },
              state: { type: "object", maxProperties: 8 },
            },
            required: ["role", "text", "toolCalls"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: {
              role: { const: "tool" },
              callId: assistantToolCall.properties.id,
              content: { type: "string", maxLength: MAX_ASSISTANT_TEXT },
              error: { type: "boolean" },
            },
            required: ["role", "callId", "content", "error"],
            additionalProperties: false,
          },
        ],
      },
    },
    tools: {
      type: "array",
      maxItems: MAX_ASSISTANT_TOOLS,
      items: {
        type: "object",
        properties: {
          name: assistantToolCall.properties.name,
          description: { type: "string", maxLength: MAX_ASSISTANT_TEXT },
          inputSchema: { type: "object" },
        },
        required: ["name", "description", "inputSchema"],
        additionalProperties: false,
      },
    },
  },
  required: ["request", "model", "instructions", "messages", "tools"],
  additionalProperties: false,
} as const;

/** The longest key of a provider that a window gives. */
const MAX_PROVIDER_KEY = 4096;

/** The schema of one assistant in the settings, with the names a window uses. */
const assistantItem = SETTINGS.assistant.list.schema.items;
const onlyAssistant = {
  type: "object",
  properties: { id: assistantItem.properties.id },
  required: ["id"],
  additionalProperties: false,
} as const;

/**
 * An assistant as a window sends it. What the user types (a name, an address, a model) is only
 * limited in length here: the main process checks it and says what is wrong in its own words.
 */
const ASSISTANT_SAVE_SCHEMA = {
  type: "object",
  properties: {
    setup: {
      type: "object",
      properties: {
        id: assistantItem.properties.id,
        provider: assistantItem.properties.provider,
        name: { type: "string", maxLength: 256 },
        protocol: assistantItem.properties.protocol,
        baseUrl: { type: "string", maxLength: 2048 },
        model: { type: "string", maxLength: 256 },
        effort: assistantItem.properties.effort,
      },
      required: ["provider", "model", "effort"],
      additionalProperties: false,
    },
    key: { type: "string", minLength: 1, maxLength: MAX_PROVIDER_KEY },
  },
  required: ["setup"],
  additionalProperties: false,
} as const;

/** The JSON schema of the payload of each channel. */
export const HOST_PAYLOAD_SCHEMAS: Readonly<Record<HostChannel, object>> = {
  "testcases.pick_to_open": noProperties,
  "testcases.pick_script": noProperties,
  "testcases.given_file": noProperties,
  "testcases.dropped": {
    type: "object",
    properties: { path: { type: "string", minLength: 1, maxLength: 4096 } },
    required: ["path"],
    additionalProperties: false,
  },
  "testcases.pick_to_save": {
    type: "object",
    properties: { suggestedName: { type: "string", maxLength: 255 } },
    required: ["suggestedName"],
    additionalProperties: false,
  },
  "testcases.save_report": {
    type: "object",
    properties: { path: { type: "string", minLength: 1, maxLength: 4096 } },
    required: ["path"],
    additionalProperties: false,
  },
  "testcases.display_name": {
    type: "object",
    properties: { path: { type: "string", minLength: 1 } },
    required: ["path"],
    additionalProperties: false,
  },
  "testcases.ask_about_changes": noProperties,
  "testcases.save_done": {
    type: "object",
    properties: { saved: { type: "boolean" } },
    required: ["saved"],
    additionalProperties: false,
  },
  "testcases.set_unsaved": {
    type: "object",
    properties: { unsaved: { type: "boolean" } },
    required: ["unsaved"],
    additionalProperties: false,
  },
  "runtime.start": noProperties,
  "runtime.request": {
    type: "object",
    properties: {
      session: sessionId,
      method: { type: "string", pattern: "^[a-z_.]+$" },
      params: { type: "object" },
    },
    required: ["session", "method", "params"],
    additionalProperties: false,
  },
  "runtime.start_run": {
    type: "object",
    properties: {
      session: sessionId,
      method: { enum: ["run", "debug"] },
      params: { type: "object" },
      // A key of the vault, or the value the user typed for this run.
      secrets: {
        type: "object",
        additionalProperties: {
          oneOf: [
            {
              type: "object",
              properties: parameterSecret,
              required: ["scope", "name"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { value: { type: "string" } },
              required: ["value"],
              additionalProperties: false,
            },
          ],
        },
      },
      // For each file parameter, the id of a file chosen in a dialog of the main process.
      files: { type: "object", additionalProperties: { type: "string" } },
    },
    required: ["session", "method", "params", "secrets", "files"],
    additionalProperties: false,
  },
  "runtime.pick_run_file": noProperties,
  "runtime.interpreter": noProperties,
  "browser.ensure": noProperties,
  "browser.cancel": noProperties,
  "updates.current": noProperties,
  "updates.install": noProperties,
  "updates.open_release_page": noProperties,
  "updates.later": noProperties,
  "logs.open_folder": noProperties,
  "runtime.read_picture": {
    type: "object",
    properties: { session: sessionId, path: { type: "string", minLength: 1, maxLength: 4096 } },
    required: ["session", "path"],
    additionalProperties: false,
  },
  "runtime.video_address": {
    type: "object",
    properties: { session: sessionId, name: { type: "string", pattern: VIDEO_NAME_PATTERN } },
    required: ["session", "name"],
    additionalProperties: false,
  },
  "runtime.close": onlySession,
  "runtime.open_in_ide": {
    type: "object",
    properties: {
      session: sessionId,
      // A character takes at least one byte: the main process counts the bytes too.
      code: {
        type: "object",
        propertyNames: codeFile,
        maxProperties: MAX_CODE_FILES,
        additionalProperties: { type: "string", maxLength: MAX_CODE_FILE_BYTES },
      },
      file: { type: "string", pattern: PYTHON_FILE_PATTERN },
      line: { type: "integer", minimum: 1 },
    },
    required: ["session", "code", "file", "line"],
    additionalProperties: false,
  },
  "runtime.install_packages": onlySession,
  "runtime.cancel_install": onlySession,
  "settings.read": noProperties,
  "settings.found_ide_program": {
    type: "object",
    properties: { ide: { enum: ["vscode", "cursor", "pycharm"] } },
    required: ["ide"],
    additionalProperties: false,
  },
  "settings.write": {
    type: "object",
    properties: {
      changes: {
        type: "object",
        // A known setting with a valid value, or null for its default; never one of the host.
        properties: Object.fromEntries(
          [...SETTING_DEFINITIONS]
            .filter(([, { hostOnly }]) => hostOnly !== true)
            .map(([name, { schema }]) => [name, { anyOf: [{ type: "null" }, schema] }]),
        ),
        additionalProperties: false,
        minProperties: 1,
      },
    },
    required: ["changes"],
    additionalProperties: false,
  },
  "clipboard.read_text": noProperties,
  "clipboard.write_text": {
    type: "object",
    properties: { text: { type: "string", maxLength: MAX_CLIPBOARD_TEXT } },
    required: ["text"],
    additionalProperties: false,
  },
  "recovery.keep": RECOVERY_COPY_SCHEMA,
  "recovery.find": noProperties,
  "recovery.discard": noProperties,
  "recovery.kept": noProperties,
  "secrets.store": {
    type: "object",
    properties: { ...parameterSecret, value: { type: "string", maxLength: MAX_SECRET_LENGTH } },
    required: ["scope", "name", "value"],
    additionalProperties: false,
  },
  "secrets.has": {
    type: "object",
    properties: parameterSecret,
    required: ["scope", "name"],
    additionalProperties: false,
  },
  "secrets.remove": {
    type: "object",
    properties: parameterSecret,
    required: ["scope", "name"],
    additionalProperties: false,
  },
  "secrets.state": noProperties,
  "secrets.unlock": {
    type: "object",
    properties: { passphrase: { type: "string", maxLength: MAX_PASSPHRASE_LENGTH } },
    required: ["passphrase"],
    additionalProperties: false,
  },
  "secrets.reset": noProperties,
  "servers.profiles": noProperties,
  "servers.save_profile": PROFILE_FIELDS_SCHEMA,
  "servers.remove_profile": onlyProfile,
  "servers.sign_in": {
    type: "object",
    properties: {
      profile: PROFILE_FIELDS_SCHEMA.properties.name,
      token: { type: "string", maxLength: 256 },
    },
    required: ["profile"],
    additionalProperties: false,
  },
  "servers.cancel_sign_in": onlyProfile,
  "servers.sign_out": onlyProfile,
  "servers.forget_certificate": onlyProfile,
  "servers.testcases": onlyProfile,
  "servers.open_testcase": {
    type: "object",
    properties: {
      profile: PROFILE_FIELDS_SCHEMA.properties.name,
      testcaseId: { type: "string", format: "uuid" },
      edit: { type: "boolean" },
    },
    required: ["profile", "testcaseId", "edit"],
    additionalProperties: false,
  },
  "servers.new_copy": noProperties,
  "servers.create_testcase": {
    type: "object",
    properties: {
      profile: PROFILE_FIELDS_SCHEMA.properties.name,
      name: TESTCASE_NAME_SCHEMA,
      path: { type: "string", minLength: 1, maxLength: 4096 },
    },
    required: ["profile", "name", "path"],
    additionalProperties: false,
  },
  "servers.save_as_revision": {
    type: "object",
    properties: {
      profile: PROFILE_FIELDS_SCHEMA.properties.name,
      testcaseId: { type: "string", format: "uuid" },
      headId: { type: "string", format: "uuid" },
      path: { type: "string", minLength: 1, maxLength: 4096 },
      name: TESTCASE_NAME_SCHEMA,
    },
    required: ["profile", "testcaseId", "headId", "path"],
    additionalProperties: false,
  },
  "servers.save_testcase": {
    type: "object",
    properties: { onTop: { type: "boolean" } },
    required: ["onTop"],
    additionalProperties: false,
  },
  "servers.newer_graph": noProperties,
  "servers.set_execution": {
    type: "object",
    properties: {
      enabled: { type: "boolean" },
      intervalMinutes: { type: "integer", minimum: 1, maximum: MAX_INTERVAL_MINUTES },
    },
    required: ["enabled", "intervalMinutes"],
    additionalProperties: false,
  },
  "servers.runs": {
    type: "object",
    properties: { offset: { type: "integer", minimum: 0, maximum: MAX_OFFSET } },
    required: ["offset"],
    additionalProperties: false,
  },
  "servers.open_run": {
    type: "object",
    properties: { runId: { type: "string", format: "uuid" } },
    required: ["runId"],
    additionalProperties: false,
  },
  "servers.close_run": noProperties,
  "servers.locations": noProperties,
  "servers.run_once": {
    type: "object",
    properties: { location: { type: "string", pattern: LOCATION_PATTERN } },
    additionalProperties: false,
  },
  "servers.run_request": {
    type: "object",
    properties: { requestId: { type: "string", format: "uuid" } },
    required: ["requestId"],
    additionalProperties: false,
  },
  "servers.close_testcase": noProperties,
  "assistant.models": noProperties,
  "assistant.request": ASSISTANT_REQUEST_SCHEMA,
  "assistant.cancel": {
    type: "object",
    properties: { request: assistantRequestId },
    required: ["request"],
    additionalProperties: false,
  },
  "assistant.setups": noProperties,
  "assistant.save": ASSISTANT_SAVE_SCHEMA,
  "assistant.remove": onlyAssistant,
  "assistant.provider_models": onlyAssistant,
  "assistant.test": onlyAssistant,
  "assistant.open_key_page": {
    type: "object",
    properties: { provider: assistantItem.properties.provider },
    required: ["provider"],
    additionalProperties: false,
  },
};

/** The answer to a request. A failure is data, because an error loses its code between processes. */
export type HostReply<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: HostFailure };

export interface HostFailure {
  readonly code: string;
  readonly message: string;
  readonly data?: JsonObject;
}

/** The channel on which the main process tells the window what its sessions do. */
export const SESSION_CHANNEL = "runtime.session";

export type SessionMessage =
  | {
      readonly session: string;
      readonly kind: "event";
      readonly method: string;
      readonly params: JsonObject;
    }
  | { readonly session: string; readonly kind: "closed"; readonly reason: SessionCloseReason }
  /** A code file that changed in the workspace of the test case, by its path in the archive. */
  | {
      readonly session: string;
      readonly kind: "code";
      readonly file: string;
      readonly text: string;
    };

/** The channel on which the main process tells a window that waits how the browser gets ready. */
export const BROWSER_CHANNEL = "browser.state";

/** The channel on which the main process gives every window the notice of an update, or null. */
export const UPDATE_CHANNEL = "updates.notice";

/** The channel on which the main process gives the window the answers of assistants. */
export const ASSISTANT_CHANNEL = "assistant.event";

/** A piece of the answer to the request of the window with the number `request`. */
export interface AssistantAnswer {
  readonly request: number;
  readonly event: AssistantEvent;
}

/** What the preload script gives to the window, as `window.alyvixDesktop`. */
export interface DesktopApi {
  invoke<Channel extends HostChannel>(
    channel: Channel,
    payload: HostRequests[Channel]["payload"],
  ): Promise<HostReply<HostRequests[Channel]["value"]>>;
  /** Returns the function that ends the listening. */
  onSessionMessage(listener: (message: SessionMessage) => void): () => void;
  /** The new values of the settings that changed. Returns the function that ends the listening. */
  onSettingsChanged(listener: (changes: JsonObject) => void): () => void;
  /** The main process asks for a save. Returns the function that ends the listening. */
  onSaveRequested(listener: () => void): () => void;
  /**
   * The main process asks for the recovery copy now. Returns the function that ends the
   * listening.
   */
  onKeepRequested(listener: () => void): () => void;
  /** The answers of assistants. Returns the function that ends the listening. */
  onAssistantAnswer(listener: (answer: AssistantAnswer) => void): () => void;
  /** How the browser of web pages gets ready. Returns the function that ends the listening. */
  onBrowserState(listener: (state: BrowserState) => void): () => void;
  /** The notice of an update, or null. Returns the function that ends the listening. */
  onUpdateNotice(listener: (notice: UpdateNotice | null) => void): () => void;
  /**
   * Gives the main process the path of a file that the user dropped on the window. The value is
   * null for a file that has no path on this machine.
   */
  droppedFile(file: File): Promise<HostReply<TestCaseLocation | null>>;
}

/**
 * The channel of a dropped file. Only `droppedFile` of the preload script sends on it, with the
 * path that Electron gives for the dropped `File`: the window cannot make up such a path.
 */
export const DROPPED_CHANNEL = "testcases.dropped";

/**
 * The channel on which the main process asks the window to save its test case; the window
 * answers with `testcases.save_done`.
 */
export const SAVE_CHANNEL = "testcases.save_requested";

/**
 * The channel on which the main process asks the window to write its recovery copy now, before
 * the program restarts on an update; the window answers with `recovery.kept`.
 */
export const KEEP_CHANNEL = "recovery.keep_requested";

/** The channel on which the main process tells the window which settings changed. */
export const SETTINGS_CHANNEL = "settings.changed";

/** The name of the object that the preload script adds to the window. */
export const DESKTOP_API_NAME = "alyvixDesktop";
