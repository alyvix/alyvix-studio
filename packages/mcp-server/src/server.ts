// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Readable, Writable } from "node:stream";
import { ASSISTANT_INSTRUCTIONS, toolDefinitions, type ToolResult } from "@alyvix/assistant-tools";
import { fromJsonSchema, McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import {
  serveStdio,
  StdioServerTransport,
  type StdioServerHandle,
} from "@modelcontextprotocol/server/stdio";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/server/validators/cf-worker";
import serverPackage from "../package.json" with { type: "json" };
import { fileToolDefinitions } from "./file-tools.js";
import type { ToolSession } from "./tool-session.js";

// The schemas of the tools are draft 07; the validator interprets them and compiles no code.
const validator = new CfWorkerJsonSchemaValidator({ draft: "7", shortcircuit: false });

/** A tool result for the client: the content as JSON text, or the refusal as plain text. */
function toCallResult(result: ToolResult): CallToolResult {
  return result.ok
    ? { content: [{ type: "text", text: JSON.stringify(result.content) }] }
    : { content: [{ type: "text", text: result.message }], isError: true };
}

/**
 * The server of the protocol for one connection. The SDK checks the input of every call against
 * the schema of its tool before the session gets it.
 */
export function createToolServer(session: ToolSession): McpServer {
  // The changes of the tool server go into the file at once: no sentence about a review.
  const server = new McpServer(
    { name: "alyvix-studio", version: serverPackage.version },
    { instructions: ASSISTANT_INSTRUCTIONS },
  );
  // The file tools, then the tools of an assistant in Studio.
  for (const tool of [...fileToolDefinitions, ...toolDefinitions()]) {
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: fromJsonSchema(tool.inputSchema, validator) },
      async (input) => toCallResult(await session.call(tool.name, input)),
    );
  }
  return server;
}

/**
 * Serves the tools on a pair of streams, the standard input and output of the program: one JSON
 * message on each line. The streams carry nothing else.
 */
export function serveOnStreams(
  session: ToolSession,
  input: Readable,
  output: Writable,
): StdioServerHandle {
  return serveStdio(() => createToolServer(session), {
    transport: new StdioServerTransport(input, output),
    onerror: (error) => console.error("A message of the client could not be handled.", error),
  });
}
