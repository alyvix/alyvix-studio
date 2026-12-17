// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Runs in the window before the editor, in a world of its own. It gives the editor one small
// object and nothing of Electron or Node.js.

import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import type { BrowserState, JsonObject, UpdateNotice } from "@alyvix/editor-ui/host";
import {
  ASSISTANT_CHANNEL,
  BROWSER_CHANNEL,
  UPDATE_CHANNEL,
  DESKTOP_API_NAME,
  DROPPED_CHANNEL,
  KEEP_CHANNEL,
  SAVE_CHANNEL,
  SESSION_CHANNEL,
  SETTINGS_CHANNEL,
  type AssistantAnswer,
  type DesktopApi,
  type SessionMessage,
} from "../shared/ipc.js";

const api: DesktopApi = {
  // The main process answers only the channels it knows, and checks every payload. The path of a
  // dropped file comes only from `droppedFile`, never from the page.
  invoke: (channel, payload) =>
    channel === DROPPED_CHANNEL
      ? Promise.reject(new Error("This channel is not open to the page."))
      : ipcRenderer.invoke(channel, payload),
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
  onKeepRequested: (listener) => {
    const forward = (): void => listener();
    ipcRenderer.on(KEEP_CHANNEL, forward);
    return () => ipcRenderer.removeListener(KEEP_CHANNEL, forward);
  },
  onAssistantAnswer: (listener) => {
    const forward = (_event: IpcRendererEvent, answer: AssistantAnswer): void => listener(answer);
    ipcRenderer.on(ASSISTANT_CHANNEL, forward);
    return () => ipcRenderer.removeListener(ASSISTANT_CHANNEL, forward);
  },
  onBrowserState: (listener) => {
    const forward = (_event: IpcRendererEvent, state: BrowserState): void => listener(state);
    ipcRenderer.on(BROWSER_CHANNEL, forward);
    return () => ipcRenderer.removeListener(BROWSER_CHANNEL, forward);
  },
  onUpdateNotice: (listener) => {
    const forward = (_event: IpcRendererEvent, notice: UpdateNotice | null): void =>
      listener(notice);
    ipcRenderer.on(UPDATE_CHANNEL, forward);
    return () => ipcRenderer.removeListener(UPDATE_CHANNEL, forward);
  },
  droppedFile: (file) => {
    // Empty for a file that the page made itself: it has no path on this machine.
    const path = webUtils.getPathForFile(file);
    return path === ""
      ? Promise.resolve({ ok: true, value: null })
      : ipcRenderer.invoke(DROPPED_CHANNEL, { path });
  },
};

contextBridge.exposeInMainWorld(DESKTOP_API_NAME, api);
