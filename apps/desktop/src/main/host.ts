// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The main-process side of HostBridge: it answers the requests of the window.

import { randomUUID } from "node:crypto";
import { parse } from "node:path";
import { Validator } from "@cfworker/json-schema";
import { BrowserWindow, dialog, ipcMain, type WebContents } from "electron";
import { HostError, type TestCaseLocation } from "@alyvix/editor-ui/host";
import {
  HOST_PAYLOAD_SCHEMAS,
  SESSION_CHANNEL,
  type HostChannel,
  type HostReply,
  type HostRequests,
  type SessionMessage,
} from "../shared/ipc.js";
import { runtimeCommand, RuntimeProcess } from "./runtime/process.js";
import type { SettingsStore } from "./settings.js";

const TEST_CASE_FILTERS = [
  { name: "Alyvix test cases and reports", extensions: ["alyvix"] },
  { name: "All files", extensions: ["*"] },
];

interface OwnedSession {
  readonly process: RuntimeProcess;
  /** The window that started the session: no other one may use it. */
  readonly owner: WebContents;
}

const sessions = new Map<string, OwnedSession>();

/** Registers the handler of every channel. Only pages of `appOrigin` are answered. */
export function registerHostHandlers(appOrigin: string, settings: SettingsStore): void {
  handle(appOrigin, "testcases.pick_to_open", async (_payload, sender) => {
    const { filePaths } = await dialog.showOpenDialog(windowOf(sender), {
      properties: ["openFile"],
      filters: TEST_CASE_FILTERS,
    });
    return fileLocation(filePaths[0]);
  });

  handle(appOrigin, "testcases.pick_to_save", async ({ suggestedName }, sender) => {
    const { filePath } = await dialog.showSaveDialog(windowOf(sender), {
      defaultPath: `${suggestedName}.alyvix`,
      filters: TEST_CASE_FILTERS,
    });
    return fileLocation(filePath);
  });

  handle(appOrigin, "testcases.display_name", ({ path }) => Promise.resolve(parse(path).name));

  handle(appOrigin, "runtime.start", async (_payload, sender) => {
    const session = randomUUID();
    const tell = (message: SessionMessage): void => {
      if (!sender.isDestroyed()) sender.send(SESSION_CHANNEL, message);
    };
    const python = String(settings.values["runtime.python"]);
    const process = await RuntimeProcess.start(runtimeCommand(python, globalThis.process.env), {
      event: (method, params) => tell({ session, kind: "event", method, params }),
      closed: (reason) => {
        sessions.delete(session);
        tell({ session, kind: "closed", reason });
      },
    });
    sessions.set(session, { process, owner: sender });
    // A window that goes away takes its runtime with it.
    sender.once("destroyed", () => void process.close());
    return { session };
  });

  handle(appOrigin, "runtime.request", ({ session, method, params }, sender) =>
    sessionOf(session, sender).request(method, params),
  );

  handle(appOrigin, "runtime.start_run", ({ session, method, params, secrets }, sender) => {
    const process = sessionOf(session, sender);
    if (Object.keys(secrets).length > 0) {
      throw new HostError(
        "not_available",
        "This version of Studio cannot give secret values to a run yet.",
      );
    }
    return process.request(method, params);
  });

  handle(appOrigin, "runtime.close", async ({ session }, sender) => {
    await sessionOf(session, sender).close();
    return null;
  });

  handle(appOrigin, "settings.read", () => Promise.resolve(settings.values));

  handle(appOrigin, "settings.write", async ({ changes }) => {
    await settings.write(changes);
    return null;
  });
}

/** Ends every runtime process. Called before the application quits. */
export async function closeAllSessions(): Promise<void> {
  await Promise.all([...sessions.values()].map(({ process }) => process.close()));
}

export function hasOpenSessions(): boolean {
  return sessions.size > 0;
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

function fileLocation(path: string | undefined): TestCaseLocation | null {
  return path === undefined || path === "" ? null : { kind: "file", path };
}

function sessionOf(session: string, sender: WebContents): RuntimeProcess {
  const owned = sessions.get(session);
  if (owned === undefined || owned.owner !== sender) {
    throw new HostError("runtime_closed", "The Alyvix runtime is not running any more.");
  }
  return owned.process;
}
