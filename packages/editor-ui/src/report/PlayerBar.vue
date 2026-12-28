<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { SPEEDS, type NodeRef, type Replay, type ReplayStep } from "@alyvix/report-player";
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import { statusLabel } from "../canvas/run-status.js";
import { groupRuns, type GroupPlace } from "./group-runs.js";

// The controls of a replay: play and pause, one step forward or back, the speed, and the steps of
// the run as blocks on a line. A block leads to its step; the slider under the blocks moves
// through the whole replay. The steps inside a group have a bracket over their blocks.

const props = defineProps<{
  replay: Replay;
  /** The name of the node of a step, as the graph shows it. */
  name: (step: ReplayStep) => string;
  /** The group that a node of the run is in. */
  group: (place: NodeRef) => GroupPlace | undefined;
}>();
/** A closed group opens while the replay is inside it. */
const openGroups = defineModel<boolean>("openGroups", { required: true });
const { t } = useTranslation();

// The replay of a view never changes, so its parts can be named once.
const { position, moment, timeline, playing, speed, skipWaits, follow } = props.replay;

// shortcut: one element for each step; over this many the line has no blocks, only the slider.
// Draw the blocks on a canvas when runs of this size must show them.
const MAX_BLOCKS = 3000;

const blocks = computed(() => {
  const { steps, blocks: places, length } = timeline.value;
  if (steps.length > MAX_BLOCKS || length <= 0) return [];
  return steps.flatMap((step, index) => {
    const place = places[index];
    if (place === undefined) return [];
    return [
      {
        index,
        status: step.status,
        title: t("report.player.step", {
          name: props.name(step),
          status: statusLabel(step.status, t),
        }),
        style: {
          left: `${(place.from / length) * 100}%`,
          width: `${((place.to - place.from) / length) * 100}%`,
        },
      },
    ];
  });
});

/**
 * The steps of each group as one piece of the line. A step inside a function belongs to the group
 * of the node that called the function.
 */
const groups = computed(() => {
  const { steps, blocks: places, length } = timeline.value;
  if (steps.length > MAX_BLOCKS || length <= 0) return [];
  const runs = groupRuns(steps, (step) => {
    for (const place of [...step.callStack, step]) {
      const found = props.group(place);
      if (found !== undefined) return found;
    }
    return undefined;
  });
  return runs.flatMap(({ name, from, count }) => {
    const [first, last] = [places[from], places[from + count - 1]];
    if (first === undefined || last === undefined) return [];
    return [
      {
        from,
        title: t("report.player.group", { name }),
        style: {
          left: `${(first.from / length) * 100}%`,
          width: `${((last.to - first.from) / length) * 100}%`,
        },
      },
    ];
  });
});

const head = computed(() =>
  timeline.value.length > 0 ? `${(position.value / timeline.value.length) * 100}%` : "0%",
);

const seconds = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const time = computed(() =>
  t("report.player.time", {
    now: seconds.format(moment.value.run / 1_000_000),
    total: seconds.format(timeline.value.duration / 1_000_000),
  }),
);

function toStart(): void {
  props.replay.pause();
  props.replay.seek(0);
}

function toEnd(): void {
  props.replay.pause();
  props.replay.seek(timeline.value.length);
}

function dragged(event: Event): void {
  props.replay.seek(Number((event.target as HTMLInputElement).value));
}
</script>

<template>
  <div
    class="player-bar"
    role="group"
    data-test="player-bar"
    :aria-label="t('report.player.title')"
  >
    <div class="player-bar__controls">
      <button type="button" class="player-bar__button" data-test="player-start" @click="toStart">
        {{ t("report.player.to_start") }}
      </button>
      <button
        type="button"
        class="player-bar__button"
        data-test="player-back"
        @click="replay.step(-1)"
      >
        {{ t("report.player.back") }}
      </button>
      <button
        type="button"
        class="player-bar__button player-bar__button--main"
        data-test="player-play"
        :aria-pressed="playing"
        @click="playing ? replay.pause() : replay.play()"
      >
        {{ playing ? t("report.player.pause") : t("report.player.play") }}
      </button>
      <button
        type="button"
        class="player-bar__button"
        data-test="player-forward"
        @click="replay.step(1)"
      >
        {{ t("report.player.forward") }}
      </button>
      <button type="button" class="player-bar__button" data-test="player-end" @click="toEnd">
        {{ t("report.player.to_end") }}
      </button>
      <label class="player-bar__option">
        {{ t("report.player.speed") }}
        <select v-model.number="speed" class="player-bar__speed" data-test="player-speed">
          <option v-for="each in SPEEDS" :key="each" :value="each">
            {{ t("report.player.speed_value", { speed: each }) }}
          </option>
        </select>
      </label>
      <label class="player-bar__option" :title="t('report.player.skip_waits_help')">
        <input v-model="skipWaits" type="checkbox" data-test="player-skip-waits" />
        {{ t("report.player.skip_waits") }}
      </label>
      <label class="player-bar__option" :title="t('report.player.follow_help')">
        <input v-model="follow" type="checkbox" data-test="player-follow" />
        {{ t("report.player.follow") }}
      </label>
      <label class="player-bar__option" :title="t('report.player.open_groups_help')">
        <input v-model="openGroups" type="checkbox" data-test="player-open-groups" />
        {{ t("report.player.open_groups") }}
      </label>
      <span class="player-bar__time" data-test="player-time">{{ time }}</span>
    </div>
    <div class="player-bar__line">
      <!-- The slider below does the same for the keyboard and for a screen reader. -->
      <div class="player-bar__blocks" :aria-hidden="true">
        <button
          v-for="block in blocks"
          :key="block.index"
          type="button"
          tabindex="-1"
          class="player-bar__block"
          data-test="player-block"
          :data-status="block.status"
          :data-current="block.index === moment.step"
          :title="block.title"
          :style="block.style"
          @click="replay.toStep(block.index)"
        />
        <span
          v-for="each in groups"
          :key="each.from"
          class="player-bar__group"
          data-test="player-group"
          :title="each.title"
          :style="each.style"
        />
        <span class="player-bar__head" :style="{ left: head }" />
      </div>
      <input
        type="range"
        class="player-bar__seek"
        data-test="player-seek"
        min="0"
        step="1"
        :max="Math.ceil(timeline.length)"
        :value="position"
        :aria-label="t('report.player.position')"
        :aria-valuetext="time"
        @input="dragged"
      />
    </div>
  </div>
</template>

<style scoped>
.player-bar {
  display: grid;
  gap: var(--cds-spacing-03);
  padding: var(--cds-spacing-03) var(--cds-spacing-05);
  border-top: 1px solid var(--cds-ui-03);
  background: var(--cds-ui-01);
}

.player-bar__controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--cds-spacing-03);
}

.player-bar__button {
  padding: var(--cds-spacing-02) var(--cds-spacing-04);
  border: 1px solid var(--cds-ui-04);
  background: var(--cds-ui-background);
  color: var(--cds-text-01);
  font: inherit;
  cursor: pointer;
}

.player-bar__button--main {
  min-width: 5rem;
  border-color: var(--cds-interactive-01);
  background: var(--cds-interactive-01);
  color: var(--cds-text-04);
}

.player-bar__button:focus-visible,
.player-bar__speed:focus-visible,
.player-bar__option input:focus-visible,
.player-bar__seek:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: 1px;
}

.player-bar__option {
  display: flex;
  align-items: center;
  gap: var(--cds-spacing-02);
  margin-left: var(--cds-spacing-04);
  color: var(--cds-text-02);
  font-size: 0.875rem;
}

.player-bar__speed {
  border: 1px solid var(--cds-ui-04);
  background: var(--cds-ui-background);
  color: var(--cds-text-01);
  font: inherit;
}

.player-bar__time {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.player-bar__line {
  display: grid;
  gap: var(--cds-spacing-02);
}

.player-bar__blocks {
  position: relative;
  height: 1.25rem;
  background: var(--cds-ui-03);
}

.player-bar__block {
  position: absolute;
  top: 0;
  bottom: 0;
  min-width: 2px;
  padding: 0;
  border: 0;
  border-right: 1px solid var(--cds-ui-01);
  background: var(--canvas-status-ok);
  cursor: pointer;
}

.player-bar__block[data-status="warning"] {
  background: var(--canvas-status-warning);
}

.player-bar__block[data-status="critical"] {
  background: var(--canvas-status-critical);
}

.player-bar__block[data-status="failed"] {
  background: var(--canvas-status-failed);
}

.player-bar__block[data-status="stopped"] {
  background: var(--canvas-status-stopped);
}

.player-bar__block[data-current="true"] {
  box-shadow: inset 0 0 0 2px var(--cds-text-01);
}

/* A bracket over the blocks of a group, in the room between the controls and the line. */
.player-bar__group {
  position: absolute;
  bottom: 100%;
  box-sizing: border-box;
  height: 5px;
  min-width: 2px;
  margin-bottom: 1px;
  border: 2px solid var(--canvas-group-line);
  border-bottom: 0;
}

.player-bar__head {
  position: absolute;
  top: -2px;
  bottom: -2px;
  width: 2px;
  margin-left: -1px;
  background: var(--cds-text-01);
  pointer-events: none;
}

.player-bar__seek {
  width: 100%;
  margin: 0;
  accent-color: var(--cds-interactive-01);
}
</style>
