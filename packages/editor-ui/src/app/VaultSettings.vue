<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, onMounted, ref } from "vue";
import { HostError, type VaultState } from "../host/index.js";
import { useHost } from "./host.js";

// How the vault of the host is protected. Where the system cannot protect it, the user chooses a
// passphrase, types it once in each session, and can delete the vault when it is forgotten.

const emit = defineEmits<{ changed: [] }>();
const host = useHost();
const { t } = useTranslation();

const state = ref<VaultState>();
const passphrase = ref("");
/** A new passphrase is typed twice: nobody sees a slip of the keys in a hidden field. */
const repeated = ref("");
/** What the host said about the last action, when it failed. */
const refusal = ref("");

const explanation = computed(() => {
  switch (state.value) {
    case "system":
      return t("vault.state_system");
    case "open":
      return t("vault.state_open");
    case "locked":
      return t("vault.state_locked");
    case "new":
      return t("vault.state_new");
    default:
      return "";
  }
});

async function act(action: () => Promise<void>): Promise<void> {
  refusal.value = "";
  try {
    await action();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    // The user said no to the question of the host: nothing to explain.
    if (error.code !== "cancelled") refusal.value = error.message;
  }
  try {
    state.value = await host.secrets.state();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    refusal.value = error.message;
  }
  emit("changed");
}

function unlock(): void {
  const typed = passphrase.value;
  const same = state.value !== "new" || typed === repeated.value;
  passphrase.value = "";
  repeated.value = "";
  if (!same) {
    refusal.value = t("vault.passphrases_differ");
    return;
  }
  void act(() => host.secrets.unlock(typed));
}

onMounted(() => act(() => Promise.resolve()));
</script>

<template>
  <section class="vault-settings" data-test="vault">
    <h3>{{ t("vault.title") }}</h3>
    <p class="bx--form__helper-text" data-test="vault-state" :data-state="state">
      {{ explanation }}
    </p>
    <div v-if="state === 'locked' || state === 'new'" class="bx--form-item">
      <label class="bx--label" for="vault-passphrase">
        {{ state === "new" ? t("vault.new_passphrase") : t("vault.passphrase") }}
      </label>
      <input
        id="vault-passphrase"
        v-model="passphrase"
        class="bx--text-input"
        type="password"
        autocomplete="off"
        data-test="vault-passphrase"
        @keydown.enter="unlock"
      />
      <div v-if="state === 'new'" class="bx--form__helper-text">
        {{ t("vault.new_passphrase_help") }}
      </div>
    </div>
    <div v-if="state === 'new'" class="bx--form-item">
      <label class="bx--label" for="vault-passphrase-again">
        {{ t("vault.new_passphrase_again") }}
      </label>
      <input
        id="vault-passphrase-again"
        v-model="repeated"
        class="bx--text-input"
        type="password"
        autocomplete="off"
        data-test="vault-passphrase-again"
        @keydown.enter="unlock"
      />
    </div>
    <p v-if="refusal !== ''" role="alert" class="vault-settings__refusal" data-test="vault-refusal">
      {{ refusal }}
    </p>
    <div class="vault-settings__buttons">
      <cv-button
        v-if="state === 'locked' || state === 'new'"
        kind="primary"
        size="sm"
        data-test="vault-unlock"
        @click="unlock"
      >
        {{ state === "new" ? t("vault.create") : t("vault.unlock") }}
      </cv-button>
      <cv-button
        kind="danger--tertiary"
        size="sm"
        data-test="vault-reset"
        @click="act(() => host.secrets.reset())"
      >
        {{ t("vault.reset") }}
      </cv-button>
    </div>
  </section>
</template>

<style scoped>
.vault-settings {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
}

.vault-settings__refusal {
  color: var(--cds-text-error);
}

.vault-settings__buttons {
  display: flex;
  gap: var(--cds-spacing-03);
}
</style>
