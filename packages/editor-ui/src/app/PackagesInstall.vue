<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import type { InstallPhase } from "./packages.js";

// "Install packages" and where the last install is. The host asks its user before anything is
// installed; what the installer wrote after a failure can be opened below.

const props = defineProps<{
  phase: InstallPhase | undefined;
  /** Why the last install failed; empty when it did not. */
  failure: string;
  /** The last lines of the installer after a failure. */
  output: string;
  /** Nothing can be installed now. */
  disabled: boolean;
}>();
const emit = defineEmits<{ install: []; cancel: [] }>();
const { t } = useTranslation();

const outcome = computed(() => {
  switch (props.phase) {
    case "installed":
      return t("packages.installed");
    case "cancelled":
      return t("packages.cancelled");
    case "failed":
      return props.failure;
    default:
      return "";
  }
});
</script>

<template>
  <div class="packages-install">
    <div class="packages-install__actions">
      <template v-if="phase === 'installing'">
        <span role="status" data-test="packages-state" data-phase="installing">
          {{ t("packages.installing") }}
        </span>
        <cv-button kind="ghost" size="sm" data-test="packages-cancel" @click="emit('cancel')">
          {{ t("packages.cancel") }}
        </cv-button>
      </template>
      <template v-else>
        <cv-button
          kind="secondary"
          size="sm"
          data-test="packages-install"
          :disabled="disabled"
          @click="emit('install')"
        >
          {{ t("packages.install") }}
        </cv-button>
        <span
          v-if="outcome !== ''"
          :role="phase === 'failed' ? 'alert' : 'status'"
          class="packages-install__outcome"
          data-test="packages-state"
          :data-phase="phase"
        >
          {{ outcome }}
        </span>
      </template>
    </div>
    <details v-if="phase === 'failed' && output !== ''" class="packages-install__output">
      <summary>{{ t("packages.output") }}</summary>
      <pre data-test="packages-output">{{ output }}</pre>
    </details>
  </div>
</template>

<style scoped>
.packages-install__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--cds-spacing-03);
}

.packages-install__outcome[role="alert"] {
  color: var(--cds-text-error);
}

.packages-install__output pre {
  max-height: 12rem;
  overflow: auto;
  font-family: "IBM Plex Mono", monospace;
  font-size: 0.75rem;
  white-space: pre-wrap;
}
</style>
