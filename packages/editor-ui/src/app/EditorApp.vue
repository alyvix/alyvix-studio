<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { HostError, type RuntimeSession } from "../host/index.js";
import { useHost } from "./host.js";
import { openRuntime } from "./runtime.js";

const host = useHost();
const status = ref("Starting the Alyvix runtime…");
let session: RuntimeSession | undefined;

onMounted(async () => {
  if (host.capabilities.runtime !== "local") {
    status.value = "No Alyvix runtime on this host.";
    return;
  }
  try {
    const runtime = await openRuntime(host);
    session = runtime.session;
    session.onClosed(() => (status.value = "The Alyvix runtime has stopped."));
    status.value = `Alyvix runtime ${runtime.runtimeVersion}`;
  } catch (error) {
    status.value = error instanceof HostError ? error.message : "The editor could not start.";
  }
});

onBeforeUnmount(() => void session?.close());
</script>

<template>
  <main>
    <h1>Alyvix Studio</h1>
    <p role="status" data-test="runtime-status">{{ status }}</p>
  </main>
</template>
