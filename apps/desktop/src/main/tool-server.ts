// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// `alyvix-studio --mcp`: the tools of an assistant for other programs, through the Model Context
// Protocol on standard input and output. No window opens; the runtime starts as Studio starts it.

import { createReadStream } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import { serveOnStreams, ToolSession } from "@alyvix/mcp-server";
import { runtimeCommand, RuntimeProcess } from "./runtime/process.js";
import { SettingsStore } from "./settings.js";

/** The switch that starts the tool server instead of a window. */
export const TOOL_SERVER_SWITCH = "--mcp";

/** The switch that lets `inspect_page` give the content of pages to the client. */
export const PAGE_CONTENT_SWITCH = "--allow-page-content";

/**
 * Serves the tools until the client closes the standard input, or the process is asked to end;
 * then the runtime ends too. Standard output carries only messages of the protocol: the logs go
 * to standard error.
 */
export async function startToolServer(): Promise<void> {
  // The data of the browser engine is kept apart from the one of a Studio window that is open.
  app.setPath("sessionData", join(app.getPath("userData"), "tool-server"));
  await app.whenReady();
  app.dock?.hide();
  // The settings of the user say where the runtime is, as for a window; they are read again at
  // every start of the runtime.
  const settings = await SettingsStore.open(app.getPath("userData"), () => undefined);
  const session = new ToolSession({
    startRuntime: (listeners) =>
      RuntimeProcess.start(
        runtimeCommand(String(settings.values["runtime.python"]), process.env),
        listeners,
      ),
    allowPageContent: process.argv.includes(PAGE_CONTENT_SWITCH),
  });
  // On Windows the main process of Electron gets no data through `process.stdin`; a stream of
  // the file descriptor gets it on every system.
  const input = createReadStream("", { fd: 0 });
  const served = serveOnStreams(session, input, process.stdout);
  let ending = false;
  const end = (): void => {
    if (ending) return;
    ending = true;
    void Promise.allSettled([served.close(), session.close()]).finally(() => {
      settings.close();
      app.exit(0);
    });
  };
  input.once("end", end);
  input.once("error", (error) => {
    console.error("The standard input cannot be read any more.", error);
    end();
  });
  process.once("SIGTERM", end);
  process.once("SIGINT", end);
}
