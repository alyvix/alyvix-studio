// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The tool server: the tools of an assistant for other programs, through the Model Context
// Protocol on standard input and output. It is a plain Node.js program with no part of Electron:
// the Studio program runs it as Node.js (see tool-server-main.ts), because the graphical start
// of Electron writes an empty line on the standard output on Windows before any code of Studio
// runs, and that output must carry only messages of the protocol.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { serveOnStreams, ToolSession } from "@alyvix/mcp-server";
import { LOG_SETTLE_MS, type LogFile } from "./log-file.js";
import { bundledRuntime, runtimeCommand, RuntimeProcess } from "./runtime/process.js";
import { SettingsStore } from "./settings.js";
import { userDataFolder } from "./user-data.js";

/** The switch with which the Studio program starts the tool server instead of a window. */
export const TOOL_SERVER_SWITCH = "--mcp";

/** The switch that lets `inspect_page` give the content of pages to the client. */
export const PAGE_CONTENT_SWITCH = "--allow-page-content";

/**
 * Serves the tools until the client closes the standard input, or the process is asked to end;
 * then the runtime ends too. Standard output carries only messages of the protocol: the logs go
 * to standard error, and to the log file.
 */
export async function serveTools(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  log: LogFile,
): Promise<void> {
  // The settings of the user say where the runtime is, as for a window; they are read again at
  // every start of the runtime.
  const userData = userDataFolder(argv, env);
  // Electron makes the folder for a window; here Studio may never have started for this user.
  // Only the user reads the folder, as when Studio itself makes it.
  await mkdir(userData, { recursive: true, mode: 0o700 });
  const settings = await SettingsStore.open(userData, () => undefined);
  // An installed Studio: this module is in resources/app.asar/dist/main.
  const bundled = bundledRuntime(join(import.meta.dirname, "..", "..", ".."));
  const session = new ToolSession({
    startRuntime: (listeners) =>
      RuntimeProcess.start(
        runtimeCommand(String(settings.values["runtime.python"]), env, bundled),
        listeners,
      ),
    allowPageContent: argv.includes(PAGE_CONTENT_SWITCH),
  });
  const served = serveOnStreams(session, process.stdin, process.stdout);
  let ending = false;
  const end = (): void => {
    if (ending) return;
    ending = true;
    void Promise.allSettled([served.close(), session.close()])
      .then(() => {
        settings.close();
        return log.settled(LOG_SETTLE_MS);
      })
      .finally(() => process.exit(0));
  };
  process.stdin.once("end", end);
  process.stdin.once("error", (error) => {
    console.error("The standard input cannot be read any more.", error);
    end();
  });
  process.once("SIGTERM", end);
  process.once("SIGINT", end);
}
