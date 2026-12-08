// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { join } from "node:path";
import { app, BrowserWindow, net, protocol, session } from "electron";
import { closeAllSessions, hasOpenSessions, registerHostHandlers } from "./host.js";
import { APP_ORIGIN, APP_SCHEME, serveEditor } from "./pages.js";

const builtFiles = join(import.meta.dirname, "..");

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

let runtimesEnded = false;
app.on("before-quit", (event) => {
  if (runtimesEnded || !hasOpenSessions()) return;
  // The runtime processes and their browsers must not outlive the application.
  event.preventDefault();
  void closeAllSessions().finally(() => {
    runtimesEnded = true;
    app.quit();
  });
});

function openWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: {
      preload: join(builtFiles, "preload", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  window.once("ready-to-show", () => window.show());
  void window.loadURL(`${APP_ORIGIN}/index.html`);
}

// No top-level await here: Electron finishes loading this module before it becomes ready.
void app.whenReady().then(() => {
  // The editor needs no camera, no microphone, no place, no notification: every request is
  // refused.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, decide) =>
    decide(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  protocol.handle(APP_SCHEME, (request) =>
    serveEditor(request, join(builtFiles, "renderer"), (fileAddress) => net.fetch(fileAddress)),
  );
  registerHostHandlers(APP_ORIGIN);
  openWindow();
});
