// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Runs in the window before the editor, in a world of its own. It gives the editor one small
// object and nothing of Electron or Node.js.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { JsonObject } from "@alyvix/editor-ui/host";
import {
  DESKTOP_API_NAME,
  SAVE_CHANNEL,
  SESSION_CHANNEL,
  SETTINGS_CHANNEL,
  type DesktopApi,
  type SessionMessage,
} from "../shared/ipc.js";

const api: DesktopApi = {
  // The main process answers only the channels it knows, and checks every payload.
  invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
  onSessionMessage: (listener) => {
    const forward = (_event: IpcRendererEvent, message: SessionMessage): void => listener(message);
    ipcRenderer.on(SESSION_CHANNEL, forward);
    return () => ipcRenderer.removeListener(SESSION_CHANNEL, forward);
  },
  onSettingsChanged: (listener) => {
    const forward = (_event: IpcRendererEvent, changes: JsonObject): void => listener(changes);
    ipcRenderer.on(SETTINGS_CHANNEL, forward);
    return () => ipcRenderer.removeListener(SETTINGS_CHANNEL, forward);
  },
  onSaveRequested: (listener) => {
    const forward = (): void => listener();
    ipcRenderer.on(SAVE_CHANNEL, forward);
    return () => ipcRenderer.removeListener(SAVE_CHANNEL, forward);
  },
};

contextBridge.exposeInMainWorld(DESKTOP_API_NAME, api);
