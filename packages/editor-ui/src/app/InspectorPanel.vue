<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import type { ClipboardAccess, JsonObject } from "../host/index.js";
import {
  isLocator,
  LOCATOR_DRAG_TYPE,
  locatorCode,
  locatorText,
  outlineSearch,
  parsedLocator,
  parsedNth,
  refined,
  type InspectorAvailability,
  type OutlineRow,
} from "./inspector.js";
import type { TestcaseInspector } from "./testcase-inspector.js";

// The inspector: the element picked in the page, the locators that find it, a locator tried,
// refined and used on a node, and the outline of the page. It works while a browser is open in
// the session; otherwise it says why it cannot.

const props = defineProps<{
  inspector: TestcaseInspector;
  availability: InspectorAvailability;
  /** The address "Inspect at URL" offers first. */
  url: string;
  clipboard: ClipboardAccess;
}>();
const emit = defineEmits<{
  /** The user wants this locator as the locator of the selected node. */
  use: [locator: JsonObject];
}>();
const { t } = useTranslation();

/** A locator that changes is tried after this pause, so typing does not send every key. */
const TRY_DELAY_MS = 300;

const { browser, picking, inspected, outline, message } = props.inspector;
const ready = computed(() => props.availability === "ready");
const unavailable = computed(() => {
  switch (props.availability) {
    case "no_runtime":
      return t("inspector.unavailable_runtime");
    case "busy":
      return t("inspector.unavailable_busy");
    case "idle":
      return t("inspector.unavailable_idle");
    default:
      return "";
  }
});

// "Inspect at URL" asks for the address first.
const asking = ref(false);
const address = ref("");
function ask(): void {
  address.value = props.url;
  asking.value = true;
}
function openAt(): void {
  asking.value = false;
  void props.inspector.open(address.value.trim());
}

// The chosen locator: a candidate or a typed one, with the filters of "Refine".
const base = shallowRef<JsonObject>();
const hasText = ref("");
const inside = ref("");
const nth = ref("");
function choose(locator: JsonObject | undefined): void {
  base.value = locator;
  hasText.value = inside.value = nth.value = "";
}
// Another element: nothing of the one before is chosen. Synchronous, so that a row of the
// outline can choose its best candidate right after.
watch(inspected, () => choose(undefined), { flush: "sync" });

const insideLocator = computed(() =>
  inside.value.trim() === "" ? undefined : parsedLocator(inside.value),
);
const nthValue = computed(() => parsedNth(nth.value));
const current = computed((): JsonObject | undefined => {
  if (base.value === undefined || nthValue.value === null) return undefined;
  if (inside.value.trim() !== "" && insideLocator.value === undefined) return undefined;
  const locator = refined(base.value, {
    hasText: hasText.value,
    inside: insideLocator.value,
    nth: nthValue.value,
  });
  return isLocator(locator) ? locator : undefined;
});
const currentKey = computed(() =>
  current.value === undefined ? "" : JSON.stringify(current.value),
);

// The count of the chosen locator, tried live in the page.
const tried = shallowRef<{ key: string; count: number }>();
let timer: ReturnType<typeof setTimeout> | undefined;
watch(currentKey, (key) => {
  clearTimeout(timer);
  const locator = current.value;
  if (locator === undefined || !ready.value) return;
  timer = setTimeout(() => {
    void props.inspector.test(locator).then((count) => {
      if (count !== undefined) tried.value = { key, count };
    });
  }, TRY_DELAY_MS);
});
onBeforeUnmount(() => clearTimeout(timer));
const count = computed(() =>
  tried.value !== undefined && tried.value.key === currentKey.value ? tried.value.count : undefined,
);

// A locator typed by hand, as JSON.
const typed = ref("");
const typedInvalid = ref(false);
function tryTyped(): void {
  const locator = parsedLocator(typed.value);
  typedInvalid.value = locator === undefined;
  if (locator !== undefined) choose(locator);
}

const copied = ref("");
async function copyCode(locator: JsonObject): Promise<void> {
  try {
    await props.clipboard.writeText(locatorCode(locator));
    copied.value = t("inspector.copied");
  } catch {
    copied.value = t("inspector.copy_failed");
  }
}

function drag(event: DragEvent, locator: JsonObject): void {
  if (event.dataTransfer === null) return;
  event.dataTransfer.setData(LOCATOR_DRAG_TYPE, JSON.stringify(locator));
  event.dataTransfer.effectAllowed = "copy";
}

// The outline: a tree of rows by their depth, with a search.
const search = ref("");
const shownRows = computed(() => {
  const rows = outline.value?.rows ?? [];
  return outlineSearch(rows, search.value).flatMap((index) => {
    const row = rows[index];
    return row === undefined ? [] : [{ index, row }];
  });
});
async function chooseRow(row: OutlineRow): Promise<void> {
  if (row.ref === undefined) return;
  const found = await props.inspector.pickRow(row.ref);
  // The best candidate is tried, which highlights the element in the page.
  choose(found?.candidates[0]?.locator);
}

/** The properties of the element, in the order the panel shows them. */
const properties = computed((): { label: string; value: string }[] => {
  const found = inspected.value?.properties;
  if (found === undefined) return [];
  const rows: [string, string | undefined][] = [
    [t("inspector.property.role"), found.role],
    [t("inspector.property.name"), found.name],
    [t("inspector.property.label"), found.label],
    [t("inspector.property.placeholder"), found.placeholder],
    [t("inspector.property.text"), found.text],
    [t("inspector.property.test_id"), found.test_id],
    [t("inspector.property.title"), found.title],
    [t("inspector.property.alt"), found.alt],
    [t("inspector.property.tag"), found.tag],
    [t("inspector.property.id"), found.id],
    [t("inspector.property.classes"), found.classes.join(" ")],
    ...Object.entries(found.attributes).map(([name, value]): [string, string] => [name, value]),
    [t("inspector.property.frames"), found.frames.join(" › ")],
  ];
  return rows.flatMap(([label, value]) =>
    value === undefined || value === "" ? [] : [{ label, value }],
  );
});
</script>

<template>
  <section class="inspector" data-test="inspector" :aria-label="t('inspector.title')">
    <div class="inspector__bar">
      <cv-button
        v-if="!browser"
        kind="ghost"
        size="sm"
        data-test="inspect-at-url"
        :disabled="availability !== 'idle' || asking"
        @click="ask"
      >
        {{ t("inspector.at_url") }}
      </cv-button>
      <cv-button v-else kind="ghost" size="sm" data-test="inspect-close" @click="inspector.close()">
        {{ t("inspector.close") }}
      </cv-button>
      <cv-button
        kind="ghost"
        size="sm"
        data-test="inspect-pick"
        :aria-pressed="picking"
        :disabled="!ready"
        @click="inspector.setPicking(!picking)"
      >
        {{ picking ? t("inspector.pick_stop") : t("inspector.pick") }}
      </cv-button>
      <cv-button
        kind="ghost"
        size="sm"
        data-test="inspect-outline"
        :disabled="!ready"
        @click="inspector.readOutline()"
      >
        {{ t("inspector.outline") }}
      </cv-button>
      <span v-if="unavailable !== ''" class="inspector__note" data-test="inspector-unavailable">
        {{ unavailable }}
      </span>
      <span v-if="message !== ''" role="alert" data-test="inspector-message">{{ message }}</span>
    </div>

    <div v-if="asking" class="inspector__ask" @keydown.esc="asking = false">
      <cv-text-input
        v-model="address"
        data-test="inspect-url"
        :label="t('inspector.url')"
        :helper-text="t('inspector.url_help')"
        @keydown.enter="openAt"
      />
      <cv-button kind="primary" size="sm" data-test="inspect-open" @click="openAt">
        {{ t("inspector.open") }}
      </cv-button>
      <cv-button kind="secondary" size="sm" @click="asking = false">
        {{ t("inspector.cancel") }}
      </cv-button>
    </div>

    <div class="inspector__parts">
      <section class="inspector__part" :aria-label="t('inspector.properties')">
        <h3 class="inspector__title">{{ t("inspector.properties") }}</h3>
        <p v-if="inspected === undefined" class="inspector__note">{{ t("inspector.none") }}</p>
        <dl v-else class="inspector__properties" data-test="inspector-properties">
          <template v-for="row in properties" :key="row.label">
            <dt>{{ row.label }}</dt>
            <dd>{{ row.value }}</dd>
          </template>
        </dl>
      </section>

      <section class="inspector__part" :aria-label="t('inspector.candidates')">
        <h3 class="inspector__title">{{ t("inspector.candidates") }}</h3>
        <p v-if="inspected?.candidates.length === 0" class="inspector__note">
          {{ t("inspector.no_candidates") }}
        </p>
        <ul v-else-if="inspected !== undefined" class="inspector__list">
          <li
            v-for="(candidate, index) in inspected.candidates"
            :key="index"
            draggable="true"
            data-test="candidate"
            @dragstart="drag($event, candidate.locator)"
          >
            <button
              type="button"
              class="inspector__row"
              :aria-pressed="base === candidate.locator"
              :title="t('inspector.candidate_help')"
              @click="choose(candidate.locator)"
            >
              <code>{{ locatorText(candidate.locator) }}</code>
              <span class="inspector__detail">
                {{ t("inspector.matches", { count: candidate.count }) }}
                <strong v-if="candidate.unique">{{ t("inspector.unique") }}</strong>
                {{ t("inspector.score", { score: candidate.score.toFixed(2) }) }}
                {{ candidate.reason }}
              </span>
            </button>
          </li>
        </ul>

        <div
          v-if="base !== undefined"
          class="inspector__chosen"
          data-test="inspector-chosen"
          :draggable="current !== undefined"
          @dragstart="current !== undefined && drag($event, current)"
        >
          <h4 class="inspector__title">{{ t("inspector.chosen") }}</h4>
          <code data-test="inspector-locator">{{
            current === undefined ? t("inspector.refine_invalid") : locatorText(current)
          }}</code>
          <p v-if="count !== undefined" role="status" data-test="inspector-count">
            {{ t("inspector.matches_now", { count }) }}
          </p>
          <cv-text-input
            v-model="hasText"
            data-test="refine-has-text"
            :label="t('inspector.refine_has_text')"
          />
          <cv-text-input
            v-model="inside"
            data-test="refine-inside"
            :label="t('inspector.refine_inside')"
            :helper-text="t('inspector.locator_json_help')"
          />
          <cv-text-input
            v-model="nth"
            data-test="refine-nth"
            inputmode="numeric"
            :label="t('inspector.refine_nth')"
            :helper-text="t('inspector.refine_nth_help')"
          />
          <div class="inspector__actions">
            <cv-button
              kind="secondary"
              size="sm"
              data-test="inspector-use"
              :disabled="current === undefined"
              @click="current !== undefined && emit('use', current)"
            >
              {{ t("inspector.use") }}
            </cv-button>
            <cv-button
              kind="ghost"
              size="sm"
              data-test="inspector-copy"
              :disabled="current === undefined"
              @click="current !== undefined && copyCode(current)"
            >
              {{ t("inspector.copy_code") }}
            </cv-button>
            <span v-if="copied !== ''" role="status">{{ copied }}</span>
          </div>
          <p class="bx--form__helper-text">{{ t("inspector.drag_help") }}</p>
        </div>

        <cv-text-area
          v-model="typed"
          data-test="inspector-typed"
          :label="t('inspector.typed')"
          :helper-text="t('inspector.locator_json_help')"
        >
          <template v-if="typedInvalid" #invalid-message>
            <span role="alert">{{ t("inspector.typed_invalid") }}</span>
          </template>
        </cv-text-area>
        <cv-button
          kind="ghost"
          size="sm"
          data-test="inspector-try"
          :disabled="!ready"
          @click="tryTyped"
        >
          {{ t("inspector.try") }}
        </cv-button>
      </section>

      <section class="inspector__part" :aria-label="t('inspector.outline_title')">
        <h3 class="inspector__title">{{ t("inspector.outline_title") }}</h3>
        <template v-if="outline !== undefined">
          <cv-search
            v-model="search"
            size="sm"
            data-test="outline-search"
            :label="t('inspector.outline_search')"
            :placeholder="t('inspector.outline_search')"
            :clear-aria-label="t('inspector.outline_clear')"
          />
          <p v-if="outline.truncated" class="inspector__note" data-test="outline-truncated">
            {{ t("inspector.outline_truncated") }}
          </p>
          <ul class="inspector__list" data-test="page-outline">
            <li v-for="{ index, row } in shownRows" :key="index">
              <button
                type="button"
                class="inspector__row inspector__outline-row"
                data-test="outline-row"
                :style="{ paddingLeft: `${row.depth + 1}rem` }"
                :disabled="row.ref === undefined || !ready"
                @click="chooseRow(row)"
              >
                <span class="inspector__role">{{ row.role }}</span>
                <span>{{ row.name ?? row.text ?? "" }}</span>
              </button>
            </li>
          </ul>
        </template>
        <p v-else class="inspector__note">{{ t("inspector.outline_none") }}</p>
      </section>
    </div>
  </section>
</template>

<style scoped>
.inspector {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  height: 100%;
  border-top: 1px solid var(--cds-ui-03);
  font-size: 0.875rem;
}

.inspector__bar,
.inspector__ask,
.inspector__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
}

.inspector__bar [role="alert"] {
  color: var(--cds-text-error);
}

.inspector__parts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  min-height: 0;
}

.inspector__part {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-03);
  min-height: 0;
  overflow: auto;
  padding: 0 var(--cds-spacing-05) var(--cds-spacing-03);
  border-right: 1px solid var(--cds-ui-03);
}

.inspector__title {
  font-size: 0.875rem;
  font-weight: 600;
}

.inspector__note {
  color: var(--cds-text-02);
}

.inspector__properties {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--cds-spacing-02) var(--cds-spacing-04);
  margin: 0;
}

.inspector__properties dt {
  color: var(--cds-text-02);
}

.inspector__properties dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.inspector__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.inspector__row {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-01);
  width: 100%;
  padding: var(--cds-spacing-02) var(--cds-spacing-03);
  border: 0;
  background: none;
  color: var(--cds-text-01);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.inspector__outline-row {
  flex-direction: row;
  gap: var(--cds-spacing-03);
}

.inspector__row:hover:not(:disabled),
.inspector__row[aria-pressed="true"] {
  background: var(--cds-hover-ui);
}

.inspector__row:disabled {
  cursor: default;
}

.inspector__row:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.inspector__row code,
.inspector__chosen code {
  overflow-wrap: anywhere;
}

.inspector__detail,
.inspector__role {
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.inspector__chosen {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-03);
  border: 1px solid var(--cds-ui-03);
}
</style>
