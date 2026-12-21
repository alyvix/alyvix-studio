// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import type { AssistantEvent, BrowserState, JsonObject } from "@alyvix/editor-ui/host";
import {
  MAX_ASSISTANT_MESSAGES,
  MAX_ASSISTANT_STATE,
  MAX_ASSISTANT_TEXT,
  type AssistantAnswer,
  type DesktopApi,
  type HostChannel,
  type HostReply,
  type SessionMessage,
} from "../shared/ipc.js";
import { createDesktopHost } from "./desktop-host.js";

/** A main process that answers from a table and can talk about sessions and settings. */
function fakeApi(replies: Partial<Record<HostChannel, HostReply<unknown>>>): {
  api: DesktopApi;
  asked: [HostChannel, unknown][];
  tell(message: SessionMessage): void;
  settingsChanged(changes: JsonObject): void;
  requestSave(): void;
  requestKeep(): void;
  answer(answer: AssistantAnswer): void;
  browserState(state: BrowserState): void;
} {
  const asked: [HostChannel, unknown][] = [];
  let listener: (message: SessionMessage) => void = () => undefined;
  let settingsListener: (changes: JsonObject) => void = () => undefined;
  let saveListener: () => void = () => undefined;
  let keepListener: () => void = () => undefined;
  let answerListener: (answer: AssistantAnswer) => void = () => undefined;
  let browserListener: (state: BrowserState) => void = () => undefined;
  return {
    browserState: (state) => browserListener(state),
    requestSave: () => saveListener(),
    requestKeep: () => keepListener(),
    answer: (answer) => answerListener(answer),
    asked,
    tell: (message) => listener(message),
    settingsChanged: (changes) => settingsListener(changes),
    api: {
      invoke: ((channel: HostChannel, payload: unknown) => {
        asked.push([channel, payload]);
        return Promise.resolve(replies[channel] ?? { ok: true, value: null });
      }) as DesktopApi["invoke"],
      onSessionMessage: (given) => {
        listener = given;
        return () => undefined;
      },
      onSettingsChanged: (given) => {
        settingsListener = given;
        return () => undefined;
      },
      onSaveRequested: (given) => {
        saveListener = given;
        return () => undefined;
      },
      onKeepRequested: (given) => {
        keepListener = given;
        return () => undefined;
      },
      onAssistantAnswer: (given) => {
        answerListener = given;
        return () => undefined;
      },
      onBrowserState: (given) => {
        browserListener = given;
        return () => undefined;
      },
      onUpdateNotice: () => () => undefined,
      // The preload script names the file itself; here the table answers for it.
      droppedFile: (file) => {
        asked.push(["testcases.dropped", file.name]);
        return Promise.resolve(
          (replies["testcases.dropped"] ?? { ok: true, value: null }) as HostReply<null>,
        );
      },
    },
  };
}

test("a dropped file comes back as its location, or as the HostError of the main process", async () => {
  const location = { kind: "file", path: "C:\\scripts\\login.py" } as const;
  const dropped = new File(["print(1)"], "login.py");
  const { api, asked } = fakeApi({ "testcases.dropped": { ok: true, value: location } });
  expect(await createDesktopHost(api).testCases.droppedFile(dropped)).toEqual(location);
  expect(asked).toEqual([["testcases.dropped", "login.py"]]);

  const refused = fakeApi({
    "testcases.dropped": { ok: false, error: { code: "invalid_request", message: "No." } },
  });
  await expect(createDesktopHost(refused.api).testCases.droppedFile(dropped)).rejects.toMatchObject(
    { name: "HostError", code: "invalid_request" },
  );
});

test("the browser is asked to the main process, and its state reaches the windows that listen", async () => {
  const { api, asked, browserState } = fakeApi({
    "browser.ensure": {
      ok: false,
      error: { code: "browser_not_ready", message: "Not there.", data: { reason: "proxy" } },
    },
  });
  const browser = createDesktopHost(api).browser;
  const states: BrowserState[] = [];
  const listening = browser?.onState((state) => states.push(state));
  browserState({ kind: "downloading", percent: 40, size: "172.6 MiB" });
  listening?.dispose();
  browserState({ kind: "ready" });
  expect(states).toEqual([{ kind: "downloading", percent: 40, size: "172.6 MiB" }]);
  await expect(browser?.ensure()).rejects.toMatchObject({ data: { reason: "proxy" } });
  await browser?.cancel();
  expect(asked).toEqual([
    ["browser.ensure", {}],
    ["browser.cancel", {}],
  ]);
});

test("a failure of the main process comes back as a HostError with its code", async () => {
  const { api } = fakeApi({
    "runtime.start": {
      ok: false,
      error: { code: "runtime_not_configured", message: "Set it.", data: { hint: "x" } },
    },
  });
  await expect(createDesktopHost(api).runtime.startSession()).rejects.toMatchObject({
    name: "HostError",
    code: "runtime_not_configured",
    message: "Set it.",
    data: { hint: "x" },
  });
});

test("a session sends its commands with its identifier and hears only its own events", async () => {
  const { api, asked, tell } = fakeApi({
    "runtime.start": { ok: true, value: { session: "s1" } },
    "runtime.request": { ok: true, value: { done: true } },
  });
  const session = await createDesktopHost(api).runtime.startSession();
  const events: string[] = [];
  const reasons: string[] = [];
  const listening = session.onEvent((event) => events.push(event.method));
  session.onClosed((reason) => reasons.push(reason));

  expect(await session.request("load", { path: "a.alyvix" })).toEqual({ done: true });
  expect(asked.at(-1)).toEqual([
    "runtime.request",
    { session: "s1", method: "load", params: { path: "a.alyvix" } },
  ]);
  await session.readPicture("C:\\session\\rec_1.png");
  expect(asked.at(-1)).toEqual([
    "runtime.read_picture",
    { session: "s1", path: "C:\\session\\rec_1.png" },
  ]);
  await session.videoAddress("video.webm");
  expect(asked.at(-1)).toEqual(["runtime.video_address", { session: "s1", name: "video.webm" }]);
  // The install of the packages names only the session: the main process knows its file.
  await session.installPackages();
  await session.cancelInstall();
  expect(asked.slice(-2)).toEqual([
    ["runtime.install_packages", { session: "s1" }],
    ["runtime.cancel_install", { session: "s1" }],
  ]);

  tell({ session: "s1", kind: "event", method: "run.started", params: {} });
  tell({ session: "other", kind: "event", method: "log", params: {} });
  listening.dispose();
  tell({ session: "s1", kind: "event", method: "run.finished", params: {} });
  expect(events).toEqual(["run.started"]);

  tell({ session: "s1", kind: "closed", reason: "process_ended" });
  tell({ session: "s1", kind: "closed", reason: "process_ended" });
  expect(reasons).toEqual(["process_ended"]);
});

test("the name of a file is asked to the main process, which knows the paths of the machine", async () => {
  const { api, asked } = fakeApi({ "testcases.display_name": { ok: true, value: "login" } });
  const host = createDesktopHost(api);
  expect(await host.testCases.displayName({ kind: "file", path: "C:\\cases\\login.alyvix" })).toBe(
    "login",
  );
  expect(asked).toEqual([["testcases.display_name", { path: "C:\\cases\\login.alyvix" }]]);
});

test("a save that the main process asks for is done by the editor and answered", async () => {
  const { api, asked, requestSave } = fakeApi({});
  const host = createDesktopHost(api);
  // No editor listens yet: nothing is saved.
  requestSave();
  await expect.poll(() => asked).toEqual([["testcases.save_done", { saved: false }]]);

  const listening = host.testCases.onSaveRequested(() => Promise.resolve(true));
  requestSave();
  await expect.poll(() => asked.at(-1)).toEqual(["testcases.save_done", { saved: true }]);
  listening.dispose();
  host.testCases.onSaveRequested(() => Promise.reject(new Error("no disk")));
  requestSave();
  await expect.poll(() => asked).toHaveLength(3);
  expect(asked.at(-1)).toEqual(["testcases.save_done", { saved: false }]);
});

test("a recovery copy that the main process asks for is written and answered", async () => {
  const { api, asked, requestKeep } = fakeApi({});
  const host = createDesktopHost(api);
  // No editor listens: the answer comes at once.
  requestKeep();
  await expect.poll(() => asked).toEqual([["recovery.kept", {}]]);

  const written: string[] = [];
  const listening = host.recovery.onKeepRequested(() => {
    written.push("copy");
    return Promise.resolve();
  });
  requestKeep();
  await expect.poll(() => asked).toHaveLength(2);
  expect(written).toEqual(["copy"]);
  listening.dispose();
  // A copy that fails is answered too: the update is not held.
  host.recovery.onKeepRequested(() => Promise.reject(new Error("no disk")));
  requestKeep();
  await expect.poll(() => asked).toHaveLength(3);
  expect(asked.at(-1)).toEqual(["recovery.kept", {}]);
});

test("the parts that are not built yet say so", async () => {
  const host = createDesktopHost(fakeApi({}).api);
  await expect(
    host.testCases.displayName({ kind: "server", profile: "p", testcaseId: "t" }),
  ).rejects.toMatchObject({ code: "not_available" });
});

test("the test cases of a server are asked by profile and id, from a closed list of requests", async () => {
  const { api, asked } = fakeApi({});
  const host = createDesktopHost(api);
  const id = "0b8f4e9e-3c1d-4d59-9d53-3f6d8f0f4a11";
  await host.servers.testcases("prod");
  await host.servers.openTestcase("prod", id, true);
  await host.servers.newCopy();
  await host.servers.createTestcase("prod", "login", "C:\\copies\\1\\testcase.alyvix");
  await host.servers.saveAsRevision("prod", id, id, "C:\\copies\\2\\testcase.alyvix");
  await host.servers.saveAsRevision("prod", id, id, "C:\\copies\\2\\testcase.alyvix", "login 2");
  await host.servers.saveTestcase(false);
  await host.servers.newerGraph();
  await host.servers.setExecution({ enabled: true, intervalMinutes: 5 });
  await host.servers.runs(50);
  await host.servers.openRun(id);
  await host.servers.closeRun();
  await host.servers.locations();
  await host.servers.runOnce();
  await host.servers.runOnce("rome");
  await host.servers.runRequest(id);
  await host.servers.closeTestcase();
  const revision = {
    profile: "prod",
    testcaseId: id,
    headId: id,
    path: "C:\\copies\\2\\testcase.alyvix",
  };
  expect(asked).toEqual([
    ["servers.testcases", { profile: "prod" }],
    ["servers.open_testcase", { profile: "prod", testcaseId: id, edit: true }],
    ["servers.new_copy", {}],
    [
      "servers.create_testcase",
      { profile: "prod", name: "login", path: "C:\\copies\\1\\testcase.alyvix" },
    ],
    ["servers.save_as_revision", revision],
    ["servers.save_as_revision", { ...revision, name: "login 2" }],
    ["servers.save_testcase", { onTop: false }],
    ["servers.newer_graph", {}],
    ["servers.set_execution", { enabled: true, intervalMinutes: 5 }],
    ["servers.runs", { offset: 50 }],
    ["servers.open_run", { runId: id }],
    ["servers.close_run", {}],
    ["servers.locations", {}],
    ["servers.run_once", {}],
    ["servers.run_once", { location: "rome" }],
    ["servers.run_request", { requestId: id }],
    ["servers.close_testcase", {}],
  ]);
});

test("the vault and the servers are asked by key and by profile, and a token goes only to sign in", async () => {
  const { api, asked } = fakeApi({
    "secrets.has": { ok: true, value: true },
    "secrets.state": { ok: true, value: "locked" },
  });
  const host = createDesktopHost(api);
  const key = { scope: "parameter:t1", name: "password" };
  await host.secrets.store(key, "typed");
  expect(await host.secrets.has(key)).toBe(true);
  await host.secrets.remove(key);
  expect(await host.secrets.state()).toBe("locked");
  await host.secrets.unlock("a passphrase");
  await host.servers.saveProfile({
    name: "prod",
    url: "https://neteye.example.com",
    tenant: "ours",
    method: "token",
  });
  await host.servers.signIn("prod", "axp_x");
  await host.servers.signIn("sso");
  await host.servers.signOut("prod");
  expect(asked).toEqual([
    ["secrets.store", { ...key, value: "typed" }],
    ["secrets.has", key],
    ["secrets.remove", key],
    ["secrets.state", {}],
    ["secrets.unlock", { passphrase: "a passphrase" }],
    [
      "servers.save_profile",
      { name: "prod", url: "https://neteye.example.com", tenant: "ours", method: "token" },
    ],
    ["servers.sign_in", { profile: "prod", token: "axp_x" }],
    ["servers.sign_in", { profile: "sso" }],
    ["servers.sign_out", { profile: "prod" }],
  ]);
});

test("an assistant hears only the answers of its own request, until it ends or is cancelled", async () => {
  const { api, asked, answer } = fakeApi({});
  const host = createDesktopHost(api);
  const request = { model: "m", instructions: "Help.", messages: [], tools: [] };
  const first: AssistantEvent[] = [];
  const second: AssistantEvent[] = [];
  host.assistant.request(request, (event) => first.push(event));
  const cancelled = host.assistant.request(request, (event) => second.push(event));
  expect(asked).toEqual([
    ["assistant.request", { ...request, request: 1 }],
    ["assistant.request", { ...request, request: 2 }],
  ]);

  answer({ request: 1, event: { kind: "text", text: "Hello" } });
  answer({ request: 1, event: { kind: "end", reason: "complete" } });
  answer({ request: 1, event: { kind: "text", text: "late" } });
  cancelled.dispose();
  answer({ request: 2, event: { kind: "text", text: "after the stop" } });
  expect(first).toEqual([
    { kind: "text", text: "Hello" },
    { kind: "end", reason: "complete" },
  ]);
  expect(second).toEqual([]);
  await expect.poll(() => asked.at(-1)).toEqual(["assistant.cancel", { request: 2 }]);
});

test("a request that the main process refuses ends with the failure its code names", async () => {
  const { api } = fakeApi({
    "assistant.request": { ok: false, error: { code: "key_refused", message: "Check the key." } },
  });
  const host = createDesktopHost(api);
  const heard: AssistantEvent[] = [];
  host.assistant.request({ model: "m", instructions: "", messages: [], tools: [] }, (event) =>
    heard.push(event),
  );
  await expect
    .poll(() => heard)
    .toEqual([{ kind: "failure", code: "key_refused", message: "Check the key." }]);

  const odd = fakeApi({
    "assistant.request": { ok: false, error: { code: "invalid_request", message: "No." } },
  });
  const oddHeard: AssistantEvent[] = [];
  createDesktopHost(odd.api).assistant.request(
    { model: "m", instructions: "", messages: [], tools: [] },
    (event) => oddHeard.push(event),
  );
  await expect.poll(() => oddHeard).toEqual([{ kind: "failure", code: "failed", message: "No." }]);
});

test("a conversation over the limits of a request is too long, and nothing is sent", () => {
  const { api, asked } = fakeApi({});
  const host = createDesktopHost(api);
  const heard: AssistantEvent[] = [];
  const many = Array.from({ length: MAX_ASSISTANT_MESSAGES + 1 }, () => ({
    role: "user" as const,
    text: "Hello.",
  }));
  host.assistant.request({ model: "m", instructions: "", messages: many, tools: [] }, (event) =>
    heard.push(event),
  );
  const long = [
    {
      role: "tool" as const,
      callId: "c1",
      content: "x".repeat(MAX_ASSISTANT_TEXT + 1),
      error: false,
    },
  ];
  host.assistant.request({ model: "m", instructions: "", messages: long, tools: [] }, (event) =>
    heard.push(event),
  );
  const thought = [
    {
      role: "assistant" as const,
      text: "",
      toolCalls: [],
      state: { reasoning_content: "x".repeat(MAX_ASSISTANT_STATE) },
    },
  ];
  host.assistant.request({ model: "m", instructions: "", messages: thought, tools: [] }, (event) =>
    heard.push(event),
  );
  expect(heard).toEqual([
    { kind: "failure", code: "too_long" },
    { kind: "failure", code: "too_long" },
    { kind: "failure", code: "too_long" },
  ]);
  expect(asked).toEqual([]);
});

test("the settings of the assistants send a typed key once, and never ask for one back", async () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const { api, asked } = fakeApi({ "assistant.save": { ok: true, value: id } });
  const host = createDesktopHost(api);
  const setup = { provider: "zai", model: "glm-5.4", effort: "high" as const };
  expect(await host.assistant.save(setup, "sk-typed")).toBe(id);
  await host.assistant.save({ ...setup, id });
  await host.assistant.remove(id);
  await host.assistant.test(id);
  await host.assistant.openKeyPage("zai");
  expect(asked).toEqual([
    ["assistant.save", { setup, key: "sk-typed" }],
    ["assistant.save", { setup: { ...setup, id } }],
    ["assistant.remove", { id }],
    ["assistant.test", { id }],
    ["assistant.open_key_page", { provider: "zai" }],
  ]);
});

test("settings are read and written by dotted name,and their changes are heard until disposed", async () => {
  const { api, asked, settingsChanged } = fakeApi({
    "settings.read": { ok: true, value: { "appearance.theme": "dark" } },
  });
  const host = createDesktopHost(api);
  expect(await host.settings.read()).toEqual({ "appearance.theme": "dark" });
  await host.settings.write({ "advanced.far_view": null });
  expect(asked.at(-1)).toEqual(["settings.write", { changes: { "advanced.far_view": null } }]);

  const heard: JsonObject[] = [];
  const listening = host.settings.onChanged((changes) => heard.push(changes));
  settingsChanged({ "appearance.theme": "light" });
  listening.dispose();
  settingsChanged({ "appearance.theme": "system" });
  expect(heard).toEqual([{ "appearance.theme": "light" }]);
});
