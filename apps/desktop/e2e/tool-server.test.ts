// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Starts the tool server of the built application and speaks the Model Context Protocol with it
// on its standard input and output, as the client of an assistant does, with a real runtime.
// Build the application first: `npm run test:e2e` does both.

import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { _electron as electron } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { userDataFolder } from "../src/main/user-data.js";

const RUNTIME_PYTHON_VARIABLE = "ALYVIX_STUDIO_PYTHON";
const realPython = process.env[RUNTIME_PYTHON_VARIABLE] ?? "";
const applicationFolder = join(import.meta.dirname, "..");
const main = { kind: "event", id: "main" } as const;

/** The environment of this test, with the runtime of the variable. */
function environment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) env[name] = value;
  }
  return env;
}

interface Served {
  readonly client: Client;
  /** The process of the tool server. */
  readonly pid: number;
  /** What the tool server wrote on its standard error so far. */
  readonly errors: () => string;
}

/** The Studio program: in a clone, the Electron program of the repository. */
function studioProgram(): string {
  const program: unknown = createRequire(import.meta.url)("electron");
  if (typeof program !== "string") throw new Error("the Electron program was not found");
  return program;
}

/**
 * The two ways to start the tool server with its own user data folder: the program as plain
 * Node.js on the built tool server, and the program with `--mcp`, which does the same by itself.
 */
function command(userData: string, way: "node" | "switch") {
  const folder = `--user-data-dir=${userData}`;
  return way === "node"
    ? {
        args: [join(applicationFolder, "dist", "main", "tool-server.js"), folder],
        env: { ...environment(), ELECTRON_RUN_AS_NODE: "1" },
      }
    : { args: [applicationFolder, "--mcp", folder], env: environment() };
}

/** Starts the tool server as a client starts it. */
async function serve(userData: string, way: "node" | "switch" = "node"): Promise<Served> {
  const transport = new StdioClientTransport({
    command: studioProgram(),
    ...command(userData, way),
    stderr: "pipe",
  });
  let errors = "";
  // Read, so that a full pipe never stops the server.
  transport.stderr?.on("data", (chunk: Buffer) => (errors += chunk.toString("utf8")));
  const client = new Client({ name: "end-to-end test", version: "1.0.0" });
  await client.connect(transport);
  const pid = transport.pid;
  if (pid === null) throw new Error("the tool server has no process");
  return { client, pid, errors: () => errors };
}

async function content(client: Client, name: string, input: object = {}): Promise<unknown> {
  const result = await client.callTool({ name, arguments: input as Record<string, unknown> });
  const [first] = result.content as { type: string; text: string }[];
  expect(result.isError, first?.text).not.toBe(true);
  return JSON.parse(first?.text ?? "null");
}

interface ProcessEntry {
  readonly pid: number;
  readonly parent: number;
  /**
   * When the process started, in milliseconds; 0 where the system keeps the parent id true. Windows
   * keeps the id of a parent that has ended, and gives that id again to a new process: without the
   * time, the processes of an old parent would look like children of the new one.
   */
  readonly started: number;
  readonly name: string;
}

/** The id, the parent id, the start and the name of every process of the machine. */
async function processTable(): Promise<ProcessEntry[]> {
  // Node.js has no list of processes: the tool of the system gives it.
  const windows = process.platform === "win32";
  const { stdout } = windows
    ? await promisify(execFile)("powershell.exe", [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Process | ForEach-Object { " +
          "$started = if ($_.CreationDate) { [math]::Floor($_.CreationDate.ToFileTimeUtc() / 10000) } else { 0 }; " +
          '"$($_.ProcessId) $($_.ParentProcessId) $started $($_.Name)" }',
      ])
    : await promisify(execFile)("ps", ["-A", "-o", "pid=,ppid=,comm="]);
  return stdout.split("\n").flatMap((line) => {
    const fields = line.trim().split(/\s+/);
    const [pid, parent, started] = [fields[0], fields[1], windows ? fields[2] : "0"].map(Number);
    const name = fields.slice(windows ? 3 : 2).join(" ");
    return [pid, parent, started].every(Number.isInteger)
      ? [{ pid: pid ?? 0, parent: parent ?? 0, started: started ?? 0, name }]
      : [];
  });
}

/** Every process that `root` started, and the ones they started. */
async function descendants(root: number): Promise<ProcessEntry[]> {
  const table = await processTable();
  const rootEntry = table.find(({ pid }) => pid === root);
  if (rootEntry === undefined) return [];
  const found: ProcessEntry[] = [];
  for (let waiting = [rootEntry]; waiting.length > 0;) {
    const children = table.filter((entry) =>
      waiting.some(({ pid, started }) => entry.parent === pid && entry.started >= started),
    );
    found.push(...children);
    waiting = children;
  }
  return found;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Ends the tool server as a client does, and checks that nothing it started is left. */
async function end({ client, pid, errors }: Served): Promise<void> {
  const started = await descendants(pid);
  // The runtime of the session is among them.
  expect(started.map(({ name }) => name).join(" ")).toMatch(/python/i);
  const before = Date.now();
  await client.close();
  // The client waits two seconds before it ends the process itself: the server ended alone.
  expect(Date.now() - before, errors()).toBeLessThan(2_000);
  expect(alive(pid)).toBe(false);
  await expect
    .poll(() => started.filter((child) => alive(child.pid)), { timeout: 20_000 })
    .toEqual([]);
}

describe("the tool server, before it needs a runtime", () => {
  let folder: string;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "studio-tools-"));
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("the standard output carries a message of the protocol from its first byte", async () => {
    const { args, env } = command(join(folder, "first-byte"), "node");
    const server = spawn(studioProgram(), args, { env, stdio: ["pipe", "pipe", "inherit"] });
    try {
      server.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "end-to-end test", version: "1.0.0" },
          },
        })}\n`,
      );
      let output = "";
      for await (const chunk of server.stdout) {
        output += (chunk as Buffer).toString("utf8");
        if (output.includes("\n")) break;
      }
      // No empty line, no banner: the first line is the answer.
      expect(output.startsWith("{"), JSON.stringify(output.slice(0, 80))).toBe(true);
      expect(JSON.parse(output.slice(0, output.indexOf("\n")))).toMatchObject({
        jsonrpc: "2.0",
        id: 1,
      });
      server.stdin.end();
      // The server ends by itself when its input closes.
      if (server.exitCode === null) await once(server, "exit");
      expect(server.exitCode).toBe(0);
    } finally {
      server.kill();
    }
  });

  test("the Studio program with --mcp serves the same tools, and ends with them", async () => {
    const { client, pid } = await serve(join(folder, "switch"), "switch");
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["open_testcase", "new_testcase", "save_testcase", "add_node"]),
    );
    const started = await descendants(pid);
    await client.close();
    await expect
      .poll(() => [pid, ...started.map((child) => child.pid)].filter(alive), { timeout: 20_000 })
      .toEqual([]);
  });
});

// Needs a real runtime: set the variable to the Python of an environment that has `alyvix`.
describe.skipIf(realPython === "")("the tool server, with a runtime", () => {
  let folder: string;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "studio-tools-"));
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("builds a test case, saves it, opens it again, and leaves no process behind, beside a Studio window", async () => {
    const userData = join(folder, "user-data");
    // A Studio window of the same user is open all along.
    const studio = await electron.launch({
      args: [applicationFolder, `--user-data-dir=${userData}`],
      env: environment(),
    });
    try {
      await (await studio.firstWindow()).waitForSelector("h1");
      // Without the argument, the tool server reads the settings where the window keeps them.
      const [appData, name] = await studio.evaluate(({ app }) => [
        app.getPath("appData"),
        app.getName(),
      ]);
      expect(userDataFolder([], process.env)).toBe(join(appData ?? "", name ?? ""));
      const file = join(folder, "built.alyvix");

      const first = await serve(userData);
      const { tools } = await first.client.listTools();
      expect(tools.map(({ name }) => name)).toEqual(
        expect.arrayContaining(["open_testcase", "new_testcase", "save_testcase", "add_node"]),
      );
      await content(first.client, "new_testcase");
      for (const [type, id, y] of [
        ["web.goto", "open", 200],
        ["web.click", "press", 400],
      ] as const) {
        await content(first.client, "add_node", {
          graph: main,
          node: { type, id },
          position: { x: 0, y },
        });
      }
      await content(first.client, "connect", {
        graph: main,
        from: ["open", "then"],
        to: ["press", "in"],
      });
      const { problems } = (await content(first.client, "validate")) as {
        problems: { node?: string }[];
      };
      // The click has no locator yet: the runtime says so.
      expect(problems.some(({ node }) => node === "press")).toBe(true);
      expect(await content(first.client, "save_testcase", { path: file })).toEqual({ path: file });
      expect((await stat(file)).size).toBeGreaterThan(0);
      await end(first);

      const second = await serve(userData);
      expect(await content(second.client, "open_testcase", { path: file })).toMatchObject({
        name: "built",
      });
      const outline = JSON.stringify(await content(second.client, "get_testcase_outline"));
      expect(outline).toContain('"id":"open"');
      expect(outline).toContain('"id":"press"');
      expect(outline).toContain('"from":["open","then"]');
      await end(second);

      // The window did not notice.
      expect(studio.windows()).toHaveLength(1);
    } finally {
      await studio.close();
    }
  });
});
