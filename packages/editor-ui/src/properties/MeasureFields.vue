<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { MeasureSettings } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, ref, watch } from "vue";
import { MAX_NAME_LENGTH } from "./fields.js";
import ValueEditor from "./ValueEditor.vue";
import SwitchToggle from "../app/SwitchToggle.vue";

// The measure of a node, or of a scope with children (a group or a function). A node has a
// detail level; a scope says how its duration is worked out and whether its nodes are measured
// too. The fields only say what the user chose: the caller writes it with a command.

const props = defineProps<{
  measure: MeasureSettings | undefined;
  /** A group or a function. */
  scope?: boolean;
  /** The detail level of the settings of the test case, which a node without its own takes. */
  testcaseDetail?: NonNullable<MeasureSettings["detail"]>;
  /** Why the last change of a setting was not written, by `measure.<setting>`. */
  errors: Partial<Record<string, string>>;
}>();

const emit = defineEmits<{
  /** `undefined` takes an optional setting away. */
  change: [field: keyof MeasureSettings, value: unknown];
}>();

const { t } = useTranslation();

const nameTooLong = ref(false);
watch(
  () => props.measure?.name,
  () => (nameTooLong.value = false),
);

function setName(text: unknown): void {
  const name = typeof text === "string" ? text : "";
  nameTooLong.value = name.length > MAX_NAME_LENGTH;
  if (!nameTooLong.value) emit("change", "name", name === "" ? undefined : name);
}

const detailLevels = computed(() => {
  const levels = [
    { id: "none", label: t("properties.measure.detail_none") },
    { id: "basic", label: t("properties.measure.detail_basic") },
    { id: "web_vitals", label: t("properties.measure.detail_web_vitals") },
    { id: "network", label: t("properties.measure.detail_network") },
    { id: "full", label: t("properties.measure.detail_full") },
  ];
  const inherited = levels.find(({ id }) => id === props.testcaseDetail)?.label;
  const label =
    inherited === undefined
      ? t("properties.measure.detail_default")
      : t("properties.measure.detail_default_is", { level: inherited });
  return [{ id: "default", label }, ...levels];
});
</script>

<template>
  <section class="properties__section">
    <h3 class="properties__heading">{{ t("properties.measure.title") }}</h3>
    <SwitchToggle
      small
      data-test="measure-enabled"
      :label="scope ? t('properties.measure.enabled_scope') : t('properties.measure.enabled')"
      :model-value="measure?.enabled === true"
      @update:model-value="(on: boolean) => emit('change', 'enabled', on)"
    />
    <template v-if="measure?.enabled === true">
      <ValueEditor
        kind="text"
        data-test="measure-name"
        :label="t('properties.measure.name')"
        :helper="scope ? undefined : t('properties.measure.name_help')"
        :value="measure.name ?? ''"
        :error="
          nameTooLong
            ? t('properties.invalid.too_long', { maximum: MAX_NAME_LENGTH })
            : errors['measure.name']
        "
        @commit="setName"
      />
      <ValueEditor
        kind="duration"
        data-test="measure-warning"
        :label="t('properties.measure.warning')"
        :minimum="0"
        :value="measure.warning_ms"
        :error="errors['measure.warning_ms']"
        @commit="(value: unknown) => emit('change', 'warning_ms', value)"
      />
      <ValueEditor
        kind="duration"
        data-test="measure-critical"
        :label="t('properties.measure.critical')"
        :minimum="0"
        :value="measure.critical_ms"
        :error="errors['measure.critical_ms']"
        @commit="(value: unknown) => emit('change', 'critical_ms', value)"
      />
      <template v-if="scope">
        <cv-select
          data-test="measure-rollup"
          :label="t('properties.measure.rollup')"
          :model-value="measure.rollup ?? 'wall_clock'"
          @change="(choice: string) => emit('change', 'rollup', choice)"
        >
          <cv-select-option value="wall_clock">
            {{ t("properties.measure.rollup_wall_clock") }}
          </cv-select-option>
          <cv-select-option value="sum_of_children">
            {{ t("properties.measure.rollup_sum") }}
          </cv-select-option>
        </cv-select>
        <SwitchToggle
          small
          data-test="measure-children"
          :label="t('properties.measure.children')"
          :model-value="measure.children !== false"
          @update:model-value="(on: boolean) => emit('change', 'children', on ? undefined : false)"
        />
      </template>
      <cv-select
        v-else
        data-test="measure-detail"
        :label="t('properties.measure.detail')"
        :model-value="measure.detail ?? 'default'"
        @change="
          (choice: string) => emit('change', 'detail', choice === 'default' ? undefined : choice)
        "
      >
        <cv-select-option v-for="level in detailLevels" :key="level.id" :value="level.id">
          {{ level.label }}
        </cv-select-option>
      </cv-select>
      <SwitchToggle
        small
        data-test="measure-always-reported"
        :label="t('properties.measure.always_reported')"
        :model-value="measure.always_reported === true"
        @update:model-value="
          (on: boolean) => emit('change', 'always_reported', on ? true : undefined)
        "
      />
      <p class="bx--form__helper-text">{{ t("properties.measure.always_reported_help") }}</p>
    </template>
    <p v-if="errors['measure.enabled'] !== undefined" role="alert" class="properties__error">
      {{ errors["measure.enabled"] }}
    </p>
  </section>
</template>
