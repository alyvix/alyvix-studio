// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Starts the built application as the tool server (`--mcp`) and speaks the Model Context
// Protocol with it on its standard input and output, as the client of an assistant does, with a
// real runtime. Build the application first: `npm run test:e2e` does both.

import { execFile } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { _electron as electron } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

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

/** Starts the tool server with its own user data folder, as a client starts it. */
async function serve(userData: string): Promise<Served> {
  const program: unknown = createRequire(import.meta.url)("electron");
  if (typeof program !== "string") throw new Error("the Electron program was not found");
  const transport = new StdioClientTransport({
    command: program,
    args: [applicationFolder, "--mcp", `--user-data-dir=${userData}`],
    env: environment(),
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
  readonly name: string;
}

/** The id, the parent id and the name of every process of the machine. */
async function processTable(): Promise<ProcessEntry[]> {
  // Node.js has no list of processes: the tool of the system gives it.
  const { stdout } =
    process.platform === "win32"
      ? await promisify(execFile)("powershell.exe", [
          "-NoProfile",
          "-Command",
          'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }',
        ])
      : await promisify(execFile)("ps", ["-A", "-o", "pid=,ppid=,comm="]);
  return stdout.split("\n").flatMap((line) => {
    const [pid = NaN, parent = NaN, ...name] = line.trim().split(/\s+/);
    return Number.isInteger(Number(pid)) && Number.isInteger(Number(parent))
      ? [{ pid: Number(pid), parent: Number(parent), name: name.join(" ") }]
      : [];
  });
}

/** Every process that `root` started, and the ones they started. */
async function descendants(root: number): Promise<ProcessEntry[]> {
  const table = await processTable();
  const found: ProcessEntry[] = [];
  for (let waiting = [root]; waiting.length > 0;) {
    const children = table.filter(({ parent }) => waiting.includes(parent));
    found.push(...children);
    waiting = children.map(({ pid }) => pid);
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
  // The runtime of the session is among them, beside the helpers of Electron.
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
