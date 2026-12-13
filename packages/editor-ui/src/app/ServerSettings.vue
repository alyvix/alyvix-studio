<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import {
  HostError,
  type ServerProfile,
  type ServerProfileFields,
  type SignInMethod,
} from "../host/index.js";
import { useHost } from "./host.js";

// The server profiles: name, address, tenant and how the user signs in. The host keeps the
// tokens; this view only tells it what the user typed, and forgets a typed token at once.

const host = useHost();
const { t } = useTranslation();

const profiles = shallowRef<readonly ServerProfile[]>([]);
/** The profile in the form: a new one, or one that is changed (its name stays). */
const form = ref<{ name: string; url: string; tenant: string; method: SignInMethod }>();
const changing = ref(false);
/** The profile whose personal access token is asked for. */
const tokenFor = ref<string>();
const token = ref("");
/** The profile whose sign-in waits for the browser. */
const waiting = ref<string>();
const refusal = ref("");

/** Runs an action of the host; a refusal is shown, and the list is read again. */
async function act(action: () => Promise<void>): Promise<boolean> {
  refusal.value = "";
  let done = true;
  try {
    await action();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    if (error.code !== "cancelled") refusal.value = error.message;
    done = false;
  }
  try {
    profiles.value = await host.servers.profiles();
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    refusal.value = error.message;
  }
  return done;
}

function add(): void {
  changing.value = false;
  form.value = { name: "", url: "https://", tenant: "", method: "identity_provider" };
}

function change({ name, url, tenant, method }: ServerProfile): void {
  changing.value = true;
  form.value = { name, url, tenant, method };
}

async function save(): Promise<void> {
  const fields: ServerProfileFields | undefined = form.value && { ...form.value };
  if (fields === undefined) return;
  if (fields.name.trim() === "" || fields.tenant.trim() === "") {
    refusal.value = t("servers.fields_missing");
    return;
  }
  const trimmed = { ...fields, name: fields.name.trim(), tenant: fields.tenant.trim() };
  if (await act(() => host.servers.saveProfile(trimmed))) form.value = undefined;
}

async function signIn(profile: ServerProfile): Promise<void> {
  if (profile.method === "token") {
    tokenFor.value = profile.name;
    token.value = "";
    return;
  }
  waiting.value = profile.name;
  await act(() => host.servers.signIn(profile.name));
  waiting.value = undefined;
}

async function sendToken(): Promise<void> {
  const name = tokenFor.value;
  const typed = token.value.trim();
  token.value = "";
  if (name === undefined) return;
  if (await act(() => host.servers.signIn(name, typed))) tokenFor.value = undefined;
}

onMounted(() => act(() => Promise.resolve()));

// Without this view nobody could cancel the sign-in, and the profile would refuse another one.
onBeforeUnmount(() => {
  if (waiting.value !== undefined) void host.servers.cancelSignIn(waiting.value);
});

/** The vault changed (unlocked or deleted): who is signed in may have changed too. */
defineExpose({ refresh: () => act(() => Promise.resolve()) });
</script>

<template>
  <section class="server-settings" data-test="servers">
    <h3>{{ t("servers.title") }}</h3>
    <p class="bx--form__helper-text">{{ t("servers.help") }}</p>
    <p
      v-if="refusal !== ''"
      role="alert"
      class="server-settings__refusal"
      data-test="server-refusal"
    >
      {{ refusal }}
    </p>
    <p v-if="profiles.length === 0 && form === undefined" class="bx--form__helper-text">
      {{ t("servers.none") }}
    </p>
    <ul class="server-settings__list">
      <li
        v-for="profile in profiles"
        :key="profile.name"
        class="server-settings__profile"
        :data-test="`server-${profile.name}`"
      >
        <div class="server-settings__head">
          <strong>{{ profile.name }}</strong>
          <span
            class="server-settings__state"
            data-test="server-state"
            :data-signed-in="profile.signedIn"
          >
            {{ profile.signedIn ? t("servers.signed_in") : t("servers.signed_out") }}
          </span>
        </div>
        <div class="bx--form__helper-text">
          {{
            t("servers.summary", {
              url: profile.url,
              tenant: profile.tenant,
              method:
                profile.method === "token"
                  ? t("servers.method_token")
                  : t("servers.method_identity_provider"),
            })
          }}
        </div>
        <div
          v-if="profile.trustedCertificate !== undefined"
          class="server-settings__certificate"
          data-test="server-certificate"
        >
          <span>{{
            t("servers.trusted_certificate", { fingerprint: profile.trustedCertificate })
          }}</span>
          <cv-button
            kind="ghost"
            size="sm"
            data-test="server-forget-certificate"
            @click="act(() => host.servers.forgetCertificate(profile.name))"
          >
            {{ t("servers.forget_certificate") }}
          </cv-button>
        </div>
        <div v-if="tokenFor === profile.name" class="bx--form-item">
          <label class="bx--label" :for="`server-token-${profile.name}`">
            {{ t("servers.token") }}
          </label>
          <input
            :id="`server-token-${profile.name}`"
            v-model="token"
            class="bx--text-input"
            type="password"
            autocomplete="off"
            data-test="server-token"
            @keydown.enter="sendToken"
          />
          <div class="bx--form__helper-text">{{ t("servers.token_help") }}</div>
        </div>
        <p v-if="waiting === profile.name" class="bx--form__helper-text" data-test="server-waiting">
          {{ t("servers.waiting") }}
        </p>
        <div class="server-settings__buttons">
          <template v-if="tokenFor === profile.name">
            <cv-button kind="primary" size="sm" data-test="server-send-token" @click="sendToken">
              {{ t("servers.sign_in") }}
            </cv-button>
            <cv-button kind="secondary" size="sm" @click="tokenFor = undefined">
              {{ t("servers.cancel") }}
            </cv-button>
          </template>
          <cv-button
            v-else-if="waiting === profile.name"
            kind="secondary"
            size="sm"
            data-test="server-cancel-sign-in"
            @click="act(() => host.servers.cancelSignIn(profile.name))"
          >
            {{ t("servers.cancel") }}
          </cv-button>
          <template v-else>
            <cv-button
              v-if="profile.signedIn"
              kind="tertiary"
              size="sm"
              data-test="server-sign-out"
              @click="act(() => host.servers.signOut(profile.name))"
            >
              {{ t("servers.sign_out") }}
            </cv-button>
            <cv-button
              v-else
              kind="primary"
              size="sm"
              data-test="server-sign-in"
              :disabled="waiting !== undefined"
              @click="signIn(profile)"
            >
              {{ t("servers.sign_in") }}
            </cv-button>
            <cv-button kind="ghost" size="sm" data-test="server-change" @click="change(profile)">
              {{ t("servers.change") }}
            </cv-button>
            <cv-button
              kind="danger--ghost"
              size="sm"
              data-test="server-remove"
              @click="act(() => host.servers.removeProfile(profile.name))"
            >
              {{ t("servers.remove") }}
            </cv-button>
          </template>
        </div>
      </li>
    </ul>

    <div v-if="form !== undefined" class="server-settings__form" data-test="server-form">
      <cv-text-input
        v-model="form.name"
        data-test="server-name"
        :disabled="changing"
        :label="t('servers.name')"
      />
      <cv-text-input
        v-model="form.url"
        data-test="server-url"
        :label="t('servers.url')"
        :helper-text="t('servers.url_help')"
      />
      <cv-text-input v-model="form.tenant" data-test="server-tenant" :label="t('servers.tenant')" />
      <cv-radio-group
        :legend-text="t('servers.method')"
        @change="(method: SignInMethod) => form && (form.method = method)"
      >
        <cv-radio-button
          name="server-method"
          value="identity_provider"
          data-test="server-method-identity-provider"
          :label="t('servers.method_identity_provider')"
          :model-value="form.method"
        />
        <cv-radio-button
          name="server-method"
          value="token"
          data-test="server-method-token"
          :label="t('servers.method_token')"
          :model-value="form.method"
        />
      </cv-radio-group>
      <div class="server-settings__buttons">
        <cv-button kind="primary" size="sm" data-test="server-save" @click="save">
          {{ t("servers.save") }}
        </cv-button>
        <cv-button kind="secondary" size="sm" @click="form = undefined">
          {{ t("servers.cancel") }}
        </cv-button>
      </div>
    </div>
    <cv-button
      v-else
      kind="tertiary"
      size="sm"
      class="server-settings__add"
      data-test="server-add"
      @click="add"
    >
      {{ t("servers.add") }}
    </cv-button>
  </section>
</template>

<style scoped>
.server-settings {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
}

.server-settings__refusal {
  color: var(--cds-text-error);
}

.server-settings__list {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
}

.server-settings__profile {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-03);
}

.server-settings__head,
.server-settings__certificate {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cds-spacing-03);
}

.server-settings__certificate {
  overflow-wrap: anywhere;
}

.server-settings__state[data-signed-in="true"] {
  color: var(--cds-support-02);
}

.server-settings__form {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-03);
}

.server-settings__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cds-spacing-03);
}

.server-settings__add {
  align-self: flex-start;
}
</style>
