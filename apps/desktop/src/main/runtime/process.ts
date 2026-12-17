// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { Validator } from "@cfworker/json-schema";
import {
  HostError,
  type JsonObject,
  type RuntimeInterpreter,
  type SessionCloseReason,
} from "@alyvix/editor-ui/host";
import { encodeFrame, FrameDecoder } from "./framing.js";

/** The program that speaks the session protocol on its standard input and output. */
export interface RuntimeCommand {
  readonly file: string;
  readonly args: readonly string[];
}

export interface RuntimeListeners {
  event(method: string, params: JsonObject): void;
  /** Called once, when the process has ended. */
  closed(reason: SessionCloseReason): void;
}

export interface RuntimeTimeouts {
  /** A command without an answer for this long means a runtime that hangs. */
  readonly commandMs: number;
  /** How long `shutdown` may take before the process tree is killed. */
  readonly shutdownMs: number;
}

const DEFAULT_TIMEOUTS: RuntimeTimeouts = { commandMs: 60_000, shutdownMs: 10_000 };

/**
 * The environment variable with the Python interpreter of an environment that has `alyvix`, used
 * when the setting `runtime.python` is empty: for development and tests.
 */
export const RUNTIME_PYTHON_VARIABLE = "ALYVIX_STUDIO_PYTHON";

/**
 * Before `-m` in every command that starts Python: without it Python looks for modules first
 * in the current folder, so a file named like a module in the folder Studio or the tool server
 * was started in (a project that somebody else wrote, the downloads) would run in their place.
 */
export const SAFE_PATH = "-P";

/**
 * What an installer put next to Studio, in its folder `resources`: the private Python with the
 * runtime (docs/installers.md). The browser of the offline installer is inside that Python, where
 * the runtime finds it by itself.
 */
export interface BundledRuntime {
  readonly python: string;
  /** The Python brings its browser (the offline installer): nothing is ever downloaded. */
  readonly browsers: boolean;
}

/** The runtime that came with an installed Studio; undefined for a build that is not installed. */
export function bundledRuntime(
  resources: string,
  platform: NodeJS.Platform = process.platform,
): BundledRuntime | undefined {
  const python = join(resources, "python", platform === "win32" ? "python.exe" : "python3");
  if (!existsSync(python)) return undefined;
  return { python, browsers: existsSync(join(resources, "python", "browsers")) };
}

/**
 * The Python that Studio starts: the interpreter of the setting, else the one of the variable,
 * else the private Python of the installation.
 */
export function runtimeInterpreter(
  setting: string,
  environment: NodeJS.ProcessEnv,
  bundled: BundledRuntime | undefined,
): RuntimeInterpreter {
  if (setting !== "") return { source: "setting", path: setting };
  const variable = environment[RUNTIME_PYTHON_VARIABLE];
  if (variable !== undefined) return { source: "variable", path: variable };
  if (bundled !== undefined) return { source: "bundled", path: bundled.python };
  return { source: "none", path: "" };
}

/** How the runtime of this machine is started (see `runtimeInterpreter`). */
export function runtimeCommand(
  setting: string,
  environment: NodeJS.ProcessEnv,
  bundled: BundledRuntime | undefined,
): RuntimeCommand {
  const { source, path } = runtimeInterpreter(setting, environment, bundled);
  if (source === "none" || !isAbsolute(path)) {
    throw new HostError(
      "runtime_not_configured",
      "Studio does not know where the Alyvix runtime is. In the settings, under Runtime, enter the full path of the Python interpreter of an environment where the alyvix package is installed.",
    );
  }
  // With --verbose the runtime writes its technical log on its standard error, for the log file.
  return { file: path, args: [SAFE_PATH, "-m", "alyvix", "session", "--stdio", "--verbose"] };
}

type RuntimeMessage =
  | { readonly id: number; readonly result: JsonObject }
  | { readonly id: number; readonly error: RuntimeFailure }
  | { readonly method: string; readonly params: JsonObject };

interface RuntimeFailure {
  readonly message: string;
  readonly data?: JsonObject & { readonly code: string };
}

const version = { const: "2.0" };
const messageValidator = new Validator(
  {
    oneOf: [
      {
        type: "object",
        properties: { jsonrpc: version, id: { type: "integer" }, result: { type: "object" } },
        required: ["jsonrpc", "id", "result"],
        additionalProperties: false,
      },
      {
        type: "object",
        properties: {
          jsonrpc: version,
          id: { type: "integer" },
          error: {
            type: "object",
            properties: {
              code: { type: "integer" },
              message: { type: "string" },
              data: {
                type: "object",
                properties: { code: { type: "string" } },
                required: ["code"],
              },
            },
            required: ["code", "message"],
            additionalProperties: false,
          },
        },
        required: ["jsonrpc", "id", "error"],
        additionalProperties: false,
      },
      {
        type: "object",
        properties: { jsonrpc: version, method: { type: "string" }, params: { type: "object" } },
        required: ["jsonrpc", "method", "params"],
        additionalProperties: false,
      },
    ],
  },
  "2020-12",
);

interface PendingCommand {
  resolve(result: JsonObject): void;
  reject(error: HostError): void;
  readonly timer: NodeJS.Timeout;
}

/** One runtime process and the conversation with it. */
export class RuntimeProcess {
  private readonly decoder = new FrameDecoder();
  private readonly pending = new Map<number, PendingCommand>();
  private lastId = 0;
  private state: "open" | "closing" | "broken" | "ended" = "open";

  private constructor(
    private readonly child: ChildProcess,
    private readonly listeners: RuntimeListeners,
    private readonly timeouts: RuntimeTimeouts,
  ) {
    child.stdout?.on("data", (chunk: Buffer) => this.read(chunk));
    // A write to a process that has just ended fails here. The exit event tells the story.
    child.stdin?.on("error", () => undefined);
    child.on("error", (cause) => console.error("The runtime process reported an error.", cause));
    // Each line of the runtime goes on, with the process that wrote it: two windows, or a window
    // and the tool server, each have a runtime of their own.
    if (child.stderr !== null) {
      createInterface({ input: child.stderr, crlfDelay: Infinity }).on("line", (line) =>
        console.error(`runtime ${child.pid}: ${line}`),
      );
    }
    child.once("exit", (code, signal) => {
      console.error(`runtime ${child.pid}: ended (${signal ?? `exit code ${code}`})`);
      this.ended();
    });
  }

  /** Starts the process. Its diagnostics go to the standard error of this program, and its log. */
  static async start(
    command: RuntimeCommand,
    listeners: RuntimeListeners,
    timeouts: RuntimeTimeouts = DEFAULT_TIMEOUTS,
  ): Promise<RuntimeProcess> {
    const child = spawn(command.file, command.args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // Elsewhere than on Windows the process leads a group of its own, so that the browsers it
      // started can be ended with it.
      detached: process.platform !== "win32",
    });
    try {
      await once(child, "spawn");
    } catch (cause) {
      console.error("The runtime process could not be started.", cause);
      throw new HostError(
        "runtime_not_started",
        "The Alyvix runtime could not be started. Check where Studio looks for it.",
      );
    }
    return new RuntimeProcess(child, listeners, timeouts);
  }

  /** Sends a command and waits for its answer. */
  request(
    method: string,
    params: JsonObject,
    timeoutMs = this.timeouts.commandMs,
  ): Promise<JsonObject> {
    if (this.state !== "open" && this.state !== "closing") {
      return Promise.reject(runtimeClosed());
    }
    const id = ++this.lastId;
    const answer = new Promise<JsonObject>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HostError("runtime_timeout", "The Alyvix runtime did not answer in time."));
        this.breakConnection();
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin?.write(encodeFrame(JSON.stringify({ jsonrpc: "2.0", id, method, params })));
    });
    if (method === "initialize") {
      // The log says which runtime answered: the setting can name another one at any time.
      answer.then(
        ({ runtime_version: version }) => {
          if (typeof version === "string") {
            console.error(`runtime ${this.child.pid}: Alyvix runtime ${version}`);
          }
        },
        () => undefined,
      );
    }
    return answer;
  }

  /** Sends `shutdown` and waits for the process to end; a process that stays is killed. */
  async close(): Promise<void> {
    if (this.state === "ended") return;
    const exited = once(this.child, "exit");
    if (this.state === "open") {
      this.state = "closing";
      const timer = setTimeout(() => endProcessTree(this.child), this.timeouts.shutdownMs);
      // The answer does not matter: the wait is for the end of the process.
      this.request("shutdown", {}, this.timeouts.shutdownMs).catch(() => undefined);
      await exited;
      clearTimeout(timer);
    } else {
      await exited;
    }
  }

  private read(chunk: Buffer): void {
    if (this.state === "broken" || this.state === "ended") return;
    try {
      for (const body of this.decoder.push(chunk)) this.dispatch(JSON.parse(body));
    } catch (cause) {
      console.error("The runtime process sent something that is not of the session protocol.");
      console.error(cause);
      this.breakConnection();
    }
  }

  private dispatch(value: unknown): void {
    if (!messageValidator.validate(value).valid) throw new Error("not a message of the protocol");
    const message = value as RuntimeMessage;
    if ("method" in message) {
      this.listeners.event(message.method, message.params);
      return;
    }
    const command = this.pending.get(message.id);
    if (command === undefined) throw new Error("an answer to a command that was not sent");
    this.pending.delete(message.id);
    clearTimeout(command.timer);
    if ("result" in message) {
      command.resolve(message.result);
    } else {
      const { message: text, data } = message.error;
      command.reject(new HostError(data?.code ?? "protocol_error", text, data));
    }
  }

  /** The process cannot be talked to any more: it is ended with everything it started. */
  private breakConnection(): void {
    if (this.state === "ended") return;
    if (this.state === "open") this.state = "broken";
    endProcessTree(this.child);
  }

  private ended(): void {
    const reason: SessionCloseReason =
      this.state === "closing"
        ? "closed_by_host"
        : this.state === "broken"
          ? "connection_lost"
          : "process_ended";
    this.state = "ended";
    for (const command of this.pending.values()) {
      clearTimeout(command.timer);
      command.reject(runtimeClosed());
    }
    this.pending.clear();
    this.listeners.closed(reason);
  }
}

/**
 * Ends a process with every process it started. Elsewhere than on Windows the process must lead
 * a group of its own (`detached`).
 */
export function endProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === "win32") {
    // Node.js can end one process, not its children, and Windows has no process groups to
    // signal: the system tool is the only way without a native module.
    const taskkill = join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "taskkill.exe");
    execFile(taskkill, ["/pid", String(pid), "/t", "/f"], { windowsHide: true }, (error) => {
      if (error !== null) child.kill();
    });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // The group is already gone.
  }
}

function runtimeClosed(): HostError {
  return new HostError("runtime_closed", "The Alyvix runtime is not running any more.");
}
