<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { screenshotUsers, type TestcaseEditor, type TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, inject, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import ScreenshotPicture from "./ScreenshotPicture.vue";
import { TESTCASE_SCREENSHOTS } from "./screenshots.js";

// The tab "Screenshots" of the left panel: every definition screenshot of the test case, also
// one that no node names any more, with the nodes that name it. A screenshot stays until the user
// deletes it here; deleting one that nodes name asks first, and takes it from them in the same
// step.

const props = defineProps<{ editor: TestcaseEditor }>();

const { t } = useTranslation();
const shots = inject(TESTCASE_SCREENSHOTS);

const model = shallowRef<TestcaseModel>(props.editor.model);
watch(
  () => props.editor,
  (editor, _before, onCleanup) => {
    model.value = editor.model;
    onCleanup(editor.onChange((changed) => (model.value = changed)));
  },
  { immediate: true },
);

/** The nodes that name a screenshot, as the user reads them: their title and id. */
function usersOf(id: string): string[] {
  return screenshotUsers(model.value, id).map(({ graph, node }) => {
    const view = model.value.graph(graph);
    const found = view?.node(node);
    const title = found?.title ?? view?.catalog.get(found?.type ?? "")?.title ?? found?.type;
    return `${title ?? node} (${node})`;
  });
}

const rows = computed(() =>
  model.value.screenshots.map((screenshot) => ({ screenshot, users: usersOf(screenshot.id) })),
);
const selected = ref<string>();
const shown = computed(() => rows.value.find(({ screenshot }) => screenshot.id === selected.value));

/** The screenshot whose deletion waits for an answer, because nodes name it. */
const asking = ref<string>();
const askedUsers = computed(() => (asking.value === undefined ? [] : usersOf(asking.value)));
const question = useTemplateRef("question");
const failure = ref("");

async function remove(id: string, confirmed = false): Promise<void> {
  if (!confirmed && usersOf(id).length > 0) {
    asking.value = id;
    // The keyboard goes to the answer that deletes.
    await nextTick();
    question.value?.querySelector("button")?.focus();
    return;
  }
  asking.value = undefined;
  const result = props.editor.execute({ type: "remove_screenshot", screenshot: id });
  failure.value = result.ok ? "" : result.message;
}
</script>

<template>
  <div class="screenshots" data-test="screenshots">
    <p v-if="rows.length === 0" class="screenshots__note">{{ t("screenshots.none") }}</p>
    <ul v-else class="screenshots__list" :aria-label="t('screenshots.list')">
      <li
        v-for="{ screenshot, users } in rows"
        :key="screenshot.id"
        class="screenshots__row"
        data-test="screenshot-row"
        :data-id="screenshot.id"
      >
        <button
          type="button"
          class="screenshots__choose"
          data-test="screenshot-choose"
          :aria-pressed="selected === screenshot.id"
          @click="selected = selected === screenshot.id ? undefined : screenshot.id"
        >
          <ScreenshotPicture
            class="screenshots__thumbnail"
            :screenshot="screenshot"
            :src="shots?.pictureOf(screenshot)"
            :label="t('screenshots.picture', { id: screenshot.id })"
            :max-height="40"
          />
          <span class="screenshots__text">
            <span class="screenshots__id">{{ screenshot.id }}</span>
            <span class="screenshots__detail">
              {{
                t("screenshots.size", {
                  width: String(screenshot.width),
                  height: String(screenshot.height),
                })
              }}
            </span>
            <span class="screenshots__detail" data-test="screenshot-users">
              {{
                users.length === 0
                  ? t("screenshots.unused")
                  : t("screenshots.used_by", { nodes: users.join(", ") })
              }}
            </span>
          </span>
        </button>
        <button
          type="button"
          class="screenshots__delete"
          data-test="screenshot-delete"
          :aria-label="t('screenshots.delete', { id: screenshot.id })"
          :title="t('screenshots.delete', { id: screenshot.id })"
          @click="remove(screenshot.id)"
        >
          ×
        </button>
      </li>
    </ul>

    <div
      v-if="asking !== undefined"
      ref="question"
      class="screenshots__ask"
      data-test="screenshot-in-use"
    >
      <p role="alert" class="screenshots__warning">
        {{ t("screenshots.in_use", { id: asking, nodes: askedUsers.join(", ") }) }}
      </p>
      <cv-button
        kind="danger"
        size="sm"
        data-test="screenshot-delete-anyway"
        @click="remove(asking ?? '', true)"
      >
        {{ t("screenshots.delete_anyway") }}
      </cv-button>
      <cv-button kind="ghost" size="sm" data-test="screenshot-keep" @click="asking = undefined">
        {{ t("screenshots.keep") }}
      </cv-button>
    </div>
    <p v-if="failure !== ''" role="alert" class="screenshots__warning">{{ failure }}</p>

    <section
      v-if="shown !== undefined"
      class="screenshots__shown"
      data-test="screenshot-shown"
      :aria-label="t('screenshots.picture', { id: shown.screenshot.id })"
    >
      <ScreenshotPicture
        :screenshot="shown.screenshot"
        :src="shots?.pictureOf(shown.screenshot)"
        :label="t('screenshots.picture', { id: shown.screenshot.id })"
        :max-height="320"
        mark
      />
    </section>
  </div>
</template>

<style scoped>
.screenshots {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  overflow-y: auto;
}

.screenshots__note {
  padding: var(--cds-spacing-05);
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.screenshots__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.screenshots__row {
  display: flex;
  align-items: stretch;
  border-bottom: 1px solid var(--cds-ui-03);
}

.screenshots__choose {
  display: flex;
  flex: 1;
  gap: var(--cds-spacing-03);
  min-width: 0;
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border: 0;
  border-left: 3px solid transparent;
  background: none;
  color: var(--cds-text-01);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.screenshots__choose:hover {
  background: var(--cds-hover-ui);
}

.screenshots__choose[aria-pressed="true"] {
  border-left-color: var(--cds-interactive-01);
  background: var(--cds-selected-ui);
}

.screenshots__thumbnail {
  flex: 0 0 auto;
  max-width: 4rem;
}

.screenshots__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.screenshots__id,
.screenshots__detail {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.screenshots__detail {
  color: var(--cds-text-02);
  font-size: 0.75rem;
}

.screenshots__delete {
  padding: 0 var(--cds-spacing-04);
  border: 0;
  background: none;
  color: var(--cds-text-02);
  font: inherit;
  cursor: pointer;
}

.screenshots__delete:hover {
  color: var(--cds-text-error);
}

.screenshots__choose:focus-visible,
.screenshots__delete:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.screenshots__ask,
.screenshots__shown {
  display: grid;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-05);
}

.screenshots__warning {
  color: var(--cds-text-error);
  font-size: 0.75rem;
}
</style>
