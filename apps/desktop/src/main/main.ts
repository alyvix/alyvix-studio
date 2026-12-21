// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeTheme,
  net,
  protocol,
  safeStorage,
  session,
  shell,
  webContents,
} from "electron";
import type { JsonObject } from "@alyvix/editor-ui/host";
import { SETTINGS_CHANNEL, UPDATE_CHANNEL } from "../shared/ipc.js";
import {
  askAboutChanges,
  closeAllSessions,
  hasOpenSessions,
  giveFile,
  hasUnsavedChanges,
  keepAllCopies,
  registerHostHandlers,
  saveThenClose,
} from "./host.js";
import { LOG_NAME, LOG_SETTLE_MS, settleThenExit, startLog } from "./log-file.js";
import { isMediaAddress, serveMedia } from "./media.js";
import { APP_ORIGIN, APP_SCHEME, serveEditor } from "./pages.js";
import { RecoveryStore } from "./recovery.js";
import { ServerCopies } from "./server-testcases.js";
import { ServerProfiles } from "./servers.js";
import { SettingsStore } from "./settings.js";
import { PAGE_CONTENT_SWITCH, TOOL_SERVER_SWITCH } from "./tool-server.js";
import { logFolder, USER_DATA_SWITCH } from "./user-data.js";
import { argon2idKey, Vault, type SystemCipher } from "./vault.js";
import { filesOfArguments } from "./arguments.js";
import { Assistants } from "./assistants.js";
import { installCommandLineTool } from "./command-line.js";
import { menuTemplate } from "./menu.js";
import { bundledRuntime } from "./runtime/process.js";
import { isSignedBuild, updateMode } from "./update-policy.js";
import { Updates } from "./updates.js";

const builtFiles = join(import.meta.dirname, "..");

// The tool server opens no window and keeps no recovery copy: it runs beside a Studio that is open.
const toolServer = process.argv.includes(TOOL_SERVER_SWITCH);

// One process has all the windows of a user data folder. Two processes would each take the
// recovery copies of the other for what a crash left, and write the settings over each other.
// A second start only asks the first process for another window, and ends.
// The AppImage starts the program with --no-sandbox when the system does not give it the user
// namespaces that the sandbox of the window needs (Ubuntu 24.04 and later). Studio shows no
// window without that sandbox: it says what to install instead.
// The program of an AppImage has the AppRun script next to it, also when it runs unpacked.
// On Linux the command alyvix-studio starts the program once more with this switch (and
// --no-sandbox) when the program ended on an error, such as a sandbox that could not start, before
// it could say anything: the process only says in a box what to do, and opens no window.
const startFailed = !toolServer && app.commandLine.hasSwitch("start-failed");
const sandboxRefused =
  !toolServer &&
  !startFailed &&
  app.commandLine.hasSwitch("no-sandbox") &&
  existsSync(join(dirname(process.execPath), "AppRun"));

const firstProcess =
  !toolServer && !sandboxRefused && !startFailed && app.requestSingleInstanceLock();
if (!toolServer && !sandboxRefused && !startFailed && !firstProcess) app.quit();

// The process that has the windows keeps a log, also when it only says why it cannot start. The
// tool server keeps it in its own process (tool-server.ts), in the same file.
const log =
  firstProcess || sandboxRefused
    ? startLog(logFolder(process.argv, process.env), "window")
    : undefined;
if (log !== undefined) app.setAppLogsPath(log.folder);

/** Ends this process with an error, once the log has what was written before. */
function exitWithError(): void {
  void (log?.settled(LOG_SETTLE_MS) ?? Promise.resolve()).then(() => app.exit(1));
}

/** Opens one more window, with a file to open in it, once the application has started. */
let openAnotherWindow: ((file?: string) => void) | undefined;

/** The files to open in the first windows: the arguments of this start, and on macOS its events. */
const filesAtStart = toolServer ? [] : filesOf(process.argv, process.cwd());

app.on("second-instance", (_event, argv, workingDirectory) => {
  const files = filesOf(argv, workingDirectory);
  if (files.length === 0) openAnotherWindow?.();
  for (const file of files) openAnotherWindow?.(file);
});

// macOS gives the files that the user opens with Studio as events, also before the start.
app.on("open-file", (event, path) => {
  event.preventDefault();
  if (openAnotherWindow === undefined) filesAtStart.push(path);
  else openAnotherWindow(path);
});

// Every page runs in the sandbox of the operating system, whatever a window asks for.
app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true } },
]);

app.on("web-contents-created", (_event, contents) => {
  // The window shows the editor and nothing else: no other page, no new window, no embedded page.
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

app.on("window-all-closed", () => app.quit());

/** How long a quit waits for the servers to take back the editing leases of the windows. */
const LEASE_RELEASE_MS = 3000;

/** The test cases of servers that the windows have open, once the application has started. */
let serverCopies: ServerCopies | undefined;

/** How long "Restart and update" waits for the recovery copies of the windows. */
const KEEP_COPIES_MS = 3000;

/** The notice of a newer version, once the application has started. */
let updates: Updates | undefined;

/**
 * Whether a window with changes that are not saved asks before it closes. Not when the user chose
 * "Restart and update": the recovery copy of the window offers the changes at the next start.
 */
function asksBeforeClosing(window: BrowserWindow): boolean {
  return updates?.installing !== true && hasUnsavedChanges(window.webContents);
}

let endedForQuit = false;
app.on("before-quit", (event) => {
  // A window with unsaved changes asks first (its `close` handler); the runtimes are closed only
  // once the user has agreed to lose them.
  const unsaved = BrowserWindow.getAllWindows().filter(asksBeforeClosing);
  if (unsaved.length > 0) {
    event.preventDefault();
    for (const window of unsaved) window.close();
    return;
  }
  if (endedForQuit || (!hasOpenSessions() && serverCopies?.inUse !== true)) return;
  // The runtime processes and their browsers must not outlive the application, and other users
  // of a server must not see a test case as "being edited" by one that is gone.
  event.preventDefault();
  void Promise.allSettled([closeAllSessions(), serverCopies?.closeAll(LEASE_RELEASE_MS)]).finally(
    () => {
      endedForQuit = true;
      app.quit();
    },
  );
});

// The last records of a quit (such as the end of each runtime) reach the log before the process
// ends. The runtimes and the leases have already ended in before-quit.
if (log !== undefined) {
  const exit = (): void => app.exit(0);
  app.on("will-quit", settleThenExit(log, exit));
}

function openWindow(recovery: RecoveryStore, file: string | undefined): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    // Narrower or lower, the panels, the bar and the sentences of the status bar no longer fit.
    minWidth: 800,
    minHeight: 600,
    // macOS: a program may give the window a size that its screen does not hold, as on the
    // other systems. The tests of the application do so on a small screen.
    enableLargerThanScreen: true,
    show: false,
    webPreferences: {
      preload: join(builtFiles, "preload", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  if (file !== undefined) giveFile(window.webContents, file);
  window.once("ready-to-show", () => window.show());
  window.on("close", (event) => {
    if (!asksBeforeClosing(window)) return;
    event.preventDefault();
    askAboutChanges(window).then(
      async (answer) => {
        // The window closes by itself once the editor has saved; a save that fails leaves it open.
        if (answer === "save") saveThenClose(window);
        if (answer !== "discard") return;
        // The user gave the changes up: their recovery copy goes too.
        await recovery
          .forget(window.webContents)
          .catch((error: unknown) =>
            console.error("The recovery copy could not be removed.", error),
          );
        // Destroying skips this handler: the user has already answered.
        window.destroy();
      },
      (error: unknown) => console.error("The question before closing failed.", error),
    );
  });
  void window.loadURL(`${APP_ORIGIN}/index.html`);
}

/** Everything that must be in place before the window opens. */
async function start(): Promise<void> {
  // The editor needs no camera, no microphone, no place, no notification: every request is
  // refused.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, decide) =>
    decide(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  protocol.handle(APP_SCHEME, (request) =>
    isMediaAddress(request.url)
      ? serveMedia(request)
      : serveEditor(request, join(builtFiles, "renderer"), (fileAddress) => net.fetch(fileAddress)),
  );
  const settings = await SettingsStore.open(app.getPath("userData"), (changes) => {
    followTheme(changes);
    tellPages(SETTINGS_CHANNEL, changes);
  });
  followTheme(settings.values);
  const userData = app.getPath("userData");
  const recovery = await RecoveryStore.open(userData);
  // The report of the last run of each window is in the user data folder; the reports of an
  // earlier start of Studio are not kept.
  const reports = join(userData, "reports");
  await rm(reports, { recursive: true, force: true });
  const vault = await Vault.open(userData, systemCipher, argon2idKey);
  // The servers are reached through sessions apart, kept in memory: the windows have no network.
  const servers = await ServerProfiles.open(userData, vault, () =>
    session.fromPartition(`servers-${randomUUID()}`),
  );
  // The copies of the test cases that the windows opened from servers; none outlives a start.
  const copiesFolder = join(userData, "server-copies");
  await rm(copiesFolder, { recursive: true, force: true });
  const copies = new ServerCopies(
    copiesFolder,
    (profile) => (path, init, timeoutMs) => servers.callTenant(profile, path, init, timeoutMs),
    leaseHolder(),
  );
  serverCopies = copies;
  const bundled = bundledRuntime(join(builtFiles, "..", ".."));
  const found = new Updates(
    (notice) => tellPages(UPDATE_CHANNEL, notice),
    () => keepAllCopies(KEEP_COPIES_MS),
  );
  updates = found;
  // The providers of assistants are reached through a session of their own, in memory, with the
  // proxy and the certificates of the system.
  const providers = session.fromPartition(`assistants-${randomUUID()}`);
  const assistants = new Assistants(settings, vault, (input, init) =>
    providers.fetch(input instanceof URL ? input.href : input, init),
  );
  // The code of a test case that is debugged, by the id of the test case, for the IDE.
  registerHostHandlers(
    APP_ORIGIN,
    settings,
    reports,
    join(userData, "workspaces"),
    recovery,
    vault,
    servers,
    copies,
    bundled,
    found,
    assistants,
  );
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate(process.platform, {
        openExternal: (address) => void shell.openExternal(address),
        // Only an installed Studio has the launcher that the command links.
        ...(process.platform === "darwin" && app.isPackaged
          ? { installCommandLineTool: () => void installCommandLineTool() }
          : {}),
      }),
    ),
  );
  openAnotherWindow = (file) => openWindow(recovery, file);
  if (filesAtStart.length === 0) openWindow(recovery, undefined);
  for (const file of filesAtStart) openWindow(recovery, file);
  // An installed Studio looks for a newer version once, without delaying the windows. The
  // offline installer, with the browser inside, is for computers without internet: it never asks.
  if (app.isPackaged && settings.values["updates.check"] === true && bundled?.browsers !== true) {
    void isSignedBuild(app.getAppPath()).then((signed) =>
      found.check(updateMode(process.platform, signed)),
    );
  }
}

/** Sends a message to every page of the application, and to no other page. */
function tellPages(channel: string, message: unknown): void {
  for (const contents of webContents.getAllWebContents()) {
    if (!contents.isDestroyed() && contents.mainFrame.origin === APP_ORIGIN) {
      contents.send(channel, message);
    }
  }
}

/**
 * Starts this program again as plain Node.js on the tool server (tool-server-main.ts), with the
 * streams of this process, and ends when it ends. The tool server uses no part of Electron.
 */
function startToolServer(): void {
  const userData = app.getPath("userData");
  // The browser engine of this process keeps its data apart from a Studio window that is open.
  app.setPath("sessionData", join(userData, "tool-server"));
  void app.whenReady().then(() => app.dock?.hide());
  const server = spawn(
    process.execPath,
    [
      join(import.meta.dirname, "tool-server.js"),
      `${USER_DATA_SWITCH}${userData}`,
      ...process.argv.filter((argument) => argument === PAGE_CONTENT_SWITCH),
    ],
    { stdio: "inherit", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
  );
  server.once("error", (error) => {
    console.error("The tool server could not start.", error);
    app.exit(1);
  });
  server.once("exit", (code) => app.exit(code ?? 1));
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => server.kill(signal));
  }
}

// No top-level await here: Electron finishes loading this module before it becomes ready.
// Only the first process starts the application: a later one has already asked to quit.
if (toolServer) startToolServer();
else if (sandboxRefused) refuseWithoutSandbox();
else if (startFailed) explainFailedStart();
else if (firstProcess) {
  void app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      // The details are for the terminal or the log; the user gets a sentence to act on.
      console.error(error);
      dialog.showErrorBox(
        "Alyvix Studio could not start",
        "Check that the folder of your Alyvix Studio settings can be read and written, then start Alyvix Studio again.",
      );
      exitWithError();
    });
}

/** Says on the terminal and in a window which package to install instead of the AppImage, and ends. */
function refuseWithoutSandbox(): void {
  const offline = existsSync(join(process.resourcesPath, "python", "browsers")) ? "-offline" : "";
  const version = app.getVersion();
  const message =
    "This system does not let the AppImage use the sandbox that protects the window of Alyvix " +
    "Studio, so Alyvix Studio does not start from it. Install the package of the same release " +
    `instead: Alyvix-Studio-${version}-linux-amd64${offline}.deb on Debian and Ubuntu, or ` +
    `Alyvix-Studio-${version}-linux-x86_64${offline}.rpm on Red Hat Enterprise Linux and others.`;
  console.error(message);
  void app.whenReady().then(() => {
    dialog.showErrorBox("Alyvix Studio cannot start from the AppImage", message);
    exitWithError();
  });
}

/**
 * Says on the terminal and in a window why the program before probably ended and what to do, and
 * ends. The command alyvix-studio has already written its own sentence in the log.
 */
function explainFailedStart(): void {
  const message =
    "Alyvix Studio stopped because of an error. When this happens at the start, most often this " +
    "system does not let the window of Alyvix Studio use the sandbox of Chromium, which " +
    "protects the computer from the pages that the window shows.\n\n" +
    "In a container, give the container the capability SYS_ADMIN.\n\n" +
    "Elsewhere, ask the administrator to allow user namespaces, or reinstall the package: it " +
    `makes ${join(dirname(process.execPath), "chrome-sandbox")} setuid root, which works only ` +
    "on a disk that is not mounted with nosuid.\n\n" +
    `The log file has the details: ${join(logFolder(process.argv, process.env), LOG_NAME)}`;
  console.error(message);
  void app.whenReady().then(() => {
    dialog.showErrorBox("Alyvix Studio could not start", message);
    exitWithError();
  });
}

/**
 * The protection of the operating system. On Linux without a secret service Electron falls back
 * to a fixed key (`basic_text`), which protects nothing: the vault then asks for a passphrase.
 */
const systemCipher: SystemCipher = {
  available: () =>
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text"),
  encrypt: (text) => safeStorage.encryptString(text),
  decrypt: (data) => safeStorage.decryptString(data),
};

/**
 * The name that other users of a server see while this user edits a test case there: the user of
 * the system and the computer, as the server knows nothing better to show from a token.
 */
function leaseHolder(): string {
  let user = "";
  try {
    user = userInfo().username;
  } catch (error) {
    // Some systems have no name for the user of a process.
    console.error("The name of the user is not known.", error);
  }
  const holder = user === "" ? `Alyvix Studio on ${hostname()}` : `${user} on ${hostname()}`;
  // The server takes a name of 1 to 100 characters, without control characters.
  return holder.replace(/\p{Cc}/gu, "").slice(0, 100);
}

/** The files that a start was given, as `filesOfArguments` says. */
function filesOf(argv: readonly string[], workingDirectory: string): string[] {
  return filesOfArguments(argv, workingDirectory, app.getAppPath());
}

/** The frame of the window and what Chromium draws itself follow the theme of the settings. */
function followTheme(values: JsonObject): void {
  const theme = values["appearance.theme"];
  if (theme === "light" || theme === "dark" || theme === "system") nativeTheme.themeSource = theme;
}
