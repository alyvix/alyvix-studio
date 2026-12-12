// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import type { JsonObject } from "@alyvix/editor-ui/host";
import type { DesktopApi, HostChannel, HostReply, SessionMessage } from "../shared/ipc.js";
import { createDesktopHost } from "./desktop-host.js";

/** A main process that answers from a table and can talk about sessions and settings. */
function fakeApi(replies: Partial<Record<HostChannel, HostReply<unknown>>>): {
  api: DesktopApi;
  asked: [HostChannel, unknown][];
  tell(message: SessionMessage): void;
  settingsChanged(changes: JsonObject): void;
  requestSave(): void;
} {
  const asked: [HostChannel, unknown][] = [];
  let listener: (message: SessionMessage) => void = () => undefined;
  let settingsListener: (changes: JsonObject) => void = () => undefined;
  let saveListener: () => void = () => undefined;
  return {
    requestSave: () => saveListener(),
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
    },
  };
}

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

test("the parts that are not built yet say so", async () => {
  const host = createDesktopHost(fakeApi({}).api);
  await expect(host.secrets.has({ scope: "s", name: "n" })).rejects.toMatchObject({
    code: "not_available",
  });
  await expect(host.servers.profiles()).rejects.toMatchObject({ code: "not_available" });
});

test("settings are read and written by dotted name, and their changes are heard until disposed", async () => {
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
