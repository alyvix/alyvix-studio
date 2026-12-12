<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, inject, ref, watch } from "vue";
import ScreenshotPicture from "../screenshots/ScreenshotPicture.vue";
import { TESTCASE_SCREENSHOTS, userLabels } from "../screenshots/screenshots.js";

// Where the picture of a vision node comes from. The user chooses one of three ways, and each one
// says in a line what it does: the page of a browser (the one that is open, or one that opens at
// an address), a run of the test case up to the node, or a screenshot the test case already has.

const props = defineProps<{
  model: TestcaseModel;
  /** The screenshot the node has now: it is not offered again. */
  current: string | undefined;
  /** A browser is open, and a picture of its page can be taken. */
  pageOpen: boolean;
  /** That browser was opened here or by the inspector, so it can be closed here. */
  pageClosable: boolean;
  /** A picture can be asked now: no run goes on, and no other picture is on its way. */
  ready: boolean;
  /** The address the test case starts at: the one the browser opens at, unless the user changes it. */
  address: string;
}>();
const emit = defineEmits<{
  /** A picture of the page of the open browser. */
  page: [];
  /** A browser at this address. */
  "open-page": [url: string];
  "close-page": [];
  /** A run of the test case up to the node, which takes the picture there. */
  run: [];
  /** The node uses this screenshot of the test case. */
  reuse: [id: string];
  /** Back to the picture the node has. */
  back: [];
}>();

const { t } = useTranslation();
const shots = inject(TESTCASE_SCREENSHOTS);

const url = ref(props.address);
watch(
  () => props.address,
  (address) => (url.value = address),
);

const others = computed(() =>
  props.model.screenshots
    .filter(({ id }) => id !== props.current)
    .map((screenshot) => ({ screenshot, users: userLabels(props.model, screenshot.id) })),
);
</script>

<template>
  <section
    class="picture-sources"
    data-test="picture-sources"
    :aria-label="t('vision.sources.title')"
  >
    <header class="picture-sources__head">
      <h2 class="picture-sources__title">{{ t("vision.sources.title") }}</h2>
      <cv-button
        v-if="current !== undefined"
        kind="ghost"
        size="sm"
        data-test="picture-sources-back"
        @click="emit('back')"
      >
        {{ t("vision.sources.back") }}
      </cv-button>
    </header>
    <p class="picture-sources__help" data-test="vision-missing">
      {{ current === undefined ? t("vision.no_picture") : t("vision.sources.keeps") }}
    </p>
    <p v-if="!ready" class="picture-sources__help" role="status" data-test="picture-sources-busy">
      {{ t("vision.sources.busy") }}
    </p>

    <div class="picture-sources__way" data-test="picture-source-page">
      <h3 class="picture-sources__name">{{ t("vision.sources.page.title") }}</h3>
      <template v-if="pageOpen">
        <p class="picture-sources__help">{{ t("vision.sources.page.open_now") }}</p>
        <div class="picture-sources__actions">
          <cv-button
            kind="primary"
            size="sm"
            data-test="vision-take-picture"
            :disabled="!ready"
            @click="emit('page')"
          >
            {{ t("vision.take_picture") }}
          </cv-button>
          <cv-button
            v-if="pageClosable"
            kind="ghost"
            size="sm"
            data-test="vision-close-page"
            @click="emit('close-page')"
          >
            {{ t("vision.sources.page.close") }}
          </cv-button>
        </div>
      </template>
      <template v-else>
        <p class="picture-sources__help">{{ t("vision.sources.page.closed") }}</p>
        <div class="picture-sources__actions">
          <div class="picture-sources__address">
            <cv-text-input
              v-model="url"
              data-test="vision-page-address"
              :label="t('vision.sources.page.address')"
              :disabled="!ready"
              @keydown.enter="ready && emit('open-page', url.trim())"
            />
          </div>
          <cv-button
            kind="primary"
            size="sm"
            data-test="vision-open-page"
            :disabled="!ready"
            @click="emit('open-page', url.trim())"
          >
            {{ t("vision.sources.page.open") }}
          </cv-button>
        </div>
      </template>
    </div>

    <div class="picture-sources__way" data-test="picture-source-run">
      <h3 class="picture-sources__name">{{ t("vision.sources.run.title") }}</h3>
      <p class="picture-sources__help">
        {{ pageOpen ? t("vision.sources.run.not_now") : t("vision.sources.run.help") }}
      </p>
      <div class="picture-sources__actions">
        <cv-button
          kind="secondary"
          size="sm"
          data-test="vision-picture-run"
          :disabled="!ready || pageOpen"
          @click="emit('run')"
        >
          {{ t("vision.sources.run.start") }}
        </cv-button>
      </div>
    </div>

    <div class="picture-sources__way" data-test="picture-source-reuse">
      <h3 class="picture-sources__name">{{ t("vision.sources.reuse.title") }}</h3>
      <p class="picture-sources__help">
        {{ others.length === 0 ? t("vision.sources.reuse.none") : t("vision.sources.reuse.help") }}
      </p>
      <ul v-if="others.length > 0" class="picture-sources__shots">
        <li v-for="{ screenshot, users } in others" :key="screenshot.id">
          <button
            type="button"
            class="picture-sources__shot"
            data-test="vision-reuse-picture"
            :data-id="screenshot.id"
            :disabled="!ready"
            :aria-label="t('vision.sources.reuse.use', { id: screenshot.id })"
            @click="emit('reuse', screenshot.id)"
          >
            <ScreenshotPicture
              :screenshot="screenshot"
              :src="shots?.pictureOf(screenshot)"
              :label="t('screenshots.picture', { id: screenshot.id })"
              :max-height="120"
            />
            <span class="picture-sources__detail">
              {{
                t("screenshots.size", {
                  width: String(screenshot.width),
                  height: String(screenshot.height),
                })
              }}
            </span>
            <span class="picture-sources__detail">
              {{
                users.length === 0
                  ? t("screenshots.unused")
                  : t("screenshots.used_by", { nodes: users.join(", ") })
              }}
            </span>
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
/* It lies over the picture and the list, which stay as they are below it. */
.picture-sources {
  position: absolute;
  inset: 0;
  z-index: 2;
  overflow: auto;
  padding: var(--cds-spacing-05);
  background: var(--cds-ui-background);
}

.picture-sources__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cds-spacing-05);
  max-width: 48rem;
}

.picture-sources__title {
  font-size: 1rem;
  font-weight: 600;
}

.picture-sources__way {
  max-width: 48rem;
  margin-top: var(--cds-spacing-05);
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-03);
}

.picture-sources__name {
  font-size: 0.875rem;
  font-weight: 600;
}

.picture-sources__help {
  max-width: 48rem;
  margin: var(--cds-spacing-02) 0 0;
  color: var(--cds-text-02);
  font-size: 0.875rem;
}

.picture-sources__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--cds-spacing-03);
  margin-top: var(--cds-spacing-04);
}

.picture-sources__address {
  flex: 1 1 16rem;
}

.picture-sources__shots {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
  gap: var(--cds-spacing-04);
  margin-top: var(--cds-spacing-04);
}

.picture-sources__shot {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-02);
  width: 100%;
  padding: var(--cds-spacing-03);
  border: 1px solid var(--cds-ui-03);
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.picture-sources__shot:hover:not(:disabled) {
  background: var(--cds-hover-ui);
}

.picture-sources__shot:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.picture-sources__shot:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.picture-sources__detail {
  color: var(--cds-text-02);
  font-size: 0.75rem;
}
</style>
