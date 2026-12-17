<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { SettingsChanges, Testcase, TestcaseEditor } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, ref } from "vue";
import SwitchToggle from "../app/SwitchToggle.vue";
import { credentialsWith, textOrNull, withOrigin } from "./testcase-settings.js";
import ValueEditor from "./ValueEditor.vue";

// The settings of the whole test case, shown while nothing is selected on an event graph: the
// browser of a run, the run screenshots, the recordings and the defaults of the measures. Each
// field writes one `update_settings` command, so Undo takes it back; a value the command refuses
// is not written, and its field says why.

const props = defineProps<{ editor: TestcaseEditor; testcase: Testcase }>();
const { t } = useTranslation();

const settings = computed(() => props.testcase.settings);
const browser = computed(() => settings.value.browser);
const secrets = computed(() =>
  props.testcase.parameters.filter(({ type }) => type === "secret").map(({ name }) => name),
);

/** Why the last change of a field was not written, by field. */
const errors = ref<Partial<Record<string, string>>>({});

function change(field: string, changes: SettingsChanges): void {
  const result = props.editor.execute({ type: "update_settings", changes });
  errors.value = { ...errors.value, [field]: result.ok ? undefined : result.message };
}

/** A field that the user left empty, or whose value Studio refuses before the command. */
function refuse(field: string, message: string): void {
  errors.value = { ...errors.value, [field]: message };
}

function setViewport(side: "width" | "height", value: unknown): void {
  if (typeof value !== "number") refuse(side, t("properties.invalid.required"));
  else change(side, { browser: { viewport: { ...browser.value.viewport, [side]: value } } });
}

function setScale(value: unknown): void {
  if (typeof value !== "number") refuse("scale", t("properties.invalid.required"));
  else change("scale", { browser: { device_scale_factor: value } });
}

function setLocale(text: unknown): void {
  const locale = textOrNull(text);
  if (locale === null) refuse("locale", t("properties.invalid.required"));
  else change("locale", { browser: { locale } });
}

function setUsername(text: unknown): void {
  const { http_credentials: current } = browser.value;
  const credentials = credentialsWith(current, textOrNull(text), secrets.value);
  if (credentials === "no_secret") refuse("username", t("properties.testcase.no_secret"));
  else change("username", { browser: { http_credentials: credentials } });
}

function setPassword(password_parameter: string): void {
  const { http_credentials: current } = browser.value;
  if (current === undefined) return;
  change("password", { browser: { http_credentials: { ...current, password_parameter } } });
}

function setOrigin(text: unknown): void {
  const { http_credentials: current } = browser.value;
  if (current === undefined) return;
  change("origin", { browser: { http_credentials: withOrigin(current, textOrNull(text)) } });
}

const policies = computed(() => [
  { id: "off", label: t("properties.testcase.policy_off") },
  { id: "on_failure", label: t("properties.testcase.policy_on_failure") },
  { id: "always", label: t("properties.testcase.policy_always") },
]);
const engines = computed(() => [
  { id: "chromium", label: t("properties.testcase.engine_chromium") },
  { id: "firefox", label: t("properties.testcase.engine_firefox") },
  { id: "webkit", label: t("properties.testcase.engine_webkit") },
]);
const sides = computed(
  () =>
    [
      { id: "width", label: t("properties.testcase.width") },
      { id: "height", label: t("properties.testcase.height") },
    ] as const,
);
const screenshots = computed(
  () =>
    [
      { id: "on_success", label: t("properties.testcase.on_success") },
      { id: "on_failure", label: t("properties.testcase.on_failure") },
    ] as const,
);
const recordings = computed(
  () =>
    [
      {
        id: "video",
        label: t("properties.testcase.video"),
        help: t("properties.testcase.video_help"),
      },
      {
        id: "network_log",
        label: t("properties.testcase.network_log"),
        help: t("properties.testcase.network_log_help"),
      },
      {
        id: "diagnostic_trace",
        label: t("properties.testcase.diagnostic_trace"),
        help: t("properties.testcase.diagnostic_trace_help"),
      },
    ] as const,
);
const detailLevels = computed(() => [
  { id: "none", label: t("properties.measure.detail_none") },
  { id: "basic", label: t("properties.measure.detail_basic") },
  { id: "web_vitals", label: t("properties.measure.detail_web_vitals") },
  { id: "network", label: t("properties.measure.detail_network") },
  { id: "full", label: t("properties.measure.detail_full") },
]);
const limits = computed(
  () =>
    [
      { id: "warning_ms", label: t("properties.testcase.warning_ms") },
      { id: "critical_ms", label: t("properties.testcase.critical_ms") },
    ] as const,
);
type Browser = Testcase["settings"]["browser"];
type Measures = Testcase["settings"]["measures"];
type Policy = Testcase["settings"]["artifacts"]["video"];
</script>

<template>
  <section class="properties__section" data-test="testcase-settings">
    <h3 class="properties__heading">{{ t("properties.testcase.title") }}</h3>
    <p class="properties__note">{{ t("properties.none_selected") }}</p>
    <cv-accordion class="testcase-settings">
      <cv-accordion-item open data-test="testcase-browser">
        <template #title>{{ t("properties.testcase.browser") }}</template>
        <template #content>
          <div class="properties__section">
            <cv-select
              data-test="testcase-engine"
              :label="t('properties.testcase.engine')"
              :model-value="browser.engine"
              @change="(engine: Browser['engine']) => change('engine', { browser: { engine } })"
            >
              <cv-select-option v-for="engine in engines" :key="engine.id" :value="engine.id">
                {{ engine.label }}
              </cv-select-option>
            </cv-select>
            <ValueEditor
              v-for="side in sides"
              :key="side.id"
              kind="integer"
              :data-test="`testcase-${side.id}`"
              :label="side.label"
              :minimum="1"
              :value="browser.viewport[side.id]"
              :error="errors[side.id]"
              @commit="(value: unknown) => setViewport(side.id, value)"
            />
            <ValueEditor
              kind="float"
              data-test="testcase-scale"
              :label="t('properties.testcase.scale')"
              :helper="t('properties.testcase.scale_help')"
              :value="browser.device_scale_factor"
              :error="errors['scale']"
              @commit="setScale"
            />
            <p class="bx--form__helper-text">{{ t("properties.testcase.size_help") }}</p>
            <ValueEditor
              kind="text"
              data-test="testcase-locale"
              :label="t('properties.testcase.locale')"
              :helper="t('properties.testcase.locale_help')"
              :value="browser.locale"
              :error="errors['locale']"
              @commit="setLocale"
            />
            <ValueEditor
              kind="text"
              data-test="testcase-timezone"
              :label="t('properties.testcase.timezone')"
              :helper="t('properties.testcase.timezone_help')"
              :value="browser.timezone ?? ''"
              :error="errors['timezone']"
              @commit="
                (value: unknown) => change('timezone', { browser: { timezone: textOrNull(value) } })
              "
            />
            <cv-select
              data-test="testcase-color-scheme"
              :label="t('properties.testcase.color_scheme')"
              :model-value="browser.color_scheme ?? 'default'"
              @change="
                (choice: string) =>
                  change('color_scheme', {
                    browser: {
                      color_scheme: choice === 'light' || choice === 'dark' ? choice : null,
                    },
                  })
              "
            >
              <cv-select-option value="default">
                {{ t("properties.testcase.color_scheme_default") }}
              </cv-select-option>
              <cv-select-option value="light">
                {{ t("properties.testcase.color_scheme_light") }}
              </cv-select-option>
              <cv-select-option value="dark">
                {{ t("properties.testcase.color_scheme_dark") }}
              </cv-select-option>
            </cv-select>
            <ValueEditor
              kind="text"
              data-test="testcase-user-agent"
              :label="t('properties.testcase.user_agent')"
              :helper="t('properties.testcase.user_agent_help')"
              :value="browser.user_agent ?? ''"
              :error="errors['user_agent']"
              @commit="
                (value: unknown) =>
                  change('user_agent', { browser: { user_agent: textOrNull(value) } })
              "
            />
            <SwitchToggle
              small
              data-test="testcase-certificates"
              :label="t('properties.testcase.certificates')"
              :model-value="browser.ignore_certificate_errors === true"
              @update:model-value="
                (on: boolean) =>
                  change('certificates', { browser: { ignore_certificate_errors: on || null } })
              "
            />
            <p class="bx--form__helper-text">{{ t("properties.testcase.certificates_help") }}</p>
            <SwitchToggle
              small
              data-test="testcase-page-messages"
              :label="t('properties.testcase.page_messages')"
              :model-value="browser.log_page_messages === true"
              @update:model-value="
                (on: boolean) =>
                  change('page_messages', { browser: { log_page_messages: on || null } })
              "
            />
            <p class="bx--form__helper-text">{{ t("properties.testcase.page_messages_help") }}</p>
            <ValueEditor
              kind="text"
              data-test="testcase-username"
              :label="t('properties.testcase.username')"
              :helper="t('properties.testcase.username_help')"
              :value="browser.http_credentials?.username ?? ''"
              :error="errors['username']"
              @commit="setUsername"
            />
            <template v-if="browser.http_credentials !== undefined">
              <cv-select
                data-test="testcase-password"
                :label="t('properties.testcase.password')"
                :helper-text="t('properties.testcase.password_help')"
                :model-value="browser.http_credentials.password_parameter"
                @change="setPassword"
              >
                <cv-select-option v-for="name in secrets" :key="name" :value="name">
                  {{ name }}
                </cv-select-option>
                <template v-if="errors['password'] !== undefined" #invalid-message>
                  <span role="alert">{{ errors["password"] }}</span>
                </template>
              </cv-select>
              <ValueEditor
                kind="text"
                data-test="testcase-origin"
                :label="t('properties.testcase.origin')"
                :helper="t('properties.testcase.origin_help')"
                :value="browser.http_credentials.origin ?? ''"
                :error="errors['origin']"
                @commit="setOrigin"
              />
            </template>
          </div>
        </template>
      </cv-accordion-item>

      <cv-accordion-item data-test="testcase-screenshots">
        <template #title>{{ t("properties.testcase.screenshots") }}</template>
        <template #content>
          <div class="properties__section">
            <SwitchToggle
              v-for="field in screenshots"
              :key="field.id"
              small
              :data-test="`testcase-screenshots-${field.id}`"
              :label="field.label"
              :model-value="settings.screenshots[field.id]"
              @update:model-value="
                (on: boolean) => change(field.id, { screenshots: { [field.id]: on } })
              "
            />
            <p class="bx--form__helper-text">{{ t("properties.testcase.screenshots_help") }}</p>
          </div>
        </template>
      </cv-accordion-item>

      <cv-accordion-item data-test="testcase-recordings">
        <template #title>{{ t("properties.testcase.recordings") }}</template>
        <template #content>
          <div class="properties__section">
            <cv-select
              v-for="kind in recordings"
              :key="kind.id"
              :data-test="`testcase-${kind.id}`"
              :label="kind.label"
              :helper-text="kind.help"
              :model-value="settings.artifacts[kind.id]"
              @change="(policy: Policy) => change(kind.id, { artifacts: { [kind.id]: policy } })"
            >
              <cv-select-option v-for="policy in policies" :key="policy.id" :value="policy.id">
                {{ policy.label }}
              </cv-select-option>
            </cv-select>
          </div>
        </template>
      </cv-accordion-item>

      <cv-accordion-item data-test="testcase-measures">
        <template #title>{{ t("properties.testcase.measures") }}</template>
        <template #content>
          <div class="properties__section">
            <cv-select
              data-test="testcase-detail"
              :label="t('properties.testcase.detail')"
              :helper-text="t('properties.testcase.detail_help')"
              :model-value="settings.measures.default_detail"
              @change="
                (default_detail: Measures['default_detail']) =>
                  change('detail', { measures: { default_detail } })
              "
            >
              <cv-select-option v-for="level in detailLevels" :key="level.id" :value="level.id">
                {{ level.label }}
              </cv-select-option>
            </cv-select>
            <cv-select
              data-test="testcase-timing"
              :label="t('properties.testcase.timing')"
              :helper-text="t('properties.testcase.timing_help')"
              :model-value="settings.measures.timing_source"
              @change="
                (timing_source: Measures['timing_source']) =>
                  change('timing', { measures: { timing_source } })
              "
            >
              <cv-select-option value="browser">
                {{ t("properties.testcase.timing_browser") }}
              </cv-select-option>
              <cv-select-option value="wall">
                {{ t("properties.testcase.timing_wall") }}
              </cv-select-option>
            </cv-select>
            <SwitchToggle
              small
              data-test="testcase-declared"
              :label="t('properties.testcase.declared')"
              :model-value="settings.measures.declared_from_code"
              @update:model-value="
                (declared_from_code: boolean) =>
                  change('declared', { measures: { declared_from_code } })
              "
            />
            <p class="bx--form__helper-text">{{ t("properties.testcase.declared_help") }}</p>
            <ValueEditor
              v-for="limit in limits"
              :key="limit.id"
              kind="float"
              :data-test="`testcase-${limit.id}`"
              :label="limit.label"
              :helper="t('properties.testcase.limits_help')"
              :minimum="0"
              :value="settings.measures[limit.id]"
              :error="errors[limit.id]"
              @commit="
                (value: unknown) =>
                  change(limit.id, {
                    measures: { [limit.id]: typeof value === 'number' ? value : null },
                  })
              "
            />
          </div>
        </template>
      </cv-accordion-item>
    </cv-accordion>
  </section>
</template>

<style scoped>
/* The panel is narrow: the content of a section uses its whole width. */
.testcase-settings :deep(.bx--accordion__content) {
  padding-right: var(--cds-spacing-05);
}
</style>
