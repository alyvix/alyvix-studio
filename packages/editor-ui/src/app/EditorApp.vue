<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { applyTheme } from "@alyvix/theme";
import { useTranslation } from "i18next-vue";
import { onBeforeUnmount, onMounted, ref } from "vue";
import {
  HostError,
  type Disposable,
  type JsonObject,
  type JsonValue,
  type RuntimeSession,
} from "../host/index.js";
import { useHost } from "./host.js";
import { openRuntime } from "./runtime.js";
import SettingsView from "./SettingsView.vue";

const host = useHost();
const { t } = useTranslation();
const status = ref(t("runtime.starting"));
const settings = ref<JsonObject | null>(null);

let stopTheme = applyTheme(document.body, "system");
function showTheme(choice: JsonValue | undefined): void {
  if (choice !== "light" && choice !== "dark" && choice !== "system") return;
  stopTheme();
  stopTheme = applyTheme(document.body, choice);
}

let runtime: { session: RuntimeSession; closed: Disposable } | undefined;
let attempt = 0;

/** Starts the runtime, or starts it again after its setting changed. */
async function startRuntime(): Promise<void> {
  const mine = ++attempt;
  const previous = runtime;
  runtime = undefined;
  previous?.closed.dispose();
  await previous?.session.close().catch(() => undefined);
  if (host.capabilities.runtime !== "local") {
    status.value = t("runtime.none");
    return;
  }
  status.value = t("runtime.starting");
  try {
    const opened = await openRuntime(host);
    // A newer start has begun meanwhile: this runtime is not needed any more.
    if (mine !== attempt) {
      await opened.session.close();
      return;
    }
    const closed = opened.session.onClosed(() => (status.value = t("runtime.stopped")));
    runtime = { session: opened.session, closed };
    status.value = t("runtime.version", { version: opened.runtimeVersion });
  } catch (error) {
    if (mine === attempt) {
      status.value = error instanceof HostError ? error.message : t("app.failed");
    }
  }
}

const settingsListener = host.settings.onChanged((changes) => {
  if (settings.value !== null) settings.value = { ...settings.value, ...changes };
  showTheme(changes["appearance.theme"]);
  if ("runtime.python" in changes) void startRuntime();
});

onMounted(async () => {
  try {
    settings.value = await host.settings.read();
    showTheme(settings.value["appearance.theme"]);
  } catch (error) {
    // A host without settings: the editor keeps the defaults and shows no settings.
    if (!(error instanceof HostError)) throw error;
  }
  await startRuntime();
});

onBeforeUnmount(() => {
  settingsListener.dispose();
  stopTheme();
  void runtime?.session.close();
});
</script>

<template>
  <main class="editor">
    <h1>{{ $t("app.title") }}</h1>
    <p role="status" data-test="runtime-status">{{ status }}</p>
    <SettingsView v-if="settings !== null" :settings="settings" />
  </main>
</template>

<style scoped>
.editor {
  padding: var(--cds-spacing-07);
}
</style>
