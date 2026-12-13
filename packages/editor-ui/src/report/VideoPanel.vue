<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { ReportContent } from "@alyvix/graph-model";
import { machineTime } from "@alyvix/report-player";
import { useTranslation } from "i18next-vue";
import { computed, ref, useTemplateRef, watch } from "vue";
import { HostError, type RuntimeSession } from "../host/index.js";
import { VIDEO_PICTURE_S, videoPlace } from "./report-media.js";

// The video of the run, one for each page the browser opened. It has no controls of its own: it
// shows the moment of the replay, so the player under the graph moves it.

const props = defineProps<{
  report: ReportContent;
  session: RuntimeSession | undefined;
  /** The moment of the replay, in microseconds from the start of the run. */
  run: number;
}>();
const { t } = useTranslation();

const VIDEO = /^video(?:-([0-9]{1,2}))?\.webm$/;
/** The page of a video: `video.webm` is of the first page, `video-2.webm` of the second. */
const pageOf = (name: string): number => Number(VIDEO.exec(name)?.[1] ?? 1);
// In the order the pages opened, which is not the order of the names.
const videos = computed(() =>
  props.report.artifacts.filter((name) => VIDEO.test(name)).sort((a, b) => pageOf(a) - pageOf(b)),
);
const chosen = ref(videos.value[0]);

type Shown = { readonly address: string } | { readonly failure: string } | undefined;
const shown = ref<Shown>();
/** The length of the chosen video in seconds, once it is loaded. */
const length = ref<number>();

watch(
  [chosen, () => props.session],
  async ([name, session]) => {
    shown.value = undefined;
    length.value = undefined;
    if (name === undefined || session === undefined) return;
    try {
      const address = await session.videoAddress(name);
      if (chosen.value === name) shown.value = { address };
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      if (chosen.value === name) shown.value = { failure: error.message };
    }
  },
  { immediate: true },
);

const video = useTemplateRef("video");

/**
 * Where the chosen video shows the moment of the replay, in seconds. The times of a run leave
 * out what it did off the clock (the start of the browser, the screenshots), which the video
 * shows, so the report says when the video began and for how long the clock had stood still.
 * Undefined for a report of an older runtime, which says neither.
 */
const exact = computed(() => {
  const start = props.report.run.videos?.find((one) => one.file === chosen.value)?.start_us;
  const machine = machineTime(props.report, props.run);
  if (start === undefined || machine === undefined) return undefined;
  return (machine - start) / 1_000_000;
});
// Apart from `exact`, which changes at every frame of the replay: the note is drawn once.
const close = computed(() => exact.value === undefined);

// The last picture of a video is of the moment its page closed within a tenth of a second.
const EDGE = 0.1;
// The clock of the browser and the one of the run can differ by some hundredths: no more than
// the stay of one picture is given to the first one.
const FIRST_EDGE = VIDEO_PICTURE_S;
/**
 * Whether the moment of the replay is before the first picture of the chosen video or after its
 * last one: the page was not open yet, or was closed. The video has no picture of that moment,
 * and its first or last picture would show the page as it was at another time.
 */
const outside = computed(() => {
  const time = exact.value;
  if (time === undefined) return undefined;
  if (time < -FIRST_EDGE) return "before";
  return length.value !== undefined && time > length.value + EDGE ? "after" : undefined;
});

function loaded(): void {
  const duration = video.value?.duration;
  length.value = duration !== undefined && Number.isFinite(duration) ? duration : undefined;
  follow();
}

function follow(): void {
  const element = video.value;
  if (element === null || element.seeking || element.readyState === 0) return;
  const end = Number.isFinite(element.duration) ? element.duration : Infinity;
  let time = exact.value;
  if (time === undefined) {
    // An older report: the run is stretched over the whole video, which spreads evenly what
    // the run did off the clock.
    const duration = props.report.run.duration_us;
    const part = duration > 0 ? Math.min(props.run / duration, 1) : 0;
    time = Number.isFinite(end) ? part * end : props.run / 1_000_000;
  }
  time = videoPlace(time, end);
  // The same picture is not asked for twice: a seek ends in `follow` again.
  if (Math.abs(element.currentTime - time) > VIDEO_PICTURE_S / 8) element.currentTime = time;
}
watch(() => props.run, follow);
</script>

<template>
  <div class="video-panel" data-test="report-video">
    <p v-if="videos.length === 0" class="video-panel__note" data-test="report-no-video">
      {{ t("report.panels.video.none") }}
    </p>
    <p v-else-if="session === undefined" class="video-panel__note" role="status">
      {{ t("report.panels.no_runtime") }}
    </p>
    <template v-else>
      <div
        v-if="videos.length > 1"
        class="video-panel__pages"
        role="radiogroup"
        :aria-label="t('report.panels.video.page')"
      >
        <button
          v-for="name in videos"
          :key="name"
          type="button"
          role="radio"
          class="video-panel__page"
          :aria-checked="chosen === name"
          @click="chosen = name"
        >
          {{ t("report.panels.video.page_number", { number: pageOf(name) }) }}
        </button>
      </div>
      <p v-if="shown === undefined" class="video-panel__note">
        {{ t("report.panels.video.loading") }}
      </p>
      <p v-else-if="'failure' in shown" class="video-panel__note" role="alert">
        {{ t("report.panels.video.failed", { reason: shown.failure }) }}
      </p>
      <template v-else>
        <p
          v-if="outside !== undefined"
          class="video-panel__outside"
          role="status"
          data-test="report-video-outside"
          :data-outside="outside"
        >
          {{
            outside === "before" ? t("report.panels.video.before") : t("report.panels.video.after")
          }}
        </p>
        <video
          v-show="outside === undefined"
          ref="video"
          class="video-panel__video"
          data-test="report-video-player"
          muted
          preload="auto"
          :src="shown.address"
          :aria-label="t('report.panels.video.label')"
          @loadedmetadata="loaded"
          @seeked="follow"
          @error="shown = { failure: t('report.panels.video.broken') }"
        />
        <p class="video-panel__note">{{ t("report.panels.video.follows") }}</p>
        <p v-if="close" class="video-panel__note" data-test="report-video-close">
          {{ t("report.panels.video.close") }}
        </p>
      </template>
    </template>
  </div>
</template>

<style scoped>
.video-panel {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-03);
  height: 100%;
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
}

.video-panel__note {
  margin: 0;
  color: var(--cds-text-02);
}

.video-panel__pages {
  display: flex;
  gap: var(--cds-spacing-02);
}

.video-panel__page {
  padding: var(--cds-spacing-01) var(--cds-spacing-04);
  border: 1px solid var(--cds-ui-04);
  background: var(--cds-ui-background);
  color: var(--cds-text-01);
  font: inherit;
  cursor: pointer;
}

.video-panel__page[aria-checked="true"] {
  border-color: var(--cds-interactive-01);
  background: var(--cds-interactive-01);
  color: var(--cds-text-04);
}

.video-panel__page:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: 1px;
}

.video-panel__video {
  flex: 1 1 0;
  min-height: 0;
  max-width: 100%;
  align-self: flex-start;
  border: 1px solid var(--cds-ui-03);
  background: var(--cds-ui-03);
}

/* In the place of the video, for a moment the video has no picture of. */
.video-panel__outside {
  display: flex;
  flex: 1 1 0;
  align-items: center;
  justify-content: center;
  min-height: 0;
  margin: 0;
  padding: var(--cds-spacing-05);
  border: 1px solid var(--cds-ui-03);
  color: var(--cds-text-02);
  text-align: center;
}
</style>
