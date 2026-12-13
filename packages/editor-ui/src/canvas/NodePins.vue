<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { Handle, type Position } from "@xyflow/vue";
import { useTranslation } from "i18next-vue";
import { handleId, type CanvasPin } from "./adapter.js";
import InlineLiteral from "./InlineLiteral.vue";

// The pins of one side of a node. Without `labels` only the handles are drawn, which is what an
// edge needs to find its end.
const props = defineProps<{
  node: string;
  pins: readonly CanvasPin[];
  position: Position;
  labels: boolean;
  accepts: (node: string, pin: CanvasPin) => boolean | undefined;
}>();

const { t } = useTranslation();

/** What a pin is and where it can be connected, shown while the mouse is on it. */
function hint(pin: CanvasPin): string {
  if (pin.kind === "exec") {
    return pin.side === "input" ? t("canvas.pin.exec_input") : t("canvas.pin.exec_output");
  }
  return pin.side === "input"
    ? t("canvas.pin.data_input", { type: pin.type })
    : t("canvas.pin.data_output", { type: pin.type });
}

// The only execution pin of a side needs no name; two of them do.
const named = (pin: CanvasPin): boolean =>
  pin.kind === "data" || props.pins.filter((other) => other.kind === "exec").length > 1;
</script>

<template>
  <ul class="node-pins" :class="`node-pins--${position}`">
    <li v-for="pin in pins" :key="`${pin.side}:${pin.id}`" class="node-pins__pin">
      <!-- The library labels every pin with one fixed word and gives it no role: a screen
           reader gets what the pin is instead. -->
      <Handle
        :id="handleId(pin.side, pin.id)"
        class="pin"
        :class="[
          pin.kind === 'exec' ? 'pin--exec' : `pin--data type-${pin.element}`,
          {
            'pin--collection': pin.collection,
            'pin--connected': pin.connected,
            'pin--accepts': accepts(node, pin) === true,
            'pin--refuses': accepts(node, pin) === false,
          },
        ]"
        :type="pin.side === 'input' ? 'target' : 'source'"
        :position="position"
        :title="hint(pin)"
        role="img"
        :aria-label="hint(pin)"
      />
      <span v-if="labels && named(pin)" class="node-pins__label">{{ pin.label }}</span>
      <InlineLiteral
        v-if="labels && pin.literal !== undefined"
        :node="node"
        :pin="pin.id"
        :label="pin.label"
        :literal="pin.literal"
      />
    </li>
  </ul>
</template>
