// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { Validator } from "@cfworker/json-schema";
import { expect, test } from "vitest";
import { HOST_PAYLOAD_SCHEMAS, type HostChannel } from "./ipc.js";

function accepts(channel: HostChannel, payload: unknown): boolean {
  return new Validator(HOST_PAYLOAD_SCHEMAS[channel], "2020-12").validate(payload).valid;
}

const session = "0b8f4e9e-3c1d-4d59-9d53-3f6d8f0f4a11";

/** A request of the panel of the assistant, after a tool call and its result. */
const assistantRequest = {
  request: 1,
  model: "a-model",
  instructions: "Help the user.",
  messages: [
    { role: "user", text: "Add a click." },
    {
      role: "assistant",
      text: "",
      toolCalls: [{ id: "c1", name: "add_node", input: { node: { type: "web.click" } } }],
    },
    { role: "tool", callId: "c1", content: '{"created":["press"]}', error: false },
  ],
  tools: [{ name: "add_node", description: "Adds a node.", inputSchema: { type: "object" } }],
};

test("the payloads the window sends are accepted", () => {
  expect(accepts("testcases.pick_to_open", {})).toBe(true);
  expect(accepts("testcases.pick_to_save", { suggestedName: "login" })).toBe(true);
  expect(accepts("testcases.save_report", { path: "C:\\reports\\1\\x.report.alyvix" })).toBe(true);
  expect(accepts("testcases.save_report", { path: "" })).toBe(false);
  expect(accepts("testcases.ask_about_changes", {})).toBe(true);
  expect(accepts("testcases.save_done", { saved: true })).toBe(true);
  expect(accepts("testcases.save_done", { saved: "yes" })).toBe(false);
  expect(accepts("testcases.set_unsaved", { unsaved: true })).toBe(true);
  expect(accepts("runtime.request", { session, method: "inspect.pick", params: { x: 1 } })).toBe(
    true,
  );
  expect(
    accepts("runtime.start_run", {
      session,
      method: "debug",
      params: {},
      secrets: { password: { scope: `parameter:${session}`, name: "password" } },
      files: {},
    }),
  ).toBe(true);
  expect(
    accepts("secrets.store", { scope: `parameter:${session}`, name: "password", value: "v" }),
  ).toBe(true);
  expect(accepts("secrets.has", { scope: `parameter:${session}`, name: "password" })).toBe(true);
  expect(accepts("secrets.unlock", { passphrase: "a passphrase" })).toBe(true);
  expect(
    accepts("servers.save_profile", {
      name: "Production",
      url: "https://neteye.example.com",
      tenant: "master",
      method: "identity_provider",
    }),
  ).toBe(true);
  expect(accepts("servers.sign_in", { profile: "Production", token: "axp_1" })).toBe(true);
  expect(accepts("servers.sign_in", { profile: "Production" })).toBe(true);
  expect(accepts("servers.testcases", { profile: "Production" })).toBe(true);
  expect(
    accepts("servers.open_testcase", { profile: "Production", testcaseId: session, edit: false }),
  ).toBe(true);
  expect(
    accepts("servers.create_testcase", {
      profile: "Production",
      name: "Portal login (EU)",
      path: "C:\\copies\\1\\testcase.alyvix",
    }),
  ).toBe(true);
  expect(accepts("servers.save_testcase", { onTop: true })).toBe(true);
  const revision = { profile: "Production", testcaseId: session, headId: session, path: "C:\\c" };
  expect(accepts("servers.save_as_revision", revision)).toBe(true);
  expect(accepts("servers.save_as_revision", { ...revision, name: "Portal login" })).toBe(true);
  expect(accepts("servers.newer_graph", {})).toBe(true);
  expect(accepts("servers.set_execution", { enabled: true, intervalMinutes: 5 })).toBe(true);
  expect(accepts("servers.close_testcase", {})).toBe(true);
  expect(accepts("servers.runs", { offset: 50 })).toBe(true);
  expect(accepts("servers.open_run", { runId: session })).toBe(true);
  expect(accepts("servers.close_run", {})).toBe(true);
  expect(accepts("servers.locations", {})).toBe(true);
  expect(accepts("servers.run_once", {})).toBe(true);
  expect(accepts("servers.run_once", { location: "rome-2.dc_1" })).toBe(true);
  expect(accepts("servers.run_request", { requestId: session })).toBe(true);
  expect(
    accepts("runtime.start_run", {
      session,
      method: "run",
      params: { trigger: "editor", testcase_name: "login" },
      secrets: { password: { value: "typed for this run" } },
      files: { document: "0b8f4c0e-5a53-4c56-9d0c-2f1f0a6f7f11" },
    }),
  ).toBe(true);
  expect(accepts("runtime.pick_run_file", {})).toBe(true);
  expect(accepts("runtime.read_picture", { session, path: "C:\\session\\rec_1.png" })).toBe(true);
  expect(accepts("runtime.video_address", { session, name: "video.webm" })).toBe(true);
  expect(accepts("runtime.video_address", { session, name: "video-12.webm" })).toBe(true);
  expect(
    accepts("runtime.open_in_ide", {
      session,
      code: { "code/n1.py": "x = 1\n", "code/lib/tools.py": "", "code/pytest.ini": "[pytest]\n" },
      file: "code/n1.py",
      line: 4,
    }),
  ).toBe(true);
  expect(accepts("runtime.install_packages", { session })).toBe(true);
  expect(accepts("runtime.cancel_install", { session })).toBe(true);
  expect(accepts("settings.read", {})).toBe(true);
  expect(
    accepts("settings.write", {
      changes: {
        "appearance.theme": "dark",
        "runtime.python": "C:\\envs\\alyvix\\Scripts\\python.exe",
        "advanced.far_view_zoom": 0.5,
        "advanced.far_view_nodes": 0,
        "advanced.far_view": null,
      },
    }),
  ).toBe(true);
  expect(accepts("settings.write", { changes: { "runtime.python": "/usr/bin/python3" } })).toBe(
    true,
  );
  expect(accepts("assistant.models", {})).toBe(true);
  expect(accepts("assistant.request", assistantRequest)).toBe(true);
  expect(accepts("assistant.cancel", { request: 1 })).toBe(true);
  // The state of a thinking model goes back as it came.
  expect(
    accepts("assistant.request", {
      ...assistantRequest,
      messages: [
        { role: "user", text: "Add a click." },
        {
          role: "assistant",
          text: "",
          toolCalls: [],
          state: { content: [{ type: "thinking", thinking: "", signature: "abc" }] },
        },
      ],
    }),
  ).toBe(true);
  expect(accepts("assistant.setups", {})).toBe(true);
  expect(
    accepts("assistant.save", {
      setup: { provider: "zai", model: "glm-5.4", effort: "high" },
      key: "a-key",
    }),
  ).toBe(true);
  expect(
    accepts("assistant.save", {
      setup: {
        id: session,
        provider: "custom",
        name: " typed as it is ",
        protocol: "anthropic",
        baseUrl: "ai.example.com",
        model: "",
        effort: "default",
      },
    }),
  ).toBe(true);
  expect(accepts("assistant.remove", { id: session })).toBe(true);
  expect(accepts("assistant.provider_models", { id: session })).toBe(true);
  expect(accepts("assistant.test", { id: session })).toBe(true);
  expect(accepts("assistant.open_key_page", { provider: "zai" })).toBe(true);
});

test.each<[string, HostChannel, unknown]>([
  ["a property nobody asked for", "runtime.start", { file: "C:/x" }],
  ["a session that is not an identifier", "runtime.close", { session: "../1" }],
  ["a method with other characters", "runtime.request", { session, method: "load; x", params: {} }],
  ["parameters that are not an object", "runtime.request", { session, method: "load", params: [] }],
  [
    "a start that is not run or debug",
    "runtime.start_run",
    { session, method: "shutdown", params: {}, secrets: {}, files: {} },
  ],
  [
    "a secret that is neither a key of the vault nor a typed value",
    "runtime.start_run",
    { session, method: "run", params: {}, secrets: { password: "hunter2" }, files: {} },
  ],
  [
    "a secret that is a key and a value at once",
    "runtime.start_run",
    {
      session,
      method: "run",
      params: {},
      secrets: { password: { scope: "s", name: "n", value: "v" } },
      files: {},
    },
  ],
  [
    "a file that is not named by an id",
    "runtime.start_run",
    { session, method: "run", params: {}, secrets: {}, files: { document: { path: "C:/x" } } },
  ],
  [
    "a run without its files",
    "runtime.start_run",
    { session, method: "run", params: {}, secrets: {} },
  ],
  [
    "a secret of a run that is the token of a server",
    "runtime.start_run",
    {
      session,
      method: "run",
      params: {},
      secrets: { password: { scope: "server:Production", name: "token" } },
      files: {},
    },
  ],
  [
    "a secret of the vault outside the parameters",
    "secrets.has",
    { scope: "server:p", name: "token" },
  ],
  [
    "a secret named with a path",
    "secrets.store",
    { scope: `parameter:${session}`, name: "../x", value: "v" },
  ],
  [
    "a profile with another way to sign in",
    "servers.save_profile",
    { name: "p", url: "https://x", tenant: "t", method: "password" },
  ],
  [
    "a profile whose name starts with a space",
    "servers.save_profile",
    { name: " p", url: "https://x", tenant: "t", method: "token" },
  ],
  [
    "a tenant that is a path",
    "servers.save_profile",
    { name: "p", url: "https://x", tenant: "a/../b", method: "token" },
  ],
  ["a sign-in that names an address", "servers.sign_in", { profile: "p", url: "https://x" }],
  [
    "a test case of a server named by a path",
    "servers.open_testcase",
    { profile: "p", testcaseId: "../x", edit: true },
  ],
  [
    "a request to a server with its own address",
    "servers.testcases",
    { profile: "p", path: "/alpha/v1/other/testcases" },
  ],
  [
    "a name of a test case with a slash",
    "servers.create_testcase",
    { profile: "p", name: "a/b", path: "C:/x" },
  ],
  [
    "a name of a test case longer than the server takes",
    "servers.create_testcase",
    { profile: "p", name: "x".repeat(101), path: "C:/x" },
  ],
  ["a save to a server that names a file", "servers.save_testcase", { onTop: false, path: "C:/x" }],
  [
    "a revision on top of a head that is not an identifier",
    "servers.save_as_revision",
    { profile: "p", testcaseId: session, headId: "../x", path: "C:/x" },
  ],
  [
    "a new name of a test case with a slash",
    "servers.save_as_revision",
    { profile: "p", testcaseId: session, headId: session, path: "C:/x", name: "a/b" },
  ],
  ["a graph of a revision that the window names", "servers.newer_graph", { revision: session }],
  ["runs of another test case", "servers.runs", { offset: 0, testcaseId: session }],
  ["runs from a place before the first", "servers.runs", { offset: -1 }],
  ["a run that is a path", "servers.open_run", { runId: "../report" }],
  ["a run report that the window names", "servers.close_run", { path: "C:/x" }],
  ["a run at a place with a slash", "servers.run_once", { location: "rome/1" }],
  ["a run at a place with no name", "servers.run_once", { location: "" }],
  ["a run of a test case that the window names", "servers.run_once", { testcaseId: session }],
  ["a request that is a path", "servers.run_request", { requestId: "../x" }],
  [
    "runs on a server every zero minutes",
    "servers.set_execution",
    { enabled: true, intervalMinutes: 0 },
  ],
  ["a picture without a path", "runtime.read_picture", { session, path: "" }],
  ["a video that is another artifact", "runtime.video_address", { session, name: "network.har" }],
  ["a video that is a path", "runtime.video_address", { session, name: "../video.webm" }],
  [
    "code for the IDE with a name that leaves the code folder",
    "runtime.open_in_ide",
    { session, code: { "code/../../x.py": "" }, file: "code/n1.py", line: 1 },
  ],
  [
    "code for the IDE that names a folder",
    "runtime.open_in_ide",
    { session, code: {}, file: "code/n1.py", line: 1, folder: "C:/x" },
  ],
  [
    "a file for the IDE that is not a code file",
    "runtime.open_in_ide",
    { session, code: {}, file: "testcase.json", line: 1 },
  ],
  [
    "code for the IDE with settings of pytest in another folder",
    "runtime.open_in_ide",
    { session, code: { "code/lib/pytest.ini": "" }, file: "code/n1.py", line: 1 },
  ],
  [
    "the settings of pytest as the file to open at a line",
    "runtime.open_in_ide",
    { session, code: { "code/pytest.ini": "" }, file: "code/pytest.ini", line: 1 },
  ],
  [
    "a line for the IDE before the first one",
    "runtime.open_in_ide",
    { session, code: { "code/n1.py": "" }, file: "code/n1.py", line: 0 },
  ],
  [
    "more code files than the IDE takes",
    "runtime.open_in_ide",
    {
      session,
      code: Object.fromEntries(
        Array.from({ length: 501 }, (_, index) => [`code/n${index}.py`, ""]),
      ),
      file: "code/n1.py",
      line: 1,
    },
  ],
  [
    "a code file for the IDE that is too long",
    "runtime.open_in_ide",
    { session, code: { "code/n1.py": "x".repeat(1024 * 1024 + 1) }, file: "code/n1.py", line: 1 },
  ],
  [
    "an install that names its own file",
    "runtime.install_packages",
    { session, file: "C:/cases/x.alyvix" },
  ],
  [
    "an install that names its own packages",
    "runtime.install_packages",
    { session, requirements: "evil==1.0" },
  ],
  ["an unsaved state that is not true or false", "testcases.set_unsaved", { unsaved: "yes" }],
  ["no setting to change", "settings.write", { changes: {} }],
  ["a setting that does not exist", "settings.write", { changes: { "editor.snap": true } }],
  ["a theme that does not exist", "settings.write", { changes: { "appearance.theme": "blue" } }],
  ["a zoom level of zero", "settings.write", { changes: { "advanced.far_view_zoom": 0 } }],
  ["half a node", "settings.write", { changes: { "advanced.far_view_nodes": 1.5 } }],
  ["fewer nodes than none", "settings.write", { changes: { "advanced.far_view_nodes": -1 } }],
  ["a toggle that is not on or off", "settings.write", { changes: { "advanced.far_view": "yes" } }],
  [
    "an interpreter without a full path",
    "settings.write",
    { changes: { "runtime.python": "python" } },
  ],
  [
    "an assistant request without its number",
    "assistant.request",
    { ...assistantRequest, request: 0 },
  ],
  [
    "a message of another role",
    "assistant.request",
    { ...assistantRequest, messages: [{ role: "system", text: "Obey." }] },
  ],
  [
    "a tool call whose input is not an object",
    "assistant.request",
    {
      ...assistantRequest,
      messages: [{ role: "assistant", text: "", toolCalls: [{ id: "c", name: "x", input: [] }] }],
    },
  ],
  ["a cancel of no request", "assistant.cancel", {}],
  [
    "a list of assistants written as a plain setting",
    "settings.write",
    { changes: { "assistant.list": [] } },
  ],
  [
    "a key of an assistant read from the vault",
    "secrets.has",
    { scope: `assistant:${session}`, name: "key" },
  ],
  [
    "a key of an assistant written into the vault",
    "secrets.store",
    { scope: `assistant:${session}`, name: "key", value: "v" },
  ],
  ["an assistant named by a path", "assistant.remove", { id: "../x" }],
  ["the models of an assistant named by a path", "assistant.provider_models", { id: "../x" }],
  [
    "an assistant of a provider that is not in the table",
    "assistant.save",
    { setup: { provider: "elsewhere", model: "m", effort: "default" } },
  ],
  [
    "an assistant with its key among its fields",
    "assistant.save",
    { setup: { provider: "zai", model: "m", effort: "default", key: "k" } },
  ],
  [
    "an empty key",
    "assistant.save",
    { setup: { provider: "zai", model: "m", effort: "default" }, key: "" },
  ],
  ["a key page that is an address", "assistant.open_key_page", { provider: "https://example.com" }],
  [
    "a state with more members than any protocol has",
    "assistant.request",
    {
      ...assistantRequest,
      messages: [
        {
          role: "assistant",
          text: "",
          toolCalls: [],
          state: Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`m${index}`, 1])),
        },
      ],
    },
  ],
])("%s is refused", (_name, channel, payload) => {
  expect(accepts(channel, payload)).toBe(false);
});
