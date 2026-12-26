// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { AssistantEffort, AssistantProtocol } from "./assistant-providers.js";
import type { JsonObject } from "./json.js";

/**
 * Everything the editor needs from the program that hosts it.
 *
 * The editor never touches files, processes, the network or secrets itself: it asks its host
 * through this interface. The desktop application implements it with calls to its main process, a
 * browser host with the server API and the local companion, an IDE extension with the extension
 * API. The editor is written once.
 */
export interface HostBridge {
  /** What this host can do. The editor hides what is not available. */
  readonly capabilities: HostCapabilities;

  readonly testCases: TestCaseAccess;
  readonly runtime: RuntimeAccess;
  readonly settings: SettingsAccess;
  readonly clipboard: ClipboardAccess;
  readonly recovery: RecoveryAccess;
  readonly secrets: SecretAccess;
  readonly servers: ServerAccess;
  readonly assistant: AssistantAccess;
  /** The browser of web pages that the runtime needs; a host that never gets one leaves it out. */
  readonly browser?: BrowserAccess;
  /** Updates of the program; a host that is updated in another way leaves it out. */
  readonly updates?: UpdateAccess;
  /** The log file of the program on this computer; a host without one leaves it out. */
  readonly logs?: LogAccess;
}

/** The log file that the host writes on this computer, for the user to give to support. */
export interface LogAccess {
  /**
   * Shows the folder of the log in the file manager of the system. Rejects with the HostError
   * `log_folder_not_opened`, whose message says where the folder is.
   */
  openFolder(): Promise<void>;
}

/**
 * A newer version of the program. `install`: it is downloaded, and `UpdateAccess.install`
 * restarts the program on it. `notify`: the release page has its installers.
 */
export interface UpdateNotice {
  readonly version: string;
  /** The notes of the release, as plain text. */
  readonly notes: string;
  readonly mode: "install" | "notify";
}

/**
 * The host looks for a newer version once at start, unless the setting `updates.check` is off.
 * A check that fails says nothing; nothing restarts unless the user asks.
 */
export interface UpdateAccess {
  /** The notice to show now; null when there is none, or the user chose "Later". */
  current(): Promise<UpdateNotice | null>;
  /** A notice to show, or null when it goes away (in another window, "Later"). */
  onNotice(listener: (notice: UpdateNotice | null) => void): Disposable;
  /**
   * "Restart and update": the program ends without asking about unsaved changes, which the
   * recovery copies offer again at the next start, and starts again on the new version.
   */
  install(): Promise<void>;
  /** Opens the release page of the notice in the browser of the system. */
  openReleasePage(): Promise<void>;
  /** "Later": no window shows the notice until the next start. */
  later(): Promise<void>;
}

/**
 * Gets the browser of web pages ready for the runtime, before an action that needs it: a
 * recording, the inspector, a run of a test case with web nodes. The host checks once whether the
 * browser is there and downloads it when it is not; one check or download serves every window.
 */
export interface BrowserAccess {
  /**
   * Resolves once the browser is there, at once when the host has nothing to get ready. Rejects
   * with the HostError `browser_not_ready`, whose `data.reason` is a `BrowserFailure`.
   */
  ensure(): Promise<void>;
  /** Ends the check or the download that goes on; `ensure` rejects with `cancelled`. */
  cancel(): Promise<void>;
  /** How the check or the download goes, while this window waits for it. */
  onState(listener: (state: BrowserState) => void): Disposable;
}

/** Why the browser is not there: no network, a proxy that refuses, a full disk, a download that
 * stopped going on, any other failure, or the user ended it. */
export type BrowserFailure =
  "no_network" | "proxy" | "disk_full" | "stalled" | "failed" | "cancelled";

export type BrowserState =
  | { readonly kind: "checking" }
  | { readonly kind: "downloading"; readonly percent?: number; readonly size?: string }
  | { readonly kind: "ready" }
  | { readonly kind: "failed"; readonly reason: BrowserFailure };

export interface HostCapabilities {
  /** Test cases can be opened from and saved to files of this machine. */
  readonly localFiles: boolean;
  /** Runs, recording and inspecting work, directly or through a paired companion. */
  readonly runtime: RuntimeAvailability;
  /** Code files can be opened in an IDE of the user (`RuntimeSession.openInIde`), also at a breakpoint. */
  readonly externalIde: boolean;
  /** The host can talk with assistants (`assistant`), once the user has set one up. */
  readonly assistant: boolean;
}

/**
 * - `local`: the host starts the runtime process itself.
 * - `companion`: the host reaches a runtime through a local companion that must be paired first.
 * - `none`: only editing and report replay are possible.
 */
export type RuntimeAvailability = "local" | "companion" | "none";

/** Something that stays active until it is disposed, such as a listener. */
export interface Disposable {
  dispose(): void;
}

// ---------------------------------------------------------------------------------- test cases

/** Where a test case is kept. */
export type TestCaseLocation =
  | { readonly kind: "file"; readonly path: string }
  | {
      readonly kind: "server";
      readonly profile: string;
      readonly testcaseId: string;
      /** Missing: the newest revision. */
      readonly revisionId?: string;
    };

/**
 * What the user wants done with changes that are not saved: save them and go on, go on without
 * them, or not go on.
 */
export type UnsavedAnswer = "save" | "discard" | "cancel";

export interface TestCaseAccess {
  /** Lets the user choose a test case or a report. Null when the user cancels. */
  pickToOpen(): Promise<TestCaseLocation | null>;

  /**
   * Lets the user choose a script of the browser library to import (Python, TypeScript or
   * JavaScript). Null when the user cancels.
   */
  pickScript(): Promise<TestCaseLocation | null>;

  /**
   * The location of a file that the user dropped on the editor, which the editor may then open or
   * import as a file chosen in a dialog. Null when the host cannot name the file: one that is not
   * on a disk of this machine, for example.
   */
  droppedFile(file: File): Promise<TestCaseLocation | null>;

  /**
   * The file that this editor was opened for (a double click on a test case, "Open with", a
   * file given to the command of Studio), which the editor may then open or import as a file
   * chosen in a dialog. Null when there is none; a second call gives null.
   */
  givenFile(): Promise<TestCaseLocation | null>;

  /**
   * Lets the user choose where to save. The name of a test case is the name of its file, so the
   * name is part of the answer. Null when the user cancels.
   */
  pickToSave(suggestedName: string): Promise<TestCaseLocation | null>;

  /**
   * Asks the user where to keep the report of the last run of the editor, the file at `path`
   * that the host removes at the next run, and copies it there. False when the user cancels.
   * Refusals: `report_gone` (the host has the report no more), `no_rights` (the folder chosen
   * takes no file), `disk_full`, `not_written` (anything else).
   */
  saveReportAs(path: string): Promise<boolean>;

  /** The name shown for a location: the file name without extension, or the name on the server. */
  displayName(location: TestCaseLocation): Promise<string>;

  /** Asks the user what to do with changes that are not saved. */
  askAboutChanges(): Promise<UnsavedAnswer>;

  /**
   * The host wants the test case saved: the user chose that in a question of the host itself,
   * for example before the host closes the editor. The listener answers whether the test case
   * has no unsaved changes any more. Only the last listener is asked.
   */
  onSaveRequested(listener: () => Promise<boolean>): Disposable;

  /**
   * Tells the host whether the open test case has changes that are not saved, so that the host
   * asks the user before the editor is closed. With false the host also drops the recovery copy
   * of this editor.
   */
  setUnsavedChanges(unsaved: boolean): Promise<void>;
}

// ----------------------------------------------------------------------------------- clipboard

/** The clipboard of the system, so that nodes can be copied between windows. */
export interface ClipboardAccess {
  /** The text on the clipboard; empty when it holds none. */
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
}

// ------------------------------------------------------------------------------------ recovery

/** A test case with changes that are not saved, as the host keeps it in case Studio stops. */
export interface RecoveryCopy {
  /** The name the test case had in the editor. */
  readonly name: string;
  /** Where it was opened from or last saved to; missing for a new test case. */
  readonly location?: TestCaseLocation;
  readonly testcase: JsonObject;
  readonly layout: JsonObject;
  /** The code files, by their path in the archive. */
  readonly code: Readonly<Record<string, string>>;
  /** The list of Python packages (`requirements.txt`); missing in copies of older versions. */
  readonly requirements?: string;
}

/** A copy that an earlier session of the editor left behind, with the time it was written. */
export interface FoundRecoveryCopy extends RecoveryCopy {
  /** ISO 8601. */
  readonly savedAt: string;
}

/**
 * Copies of test cases with changes that are not saved. The host chooses where they are kept,
 * never next to the file of the user; the copy of an editor goes away when the editor tells the
 * host that nothing is unsaved any more, or when the user discards the changes.
 */
export interface RecoveryAccess {
  /** Keeps the copy of this editor, in the place of its copy before. */
  keep(copy: RecoveryCopy): Promise<void>;
  /** A copy that an earlier session left, or null when there is none. */
  find(): Promise<FoundRecoveryCopy | null>;
  /** Deletes the copy that `find` gave. */
  discard(): Promise<void>;
  /**
   * The host wants the copy of this editor written now, not after the usual delay: it is about
   * to end the editor without asking (`UpdateAccess.install`). The listener resolves once the
   * copy is kept, or at once when nothing is unsaved. Only the last listener is asked.
   */
  onKeepRequested(listener: () => Promise<void>): Disposable;
}

// ------------------------------------------------------------------------------------- runtime

export interface RuntimeAccess {
  /**
   * Starts a session with a runtime. On a host whose runtime is `companion` this fails with the
   * code `companion_not_paired` until `pairCompanion` has succeeded.
   */
  startSession(): Promise<RuntimeSession>;

  /** Pairs with the local companion. Only on hosts whose runtime is `companion`. */
  pairCompanion(): Promise<void>;

  /**
   * Lets the user choose a file for a file parameter of the next runs. Null when the user
   * cancels. The editor never learns where the file is.
   */
  pickRunFile(): Promise<RunFile | null>;

  /** Which Python the host starts for a runtime `local`, to show it in the settings. */
  interpreter(): Promise<RuntimeInterpreter>;
}

/**
 * The Python of a runtime `local`: the one of the setting `runtime.python`, else the one of the
 * variable `ALYVIX_STUDIO_PYTHON`, else the private Python that came with Studio; `none` when
 * there is none of them (`path` is then empty).
 */
export interface RuntimeInterpreter {
  readonly source: "setting" | "variable" | "bundled" | "none";
  readonly path: string;
}

/** A file the user chose for a run. Only the host knows where it is. */
export interface RunFile {
  /** Names the file in `RuntimeSession.start`, for as long as the editor is open. */
  readonly id: string;
  /** The name of the file, to show it. */
  readonly name: string;
}

/**
 * A conversation with one runtime process, in the session protocol of the Alyvix specification
 * (`spec/session-protocol.md` of the runtime repository). Method names, parameters, results and
 * events are the ones of that document.
 */
export interface RuntimeSession {
  /** Sends a command. Rejects with a `HostError` whose code is the `data.code` of the protocol. */
  request(method: string, params: JsonObject): Promise<JsonObject>;

  /**
   * Sends `run` or `debug`. The host adds the `secrets` of the command: from its vault for a
   * secret named by its key, or the value the user typed for this run. `params` holds neither.
   * `files` names, for each file parameter, a file that `pickRunFile` gave, by its id: the host
   * adds the files of the command too.
   */
  start(
    method: "run" | "debug",
    params: JsonObject,
    secrets: Readonly<Record<string, RunSecret>>,
    files: Readonly<Record<string, string>>,
  ): Promise<JsonObject>;

  /**
   * A PNG picture that the runtime of this session wrote and named to it, in a `record.action`
   * event or in the answer to `screenshot.read`, `report.picture` or `capture.screenshot`, as a
   * `data:image/png;base64,` address that the
   * page can show. The editor never reads a file: the host refuses any other path with
   * `not_allowed`, and a picture that is too large or not a PNG.
   */
  readPicture(path: string): Promise<string>;

  /**
   * An address where the page plays a video of the report that this session loaded last, by its
   * name in the artifacts of the report (`video.webm`, `video-2.webm`). The host serves the file
   * there for as long as the session lives; the editor never learns where the file is. Rejects
   * with `not_found` when the report has no such video.
   */
  videoAddress(name: string): Promise<string>;

  /**
   * Gives the code files of the test case to the IDE of the user: the host writes them into the
   * workspace folder of the test case that this session loaded or saved last, and opens `file`
   * (a path in the archive, `code/n7.py`) there at `line`. The editor never names a folder. Fails
   * with `not_saved` when the test case was never saved, and with `ide_not_opened` when the IDE
   * could not start.
   */
  openInIde(code: Readonly<Record<string, string>>, file: string, line: number): Promise<void>;

  /**
   * A code file that changed in that workspace (the IDE saved it), by its path in the archive,
   * with its new text. The host's own writes, and those of the runtime, do not come back.
   */
  onCodeChanged(listener: (file: string, text: string) => void): Disposable;

  /**
   * Installs the Python packages that the list (`requirements.txt`) of the test case file names:
   * the file that this session loaded or saved last. The host asks its user first, and starts the
   * command itself; the editor never gives a command or a list. Resolves once the packages are
   * installed, at once when the list names none. Rejects with a `HostError`: `cancelled` (the user
   * said no, or `cancelInstall`), `not_saved` (no file yet), `install_running`,
   * `requirements_invalid` (the list of the file cannot be used), and `packages_not_installed`,
   * whose `data.output` has the last lines that the installer wrote.
   */
  installPackages(): Promise<void>;

  /** Ends the install of the packages of this session, when one is going on. */
  cancelInstall(): Promise<void>;

  onEvent(listener: (event: SessionEvent) => void): Disposable;

  /** Called once, when the runtime process has ended, whatever the reason. */
  onClosed(listener: (reason: SessionCloseReason) => void): Disposable;

  /** Sends `shutdown` and waits for the process to end. */
  close(): Promise<void>;
}

export interface SessionEvent {
  readonly method: string;
  readonly params: JsonObject;
}

/**
 * An event that the host adds to the ones of the runtime, after `debug.attach`: it could not
 * bring the IDE of the user to the line where the code stopped. The run still waits for an IDE.
 */
export const IDE_NOT_OPENED_EVENT = "host.ide_not_opened";

export type SessionCloseReason = "closed_by_host" | "process_ended" | "connection_lost";

// ------------------------------------------------------------------------------------ settings

/**
 * The settings of the user (`SETTINGS` in `settings.ts`), by dotted name, for example
 * `appearance.theme`. A value that is missing or not valid is read as its default.
 */
export interface SettingsAccess {
  /** The value of every setting. */
  read(): Promise<JsonObject>;
  /** Changes some settings. A value of null brings a setting back to its default. */
  write(changes: JsonObject): Promise<void>;
  /** The new values of the settings that changed, whoever changed them. */
  onChanged(listener: (changes: JsonObject) => void): Disposable;
  /**
   * The program that the host finds on this computer for an IDE it knows (`vscode`, `cursor`,
   * `pycharm`): the one it starts while the setting `debug.<ide>_program` is empty. An empty
   * text when it finds none. A host that starts no IDE leaves it out.
   */
  foundIdeProgram?(ide: string): Promise<string>;
}

// ------------------------------------------------------------------------------------- secrets

/**
 * Names one secret in the vault of the host. `scope` keeps secrets of different uses apart: the
 * editor uses `parameter:<testcase id>` for the secret parameters of a test case. The tokens of
 * the servers are in the vault too, where the editor cannot name them.
 */
export interface SecretKey {
  readonly scope: string;
  readonly name: string;
}

/**
 * The value of a secret parameter for one run: where the vault keeps it, or what the user typed
 * for this run only. The editor drops a typed value once it is given to `RuntimeSession.start`.
 */
export type RunSecret = SecretKey | { readonly value: string };

/** The scope of the secret parameters of a test case in the vault. */
export function parameterScope(testcaseId: string): string {
  return `parameter:${testcaseId}`;
}

/**
 * How the vault is protected.
 * - `system`: by the operating system (the user's keychain or credential store); always open.
 * - `open`: by a passphrase of the user, typed in this session.
 * - `locked`: by a passphrase that was not typed yet in this session.
 * - `new`: the system cannot protect it here and there is no passphrase yet.
 */
export type VaultState = "system" | "open" | "locked" | "new";

/**
 * The vault can be written, asked and emptied. A value can never be read back by the editor. While
 * the vault is `locked` or `new`, `store`, `has` and `remove` fail with `vault_locked`.
 */
export interface SecretAccess {
  store(key: SecretKey, value: string): Promise<void>;
  has(key: SecretKey): Promise<boolean>;
  remove(key: SecretKey): Promise<void>;
  state(): Promise<VaultState>;
  /**
   * Opens a vault protected by a passphrase; for a `new` one, makes it with this passphrase.
   * Fails with `wrong_passphrase`, or with `passphrase_too_short` for a new vault.
   */
  unlock(passphrase: string): Promise<void>;
  /**
   * Deletes the vault with every secret in it, after the host asked the user; the way out of a
   * forgotten passphrase. The servers are signed out. Fails with `cancelled` when the user says no.
   */
  reset(): Promise<void>;
}

// ------------------------------------------------------------------------------------- servers

/**
 * How the user signs in to a server: with a personal access token, or at the identity provider
 * of the server, in the browser of the system.
 */
export type SignInMethod = "token" | "identity_provider";

/** A server as the user describes it. */
export interface ServerProfileFields {
  /** Names the profile; unique. */
  readonly name: string;
  /** The address of the server, for example `https://neteye.example.com`. */
  readonly url: string;
  readonly tenant: string;
  readonly method: SignInMethod;
}

export interface ServerProfile extends ServerProfileFields {
  readonly signedIn: boolean;
  /**
   * The SHA-256 fingerprint of a certificate that the user chose to trust for this server,
   * because the system does not trust it; missing when the system trusts the server.
   */
  readonly trustedCertificate?: string;
}

/** A revision of a test case on a server. */
export interface ServerRevision {
  readonly id: string;
  /** Who saved it, as the server names the user; missing when the server does not know. */
  readonly savedBy?: string;
  /** ISO 8601. */
  readonly savedAt: string;
}

/** Whether a server runs a test case by itself, and how often. */
export interface ServerExecution {
  readonly enabled: boolean;
  readonly intervalMinutes: number;
}

/** A test case of the tenant of a server profile. */
export interface ServerTestcase {
  /** The identity of the test case (`testcase_id` of its file). */
  readonly id: string;
  readonly name: string;
  /** The revision that runs; missing until the first one is stored. */
  readonly head?: ServerRevision;
  /** Who is editing it now ("being edited by ..."); missing when nobody is. */
  readonly editedBy?: string;
  /** How the server runs it; missing when the user may not see the schedules of the tenant. */
  readonly execution?: ServerExecution;
}

/** A test case of a server that the editor opened or saved there. */
export interface ServerCopy {
  readonly profile: string;
  /** With `head`: the revision that the copy is based on. */
  readonly testcase: ServerTestcase;
  /** The editor holds the editing lease. False: it was opened read-only, and is not saved back. */
  readonly editing: boolean;
  /** The copy of its file that the host keeps, for the runtime to load and save. */
  readonly path: string;
  /**
   * Only in the answer of a save of a test case that an enabled schedule runs: what the server
   * says may go wrong with the runs of the revision just saved, or why the host could not ask.
   */
  readonly runCheck?: { readonly warnings: readonly string[] } | { readonly reason: string };
}

/** The graph of a revision on a server: its `testcase.json` and `layout.json`. */
export interface RevisionGraph {
  readonly testcase: JsonObject;
  readonly layout: JsonObject;
}

/** The answer to a change of the execution: what may go wrong with the runs, from the server. */
export interface ExecutionSaved {
  readonly execution: ServerExecution;
  readonly warnings: readonly string[];
}

/** A run that a server stored, as its list shows it. */
export interface ServerRun {
  readonly id: string;
  /** ISO 8601. */
  readonly startedAt: string;
  readonly durationUs: number;
  readonly exit: "ok" | "warning" | "critical" | "failed";
  /** What started it: a schedule, "run once", or a report uploaded from elsewhere. */
  readonly trigger: "schedule" | "manual" | "upload";
  /** Why it failed, in the words of the server; missing when the server says nothing. */
  readonly error?: string;
  /** False for a run that could not start: the server keeps no report of it. */
  readonly hasReport: boolean;
}

/** One page of the runs of a test case, the newest first. */
export interface ServerRunPage {
  readonly runs: readonly ServerRun[];
  /** Where the next page starts; missing on the last page. */
  readonly nextOffset?: number;
}

/** Where a run that `runOnce` asked for is. */
export interface ServerRunRequest {
  readonly state: "queued" | "running" | "finished" | "not_started" | "not_stored";
  /** The stored run: for `finished`, and for `not_started` the failed run that says why. */
  readonly runId?: string;
  /** Why it did not start or was not stored, in the words of the server. */
  readonly reason?: string;
}

export interface ServerAccess {
  profiles(): Promise<readonly ServerProfile[]>;

  /**
   * Adds a profile, or changes the one with the same name. A new address signs the profile out
   * and forgets the certificate trusted for the old one; another method signs it out.
   */
  saveProfile(profile: ServerProfileFields): Promise<void>;
  /** Removes a profile, its tokens and the certificate trusted for it. */
  removeProfile(profile: string): Promise<void>;

  /**
   * Signs a profile in, and resolves once the server took the token. With the method `token` the
   * editor gives the personal access token the user typed, and then forgets it; with
   * `identity_provider` the host opens the sign-in page of the provider in the browser of the
   * system and waits for it. The token is kept by the host. When the server has a certificate
   * that the system does not trust, the host shows its fingerprint and asks the user first.
   */
  signIn(profile: string, token?: string): Promise<void>;
  /** Stops waiting for the browser: the sign-in that waits fails with `cancelled`. */
  cancelSignIn(profile: string): Promise<void>;
  signOut(profile: string): Promise<void>;
  /** Takes back the trust in the certificate of a server: the next sign-in asks again. */
  forgetCertificate(profile: string): Promise<void>;

  // The test cases of a server. The host calls the server with the token of the profile; the
  // editor names a profile and a test case, never an address. An editor has one test case of a
  // server open at a time: opening, creating or closing another one ends the one before.

  /** The test cases of the tenant of a profile, by name. */
  testcases(profile: string): Promise<readonly ServerTestcase[]>;

  /**
   * Opens a test case of a server: the host downloads the file of its head revision into a copy
   * that the runtime loads and saves (`ServerCopy.path`). With `edit` the host takes the editing
   * lease first, and renews it until the test case is closed; `lease_held` says who holds it,
   * and the test case can then be opened read-only.
   */
  openTestcase(profile: string, testcaseId: string, edit: boolean): Promise<ServerCopy>;

  /** A new file where the runtime saves a test case before `createTestcase` sends it. */
  newCopy(): Promise<string>;

  /**
   * Creates a test case on a server from the file at `path` (from `newCopy`), with this name,
   * and opens it for edit. `name_taken`: the tenant has another test case with this name;
   * `testcase_exists`: the server has a test case with the identity of the file.
   */
  createTestcase(profile: string, name: string, path: string): Promise<ServerCopy>;

  /**
   * Saves the file at `path` (from `newCopy`) as the new head revision of the test case
   * `testcaseId` that the server has, the one with the identity of the file, and opens it for
   * edit. The save is based on the head revision `headId` that the user was shown: `head_changed`
   * (with the `data` of `saveTestcase`) when the server has a newer one now. With `name` the test
   * case is renamed on the server first; `name_taken` when another test case has that name. The
   * host takes the editing lease before anything changes: `lease_held` when somebody else holds it.
   */
  saveAsRevision(
    profile: string,
    testcaseId: string,
    headId: string,
    path: string,
    name?: string,
  ): Promise<ServerCopy>;

  /**
   * Sends the copy of the open test case as its new head revision, on top of the revision it was
   * opened at or last saved as. `head_changed` when someone else saved in the meantime: `data`
   * has `savedAt` and, when the server knows it, `savedBy`. With `onTop` the copy is saved on top
   * of that newer revision. `read_only` for a test case opened read-only.
   */
  saveTestcase(onTop: boolean): Promise<ServerCopy>;

  /** The graph of the newer revision that the last `head_changed` of the open test case found. */
  newerGraph(): Promise<RevisionGraph>;

  /** Turns the runs of the open test case on the server on or off. */
  setExecution(execution: ServerExecution): Promise<ExecutionSaved>;

  /** One page of the runs of the open test case on its server, from `offset`. */
  runs(offset: number): Promise<ServerRunPage>;

  /**
   * Downloads a run of the server of the open test case as one report file, which the runtime
   * loads as a report of this computer. The host keeps the file until `closeRun`, until another
   * run is opened, or until the editor closes. `report_missing`: the run has no report.
   */
  openRun(runId: string): Promise<string>;

  /** Removes the report file of the last `openRun`. */
  closeRun(): Promise<void>;

  /** The places where the tenant of the open test case can run it, by their labels. */
  locations(): Promise<readonly string[]>;

  /**
   * Asks the server to run the revision it has of the open test case once, at `location` or at
   * any place. Resolves with the id of the request, for `runRequest`.
   */
  runOnce(location?: string): Promise<string>;

  /** Where a run of `runOnce` is. `request_unknown`: the server forgot the request. */
  runRequest(requestId: string): Promise<ServerRunRequest>;

  /** Ends the editing lease of the open test case of the server, and forgets its copy. */
  closeTestcase(): Promise<void>;
}

// ----------------------------------------------------------------------------------- assistant

/** A model that the user set up in the host, as the editor offers it. */
export interface AssistantModel {
  /** Names the model in `AssistantRequest.model`; only the host knows what it stands for. */
  readonly id: string;
  /** What the user sees: the provider and the model, for example. */
  readonly name: string;
}

/** A tool call of the assistant: the tool and its input. */
export interface AssistantToolCall {
  /** Names the call, so that its result can name it too. */
  readonly id: string;
  readonly name: string;
  readonly input: JsonObject;
}

/**
 * One message of a conversation: a text of the user; a text of the assistant with the tool
 * calls it made; the result of one tool call (`content`: JSON text, or the sentence of a refusal
 * when `error`). A user message can follow the results of tool calls directly.
 *
 * `state` of an assistant message is what the host gave with the `end` of its answer: the editor
 * keeps it, sends it back as it came, and never shows or reads it. A model that thinks needs its
 * own blocks again while a turn with tool calls goes on.
 */
export type AssistantMessage =
  | { readonly role: "user"; readonly text: string }
  | {
      readonly role: "assistant";
      readonly text: string;
      readonly toolCalls: readonly AssistantToolCall[];
      readonly state?: JsonObject;
    }
  | {
      readonly role: "tool";
      readonly callId: string;
      readonly content: string;
      readonly error: boolean;
    };

/** A tool as the assistant gets it: its name, what it does, and the JSON Schema of its input. */
export interface AssistantTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
}

/** One request to a model: the whole conversation so far, the tools and the instructions. */
export interface AssistantRequest {
  /** The `id` of a model of `models()`. */
  readonly model: string;
  readonly instructions: string;
  readonly messages: readonly AssistantMessage[];
  readonly tools: readonly AssistantTool[];
}

/**
 * Why a request failed:
 * - `offline`: the provider cannot be reached (no network, or its address is wrong).
 * - `key_refused`: the provider refused the key.
 * - `model_unavailable`: the provider does not offer the model any more.
 * - `rate_limited`: too many requests for now.
 * - `no_credit`: the account at the provider has no credit or quota left.
 * - `refused`: the safety system of the provider declined the request.
 * - `not_set_up`: no assistant is set up with this id.
 * - `too_long`: the conversation is longer than the model or the host takes; only a new
 *   conversation goes on.
 * - `failed`: any other failure.
 */
export type AssistantFailure =
  | "offline"
  | "key_refused"
  | "model_unavailable"
  | "rate_limited"
  | "no_credit"
  | "refused"
  | "not_set_up"
  | "too_long"
  | "failed";

/**
 * - `complete`: the assistant ended its answer, or made its tool calls.
 * - `max_length`: the answer was cut at the longest length the model gives.
 */
export type AssistantEndReason = "complete" | "max_length";

/**
 * The answer of a request, piece by piece: text as it is written, each tool call once it is
 * complete, and last exactly one `end` or `failure`. `message` of a failure says more, in the
 * words of the host; it is safe to show. `state` of the end goes back with the message
 * (`AssistantMessage`).
 */
export type AssistantEvent =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "tool_call"; readonly call: AssistantToolCall }
  | { readonly kind: "end"; readonly reason: AssistantEndReason; readonly state?: JsonObject }
  | { readonly kind: "failure"; readonly code: AssistantFailure; readonly message?: string };

/**
 * An assistant as the user sets it up: a provider of `PROVIDER_PRESETS`, or `custom` with a
 * `name`, a `protocol` and a `baseUrl`; the model, by its id at the provider; the effort.
 */
export interface AssistantSetupFields {
  readonly provider: string;
  readonly name?: string;
  readonly protocol?: AssistantProtocol;
  readonly baseUrl?: string;
  readonly model: string;
  readonly effort: AssistantEffort;
}

export interface AssistantSetup extends AssistantSetupFields {
  readonly id: string;
  /** The host keeps a key for it. The key itself never comes back. */
  readonly hasKey: boolean;
}

/**
 * Conversations with assistants, and the assistants the user sets up. The host talks with the
 * provider and keeps its key; the editor sends a conversation and gets the answer, and never
 * learns a key.
 */
export interface AssistantAccess {
  /** The models the user set up, in the order of the user; empty when there is none. */
  models(): Promise<readonly AssistantModel[]>;
  /**
   * Sends a request; the listener gets its answer. `dispose` cancels it: no event comes after
   * that, not even the end.
   */
  request(request: AssistantRequest, listener: (event: AssistantEvent) => void): Disposable;
  /** The assistants the user set up, for the settings. */
  setups(): Promise<readonly AssistantSetup[]>;
  /**
   * Adds an assistant (no `id`) or changes one, and resolves with its id. `key` is the key the
   * user typed: the host keeps it, and the editor forgets it. A changed provider or address
   * without a new key drops the key that was kept.
   */
  save(setup: AssistantSetupFields & { readonly id?: string }, key?: string): Promise<string>;
  /** Removes an assistant and its key, after the host asked the user. `cancelled` when not. */
  remove(id: string): Promise<void>;
  /** The models the provider of an assistant offers, by id; null when it gives no list. */
  providerModels(id: string): Promise<readonly string[] | null>;
  /** Sends one tiny request. Rejects with a HostError whose message says what to do. */
  test(id: string): Promise<void>;
  /** Opens the page where the provider gives keys, in the browser of the system. */
  openKeyPage(provider: string): Promise<void>;
}

// -------------------------------------------------------------------------------------- errors

/**
 * The error every method of the host rejects with. `message` is safe to show to the user; `code`
 * is stable and can be tested by the editor.
 */
export class HostError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly data?: JsonObject,
  ) {
    super(message);
    this.name = "HostError";
  }
}
