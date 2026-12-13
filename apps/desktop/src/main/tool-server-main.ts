// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The program of the tool server. The Studio program runs it as plain Node.js: with the variable
// ELECTRON_RUN_AS_NODE set and the path of this file as its first argument, or by itself when it
// is started with `--mcp` (see main.ts).

import { serveTools } from "./tool-server.js";

// The variable is for this process only: a program that the runtime starts, a browser or an
// application of the user, must start as it always does.
delete process.env["ELECTRON_RUN_AS_NODE"];

serveTools(process.argv, process.env).catch((error: unknown) => {
  console.error("The tool server could not start.", error);
  process.exit(1);
});
