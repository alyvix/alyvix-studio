<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTemplateRef, watchEffect } from "vue";
import type { Rect } from "./surface.js";

// The part of the picture under one component, cut in the window from the picture that the
// surface already loaded. Nothing is stored.

const props = defineProps<{ image: HTMLImageElement | undefined; rect: Rect }>();

/** The size of the thumbnail on the screen, in CSS pixels. */
const WIDTH = 48;
const HEIGHT = 28;

const canvas = useTemplateRef("canvas");

watchEffect(() => {
  const element = canvas.value;
  const context = element?.getContext("2d");
  if (element === null || context === null || context === undefined) return;
  const ratio = window.devicePixelRatio;
  element.width = Math.round(WIDTH * ratio);
  element.height = Math.round(HEIGHT * ratio);
  context.clearRect(0, 0, element.width, element.height);
  const { image, rect } = props;
  if (image === undefined) return;
  // The whole component, as large as it fits, in the middle.
  const scale = Math.min(element.width / rect.width, element.height / rect.height);
  const width = rect.width * scale;
  const height = rect.height * scale;
  context.imageSmoothingEnabled = scale < 1;
  context.drawImage(
    image,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    (element.width - width) / 2,
    (element.height - height) / 2,
    width,
    height,
  );
});
</script>

<template>
  <canvas ref="canvas" class="component-list__thumbnail" :aria-hidden="true"></canvas>
</template>
