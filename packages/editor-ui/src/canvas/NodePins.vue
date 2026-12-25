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
// edge needs to find its end. The far view has no data edges, so it has no handles for them, and a
// plain box in the place of each editor: the rows stay, because they give the node its size.
// There the row itself tells the library where the data pin is, with the class and the attributes
// of a handle: a node may be measured only in the far view, and at a working zoom an edge to it is
// drawn also while the node is not on screen.
const props = defineProps<{
  node: string;
  pins: readonly CanvasPin[];
  position: Position;
  labels: boolean;
  far: boolean;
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
    <li
      v-for="pin in pins"
      :key="`${pin.side}:${pin.id}`"
      class="node-pins__pin"
      :class="
        far && pin.kind === 'data'
          ? ['node-pins__pin--bare', pin.side === 'input' ? 'target' : 'source']
          : undefined
      "
      :data-handleid="far && pin.kind === 'data' ? handleId(pin.side, pin.id) : undefined"
      :data-handlepos="far && pin.kind === 'data' ? position : undefined"
    >
      <!-- The library labels every pin with one fixed word and gives it no role: a screen
           reader gets what the pin is instead. -->
      <Handle
        v-if="pin.kind === 'exec' || !far"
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
      <span
        v-if="far && pin.literal !== undefined"
        class="node-literal"
        :class="{ 'node-literal--switch': pin.literal.kind === 'boolean' }"
      />
      <InlineLiteral
        v-else-if="labels && pin.literal !== undefined"
        :node="node"
        :pin="pin.id"
        :label="pin.label"
        :literal="pin.literal"
      />
    </li>
  </ul>
</template>
