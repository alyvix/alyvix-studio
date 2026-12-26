// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { ASSISTANT_INSTRUCTIONS, toolDefinitions } from "@alyvix/assistant-tools";
import { HostError, type JsonObject } from "@alyvix/editor-ui/host";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { fileToolDefinitions } from "./file-tools.js";
import type { RuntimeConnection, RuntimeListeners, StartRuntime } from "./runtime.js";
import { createToolServer } from "./server.js";
import { ToolSession } from "./tool-session.js";

const main = { kind: "event", id: "main" } as const;
const file = process.platform === "win32" ? "C:\\cases\\login.alyvix" : "/cases/login.alyvix";

/**
 * A runtime that keeps the files it saved in memory, answers the commands the tool server sends
 * and plays a run and a recording with the events of the session protocol.
 */
class FakeRuntime {
  readonly files = new Map<string, JsonObject>();
  readonly sent: { method: string; params: JsonObject }[] = [];
  starts = 0;
  closed = 0;
  /** What the next start does instead of starting. */
  startFailure: HostError | undefined;
  private listeners: RuntimeListeners | undefined;

  readonly start: StartRuntime = (listeners) => {
    if (this.startFailure !== undefined) return Promise.reject(this.startFailure);
    this.starts += 1;
    this.listeners = listeners;
    const connection: RuntimeConnection = {
      request: (method, params) => {
        this.sent.push({ method, params });
        return new Promise((resolve) => resolve(this.answer(method, params)));
      },
      close: () => {
        this.closed += 1;
        listeners.closed();
        return Promise.resolve();
      },
    };
    return Promise.resolve(connection);
  };

  methods(): string[] {
    return this.sent.map(({ method }) => method);
  }

  private answer(method: string, params: JsonObject): JsonObject {
    switch (method) {
      case "initialize":
        return { protocol_version: 1, runtime_version: "0.1.0", platform: "linux" };
      case "load": {
        const saved = this.files.get(String(params["path"]));
        if (saved === undefined) {
          throw new HostError("file_not_found", "The file does not exist. Check its path.");
        }
        return { kind: "testcase", ...saved, problems: [], manifest: { testcase_id: "t1" } };
      }
      case "save":
        this.files.set(String(params["path"]), {
          testcase: params["testcase"] ?? null,
          layout: params["layout"] ?? null,
          code: params["code"] ?? null,
        });
        return { manifest: { testcase_id: "t1" } };
      case "validate":
        return {
          problems: [
            {
              severity: "error",
              code: "input_missing",
              message: "The node has no locator.",
              graph: "main",
              node: "press",
            },
          ],
          code_pins: [],
        };
      case "run":
        this.later([
          ["run.started", { run_id: "r1" }],
          ["node.started", { ref: { graph: "main", node: "press" } }],
          ["node.finished", { ref: { graph: "main", node: "press" }, status: "failed" }],
          [
            "span.finished",
            {
              span_id: 2,
              parent_span_id: null,
              kind: "node",
              name: "Press",
              ref: { graph: "main", node: "press" },
              status: "failed",
              duration_us: 1500,
              error_message: "No element matches the locator.",
            },
          ],
          [
            "run.finished",
            {
              run_id: "r1",
              exit: "failed",
              state: 2,
              duration_us: 2000,
              error_message: "No element matches the locator.",
            },
          ],
        ]);
        return { run_id: "r1" };
      case "record.start":
        this.later([
          [
            "record.action",
            {
              node: {
                id: "rec_1",
                type: "web.goto",
                inputs: { url: { value: "https://example.org" } },
              },
            },
          ],
          ["record.finished", { reason: "stopped" }],
        ]);
        return {};
      case "inspect.outline":
        return { rows: [{ ref: "e1", role: "button", name: "Save", depth: 0 }], truncated: false };
      default:
        return {};
    }
  }

  /** Sends the events after the answer to the command, as the runtime does. */
  private later(events: [string, JsonObject][]): void {
    setTimeout(() => {
      for (const [method, params] of events) this.listeners?.event(method, params);
    }, 0);
  }
}

interface Connected {
  readonly client: Client;
  readonly session: ToolSession;
}

const open: Connected[] = [];

afterEach(async () => {
  for (const { client, session } of open.splice(0)) {
    await client.close();
    await session.close();
  }
});

async function connect(runtime: FakeRuntime, allowPageContent = false): Promise<Connected> {
  const session = new ToolSession({ startRuntime: runtime.start, allowPageContent });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createToolServer(session).connect(serverSide);
  const client = new Client({ name: "test client", version: "1.0.0" });
  await client.connect(clientSide);
  const connected = { client, session };
  open.push(connected);
  return connected;
}

/** The text of a tool result, and whether it is a refusal. */
async function call(
  client: Client,
  name: string,
  input: object = {},
): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: input as Record<string, unknown> });
  const [first] = result.content as { type: string; text: string }[];
  return { text: first?.text ?? "", isError: result.isError === true };
}

async function content(client: Client, name: string, input: object = {}): Promise<unknown> {
  const { text, isError } = await call(client, name, input);
  expect(isError, text).toBe(false);
  return JSON.parse(text);
}

async function twoNodes(client: Client): Promise<void> {
  await content(client, "new_testcase");
  for (const [type, id] of [
    ["web.goto", "open"],
    ["web.click", "press"],
  ]) {
    await content(client, "add_node", {
      graph: main,
      node: { type, id },
      position: { x: 0, y: 0 },
    });
  }
  await content(client, "connect", { graph: main, from: ["open", "then"], to: ["press", "in"] });
}

test("the client gets the file tools and every tool of an assistant, as Studio describes them", async () => {
  const { client } = await connect(new FakeRuntime());
  const { tools } = await client.listTools();
  const expected = [...fileToolDefinitions, ...toolDefinitions()];
  expect(tools.map(({ name }) => name)).toEqual(expected.map(({ name }) => name));
  for (const definition of expected) {
    const listed = tools.find(({ name }) => name === definition.name);
    expect(listed?.description).toBe(definition.description);
    expect(listed?.inputSchema).toEqual(definition.inputSchema);
  }
});

test("the client gets the instructions that are true without a review of the changes", async () => {
  const { client } = await connect(new FakeRuntime());
  expect(client.getInstructions()).toBe(ASSISTANT_INSTRUCTIONS);
  expect(client.getInstructions()).not.toContain("review");
  expect(client.getInstructions()).toContain("get_testcase_outline");
});

test("the document of the tool server lists every tool", () => {
  const document = readFileSync(
    join(import.meta.dirname, "..", "..", "..", "docs", "tool-server.md"),
    "utf8",
  );
  for (const { name } of [...fileToolDefinitions, ...toolDefinitions()]) {
    expect(document).toContain(`| \`${name}\``);
  }
});

test("a tool of the test case before one is open names the tools to call first", async () => {
  const runtime = new FakeRuntime();
  const { client } = await connect(runtime);
  const { text, isError } = await call(client, "get_testcase_outline");
  expect(isError).toBe(true);
  expect(text).toContain("open_testcase");
  expect(text).toContain("new_testcase");
  // Nothing needed the runtime yet.
  expect(runtime.starts).toBe(0);
});

test("a test case is built, validated, saved and opened again by another server", async () => {
  const runtime = new FakeRuntime();
  const { client } = await connect(runtime);
  await twoNodes(client);

  expect(await content(client, "validate")).toEqual({
    problems: [expect.objectContaining({ code: "input_missing", node: "press" })],
  });
  const validated = runtime.sent.find(({ method }) => method === "validate")?.params;
  expect(JSON.stringify(validated?.["testcase"])).toContain('"id":"press"');

  const unsaved = await call(client, "save_testcase");
  expect(unsaved).toMatchObject({ isError: true });
  expect(unsaved.text).toContain("path");
  expect(await call(client, "save_testcase", { path: "login.alyvix" })).toMatchObject({
    isError: true,
    text: expect.stringContaining("full path"),
  });
  expect(await content(client, "save_testcase", { path: file })).toEqual({ path: file });
  const save = runtime.sent.find(({ method }) => method === "save")?.params;
  expect(save).toMatchObject({ path: file, fresh: true, requirements: "" });

  // The file is the file of the test case now: a second save needs no path, and is no new one.
  await content(client, "save_testcase");
  expect(runtime.sent.filter(({ method }) => method === "save").at(-1)?.params).not.toHaveProperty(
    "fresh",
  );

  const other = await connect(runtime);
  expect(await content(other.client, "open_testcase", { path: file })).toEqual({
    name: "login",
    problems: [],
  });
  const outline = JSON.stringify(await content(other.client, "get_testcase_outline"));
  expect(outline).toContain('"id":"open"');
  expect(outline).toContain('"id":"press"');
  expect(outline).toContain('"from":["open","then"]');
});

test("a run saves the test case first, and its result tells the failed node and the measures", async () => {
  const runtime = new FakeRuntime();
  const { client } = await connect(runtime);
  await twoNodes(client);
  expect(await call(client, "run")).toMatchObject({
    isError: true,
    text: expect.stringContaining("save_testcase"),
  });
  expect(await call(client, "get_run_result")).toMatchObject({ isError: true });

  await content(client, "save_testcase", { path: file });
  expect(await content(client, "run")).toEqual({ run_id: "r1" });
  expect(runtime.methods().slice(-2)).toEqual(["save", "run"]);
  expect(runtime.sent.at(-1)?.params).toEqual({
    trigger: "editor",
    testcase_name: "login",
    arguments: {},
    headed: true,
  });

  await expect
    .poll(async () => ((await content(client, "get_run_result")) as { state: string }).state)
    .toBe("finished");
  expect(await content(client, "get_run_result")).toEqual({
    state: "finished",
    run_id: "r1",
    exit: "failed",
    stopped: false,
    duration_ms: 2,
    message: "No element matches the locator.",
    failed_nodes: [{ graph: "main", node: "press" }],
    measures: [
      {
        name: "Press",
        kind: "node",
        graph: "main",
        node: "press",
        status: "failed",
        duration_ms: 1.5,
        message: "No element matches the locator.",
      },
    ],
  });
});

test("the nodes of a recording come into the graph while the user records", async () => {
  const runtime = new FakeRuntime();
  const { client } = await connect(runtime);
  await content(client, "new_testcase");
  expect(await content(client, "start_recording", { url: "https://example.org" })).toMatchObject({
    after: "n1",
  });
  expect(runtime.sent.at(-1)).toMatchObject({
    method: "record.start",
    params: { url: "https://example.org", screenshots: true },
  });
  await expect
    .poll(async () => JSON.stringify(await content(client, "get_testcase_outline")))
    .toContain('"type":"web.goto"');
  // The recording is over: another one may start.
  expect(await call(client, "start_recording")).toMatchObject({ isError: false });
});

test("the content of a page is given only when the server was started to allow it", async () => {
  const runtime = new FakeRuntime();
  const closed = await connect(runtime);
  await content(closed.client, "new_testcase");
  const { text, isError } = await call(closed.client, "inspect_page");
  expect(isError).toBe(true);
  expect(text).toContain("--allow-page-content");
  expect(
    await call(closed.client, "test_locator", { locator: { strategy: "text", text: "Balance" } }),
  ).toMatchObject({ isError: true, text: expect.stringContaining("--allow-page-content") });

  const allowed = await connect(new FakeRuntime(), true);
  await content(allowed.client, "new_testcase");
  expect(await call(allowed.client, "inspect_page")).toMatchObject({
    isError: true,
    text: expect.stringContaining("start_recording"),
  });
  await content(allowed.client, "start_recording");
  expect(await content(allowed.client, "inspect_page")).toMatchObject({ truncated: false });
});

test("files that are not test cases and inputs that do not follow the schema are refused", async () => {
  const runtime = new FakeRuntime();
  const { client } = await connect(runtime);
  const notes = file.replace(".alyvix", ".txt");
  expect(await call(client, "open_testcase", { path: notes })).toMatchObject({
    isError: true,
    text: expect.stringContaining(".alyvix"),
  });
  const missing = await call(client, "open_testcase", { path: file });
  expect(missing).toEqual({ isError: true, text: "The file does not exist. Check its path." });
  const wrong = await call(client, "open_testcase", { file });
  expect(wrong.isError).toBe(true);
  expect(wrong.text).toContain("path");
  expect(runtime.methods().filter((method) => method === "load")).toHaveLength(1);
});

test.runIf(process.platform === "win32")(
  "a network share and a stream of a file are refused on Windows",
  async () => {
    const runtime = new FakeRuntime();
    const { client } = await connect(runtime);
    await content(client, "new_testcase");
    for (const path of [
      "\\\\elsewhere\\share\\login.alyvix",
      "//elsewhere/share/login.alyvix",
      file.replace(".alyvix", ".txt:login.alyvix"),
    ]) {
      for (const tool of ["open_testcase", "save_testcase"]) {
        expect(await call(client, tool, { path })).toMatchObject({
          isError: true,
          text: expect.stringContaining("drive letter"),
        });
      }
    }
    expect(runtime.methods()).not.toContain("load");
    expect(runtime.methods()).not.toContain("save");
  },
);

test.each([
  ["runtime_not_configured", "Settings, Runtime"],
  ["runtime_closed", "Install the alyvix package"],
])("a runtime that cannot start (%s) says what to do", async (code, advice) => {
  const runtime = new FakeRuntime();
  runtime.startFailure = new HostError(code, "Studio cannot start it.");
  const { client } = await connect(runtime);
  await content(client, "new_testcase");
  const { text, isError } = await call(client, "validate");
  expect(isError).toBe(true);
  expect(text).toContain(advice);

  // The next call tries again.
  runtime.startFailure = undefined;
  expect(await call(client, "validate")).toMatchObject({ isError: false });
});

test("closing the session ends its runtime", async () => {
  const runtime = new FakeRuntime();
  const { client, session } = await connect(runtime);
  await content(client, "new_testcase");
  await content(client, "validate");
  await session.close();
  expect(runtime.closed).toBe(1);
});

test("a code node that is added with its code has that code, and its id is not given again", async () => {
  const { client } = await connect(new FakeRuntime());
  await content(client, "new_testcase");
  const script = { graph: main, node: { type: "code.script" }, position: { x: 0, y: 0 } };
  const first = (await content(client, "add_node", { ...script, code: "print(1)\n" })) as {
    created: string[];
  };
  const [node = ""] = first.created;
  expect(await content(client, "read_code_node", { node })).toEqual({ code: "print(1)\n" });
  await content(client, "remove_nodes", { graph: main, nodes: [node] });
  const second = (await content(client, "add_node", script)) as { created: string[] };
  expect(second.created).not.toEqual([node]);
});
