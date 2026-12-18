// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The checks of an installed Studio, which the workflow of the installers runs on a clean
// machine (docs/installers.md). It uses only Node.js, so the installed program runs it:
//
//   ELECTRON_RUN_AS_NODE=1 <Studio program> scripts/check-installed.ts python <interpreter>
//   ELECTRON_RUN_AS_NODE=1 <Studio program> scripts/check-installed.ts tools <launcher> <interpreter> [--offline]
//   ELECTRON_RUN_AS_NODE=1 <Studio program> scripts/check-installed.ts window <Studio program> <user data>
//   ELECTRON_RUN_AS_NODE=1 <Studio program> scripts/check-installed.ts box <Studio program> <user data>
//
// python: the private Python imports its own alyvix, with PYTHONPATH, PYTHONHOME and
//   PYTHONUSERBASE leading to a folder whose alyvix stops Python.
// tools: `<launcher> --mcp` writes only messages of the protocol on its standard output, lists
//   its tools, and builds, saves and runs a test case that opens a page of this machine. With
//   --offline the run has an empty data folder of the runtime and a proxy that refuses every
//   connection: it passes only with the browser of the installation, and nothing is downloaded.
//   When the run fails, the private Python (<interpreter>) runs the saved test case again with
//   `alyvix run --verbose`, whose technical log says why: the session of the tool server keeps
//   that log to itself.
// window: the program opens its window with the user data folder given, which must be new
//   (the workflow gives the one of the system), shows the editor, and ends with exit code 0 when
//   the window is closed. The window is reached with the remote debugging
//   of Chromium (`--remote-debugging-port`), a switch of the browser engine, not of Studio. On
//   Linux the window has a renderer process, which the check box looks for.
// box (Linux): the program started as the command alyvix-studio starts it after the program
//   ended on an error (`--no-sandbox --start-failed`) says why on its standard error and waits in
//   its box, with no renderer process: no page and no window of Studio. A box needs a person to
//   close it, and the remote debugging does not answer while it is open, so the check ends the
//   program itself.

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative, isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const STEP_TIMEOUT_MS = 120_000;
const RUN_TIMEOUT_MS = 5 * 60_000;
const EXIT_TIMEOUT_MS = 30_000;

async function main(argv: readonly string[]): Promise<void> {
  const [check, program, ...options] = argv;
  if (program === undefined || !isAbsolute(program)) {
    throw new Error(
      "usage: check-installed.ts python|tools|window|box <absolute path> [<interpreter>] [--offline | <user data>]",
    );
  }
  if (check === "python" && options.length === 0) return checkPython(program);
  const [second, ...rest] = options;
  if (
    check === "tools" &&
    second !== undefined &&
    isAbsolute(second) &&
    rest.every((option) => option === "--offline")
  ) {
    return checkTools(program, second, rest.includes("--offline"));
  }
  const userData = second;
  if (options.length === 1 && userData !== undefined && isAbsolute(userData)) {
    if (check === "window") return checkWindow(program, userData);
    if (check === "box") return checkBox(program, userData);
  }
  throw new Error(`unknown check: ${argv.join(" ")}`);
}

/**
 * The environment of a program that this script starts. The script runs in the Studio program as
 * Node.js; what it starts must not, so the variable goes (spawn leaves out undefined values).
 */
function programEnvironment(): NodeJS.ProcessEnv {
  return { ...process.env, ELECTRON_RUN_AS_NODE: undefined };
}

/** A folder with an alyvix package, a sitecustomize and a usercustomize that stop Python. */
async function hostileFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "hostile-"));
  const stop = 'raise SystemExit("a module of the hostile folder was imported")\n';
  await mkdir(join(folder, "alyvix"));
  await writeFile(join(folder, "alyvix", "__init__.py"), stop);
  await writeFile(join(folder, "sitecustomize.py"), stop);
  await writeFile(join(folder, "usercustomize.py"), stop);
  return folder;
}

async function checkPython(interpreter: string): Promise<void> {
  const hostile = await hostileFolder();
  const code =
    "import json, sys, alyvix; print(json.dumps({'alyvix': alyvix.__file__, 'path': sys.path}))";
  const done = spawnSync(interpreter, ["-c", code], {
    encoding: "utf8",
    timeout: STEP_TIMEOUT_MS,
    env: {
      ...programEnvironment(),
      PYTHONPATH: hostile,
      PYTHONHOME: hostile,
      PYTHONUSERBASE: hostile,
    },
  });
  if (done.status !== 0) {
    throw new Error(`the private Python failed (${done.status}): ${done.stdout}${done.stderr}`);
  }
  const seen = JSON.parse(done.stdout) as { alyvix: string; path: string[] };
  const home = await realpath(dirname(interpreter));
  const outside = [seen.alyvix, ...seen.path].filter((path) => !inside(home, path));
  if (outside.length > 0) {
    throw new Error(`the private Python reads outside ${home}: ${outside.join(", ")}`);
  }
  console.log(`python: alyvix from ${seen.alyvix}; sys.path ${seen.path.join(", ")}`);
}

function inside(folder: string, path: string): boolean {
  const rest = relative(folder, path);
  return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
}

interface Message {
  readonly id?: number;
  readonly result?: unknown;
  readonly error?: { readonly message: string };
}

/** A client of the Model Context Protocol on the standard streams of the tool server. */
class ToolClient {
  private nextId = 1;
  private readonly waiting = new Map<number, (message: Message) => void>();
  private errors = "";
  private readonly server: ChildProcess;

  constructor(server: ChildProcess) {
    this.server = server;
    server.stderr?.on("data", (chunk: Buffer) => (this.errors += chunk.toString("utf8")));
    if (server.stdout === null) throw new Error("the tool server has no standard output");
    createInterface({ input: server.stdout }).on("line", (line) => {
      let message: Message & { jsonrpc?: unknown };
      try {
        message = JSON.parse(line) as Message & { jsonrpc?: unknown };
      } catch {
        message = {};
      }
      if (message.jsonrpc !== "2.0") {
        server.kill();
        throw new Error(`the standard output has a line that is not of the protocol: ${line}`);
      }
      if (message.id !== undefined) this.waiting.get(message.id)?.(message);
    });
  }

  /** What the tool server and the programs it started wrote on the standard error. */
  get errorOutput(): string {
    return this.errors;
  }

  async request(method: string, params: object): Promise<unknown> {
    const id = this.nextId++;
    const answer = new Promise<Message>((resolve) => this.waiting.set(id, resolve));
    this.send({ jsonrpc: "2.0", id, method, params });
    const message = await Promise.race([
      answer,
      sleep(STEP_TIMEOUT_MS, undefined, { ref: false }).then(() => {
        throw new Error(`no answer to ${method} in time; errors: ${this.errors}`);
      }),
    ]);
    this.waiting.delete(id);
    if (message.error !== undefined) throw new Error(`${method}: ${message.error.message}`);
    return message.result;
  }

  send(message: object): void {
    this.server.stdin?.write(`${JSON.stringify(message)}\n`);
  }

  /** The answer of a tool, which is JSON in its text. */
  async call(name: string, input: object = {}): Promise<unknown> {
    const result = (await this.request("tools/call", { name, arguments: input })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    const text = result.content[0]?.text ?? "null";
    if (result.isError === true) throw new Error(`${name}: ${text}`);
    return JSON.parse(text);
  }
}

async function checkTools(launcher: string, interpreter: string, offline: boolean): Promise<void> {
  const work = await mkdtemp(join(tmpdir(), "tools-"));
  const runtimeData = join(work, "runtime-data");
  const env: NodeJS.ProcessEnv = {
    ...programEnvironment(),
    ...(offline && {
      ALYVIX_DATA_DIR: runtimeData,
      HTTP_PROXY: "http://127.0.0.1:9",
      HTTPS_PROXY: "http://127.0.0.1:9",
      NO_PROXY: "127.0.0.1",
    }),
  };
  const page = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>Installed</title><h1>Alyvix Studio is installed</h1>");
  });
  page.listen(0, "127.0.0.1");
  await once(page, "listening");
  const { port } = page.address() as AddressInfo;
  const server = spawn(launcher, ["--mcp", `--user-data-dir=${join(work, "user-data")}`], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  try {
    const client = new ToolClient(server);
    await client.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "installation check", version: "1.0.0" },
    });
    client.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    const { tools } = (await client.request("tools/list", {})) as { tools: { name: string }[] };
    for (const name of ["open_testcase", "run", "get_run_result"]) {
      if (!tools.some((tool) => tool.name === name)) throw new Error(`no tool ${name}`);
    }
    await client.call("new_testcase");
    const outline = (await client.call("get_testcase_outline")) as {
      graphs: { graph: { id: string }; nodes: { id: string; type: string }[] }[];
    };
    const main = { kind: "event", id: "main" };
    const start = outline.graphs
      .find(({ graph }) => graph.id === "main")
      ?.nodes.find(({ type }) => type === "flow.start");
    if (start === undefined) throw new Error("the new test case has no start node");
    await client.call("add_node", {
      graph: main,
      node: { type: "web.goto", id: "open" },
      position: { x: 0, y: 200 },
    });
    await client.call("connect", { graph: main, from: [start.id, "then"], to: ["open", "in"] });
    await client.call("set_input", {
      graph: main,
      node: "open",
      input: "url",
      source: { value: `http://127.0.0.1:${port}/` },
    });
    const testcase = join(work, "installed.alyvix");
    await client.call("save_testcase", { path: testcase });
    await client.call("run");
    const deadline = Date.now() + RUN_TIMEOUT_MS;
    let result: { state: string; exit?: string; message?: string } = { state: "not asked yet" };
    do {
      if (Date.now() > deadline) {
        throw new Error(
          `the run did not end in time: it was ${JSON.stringify(result)}\n` +
            `standard error of the tool server:\n${client.errorOutput}`,
        );
      }
      await sleep(1000);
      result = (await client.call("get_run_result")) as typeof result;
    } while (result.state !== "finished");
    if (result.exit !== "ok") {
      throw new Error(
        `the run ended with ${JSON.stringify(result)}\nstandard error of the tool server:\n` +
          `${client.errorOutput}\n${verboseRun(interpreter, testcase, env)}`,
      );
    }
    console.log(`tools: ${tools.length} tools; the run ended with ${result.exit}`);
  } finally {
    // The tool server ends when its client closes the standard input.
    server.stdin.end();
    page.close();
  }
  const code = await ended(server);
  if (code !== 0) throw new Error(`the tool server ended with exit code ${code}`);
  if (offline) {
    const browsers = join(runtimeData, "browsers");
    const downloaded = existsSync(browsers) ? readdirSync(browsers) : [];
    if (downloaded.length > 0) throw new Error(`a browser was downloaded: ${downloaded.join()}`);
    console.log("tools: nothing was downloaded");
  }
}

/** The output of `alyvix run --verbose` on a test case: the technical log of a failed run. */
function verboseRun(interpreter: string, testcase: string, env: NodeJS.ProcessEnv): string {
  const done = spawnSync(interpreter, ["-P", "-m", "alyvix", "run", "--verbose", testcase], {
    encoding: "utf8",
    timeout: RUN_TIMEOUT_MS,
    env,
  });
  return `alyvix run --verbose ended with ${done.status}:\n${done.stdout}${done.stderr}`;
}

/** Waits for the end of a process that was asked to end, and gives its exit code. */
async function ended(child: ChildProcess): Promise<number | null> {
  if (child.exitCode !== null) return child.exitCode;
  const exit = once(child, "exit") as Promise<[number | null]>;
  const [code] = await Promise.race([
    exit,
    sleep(EXIT_TIMEOUT_MS, undefined, { ref: false }).then(() => {
      child.kill();
      throw new Error("the process did not end in time");
    }),
  ]);
  return code;
}

/** Polls `read` until it gives something other than undefined. */
async function until<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  for (;;) {
    const value = await read().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`${what}: not in time`);
    await sleep(500);
  }
}

/** Sends one command of the DevTools protocol and gives its result. */
async function devtools(address: string, method: string, params: object = {}): Promise<unknown> {
  const socket = new WebSocket(address);
  await once(socket, "open");
  const answer = new Promise<unknown>((resolve, reject) => {
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as { result?: unknown; error?: unknown };
      if (message.error !== undefined) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    });
    // Browser.close ends the program before it answers.
    socket.addEventListener("close", () => resolve(undefined));
  });
  socket.send(JSON.stringify({ id: 1, method, params }));
  try {
    return await answer;
  } finally {
    socket.close();
  }
}

async function checkWindow(studio: string, userData: string): Promise<void> {
  if (existsSync(userData) && readdirSync(userData).length > 0) {
    throw new Error(`the user data folder ${userData} is not new`);
  }
  const program = spawn(studio, [`--user-data-dir=${userData}`, "--remote-debugging-port=0"], {
    stdio: "inherit",
    env: programEnvironment(),
  });
  try {
    // Chromium writes the port it chose into the user data folder.
    const port = await until("the remote debugging port", async () => {
      const [first] = (await readFile(join(userData, "DevToolsActivePort"), "utf8")).split("\n");
      return first === undefined || first === "" ? undefined : first;
    });
    const base = `http://127.0.0.1:${port}`;
    const page = await until("the window of the editor", async () => {
      const targets = (await (await fetch(`${base}/json/list`)).json()) as {
        type: string;
        url: string;
        webSocketDebuggerUrl: string;
      }[];
      return targets.find(
        ({ type, url }) => type === "page" && url === "alyvix-studio://app/index.html",
      );
    });
    await until("the editor in the window", async () => {
      const { result } = (await devtools(page.webSocketDebuggerUrl, "Runtime.evaluate", {
        expression: "document.querySelector('[data-test=\"settings-button\"]') !== null",
      })) as { result: { value: unknown } };
      return result.value === true ? true : undefined;
    });
    // The check box trusts that a window shows up as a renderer process.
    if (process.platform === "linux" && renderersOf(program.pid) === 0) {
      throw new Error("the window has no renderer process among the processes of the program");
    }
    const { webSocketDebuggerUrl } = (await (await fetch(`${base}/json/version`)).json()) as {
      webSocketDebuggerUrl: string;
    };
    await devtools(webSocketDebuggerUrl, "Browser.close");
    const code = await ended(program);
    if (code !== 0) throw new Error(`the program ended with exit code ${code}`);
    console.log(`window: the editor opened with ${userData}, and the program ended with 0`);
  } finally {
    if (program.exitCode === null) program.kill();
  }
}

/** How long the box must stay with no renderer: more than a window of Studio takes to open. */
const BOX_WATCH_MS = 10_000;

async function checkBox(studio: string, userData: string): Promise<void> {
  const program = spawn(studio, ["--no-sandbox", "--start-failed", `--user-data-dir=${userData}`], {
    stdio: ["ignore", "inherit", "pipe"],
    env: programEnvironment(),
  });
  let errors = "";
  program.stderr.on("data", (chunk: Buffer) => {
    errors += chunk.toString("utf8");
    process.stderr.write(chunk);
  });
  try {
    await until("the advice on the standard error", () =>
      Promise.resolve(errors.includes("Alyvix Studio stopped because of an error.") || undefined),
    );
    await sleep(BOX_WATCH_MS);
    if (program.exitCode !== null || program.signalCode !== null) {
      throw new Error(
        `the program ended (${program.exitCode ?? program.signalCode}) before its box`,
      );
    }
    const renderers = renderersOf(program.pid);
    if (renderers > 0) throw new Error(`the program has ${renderers} renderer processes`);
    console.log(
      "box: the program said why on its standard error and waits in its box, with no page",
    );
  } finally {
    // The open box may keep the program from ending on a plain request.
    if (program.exitCode === null) program.kill("SIGKILL");
  }
}

/** How many renderer processes descend from a process, as /proc of Linux shows them. */
function renderersOf(pid: number | undefined): number {
  const parents = new Map<number, number>();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/u.test(name)) continue;
    try {
      // After the name, in parentheses that may hold anything, come the state and the parent.
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      parents.set(Number(name), Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]));
    } catch {
      // The process has just ended.
    }
  }
  let count = 0;
  for (const child of parents.keys()) {
    let parent = parents.get(child);
    while (parent !== undefined && parent !== pid) parent = parents.get(parent);
    if (parent === undefined) continue;
    // Chromium writes the type of each child process into its command line, also in the zygote,
    // where it rewrites the line as one text with spaces.
    try {
      if (readFileSync(`/proc/${child}/cmdline`, "utf8").includes("--type=renderer")) count++;
    } catch {
      // The process has just ended.
    }
  }
  return count;
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`check failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
