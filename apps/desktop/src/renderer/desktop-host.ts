// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// HostBridge of the desktop application: every call is a request to the main process.

import {
  HostError,
  type AssistantEvent,
  type AssistantFailure,
  type BrowserState,
  type UpdateNotice,
  type Disposable,
  type HostBridge,
  type JsonObject,
  type RuntimeSession,
  type SessionCloseReason,
  type SessionEvent,
} from "@alyvix/editor-ui/host";
import {
  MAX_ASSISTANT_MESSAGES,
  MAX_ASSISTANT_STATE,
  MAX_ASSISTANT_TEXT,
  type DesktopApi,
  type HostChannel,
  type HostReply,
  type HostRequests,
} from "../shared/ipc.js";

interface SessionListeners {
  readonly event: Set<(event: SessionEvent) => void>;
  readonly closed: Set<(reason: SessionCloseReason) => void>;
  readonly code: Set<(file: string, text: string) => void>;
}

/** The value of a reply of the main process; a failure becomes a HostError again. */
function valueOf<Value>(reply: HostReply<Value>): Value {
  if (!reply.ok) throw new HostError(reply.error.code, reply.error.message, reply.error.data);
  return reply.value;
}

export function createDesktopHost(api: DesktopApi): HostBridge {
  async function ask<Channel extends HostChannel>(
    channel: Channel,
    payload: HostRequests[Channel]["payload"],
  ): Promise<HostRequests[Channel]["value"]> {
    return valueOf(await api.invoke(channel, payload));
  }

  const sessions = new Map<string, SessionListeners>();
  api.onSessionMessage((message) => {
    const listeners = sessions.get(message.session);
    if (listeners === undefined) return;
    if (message.kind === "event") {
      const event = { method: message.method, params: message.params };
      for (const listener of listeners.event) listener(event);
    } else if (message.kind === "code") {
      for (const listener of listeners.code) listener(message.file, message.text);
    } else {
      sessions.delete(message.session);
      for (const listener of listeners.closed) listener(message.reason);
    }
  });

  const browserListeners = new Set<(state: BrowserState) => void>();
  api.onBrowserState((state) => {
    for (const listener of browserListeners) listener(state);
  });

  const updateListeners = new Set<(notice: UpdateNotice | null) => void>();
  api.onUpdateNotice((notice) => {
    for (const listener of updateListeners) listener(notice);
  });

  const settingsListeners = new Set<(changes: JsonObject) => void>();
  api.onSettingsChanged((changes) => {
    for (const listener of settingsListeners) listener(changes);
  });

  let saveListener: (() => Promise<boolean>) | undefined;
  api.onSaveRequested(() => {
    const saving = saveListener === undefined ? Promise.resolve(false) : saveListener();
    // The main process waits for this answer; without it the window just stays open.
    void saving
      .catch(() => false)
      .then((saved) => ask("testcases.save_done", { saved }))
      .catch(() => undefined);
  });

  let keepListener: (() => Promise<void>) | undefined;
  api.onKeepRequested(() => {
    const keeping = keepListener === undefined ? Promise.resolve() : keepListener();
    // The main process waits for this answer, a short time: a copy that failed is not waited for.
    void keeping
      .catch(() => undefined)
      .then(() => ask("recovery.kept", {}))
      .catch(() => undefined);
  });

  // The answers of assistants, by the number of their request.
  const answers = new Map<number, (event: AssistantEvent) => void>();
  let lastRequest = 0;
  api.onAssistantAnswer(({ request, event }) => {
    const listener = answers.get(request);
    if (listener === undefined) return;
    if (event.kind === "end" || event.kind === "failure") answers.delete(request);
    listener(event);
  });

  async function startSession(): Promise<RuntimeSession> {
    const { session } = await ask("runtime.start", {});
    const listeners: SessionListeners = { event: new Set(), closed: new Set(), code: new Set() };
    sessions.set(session, listeners);
    return {
      request: (method, params) => ask("runtime.request", { session, method, params }),
      start: (method, params, secrets, files) =>
        ask("runtime.start_run", {
          session,
          method,
          params,
          secrets: { ...secrets },
          files: { ...files },
        }),
      readPicture: (path) => ask("runtime.read_picture", { session, path }),
      videoAddress: (name) => ask("runtime.video_address", { session, name }),
      openInIde: async (code, file, line) => {
        await ask("runtime.open_in_ide", { session, code: { ...code }, file, line });
      },
      installPackages: async () => {
        await ask("runtime.install_packages", { session });
      },
      cancelInstall: async () => {
        await ask("runtime.cancel_install", { session });
      },
      onEvent: (listener) => listening(listeners.event, listener),
      onCodeChanged: (listener) => listening(listeners.code, listener),
      onClosed: (listener) => listening(listeners.closed, listener),
      close: async () => {
        await ask("runtime.close", { session });
      },
    };
  }

  return {
    capabilities: { localFiles: true, runtime: "local", externalIde: true, assistant: true },
    testCases: {
      pickToOpen: () => ask("testcases.pick_to_open", {}),
      pickScript: () => ask("testcases.pick_script", {}),
      droppedFile: async (file) => valueOf(await api.droppedFile(file)),
      givenFile: () => ask("testcases.given_file", {}),
      pickToSave: (suggestedName) => ask("testcases.pick_to_save", { suggestedName }),
      saveReportAs: (path) => ask("testcases.save_report", { path }),
      displayName: (location) =>
        location.kind === "file"
          ? ask("testcases.display_name", { path: location.path })
          : notBuilt("Servers"),
      askAboutChanges: () => ask("testcases.ask_about_changes", {}),
      onSaveRequested: (listener) => {
        saveListener = listener;
        return {
          dispose: () => {
            if (saveListener === listener) saveListener = undefined;
          },
        };
      },
      setUnsavedChanges: async (unsaved) => {
        await ask("testcases.set_unsaved", { unsaved });
      },
    },
    runtime: {
      startSession,
      pairCompanion: () =>
        Promise.reject(
          new HostError("not_available", "The desktop application needs no companion."),
        ),
      pickRunFile: () => ask("runtime.pick_run_file", {}),
      interpreter: () => ask("runtime.interpreter", {}),
    },
    settings: {
      read: () => ask("settings.read", {}),
      write: async (changes) => {
        await ask("settings.write", { changes });
      },
      onChanged: (listener) => listening(settingsListeners, listener),
      foundIdeProgram: (ide) =>
        ide === "vscode" || ide === "cursor" || ide === "pycharm"
          ? ask("settings.found_ide_program", { ide })
          : Promise.resolve(""),
    },
    clipboard: {
      readText: () => ask("clipboard.read_text", {}),
      writeText: async (text) => {
        await ask("clipboard.write_text", { text });
      },
    },
    recovery: {
      keep: async ({ location, ...copy }) => {
        // Only a file can be named here; the main process checks that a dialog gave it.
        const path = location?.kind === "file" ? { path: location.path } : {};
        await ask("recovery.keep", { ...copy, code: { ...copy.code }, ...path });
      },
      find: () => ask("recovery.find", {}),
      discard: async () => {
        await ask("recovery.discard", {});
      },
      onKeepRequested: (listener) => {
        keepListener = listener;
        return {
          dispose: () => {
            if (keepListener === listener) keepListener = undefined;
          },
        };
      },
    },
    secrets: {
      store: async (key, value) => {
        await ask("secrets.store", { scope: key.scope, name: key.name, value });
      },
      has: (key) => ask("secrets.has", { scope: key.scope, name: key.name }),
      remove: async (key) => {
        await ask("secrets.remove", { scope: key.scope, name: key.name });
      },
      state: () => ask("secrets.state", {}),
      unlock: async (passphrase) => {
        await ask("secrets.unlock", { passphrase });
      },
      reset: async () => {
        await ask("secrets.reset", {});
      },
    },
    servers: {
      profiles: () => ask("servers.profiles", {}),
      saveProfile: async ({ name, url, tenant, method }) => {
        await ask("servers.save_profile", { name, url, tenant, method });
      },
      removeProfile: async (profile) => {
        await ask("servers.remove_profile", { profile });
      },
      signIn: async (profile, token) => {
        await ask("servers.sign_in", token === undefined ? { profile } : { profile, token });
      },
      cancelSignIn: async (profile) => {
        await ask("servers.cancel_sign_in", { profile });
      },
      signOut: async (profile) => {
        await ask("servers.sign_out", { profile });
      },
      forgetCertificate: async (profile) => {
        await ask("servers.forget_certificate", { profile });
      },
      testcases: (profile) => ask("servers.testcases", { profile }),
      openTestcase: (profile, testcaseId, edit) =>
        ask("servers.open_testcase", { profile, testcaseId, edit }),
      newCopy: () => ask("servers.new_copy", {}),
      createTestcase: (profile, name, path) =>
        ask("servers.create_testcase", { profile, name, path }),
      saveAsRevision: (profile, testcaseId, headId, path, name) =>
        ask(
          "servers.save_as_revision",
          name === undefined
            ? { profile, testcaseId, headId, path }
            : { profile, testcaseId, headId, path, name },
        ),
      saveTestcase: (onTop) => ask("servers.save_testcase", { onTop }),
      newerGraph: () => ask("servers.newer_graph", {}),
      setExecution: ({ enabled, intervalMinutes }) =>
        ask("servers.set_execution", { enabled, intervalMinutes }),
      runs: (offset) => ask("servers.runs", { offset }),
      openRun: (runId) => ask("servers.open_run", { runId }),
      closeRun: async () => {
        await ask("servers.close_run", {});
      },
      locations: () => ask("servers.locations", {}),
      runOnce: (location) => ask("servers.run_once", location === undefined ? {} : { location }),
      runRequest: (requestId) => ask("servers.run_request", { requestId }),
      closeTestcase: async () => {
        await ask("servers.close_testcase", {});
      },
    },
    assistant: {
      models: () => ask("assistant.models", {}),
      request: ({ model, instructions, messages, tools }, listener) => {
        // The main process would refuse it as a request it does not understand: the user can
        // only start a new conversation, and the failure says so.
        const tooLong =
          messages.length > MAX_ASSISTANT_MESSAGES ||
          messages.some(
            (message) =>
              (message.role === "tool" ? message.content : message.text).length >
                MAX_ASSISTANT_TEXT ||
              (message.role === "assistant" &&
                message.state !== undefined &&
                JSON.stringify(message.state).length > MAX_ASSISTANT_STATE),
          );
        if (tooLong) {
          listener({ kind: "failure", code: "too_long" });
          return { dispose: () => undefined };
        }
        const request = ++lastRequest;
        answers.set(request, listener);
        ask("assistant.request", {
          request,
          model,
          instructions,
          messages: [...messages],
          tools: [...tools],
        }).catch((error: unknown) => {
          // A request that the main process refused has no answer: its failure is the end.
          if (!answers.delete(request)) return;
          listener(
            error instanceof HostError
              ? { kind: "failure", code: failureOf(error.code), message: error.message }
              : { kind: "failure", code: "failed" },
          );
        });
        return {
          dispose: () => {
            if (answers.delete(request)) {
              ask("assistant.cancel", { request }).catch(() => undefined);
            }
          },
        };
      },
      setups: () => ask("assistant.setups", {}),
      // The key goes to the main process once, and this window keeps no copy of it.
      save: (setup, key) =>
        ask(
          "assistant.save",
          key === undefined ? { setup: { ...setup } } : { setup: { ...setup }, key },
        ),
      remove: async (id) => {
        await ask("assistant.remove", { id });
      },
      providerModels: (id) => ask("assistant.provider_models", { id }),
      test: async (id) => {
        await ask("assistant.test", { id });
      },
      openKeyPage: async (provider) => {
        await ask("assistant.open_key_page", { provider });
      },
    },
    browser: {
      ensure: async () => {
        await ask("browser.ensure", {});
      },
      cancel: async () => {
        await ask("browser.cancel", {});
      },
      onState: (listener) => listening(browserListeners, listener),
    },
    updates: {
      current: () => ask("updates.current", {}),
      onNotice: (listener) => listening(updateListeners, listener),
      install: async () => {
        await ask("updates.install", {});
      },
      openReleasePage: async () => {
        await ask("updates.open_release_page", {});
      },
      later: async () => {
        await ask("updates.later", {});
      },
    },
    logs: {
      openFolder: async () => {
        await ask("logs.open_folder", {});
      },
    },
  };
}

const ASSISTANT_FAILURES: ReadonlySet<string> = new Set<AssistantFailure>([
  "offline",
  "key_refused",
  "model_unavailable",
  "rate_limited",
  "no_credit",
  "refused",
  "not_set_up",
  "too_long",
]);

/** The failure of an assistant that the code of a refusal names; `failed` for any other code. */
function failureOf(code: string): AssistantFailure {
  return ASSISTANT_FAILURES.has(code) ? (code as AssistantFailure) : "failed";
}

function listening<Listener>(listeners: Set<Listener>, listener: Listener): Disposable {
  listeners.add(listener);
  return { dispose: () => listeners.delete(listener) };
}

/** The answer of the parts of the host that later tasks of the plan build. */
function notBuilt(part: string): Promise<never> {
  return Promise.reject(
    new HostError("not_available", `${part}: not available in this version of Studio.`),
  );
}
