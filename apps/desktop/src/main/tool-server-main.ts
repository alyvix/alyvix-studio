// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The program of the tool server. The Studio program runs it as plain Node.js: with the variable
// ELECTRON_RUN_AS_NODE set and the path of this file as its first argument, or by itself when it
// is started with `--mcp` (see main.ts).

import { LOG_SETTLE_MS, startLog } from "./log-file.js";
import { serveTools } from "./tool-server.js";
import { logFolder } from "./user-data.js";

// The variable is for this process only: a program that the runtime starts, a browser or an
// application of the user, must start as it always does.
delete process.env["ELECTRON_RUN_AS_NODE"];

// What this process writes on its standard error still goes to the client too.
const log = startLog(logFolder(process.argv, process.env), "tool server");

serveTools(process.argv, process.env, log).catch((error: unknown) => {
  console.error("The tool server could not start.", error);
  void log.settled(LOG_SETTLE_MS).then(() => process.exit(1));
});
