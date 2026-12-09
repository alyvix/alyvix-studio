<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, ref } from "vue";
import ValueEditor from "../properties/ValueEditor.vue";
import { withPins, withPreset } from "./component-list.js";
import {
  TEXT_EXTRACTS,
  TEXT_LANGUAGES,
  TEXT_MODES,
  type RectanglePreset,
  type VisionComponent,
} from "./components.js";
import { SIDES, withUnlimited, type Side, type Size } from "./surface.js";

// The settings of the selected component of a vision node: its name, the settings of its type,
// and for a sub its region and its pins. Each change is one change of the components, which the
// node editor writes as one step; a value that the node refuses stays at its field with a
// sentence and is not written.

const props = defineProps<{
  components: readonly VisionComponent[];
  /** The place of the component in the list: 0 is the main. */
  index: number;
  /** The size of the picture: the largest sizes of a preset reach its edge. */
  picture: Size;
  /** Writes the components; false when the node refused them. */
  write: (components: readonly VisionComponent[]) => boolean;
}>();

const { t } = useTranslation();

type Bound = "min" | "max";
type Axis = "width" | "height";

const PRESETS: readonly RectanglePreset[] = ["button", "box", "window"];
const SIZES: readonly { axis: Axis; bound: Bound }[] = [
  { axis: "width", bound: "min" },
  { axis: "width", bound: "max" },
  { axis: "height", bound: "min" },
  { axis: "height", bound: "max" },
];

/** Why the last change of a field was not written, by field. */
const errors = ref<Partial<Record<string, string>>>({});
const component = computed(() => props.components[props.index]);
const isMain = computed(() => props.index === 0);

const presetLabels = computed((): Readonly<Record<RectanglePreset, string>> => ({
  button: t("vision.settings.button"),
  box: t("vision.settings.box"),
  window: t("vision.settings.window"),
}));
const sizeLabels = computed((): Readonly<Record<`${Axis}_${Bound}`, string>> => ({
  width_min: t("vision.settings.width_min"),
  width_max: t("vision.settings.width_max"),
  height_min: t("vision.settings.height_min"),
  height_max: t("vision.settings.height_max"),
}));
const modeLabels = computed((): Readonly<Record<(typeof TEXT_MODES)[number], string>> => ({
  read: t("vision.settings.read"),
  check: t("vision.settings.check"),
  extract: t("vision.settings.extract"),
}));
const languageLabels = computed((): Readonly<Record<(typeof TEXT_LANGUAGES)[number], string>> => ({
  eng: t("vision.settings.eng"),
  deu: t("vision.settings.deu"),
  fra: t("vision.settings.fra"),
  ita: t("vision.settings.ita"),
}));
const extractLabels = computed((): Readonly<Record<(typeof TEXT_EXTRACTS)[number], string>> => ({
  number: t("vision.settings.number"),
  date: t("vision.settings.date"),
  time: t("vision.settings.time"),
  pattern_group: t("vision.settings.pattern_group"),
}));
const sideLabels = computed((): Readonly<Record<Side, string>> => ({
  left: t("vision.settings.left"),
  up: t("vision.settings.up"),
  right: t("vision.settings.right"),
  down: t("vision.settings.down"),
}));

function commit(field: string, components: readonly VisionComponent[]): void {
  const written = components === props.components || props.write(components);
  errors.value = { ...errors.value, [field]: written ? undefined : t("vision.settings.refused") };
}

/** The components with the selected one changed; `undefined` takes a setting away. */
function changed(field: string, changes: Partial<Record<keyof VisionComponent, unknown>>): void {
  const old = component.value;
  if (old === undefined) return;
  const next = Object.fromEntries(
    Object.entries({ ...old, ...changes }).filter(([, value]) => value !== undefined),
  ) as unknown as VisionComponent;
  commit(
    field,
    props.components.map((each, at) => (at === props.index ? next : each)),
  );
}

function setName(text: unknown): void {
  changed("name", { name: typeof text === "string" && text !== "" ? text : undefined });
}

function setImage(field: "threshold" | "colors", value: unknown): void {
  const image = component.value?.image;
  if (image !== undefined && value !== undefined)
    changed(field, { image: { ...image, [field]: value } });
}

/** A size typed by hand: the sizes are the user's now, and no preset changes them again. */
function setSize(axis: Axis, bound: Bound, value: unknown): void {
  const rectangle = component.value?.rectangle;
  if (rectangle === undefined || value === undefined) return;
  changed(`${axis}_${bound}`, {
    rectangle: {
      width: rectangle.width,
      height: rectangle.height,
      [axis]: { ...rectangle[axis], [bound]: value },
    },
  });
}

function setText(field: "mode" | "language" | "pattern" | "extract", value: unknown): void {
  const text = component.value?.text;
  if (text === undefined) return;
  const kept = Object.fromEntries(Object.entries(text).filter(([name]) => name !== field));
  const given = value === undefined || value === "" ? {} : { [field]: value };
  changed(field, { text: { ...kept, ...given } });
}
</script>

<template>
  <section
    v-if="component !== undefined"
    class="component-settings"
    data-test="component-settings"
    :aria-label="t('vision.settings.title', { name: component.name ?? component.id })"
  >
    <h3 class="component-settings__title">
      {{ t("vision.settings.title", { name: component.name ?? component.id }) }}
    </h3>
    <ValueEditor
      kind="text"
      data-test="setting-name"
      :label="t('vision.settings.name')"
      :helper="t('vision.settings.name_help')"
      :value="component.name ?? ''"
      :error="errors['name']"
      @commit="setName"
    />

    <template v-if="component.type === 'image' && component.image !== undefined">
      <ValueEditor
        kind="float"
        data-test="setting-threshold"
        :label="t('vision.settings.threshold')"
        :helper="t('vision.settings.threshold_help')"
        :value="component.image.threshold"
        :error="errors['threshold']"
        @commit="(value: unknown) => setImage('threshold', value)"
      />
      <ValueEditor
        kind="boolean"
        data-test="setting-colors"
        :label="t('vision.settings.colors')"
        :value="component.image.colors"
        :error="errors['colors']"
        @commit="(value: unknown) => setImage('colors', value)"
      />
    </template>

    <template v-if="component.type === 'rectangle' && component.rectangle !== undefined">
      <div
        class="component-settings__presets"
        role="group"
        :aria-label="t('vision.settings.presets')"
      >
        <cv-button
          v-for="preset in PRESETS"
          :key="preset"
          kind="secondary"
          size="sm"
          :data-test="`preset-${preset}`"
          :aria-pressed="component.rectangle.preset === preset"
          @click="commit('preset', withPreset(components, index, preset, picture))"
        >
          {{ presetLabels[preset] }}
        </cv-button>
      </div>
      <p class="component-settings__help">{{ t("vision.settings.presets_help") }}</p>
      <p v-if="errors['preset'] !== undefined" role="alert" class="component-settings__error">
        {{ errors["preset"] }}
      </p>
      <ValueEditor
        v-for="{ axis, bound } in SIZES"
        :key="`${axis}_${bound}`"
        kind="integer"
        :data-test="`setting-${axis}-${bound}`"
        :label="sizeLabels[`${axis}_${bound}`]"
        :minimum="0"
        :value="component.rectangle[axis][bound]"
        :error="errors[`${axis}_${bound}`]"
        @commit="(value: unknown) => setSize(axis, bound, value)"
      />
    </template>

    <template v-if="component.type === 'text' && component.text !== undefined">
      <cv-select
        data-test="setting-mode"
        :label="t('vision.settings.mode')"
        :model-value="component.text.mode"
        @change="(chosen: string) => setText('mode', chosen)"
      >
        <cv-select-option v-for="mode in TEXT_MODES" :key="mode" :value="mode">
          {{ modeLabels[mode] }}
        </cv-select-option>
        <template v-if="errors['mode'] !== undefined" #invalid-message>
          <span role="alert">{{ errors["mode"] }}</span>
        </template>
      </cv-select>
      <cv-select
        data-test="setting-language"
        :label="t('vision.settings.language')"
        :model-value="component.text.language"
        @change="(chosen: string) => setText('language', chosen)"
      >
        <cv-select-option v-for="language in TEXT_LANGUAGES" :key="language" :value="language">
          {{ languageLabels[language] }}
        </cv-select-option>
        <template v-if="errors['language'] !== undefined" #invalid-message>
          <span role="alert">{{ errors["language"] }}</span>
        </template>
      </cv-select>
      <ValueEditor
        kind="text"
        data-test="setting-pattern"
        :label="t('vision.settings.pattern')"
        :helper="t('vision.settings.pattern_help')"
        :value="component.text.pattern ?? ''"
        :error="errors['pattern']"
        @commit="(value: unknown) => setText('pattern', value)"
      />
      <cv-select
        data-test="setting-extract"
        :label="t('vision.settings.extract_as')"
        :model-value="component.text.extract ?? ''"
        @change="(chosen: string) => setText('extract', chosen)"
      >
        <cv-select-option value="">{{ t("vision.settings.no_extract") }}</cv-select-option>
        <cv-select-option v-for="extract in TEXT_EXTRACTS" :key="extract" :value="extract">
          {{ extractLabels[extract] }}
        </cv-select-option>
        <template v-if="errors['extract'] !== undefined" #invalid-message>
          <span role="alert">{{ errors["extract"] }}</span>
        </template>
      </cv-select>
    </template>

    <template v-if="!isMain && component.region !== undefined">
      <fieldset class="component-settings__group" data-test="setting-region">
        <legend class="component-settings__legend">{{ t("vision.settings.region") }}</legend>
        <ValueEditor
          v-for="side in SIDES"
          :key="side"
          kind="boolean"
          :data-test="`setting-unlimited-${side}`"
          :label="sideLabels[side]"
          :value="component.region.unlimited[side]"
          :error="errors[`unlimited_${side}`]"
          @commit="
            (value: unknown) =>
              commit(`unlimited_${side}`, withUnlimited(components, index, side, value === true))
          "
        />
      </fieldset>
      <ValueEditor
        kind="boolean"
        data-test="setting-pins"
        :label="t('vision.settings.pins')"
        :value="component.expose_pins === true"
        :error="errors['pins']"
        @commit="(value: unknown) => commit('pins', withPins(components, index, value === true))"
      />
    </template>
  </section>
</template>

<style scoped>
.component-settings {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
  padding: var(--cds-spacing-05);
  overflow-y: auto;
  border-top: 1px solid var(--cds-ui-03);
}

.component-settings__title {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
}

.component-settings__presets {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cds-spacing-03);
}

.component-settings__help {
  margin: 0;
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.component-settings__error {
  margin: 0;
  color: var(--cds-text-error);
  font-size: 0.75rem;
}

.component-settings__group {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-03);
}

.component-settings__legend {
  margin-bottom: var(--cds-spacing-03);
  font-size: 0.75rem;
}
</style>
