// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The main-process side of HostBridge: it answers the requests of the window.

import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { basename, isAbsolute, join, parse, relative, sep } from "node:path";
import { Validator } from "@cfworker/json-schema";
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell, type WebContents } from "electron";
import {
  HostError,
  IDE_NOT_OPENED_EVENT,
  type JsonObject,
  type JsonValue,
  type TestCaseLocation,
  type UnsavedAnswer,
} from "@alyvix/editor-ui/host";
import {
  ASSISTANT_CHANNEL,
  HOST_PAYLOAD_SCHEMAS,
  MAX_CODE_FILE_BYTES,
  PYTHON_FILE_PATTERN,
  BROWSER_CHANNEL,
  type AssistantAnswer,
  KEEP_CHANNEL,
  SAVE_CHANNEL,
  SESSION_CHANNEL,
  type HostChannel,
  type HostReply,
  type HostRequests,
  type SessionMessage,
} from "../shared/ipc.js";
import {
  foundProgram,
  ideCommand,
  isFile,
  KNOWN_IDES,
  startIde,
  workspaceFolder,
  writeAttachConfiguration,
  type CodeStop,
} from "./ide.js";
import {
  checkInstall,
  installCommand,
  installQuestion,
  listedPackages,
  PackagesInstall,
} from "./packages.js";
import { isAlyvix3File } from "./alyvix3.js";
import type { Assistants } from "./assistants.js";
import { BrowserDownload } from "./browser.js";
import { copyReport, fileNameOf } from "./files.js";
import { forgetMedia, MAX_VIDEO_BYTES, shareMedia } from "./media.js";
import { pictureAddress } from "./pictures.js";
import type { RecoveryStore } from "./recovery.js";
import {
  runtimeCommand,
  runtimeInterpreter,
  RuntimeProcess,
  type BundledRuntime,
} from "./runtime/process.js";
import type { ServerCopies } from "./server-testcases.js";
import type { ServerProfiles } from "./servers.js";
import type { SettingsStore } from "./settings.js";
import type { Updates } from "./updates.js";
import type { Vault } from "./vault.js";
import { checkOut, CodeWatcher } from "./workspace.js";

const TEST_CASE_FILTERS = [
  { name: "Alyvix test cases and reports", extensions: ["alyvix"] },
  { name: "All files", extensions: ["*"] },
];

const REPORT_FILTERS = [{ name: "Alyvix reports", extensions: ["alyvix"] }];

/** The scripts that the runtime converts (`convert` of the session protocol). */
const SCRIPT_FILTERS = [
  {
    name: "Scripts of the browser library",
    extensions: ["py", "ts", "mts", "cts", "js", "mjs", "cjs", "tsx", "jsx"],
  },
  { name: "All files", extensions: ["*"] },
];

interface OwnedSession {
  readonly process: RuntimeProcess;
  /** The Python interpreter of the runtime process: the packages are installed with it. */
  readonly python: string;
  /** The window that started the session: no other one may use it. */
  readonly owner: WebContents;
  /**
   * The pictures that the runtime named to this session, in a `record.action` event or in the
   * answer to a command of `PICTURE_COMMANDS`: the only files whose bytes the window may get, and
   * the only ones it may name to the vision commands.
   */
  readonly pictures: Set<string>;
  /** The addresses where the window plays videos of reports: they end with the session. */
  readonly media: Set<string>;
  /** The id of the test case that the runtime loaded or saved last: it names the folder of its code. */
  testcaseId: string | undefined;
  /** The code of that test case: the runtime writes it into the workspace at a debug run. */
  code: Readonly<Record<string, string>>;
  /** The folder where the runtime wrote the code of the debug run that is going on. */
  workspace: string | undefined;
  /** Watches the workspace of the test case, once its code was given to the IDE or to a debug run. */
  watcher: CodeWatcher | undefined;
  /** The file of the test case that the runtime loaded or saved last: its packages are installed. */
  file: string | undefined;
  /** The list of Python packages of that file, as it was loaded or saved. */
  requirements: string;
  /** The install of the packages: the question to the user, then the command. One at a time. */
  install: "asking" | PackagesInstall | undefined;
}

const sessions = new Map<string, OwnedSession>();

/** Session commands that read or write the file named by their `path`. */
const FILE_COMMANDS = new Set(["load", "convert", "save", "capture.report"]);

/** Session commands that start a run: only `runtime.start_run` sends them. */
const RUN_COMMANDS = new Set(["run", "debug"]);

/** Session commands that write a picture and name it in the `path` of their answer. */
const PICTURE_COMMANDS = new Set([
  "screenshot.read",
  "capture.screenshot",
  "capture.report",
  "report.picture",
]);

/** The parameters of the vision commands that name a picture for the runtime to read. */
const PICTURE_PARAMS = ["image_path", "definition_path"] as const;

/**
 * The parameters of a run that a window may send. This process sets the others itself: `secrets`,
 * `files` and `report_dir`, and whatever a later protocol adds until it is listed here.
 */
const WINDOW_RUN_PARAMS = new Set([
  "testcase_name",
  "trigger",
  "arguments",
  "headed",
  "until",
  "until_before",
  "store_screenshots",
]);

/**
 * The parameters of each recording and inspecting command that a window may send, as the
 * protocol names them; it may send no other command of these two kinds.
 */
const WINDOW_BROWSER_PARAMS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["record.start", new Set(["url", "headed", "screenshots", "wait_for_user", "browser"])],
  ["record.stop", new Set()],
  ["inspect.start", new Set()],
  ["inspect.stop", new Set()],
  ["inspect.pick", new Set(["x", "y", "ref"])],
  ["inspect.test_locator", new Set(["locator"])],
  ["inspect.outline", new Set()],
]);

const identifier = { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$", maxLength: 64 } as const;
const noParameters = { type: "object", additionalProperties: false } as const;
const scalingFactor = { type: "number", exclusiveMinimum: 0 } as const;
const nodeReference = {
  type: "object",
  properties: { graph: identifier, node: identifier },
  required: ["graph", "node"],
  additionalProperties: false,
} as const;

/**
 * The parameters of `debug` that a window may send: the options of a run go in `options`, which
 * `WINDOW_RUN_PARAMS` checks. A window never names the workspace folder of the code.
 */
const DEBUG_PARAMS = new Validator(
  {
    type: "object",
    properties: { options: { type: "object" }, stop_on_entry: { type: "boolean" } },
    required: ["options"],
    additionalProperties: false,
  },
  "2020-12",
);

/**
 * The commands whose parameters a window sends in exactly the form of the protocol, checked
 * against these schemas; the runtime checks the content of the documents. `save` and
 * `capture.report` also name a file of a dialog (`FILE_COMMANDS`): a report that the window
 * opened, the report of its last run, or the report of a run of a server that this process
 * downloaded. The runtime reads the `path` of a new screenshot only when
 * it is a file of its own session folder; the vision commands name only pictures that the
 * runtime named to the session (`PICTURE_PARAMS`).
 */
const WINDOW_COMMAND_VALIDATORS: ReadonlyMap<string, Validator> = new Map(
  Object.entries<object>({
    pause: noParameters,
    resume: noParameters,
    step_over: noParameters,
    step_into: noParameters,
    step_out: noParameters,
    get_variables: noParameters,
    set_breakpoints: {
      type: "object",
      properties: {
        nodes: { type: "array", items: nodeReference },
        code: {
          type: "array",
          items: {
            type: "object",
            properties: {
              file: { type: "string", pattern: PYTHON_FILE_PATTERN },
              line: { type: "integer", minimum: 1 },
            },
            required: ["file", "line"],
            additionalProperties: false,
          },
        },
      },
      required: ["nodes", "code"],
      additionalProperties: false,
    },
    set_variable: {
      type: "object",
      properties: { name: identifier, function: identifier, value: {} },
      required: ["name", "value"],
      additionalProperties: false,
    },
    evaluate_pin: {
      type: "object",
      properties: {
        graph: identifier,
        node: identifier,
        pin: identifier,
        direction: { enum: ["input", "output"] },
      },
      required: ["graph", "node", "pin", "direction"],
      additionalProperties: false,
    },
    save: {
      type: "object",
      properties: {
        path: { type: "string" },
        testcase: { type: "object" },
        layout: { type: "object" },
        code: { type: "object" },
        // Always sent, so that this process knows the list of the file it installs.
        requirements: { type: "string" },
        new_identity: { type: "boolean" },
        fresh: { type: "boolean" },
        screenshots: {
          type: "array",
          items: {
            oneOf: [
              {
                type: "object",
                properties: { id: identifier },
                required: ["id"],
                additionalProperties: false,
              },
              {
                type: "object",
                properties: {
                  id: identifier,
                  path: { type: "string" },
                  control_rect: { type: "object" },
                  context: { type: "object" },
                },
                required: ["id", "path", "context"],
                additionalProperties: false,
              },
            ],
          },
        },
      },
      required: ["path", "testcase", "layout", "code", "requirements"],
      additionalProperties: false,
    },
    convert: {
      type: "object",
      properties: { path: { type: "string" }, as_script: { type: "boolean" } },
      required: ["path"],
      additionalProperties: false,
    },
    "screenshot.read": {
      type: "object",
      properties: { id: identifier },
      required: ["id"],
      additionalProperties: false,
    },
    "capture.screenshot": noParameters,
    "capture.report": {
      type: "object",
      properties: {
        path: { type: "string" },
        span_id: { type: "integer", minimum: 1 },
        role: { enum: ["on_success", "on_failure"] },
      },
      required: ["path", "span_id", "role"],
      additionalProperties: false,
    },
    "report.picture": {
      oneOf: [
        {
          type: "object",
          properties: { frame: { type: "integer", minimum: 0 } },
          required: ["frame"],
          additionalProperties: false,
        },
        {
          type: "object",
          properties: { id: identifier },
          required: ["id"],
          additionalProperties: false,
        },
      ],
    },
    "report.network": noParameters,
    "vision.suggest": {
      type: "object",
      properties: { image_path: { type: "string" }, scaling_factor: scalingFactor },
      required: ["image_path"],
      additionalProperties: false,
    },
    "vision.test": {
      type: "object",
      properties: {
        config: { type: "object" },
        image_path: { type: "string" },
        definition_path: { type: "string" },
        scaling_factor: scalingFactor,
      },
      required: ["config"],
      additionalProperties: false,
    },
  }).map(([method, schema]) => [method, new Validator(schema, "2020-12")]),
);

/**
 * The files each window got from a dialog of this process, or that the user dropped on it: the
 * only ones it may name.
 */
const chosenFiles = new WeakMap<WebContents, Set<string>>();

/**
 * The files each window got for its runs from a dialog of this process, by the id the window
 * names them with. A window never learns their paths, and it cannot open or save them.
 */
const runFiles = new WeakMap<WebContents, Map<string, string>>();

/**
 * The file each window was opened for (`giveFile`), until the window asks for it once.
 */
const givenFiles = new WeakMap<WebContents, string>();

/**
 * Gives a window the file that the user opened with Studio: a double click, "Open with", an
 * argument of the command. The window asks for it once its runtime has started.
 */
export function giveFile(contents: WebContents, path: string): void {
  givenFiles.set(contents, path);
}

/** The windows whose test case has changes that are not saved. */
const unsavedWindows = new WeakSet<WebContents>();

/** The windows that close once their test case is saved: the user chose Save before closing. */
const closingAfterSave = new WeakSet<WebContents>();

/** The windows that had a copy of a test case of a server: it goes when they do. */
const withCopies = new WeakSet<WebContents>();

/** The requests to assistants that each window has going on, by the number the window gave. */
const assistantRequests = new WeakMap<WebContents, Map<number, AbortController>>();

/**
 * Registers the handler of every channel. Only pages of `appOrigin` are answered. The report of
 * the last run of a window is written into a folder of its own in `reportFolder`, and the code of
 * a test case that is debugged into a folder of its own in `workspaces`, never into a folder that
 * a window names. A window reaches the vault only for the secret parameters of test cases; the
 * tokens of `servers` stay in this process, and `copies` reaches the servers with them.
 * `bundled` is the runtime that came with an installed Studio; `updates` has the notice of a
 * newer version, the same for every window.
 */
export function registerHostHandlers(
  appOrigin: string,
  settings: SettingsStore,
  reportFolder: string,
  workspaces: string,
  recovery: RecoveryStore,
  vault: Vault,
  servers: ServerProfiles,
  copies: ServerCopies,
  bundled: BundledRuntime | undefined,
  updates: Updates,
  assistants: Assistants,
): void {
  handle(appOrigin, "testcases.pick_to_open", async (_payload, sender) => {
    const { filePaths } = await dialog.showOpenDialog(windowOf(sender), {
      properties: ["openFile"],
      filters: TEST_CASE_FILTERS,
    });
    return fileLocation(filePaths[0], sender);
  });

  handle(appOrigin, "testcases.pick_script", async (_payload, sender) => {
    const { filePaths } = await dialog.showOpenDialog(windowOf(sender), {
      properties: ["openFile"],
      filters: SCRIPT_FILTERS,
    });
    return fileLocation(filePaths[0], sender);
  });

  // The user chose the file by dropping it: the preload script names it (`DROPPED_CHANNEL`).
  handle(appOrigin, "testcases.dropped", ({ path }, sender) =>
    Promise.resolve(fileLocation(path, sender)),
  );

  // The user chose the file by opening it with Studio; it is given to the window only once.
  handle(appOrigin, "testcases.given_file", (_payload, sender) => {
    const path = givenFiles.get(sender);
    givenFiles.delete(sender);
    return Promise.resolve(fileLocation(path, sender));
  });

  handle(appOrigin, "testcases.pick_to_save", async ({ suggestedName }, sender) => {
    const { filePath } = await dialog.showSaveDialog(windowOf(sender), {
      defaultPath: `${fileNameOf(suggestedName)}.alyvix`,
      filters: TEST_CASE_FILTERS,
    });
    return fileLocation(filePath, sender);
  });

  // Studio removes the report of the last run of a window at its next run: the user keeps a copy.
  handle(appOrigin, "testcases.save_report", async ({ path }, sender) => {
    const inFolder = relative(join(reportFolder, String(sender.id)), path);
    if (
      inFolder === "" ||
      inFolder.startsWith("..") ||
      isAbsolute(inFolder) ||
      !path.endsWith(".report.alyvix")
    ) {
      throw new HostError(
        "not_allowed",
        "Studio saves only the report of the last run of a window.",
      );
    }
    const { filePath } = await dialog.showSaveDialog(windowOf(sender), {
      defaultPath: basename(path),
      filters: REPORT_FILTERS,
    });
    if (filePath === undefined || filePath === "") return false;
    await copyReport(path, filePath);
    return true;
  });

  handle(appOrigin, "testcases.display_name", ({ path }) => Promise.resolve(parse(path).name));

  handle(appOrigin, "testcases.ask_about_changes", (_payload, sender) =>
    askAboutChanges(windowOf(sender)),
  );

  handle(appOrigin, "testcases.save_done", ({ saved }, sender) => {
    // Only the answer to a request of this process closes a window.
    if (closingAfterSave.delete(sender) && saved) windowOf(sender).close();
    return Promise.resolve(null);
  });

  handle(appOrigin, "testcases.set_unsaved", async ({ unsaved }, sender) => {
    if (unsaved) {
      unsavedWindows.add(sender);
      return null;
    }
    unsavedWindows.delete(sender);
    // Saved or discarded: the recovery copy is not needed any more.
    await recovery.forget(sender);
    return null;
  });

  handle(appOrigin, "runtime.start", async (_payload, sender) => {
    const session = randomUUID();
    const tell = (message: SessionMessage): void => {
      if (!sender.isDestroyed()) sender.send(SESSION_CHANNEL, message);
    };
    const command = runtimeCommand(
      String(settings.values["runtime.python"]),
      globalThis.process.env,
      bundled,
    );
    const pictures = new Set<string>();
    const process = await RuntimeProcess.start(command, {
      event: (method, params) => {
        const shot = method === "record.action" ? params["screenshot"] : undefined;
        if (isObject(shot) && typeof shot["path"] === "string") pictures.add(shot["path"]);
        // The report of the run of this window is a file the window may open, to replay the run.
        const written = method === "run.finished" ? params["report_path"] : undefined;
        if (
          typeof written === "string" &&
          written.startsWith(join(reportFolder, String(sender.id)) + sep)
        ) {
          fileLocation(written, sender);
        }
        tell({ session, kind: "event", method, params });
        if (method === "debug.attach") {
          // The code of the run stopped on a line and waits for the IDE of the user.
          void showInIde(sessions.get(session)?.workspace, params, settings.values).then(
            (shown) => {
              if (!shown)
                tell({ session, kind: "event", method: IDE_NOT_OPENED_EVENT, params: {} });
            },
          );
        }
      },
      closed: (reason) => {
        const owned = sessions.get(session);
        owned?.watcher?.close();
        if (owned !== undefined) {
          endInstall(owned);
          // The runtime removed its session folder, where the videos were.
          forgetMedia(owned.media);
        }
        sessions.delete(session);
        tell({ session, kind: "closed", reason });
      },
    });
    const owned: OwnedSession = {
      process,
      python: command.file,
      owner: sender,
      pictures,
      media: new Set(),
      testcaseId: undefined,
      code: {},
      workspace: undefined,
      watcher: undefined,
      file: undefined,
      requirements: "",
      install: undefined,
    };
    sessions.set(session, owned);
    // A window that goes away takes its runtime and its install with it.
    sender.once("destroyed", () => {
      endInstall(owned);
      void process.close();
    });
    return { session };
  });

  handle(appOrigin, "runtime.request", async ({ session, method, params }, sender) => {
    const owned = sessionOf(session, sender);
    if (RUN_COMMANDS.has(method)) {
      throw new HostError("not_allowed", "A run is started through its own request.");
    }
    if (method === "report.artifact") {
      throw new HostError("not_allowed", "A video of a report is played through its own request.");
    }
    const browserParams = WINDOW_BROWSER_PARAMS.get(method);
    const commandValidator = WINDOW_COMMAND_VALIDATORS.get(method);
    if (
      ((method.startsWith("record.") || method.startsWith("inspect.")) &&
        (browserParams === undefined ||
          !Object.keys(params).every((name) => browserParams.has(name)))) ||
      (commandValidator !== undefined && !follows(commandValidator, params))
    ) {
      throw new HostError("not_allowed", "Studio does not send this command.");
    }
    const path = params["path"];
    if (
      FILE_COMMANDS.has(method) &&
      (typeof path !== "string" || chosenFiles.get(sender)?.has(path) !== true)
    ) {
      throw new HostError(
        "not_allowed",
        "Studio opens and saves only files chosen in its own dialogs.",
      );
    }
    if (
      PICTURE_PARAMS.some((name) => {
        const picture = params[name];
        return (
          picture !== undefined && (typeof picture !== "string" || !owned.pictures.has(picture))
        );
      })
    ) {
      throw new HostError("not_allowed", "Studio tries only pictures that its runtime wrote.");
    }
    const result = await owned.process.request(method, params).catch(async (error: unknown) => {
      // The window says in its own words why a file was not opened; the details stay here.
      if (method === "load" && error instanceof HostError) {
        console.error(`The runtime did not load a file (${error.code}): ${error.message}`);
      }
      // The runtime calls an Alyvix 3 test case an archive that is not valid.
      if (
        method === "load" &&
        typeof path === "string" &&
        error instanceof HostError &&
        error.code === "archive_invalid" &&
        (await isAlyvix3File(path))
      ) {
        throw new HostError("alyvix3_file", "This is a test case of Alyvix 3.");
      }
      throw error;
    });
    const written = result["path"];
    if (PICTURE_COMMANDS.has(method) && typeof written === "string") owned.pictures.add(written);
    const manifest = result["manifest"];
    if ((method === "load" || method === "save") && result["kind"] !== "report") {
      const id = isObject(manifest) ? manifest["testcase_id"] : undefined;
      const testcaseId = typeof id === "string" ? id : undefined;
      // The code in the workspace of another test case is not the code of this one.
      if (testcaseId !== owned.testcaseId) {
        owned.watcher?.close();
        owned.watcher = undefined;
      }
      owned.testcaseId = testcaseId;
      owned.code = codeOf(method === "save" ? params["code"] : result["code"]);
      owned.file = typeof path === "string" ? path : undefined;
      const listed = method === "save" ? params["requirements"] : result["requirements"];
      // `load` gives no list when the file has none.
      owned.requirements = typeof listed === "string" ? listed : "";
    }
    return result;
  });

  handle(appOrigin, "runtime.read_picture", ({ session, path }, sender) => {
    if (!sessionOf(session, sender).pictures.has(path)) {
      throw new HostError("not_allowed", "Studio shows only pictures that its runtime wrote.");
    }
    return pictureAddress(path);
  });

  handle(appOrigin, "runtime.video_address", async ({ session, name }, sender) => {
    const owned = sessionOf(session, sender);
    const { path, size } = await owned.process.request("report.artifact", { name });
    if (typeof path !== "string" || typeof size !== "number") {
      throw new HostError(
        "protocol_error",
        "The Alyvix runtime sent an answer Studio cannot read.",
      );
    }
    if (size > MAX_VIDEO_BYTES) {
      throw new HostError(
        "too_large",
        "The video is larger than 256 MiB, the most that Studio plays.",
      );
    }
    const address = shareMedia(path);
    owned.media.add(address);
    return address;
  });

  handle(appOrigin, "runtime.interpreter", () =>
    Promise.resolve(
      runtimeInterpreter(
        String(settings.values["runtime.python"]),
        globalThis.process.env,
        bundled,
      ),
    ),
  );

  // One check or download of the browser for each interpreter, for every window.
  const downloads = new Map<string, BrowserDownload>();
  handle(appOrigin, "browser.ensure", async (_payload, sender) => {
    const interpreter = runtimeInterpreter(
      String(settings.values["runtime.python"]),
      globalThis.process.env,
      bundled,
    );
    // Only the private Python of the standard installer: the offline one brings its browser, and
    // the user's own Python says with its refusal how to install one.
    if (interpreter.source !== "bundled" || bundled?.browsers === true) return null;
    let download = downloads.get(interpreter.path);
    if (download === undefined) {
      download = new BrowserDownload(interpreter.path);
      downloads.set(interpreter.path, download);
    }
    const stop = download.watch((state) => {
      if (!sender.isDestroyed()) sender.send(BROWSER_CHANNEL, state);
    });
    try {
      await download.ensure();
    } finally {
      stop();
    }
    return null;
  });

  handle(appOrigin, "browser.cancel", () => {
    for (const download of downloads.values()) download.cancel();
    return Promise.resolve(null);
  });

  handle(appOrigin, "updates.current", () => Promise.resolve(updates.current));

  handle(appOrigin, "updates.install", async () => {
    await updates.install();
    return null;
  });

  handle(appOrigin, "updates.open_release_page", async () => {
    await updates.openReleasePage();
    return null;
  });

  handle(appOrigin, "updates.later", () => {
    updates.later();
    return Promise.resolve(null);
  });

  handle(appOrigin, "logs.open_folder", async () => {
    // The folder is the one of this start, never one that a window names.
    const folder = app.getPath("logs");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const failure = await shell.openPath(folder);
    if (failure !== "") {
      console.error(`The log folder could not be shown: ${failure}`);
      throw new HostError(
        "log_folder_not_opened",
        `Studio could not show the log folder in a window of the system. Open it yourself: ${folder}`,
      );
    }
    return null;
  });

  handle(appOrigin, "runtime.pick_run_file", async (_payload, sender) => {
    const { filePaths } = await dialog.showOpenDialog(windowOf(sender), {
      properties: ["openFile"],
    });
    const path = filePaths[0];
    if (path === undefined) return null;
    const id = randomUUID();
    const chosen = runFiles.get(sender) ?? new Map<string, string>();
    runFiles.set(sender, chosen.set(id, path));
    return { id, name: basename(path) };
  });

  handle(appOrigin, "runtime.start_run", async (payload, sender) => {
    const { session, method, params, secrets } = payload;
    const owned = sessionOf(session, sender);
    // `debug` has the options of a run inside, and whether it waits before its first node.
    const debugging = method === "debug";
    const options = debugging ? params["options"] : params;
    if (
      (debugging && !follows(DEBUG_PARAMS, params)) ||
      !isObject(options) ||
      !Object.keys(options).every((name) => WINDOW_RUN_PARAMS.has(name))
    ) {
      throw new HostError("not_allowed", "Studio decides where secrets and reports come from.");
    }
    const files: Record<string, string> = {};
    for (const [name, id] of Object.entries(payload.files)) {
      const path = runFiles.get(sender)?.get(id);
      if (path === undefined) {
        throw new HostError("not_allowed", "Studio gives a run only files chosen in its dialog.");
      }
      files[name] = path;
    }
    const values: Record<string, string> = {};
    for (const [name, secret] of Object.entries(secrets)) {
      if ("value" in secret) {
        values[name] = secret.value;
        continue;
      }
      // The vault gives a run the secrets of its own test case, never those of another one.
      if (secret.scope !== `parameter:${owned.testcaseId ?? ""}`) {
        throw new HostError(
          "not_allowed",
          "Studio gives a run only the secrets kept for its own test case.",
        );
      }
      const kept = await vault.value(secret.scope, secret.name);
      if (kept === undefined) {
        throw new HostError(
          "secret_missing",
          `The vault has no value for the secret parameter ${name}. Type it in the form of the run.`,
        );
      }
      values[name] = kept;
    }
    // Studio keeps no history of runs: a window has the report of its last run and no other.
    const folder = join(reportFolder, String(sender.id));
    await rm(folder, { recursive: true, force: true });
    const full = { ...options, secrets: values, files, report_dir: folder };
    if (!debugging) return owned.process.request(method, full);
    // The runtime writes the code of the test case here, and the IDE of the user opens it there.
    const workspace = workspaceFolder(workspaces, owned.testcaseId ?? "") ?? undefined;
    owned.workspace = workspace;
    // What the runtime writes there now does not come back to the window as a change.
    if (workspace !== undefined) (await watching(session, owned, workspace)).expect(owned.code);
    return owned.process.request(method, {
      ...params,
      options: full,
      ...(workspace === undefined ? {} : { workspace }),
    });
  });

  handle(appOrigin, "runtime.open_in_ide", async ({ session, code, file, line }, sender) => {
    const owned = sessionOf(session, sender);
    if (
      !Object.hasOwn(code, file) ||
      Object.values(code).some((text) => Buffer.byteLength(text) > MAX_CODE_FILE_BYTES)
    ) {
      throw new HostError("invalid_request", "Studio got a request it does not understand.");
    }
    const workspace = workspaceFolder(workspaces, owned.testcaseId ?? "");
    if (workspace === null) {
      throw new HostError(
        "not_saved",
        "Save the test case first: the IDE opens the code of a saved test case.",
      );
    }
    try {
      (await watching(session, owned, workspace)).expect(code);
      await checkOut(workspace, code);
    } catch (error) {
      console.error("The code of a test case could not be written for the IDE.", error);
      throw new HostError(
        "workspace_not_written",
        "Studio could not write the code for your IDE. Close programs that hold its files, then try again.",
      );
    }
    const path = join(workspace, ...file.split("/"));
    if (!(await openInIde({ workspace, file: path, line }, settings.values))) {
      throw new HostError(
        "ide_not_opened",
        "Studio could not start your IDE. In the settings, under Debug, check the program of the IDE: write the whole path of its program there.",
      );
    }
    return null;
  });

  handle(appOrigin, "runtime.install_packages", async ({ session }, sender) => {
    const owned = sessionOf(session, sender);
    if (owned.install !== undefined) {
      throw new HostError("install_running", "The packages of this test case are being installed.");
    }
    const file = owned.file;
    if (file === undefined) {
      throw new HostError(
        "not_saved",
        "Save the test case first: Studio installs the packages of a saved test case.",
      );
    }
    const listed = listedPackages(owned.requirements);
    if (listed.length === 0) return null;
    owned.install = "asking";
    try {
      const { response } = await dialog.showMessageBox(windowOf(sender), installQuestion(listed));
      if (response !== 0) throw new HostError("cancelled", "The packages were not installed.");
      // The session may have ended while the user read the question.
      sessionOf(session, sender);
      const install = PackagesInstall.start(installCommand(owned.python, file));
      owned.install = install;
      checkInstall(await install.ended);
      return null;
    } finally {
      owned.install = undefined;
    }
  });

  handle(appOrigin, "runtime.cancel_install", ({ session }, sender) => {
    endInstall(sessionOf(session, sender));
    return Promise.resolve(null);
  });

  handle(appOrigin, "runtime.close", async ({ session }, sender) => {
    await sessionOf(session, sender).process.close();
    return null;
  });

  handle(appOrigin, "settings.read", () => Promise.resolve(settings.values));

  handle(appOrigin, "clipboard.read_text", () => Promise.resolve(clipboard.readText()));

  handle(appOrigin, "clipboard.write_text", ({ text }) => {
    clipboard.writeText(text);
    return Promise.resolve(null);
  });

  handle(appOrigin, "recovery.keep", async (copy, sender) => {
    if (copy.path !== undefined && chosenFiles.get(sender)?.has(copy.path) !== true) {
      throw new HostError(
        "not_allowed",
        "Studio keeps copies only of files chosen in its dialogs.",
      );
    }
    await recovery.keep(sender, copy);
    return null;
  });

  handle(appOrigin, "recovery.find", async (_payload, sender) => {
    const found = await recovery.find(sender);
    // The file of a restored copy can be saved again, as if it had been opened.
    if (found?.location?.kind === "file") fileLocation(found.location.path, sender);
    return found;
  });

  handle(appOrigin, "recovery.discard", async (_payload, sender) => {
    await recovery.discard(sender);
    return null;
  });

  handle(appOrigin, "recovery.kept", (_payload, sender) => {
    keepWaiters.get(sender)?.();
    return Promise.resolve(null);
  });

  handle(appOrigin, "secrets.store", async ({ scope, name, value }) => {
    await vault.store(scope, name, value);
    return null;
  });

  handle(appOrigin, "secrets.has", ({ scope, name }) => vault.has(scope, name));

  handle(appOrigin, "secrets.remove", async ({ scope, name }) => {
    await vault.remove(scope, name);
    return null;
  });

  handle(appOrigin, "secrets.state", () => Promise.resolve(vault.state()));

  handle(appOrigin, "secrets.unlock", async ({ passphrase }) => {
    await vault.unlock(passphrase);
    return null;
  });

  handle(appOrigin, "secrets.reset", async (_payload, sender) => {
    const { response } = await dialog.showMessageBox(windowOf(sender), {
      type: "warning",
      message: "Delete the vault with every secret in it?",
      detail:
        "The secret parameters you kept are lost, every server profile is signed out, and every assistant needs its key again. Do this when you forgot the passphrase of the vault, or when the vault cannot be read any more.",
      buttons: ["Delete the vault", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) throw new HostError("cancelled", "The vault was kept.");
    await vault.reset();
    return null;
  });

  handle(appOrigin, "servers.profiles", () => servers.list());

  handle(appOrigin, "servers.save_profile", async (fields) => {
    await servers.save(fields);
    return null;
  });

  handle(appOrigin, "servers.remove_profile", async ({ profile }, sender) => {
    const { response } = await dialog.showMessageBox(windowOf(sender), {
      type: "question",
      message: `Remove the server profile "${profile}"?`,
      detail:
        "Studio forgets its address, signs you out of it and stops trusting its certificate. Nothing changes on the server.",
      buttons: ["Remove the profile", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) throw new HostError("cancelled", "The profile was kept.");
    await servers.remove(profile);
    return null;
  });

  handle(appOrigin, "servers.sign_in", async ({ profile, token }, sender) => {
    await servers.signIn(profile, token, windowOf(sender));
    return null;
  });

  handle(appOrigin, "servers.cancel_sign_in", ({ profile }) => {
    servers.cancelSignIn(profile);
    return Promise.resolve(null);
  });

  handle(appOrigin, "servers.sign_out", async ({ profile }) => {
    await servers.signOut(profile);
    return null;
  });

  handle(appOrigin, "servers.forget_certificate", async ({ profile }) => {
    await servers.forgetCertificate(profile);
    return null;
  });

  handle(appOrigin, "servers.testcases", ({ profile }) => copies.list(profile));

  handle(appOrigin, "servers.open_testcase", async ({ profile, testcaseId, edit }, sender) => {
    const copy = await copies.open(followed(sender), profile, testcaseId, edit);
    // The runtime of the window loads and saves the copy, as a file of a dialog.
    fileLocation(copy.path, sender);
    return copy;
  });

  handle(appOrigin, "servers.new_copy", async (_payload, sender) => {
    const path = await copies.newCopy(followed(sender));
    fileLocation(path, sender);
    return path;
  });

  handle(appOrigin, "servers.create_testcase", ({ profile, name, path }, sender) =>
    copies.create(sender, profile, name, path),
  );

  handle(
    appOrigin,
    "servers.save_as_revision",
    ({ profile, testcaseId, headId, path, name }, sender) =>
      copies.saveAsRevision(sender, profile, testcaseId, headId, path, name),
  );

  handle(appOrigin, "servers.save_testcase", ({ onTop }, sender) => copies.save(sender, onTop));

  handle(appOrigin, "servers.newer_graph", (_payload, sender) => copies.newerGraph(sender));

  handle(appOrigin, "servers.set_execution", (execution, sender) =>
    copies.setExecution(sender, execution),
  );

  handle(appOrigin, "servers.runs", ({ offset }, sender) => copies.runs(sender, offset));

  handle(appOrigin, "servers.open_run", async ({ runId }, sender) => {
    const path = await copies.openRun(followed(sender), runId);
    // The runtime of the window loads the report, as a file of a dialog.
    fileLocation(path, sender);
    return path;
  });

  handle(appOrigin, "servers.close_run", async (_payload, sender) => {
    await copies.closeRun(sender);
    return null;
  });

  handle(appOrigin, "servers.locations", (_payload, sender) => copies.locations(sender));

  handle(appOrigin, "servers.run_once", ({ location }, sender) => copies.runOnce(sender, location));

  handle(appOrigin, "servers.run_request", ({ requestId }, sender) =>
    copies.runRequest(sender, requestId),
  );

  handle(appOrigin, "servers.close_testcase", async (_payload, sender) => {
    await copies.close(sender);
    return null;
  });

  // Assistants: the window names one by its id, never a key or the address of a preset.
  handle(appOrigin, "assistant.models", () => Promise.resolve(assistants.models()));

  handle(appOrigin, "assistant.request", ({ request, ...asked }, sender) => {
    let running = assistantRequests.get(sender);
    if (running === undefined) {
      const created = new Map<number, AbortController>();
      running = created;
      assistantRequests.set(sender, created);
      // A window that goes away ends its requests.
      sender.once("destroyed", () => {
        for (const controller of created.values()) controller.abort();
      });
    }
    running.get(request)?.abort();
    const controller = new AbortController();
    const requests = running;
    requests.set(request, controller);
    void assistants
      .request(
        asked,
        (event) => {
          if (!sender.isDestroyed()) {
            const answer: AssistantAnswer = { request, event };
            sender.send(ASSISTANT_CHANNEL, answer);
          }
        },
        controller.signal,
      )
      .catch((error: unknown) => {
        console.error("A request to an assistant failed in Studio.", error);
        if (!controller.signal.aborted && !sender.isDestroyed()) {
          const answer: AssistantAnswer = { request, event: { kind: "failure", code: "failed" } };
          sender.send(ASSISTANT_CHANNEL, answer);
        }
      })
      .finally(() => {
        if (requests.get(request) === controller) requests.delete(request);
      });
    return Promise.resolve(null);
  });

  handle(appOrigin, "assistant.cancel", ({ request }, sender) => {
    const requests = assistantRequests.get(sender);
    requests?.get(request)?.abort();
    requests?.delete(request);
    return Promise.resolve(null);
  });

  handle(appOrigin, "assistant.setups", () => assistants.setups());

  handle(appOrigin, "assistant.save", ({ setup, key }) => assistants.save(setup, key));

  handle(appOrigin, "assistant.remove", async ({ id }, sender) => {
    const found = assistants.models().find((model) => model.id === id);
    const { response } = await dialog.showMessageBox(windowOf(sender), {
      type: "question",
      message:
        found === undefined ? "Remove this assistant?" : `Remove the assistant "${found.name}"?`,
      detail:
        "Studio forgets it and deletes its key from the vault. Nothing changes at the provider.",
      buttons: ["Remove the assistant", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) throw new HostError("cancelled", "The assistant was kept.");
    await assistants.remove(id);
    return null;
  });

  handle(appOrigin, "assistant.provider_models", ({ id }) => assistants.providerModels(id));

  handle(appOrigin, "assistant.test", async ({ id }) => {
    await assistants.test(id);
    return null;
  });

  // Only the page of a preset, a constant of Studio: a window names the provider, not an address.
  handle(appOrigin, "assistant.open_key_page", async ({ provider }) => {
    const page = assistants.keyPage(provider);
    if (page === undefined) {
      throw new HostError("no_key_page", "This provider has no page for keys.");
    }
    await shell.openExternal(page);
    return null;
  });

  /** A window that goes away ends the lease of its test case of a server, and its copies. */
  function followed(sender: WebContents): WebContents {
    if (!withCopies.has(sender)) {
      withCopies.add(sender);
      sender.once("destroyed", () => void copies.close(sender));
    }
    return sender;
  }

  handle(appOrigin, "settings.write", async ({ changes }, sender) => {
    const python = changes["runtime.python"];
    // Studio starts this program, so the user sees its path before a window changes it.
    if (
      typeof python === "string" &&
      python !== "" &&
      python !== settings.values["runtime.python"] &&
      !(await confirmRuntime(windowOf(sender), python))
    ) {
      throw new HostError("cancelled", "The Python interpreter stays as it was.");
    }
    const command = changes["debug.ide_command"];
    if (
      typeof command === "string" &&
      command !== "" &&
      command !== settings.values["debug.ide_command"] &&
      !(await confirmIdeCommand(windowOf(sender), command))
    ) {
      throw new HostError("cancelled", "The command of the IDE stays as it was.");
    }
    for (const ide of KNOWN_IDES) {
      const program = changes[`debug.${ide}_program`];
      if (
        typeof program !== "string" ||
        program === "" ||
        program === settings.values[`debug.${ide}_program`]
      ) {
        continue;
      }
      if (!(await isFile(program))) {
        throw new HostError(
          "ide_program_missing",
          "There is no program at this path. Write the whole path of the program of your IDE, or clear the field to use the one that Studio finds.",
        );
      }
      if (!(await confirmIdeCommand(windowOf(sender), program, true))) {
        throw new HostError("cancelled", "The program of the IDE stays as it was.");
      }
    }
    await settings.write(changes);
    return null;
  });

  handle(appOrigin, "settings.found_ide_program", ({ ide }) => foundProgram(ide));
}

/** Ends every runtime process and every install. Called before the application quits. */
export async function closeAllSessions(): Promise<void> {
  await Promise.all(
    [...sessions.values()].map(async (owned) => {
      const { install } = owned;
      endInstall(owned);
      if (install instanceof PackagesInstall) await install.ended;
      await owned.process.close();
    }),
  );
}

/** Ends the install command of a session, when one runs; a question that waits stays. */
function endInstall(owned: OwnedSession): void {
  if (owned.install instanceof PackagesInstall) owned.install.cancel();
}

export function hasOpenSessions(): boolean {
  return sessions.size > 0;
}

/** Whether the test case of a window has changes that are not saved. */
export function hasUnsavedChanges(contents: WebContents): boolean {
  return unsavedWindows.has(contents);
}

const UNSAVED_ANSWERS: readonly UnsavedAnswer[] = ["save", "discard", "cancel"];

/** Asks the user what to do with the changes that are not saved. */
export async function askAboutChanges(window: BrowserWindow): Promise<UnsavedAnswer> {
  const { response } = await dialog.showMessageBox(window, {
    type: "warning",
    message: "The test case has changes that are not saved.",
    detail: "Save them, or go on without them: then these changes are lost.",
    buttons: ["Save", "Discard changes", "Cancel"],
    defaultId: 0,
    cancelId: 2,
  });
  return UNSAVED_ANSWERS[response] ?? "cancel";
}

/** Asks the user whether Studio may start this interpreter as the Alyvix runtime. */
async function confirmRuntime(window: BrowserWindow, python: string): Promise<boolean> {
  const { response } = await dialog.showMessageBox(window, {
    type: "question",
    message: "Use this Python interpreter for the Alyvix runtime?",
    detail: `${python}\n\nStudio starts this program to open, check and run test cases. Choose only an interpreter that you trust.`,
    buttons: ["Use this interpreter", "Cancel"],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
}

/**
 * Asks the user whether Studio may start this command at a breakpoint in a code file;
 * `program`: it is the path of the program of a known IDE, without arguments.
 */
async function confirmIdeCommand(
  window: BrowserWindow,
  command: string,
  program = false,
): Promise<boolean> {
  const { response } = await dialog.showMessageBox(window, {
    type: "question",
    message: program ? "Use this program to open your IDE?" : "Use this command to open your IDE?",
    detail: `${command}\n\nStudio starts this program when a debug run stops on a line of a code file. Choose only a program that you trust.`,
    buttons: [program ? "Use this program" : "Use this command", "Cancel"],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
}

/**
 * Brings the IDE of the user to the line where the code of a debug run stopped (`debug.attach`),
 * and writes the attach configuration with the port into the workspace. Without an IDE in the
 * settings the file is shown in its folder. False when nothing could be shown.
 */
async function showInIde(
  workspace: string | undefined,
  params: JsonObject,
  values: JsonObject,
): Promise<boolean> {
  const { file, line, port } = params;
  if (
    workspace === undefined ||
    typeof file !== "string" ||
    typeof line !== "number" ||
    typeof port !== "number"
  ) {
    return false;
  }
  // Only a file of the folder that this process gave to the runtime is opened.
  const inside = relative(workspace, file);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) return false;
  try {
    await writeAttachConfiguration(workspace, port, String(values["debug.ide"]));
  } catch (error) {
    console.error("The attach configuration of a breakpoint could not be written.", error);
    return false;
  }
  return openInIde({ workspace, file, line, port }, values);
}

/**
 * Opens a code file of the workspace on a line, in the IDE of the settings; without an IDE the
 * file is shown in its folder. False when the command of the IDE could not start.
 */
async function openInIde(stop: CodeStop, values: JsonObject): Promise<boolean> {
  const ide = String(values["debug.ide"]);
  const command = ideCommand(ide, String(values["debug.ide_command"]), stop);
  if (command === null) {
    shell.showItemInFolder(stop.file);
    return true;
  }
  if (ide === "other") return startIde(command);
  // The program that the user chose for this IDE, or else the one that Studio finds.
  const chosen = values[`debug.${ide}_program`];
  const program = typeof chosen === "string" && chosen !== "" ? chosen : await foundProgram(ide);
  return program !== "" && (await startIde([program, ...command.slice(1)]));
}

/**
 * The watcher of the workspace of a session, started when it watches no folder or another one.
 * A code file that the IDE changed there goes to the window of the session.
 */
async function watching(
  session: string,
  owned: OwnedSession,
  folder: string,
): Promise<CodeWatcher> {
  const current = owned.watcher;
  if (current?.folder === folder) return current;
  const started = await CodeWatcher.start(folder, (file, text) => {
    const message: SessionMessage = { session, kind: "code", file, text };
    if (!owned.owner.isDestroyed()) owned.owner.send(SESSION_CHANNEL, message);
  });
  // Another request may have started one for this folder meanwhile.
  const meanwhile = owned.watcher;
  if (meanwhile !== current && meanwhile?.folder === folder) {
    started.close();
    return meanwhile;
  }
  meanwhile?.close();
  owned.watcher = started;
  return started;
}

/** The code files in a message of the runtime or of the window: only texts are kept. */
function codeOf(value: JsonValue | undefined): Record<string, string> {
  if (!isObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

/** The windows asked for their recovery copy (`keepAllCopies`), and what ends their wait. */
const keepWaiters = new Map<WebContents, () => void>();

/**
 * Asks every window to write its recovery copy now, and waits until each one answers that it is
 * written, at most `timeoutMs`: a window that hangs does not hold back the caller.
 */
export async function keepAllCopies(timeoutMs: number): Promise<void> {
  await Promise.all(
    BrowserWindow.getAllWindows()
      .map(({ webContents }) => webContents)
      .filter((contents) => !contents.isDestroyed())
      .map(
        (contents) =>
          new Promise<void>((done) => {
            const finish = (): void => {
              clearTimeout(timer);
              keepWaiters.delete(contents);
              done();
            };
            const timer = setTimeout(finish, timeoutMs);
            keepWaiters.set(contents, finish);
            contents.send(KEEP_CHANNEL);
          }),
      ),
  );
}

/** Asks a window to save its test case, and closes the window when it answers that it did. */
export function saveThenClose(window: BrowserWindow): void {
  closingAfterSave.add(window.webContents);
  window.webContents.send(SAVE_CHANNEL);
}

function handle<Channel extends HostChannel>(
  appOrigin: string,
  channel: Channel,
  answer: (
    payload: HostRequests[Channel]["payload"],
    sender: WebContents,
  ) => Promise<HostRequests[Channel]["value"]>,
): void {
  const validator = new Validator(HOST_PAYLOAD_SCHEMAS[channel], "2020-12");
  ipcMain.handle(
    channel,
    async (event, payload: unknown): Promise<HostReply<HostRequests[Channel]["value"]>> => {
      try {
        const frame = event.senderFrame;
        if (frame === null || frame !== event.sender.mainFrame || frame.origin !== appOrigin) {
          throw new HostError("not_allowed", "This page may not ask Studio for anything.");
        }
        if (!follows(validator, payload)) {
          throw new HostError("invalid_request", "Studio got a request it does not understand.");
        }
        const value = await answer(payload as HostRequests[Channel]["payload"], event.sender);
        return { ok: true, value };
      } catch (error) {
        if (error instanceof HostError) {
          const { code, message, data } = error;
          return {
            ok: false,
            error: data === undefined ? { code, message } : { code, message, data },
          };
        }
        // The details stay in the log of the main process: the window gets a safe message.
        console.error(`The request ${channel} failed.`, error);
        return {
          ok: false,
          error: { code: "internal_error", message: "Something went wrong in Studio." },
        };
      }
    },
  );
}

/** The validator throws for a value that JSON cannot hold, which a window can send too. */
function follows(validator: Validator, payload: unknown): boolean {
  try {
    return validator.validate(payload).valid;
  } catch {
    return false;
  }
}

function windowOf(sender: WebContents): BrowserWindow {
  const window = BrowserWindow.fromWebContents(sender);
  if (window === null) throw new HostError("not_allowed", "This page has no window.");
  return window;
}

/** The answer of a dialog. A chosen file is one the window may name from now on. */
function fileLocation(path: string | undefined, sender: WebContents): TestCaseLocation | null {
  if (path === undefined || path === "") return null;
  const chosen = chosenFiles.get(sender) ?? new Set<string>();
  chosen.add(path);
  chosenFiles.set(sender, chosen);
  return { kind: "file", path };
}

function sessionOf(session: string, sender: WebContents): OwnedSession {
  const owned = sessions.get(session);
  if (owned === undefined || owned.owner !== sender) {
    throw new HostError("runtime_closed", "The Alyvix runtime is not running any more.");
  }
  return owned;
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
