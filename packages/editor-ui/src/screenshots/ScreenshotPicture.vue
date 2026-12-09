<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { DefinitionScreenshot } from "@alyvix/graph-model";
import { computed } from "vue";
import { pictureView } from "./screenshots.js";

// A definition screenshot, whole or only around the control of its node, at most `maxHeight`
// pixels high. Its box has the size of the picture before the picture is there, so nothing
// moves when it comes.

const props = withDefaults(
  defineProps<{
    screenshot: DefinitionScreenshot;
    /** The picture as a `data:` address; undefined while there is none. */
    src: string | undefined;
    /** What a screen reader says about the picture. */
    label: string;
    maxHeight: number;
    /** Only the control and a margin around it. */
    crop?: boolean;
    /** A rectangle around the control. */
    mark?: boolean;
  }>(),
  { crop: false, mark: false },
);

const view = computed(() => pictureView(props.screenshot, props.crop));
const box = computed(() => {
  const { width, height } = view.value.region;
  return {
    aspectRatio: `${width} / ${height}`,
    width: `min(100%, ${(props.maxHeight * width) / height}px)`,
  };
});
const percent = (value: number): string => `${value}%`;
</script>

<template>
  <div class="screenshot-picture" role="img" :aria-label="label" :style="box">
    <img
      v-if="src !== undefined"
      class="screenshot-picture__image"
      alt=""
      :src="src"
      :style="{
        left: percent(view.image.left),
        top: percent(view.image.top),
        width: percent(view.image.width),
      }"
    />
    <span
      v-if="mark && view.control !== undefined"
      class="screenshot-picture__control"
      data-test="screenshot-control"
      :style="{
        left: percent(view.control.left),
        top: percent(view.control.top),
        width: percent(view.control.width),
        height: percent(view.control.height),
      }"
    />
  </div>
</template>

<style scoped>
.screenshot-picture {
  position: relative;
  overflow: hidden;
  background: var(--cds-ui-03);
}

.screenshot-picture__image {
  position: absolute;
  max-width: none;
  height: auto;
}

.screenshot-picture__control {
  position: absolute;
  box-sizing: border-box;
  border: 2px solid var(--cds-support-01);
}
</style>
