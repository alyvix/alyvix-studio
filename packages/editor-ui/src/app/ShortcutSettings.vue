<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed, ref } from "vue";
import type { JsonObject } from "../host/index.js";
import { shownKey } from "../platform.js";
import {
  actionWithKey,
  keyOf,
  SHORTCUT_ACTIONS,
  shortcutsOf,
  withShortcut,
  type ShortcutAction,
} from "./shortcuts.js";

// The keys of the editor, in the settings view: each action with its key, which the user changes
// by pressing the new one.

const props = defineProps<{ settings: JsonObject }>();
const emit = defineEmits<{ save: [changes: JsonObject] }>();

const { t } = useTranslation();

const labels: Record<ShortcutAction, string> = {
  undo: t("shortcuts.undo"),
  redo: t("shortcuts.redo"),
  find: t("shortcuts.find"),
  copy: t("shortcuts.copy"),
  cut: t("shortcuts.cut"),
  paste: t("shortcuts.paste"),
  add_node: t("shortcuts.add_node"),
  turn: t("shortcuts.turn"),
  group: t("shortcuts.group"),
  group_inside: t("shortcuts.group_inside"),
  leave_group: t("shortcuts.leave_group"),
  zoom_to_fit: t("shortcuts.zoom_to_fit"),
  zoom_to_selection: t("shortcuts.zoom_to_selection"),
  align_left: t("shortcuts.align_left"),
  align_right: t("shortcuts.align_right"),
  align_top: t("shortcuts.align_top"),
  align_bottom: t("shortcuts.align_bottom"),
  align_centers: t("shortcuts.align_centers"),
  align_middles: t("shortcuts.align_middles"),
  distribute_horizontally: t("shortcuts.distribute_horizontally"),
  distribute_vertically: t("shortcuts.distribute_vertically"),
  tidy_up: t("shortcuts.tidy_up"),
  debug_continue: t("shortcuts.debug_continue"),
  debug_step_over: t("shortcuts.debug_step_over"),
  debug_step_into: t("shortcuts.debug_step_into"),
  debug_step_out: t("shortcuts.debug_step_out"),
  debug_pause: t("shortcuts.debug_pause"),
  debug_stop: t("shortcuts.debug_stop"),
  debug_toggle_breakpoint: t("shortcuts.debug_toggle_breakpoint"),
  assistant: t("shortcuts.assistant"),
};

const shortcuts = computed(() => shortcutsOf(props.settings["editor.shortcuts"]));
/** The action whose new key the user is pressing. */
const listening = ref<ShortcutAction>();
/** Why the last key was not taken. */
const refusal = ref("");

function listen(action: ShortcutAction): void {
  refusal.value = "";
  listening.value = action;
}

/** The key pressed on the button of an action while it listens becomes its key. */
function pressed(action: ShortcutAction, event: KeyboardEvent): void {
  if (listening.value !== action) return;
  // Tab still leaves the button; Escape gives up.
  if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
    listening.value = undefined;
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "Escape") {
    listening.value = undefined;
    return;
  }
  const key = keyOf(event);
  if (key === undefined) return;
  const holder = actionWithKey(shortcuts.value, key, action);
  if (holder !== undefined) {
    refusal.value = t("shortcuts.taken", { key: shownKey(key), action: labels[holder] });
    return;
  }
  listening.value = undefined;
  emit("save", { "editor.shortcuts": withShortcut(shortcuts.value, action, key) });
}
</script>

<template>
  <section class="shortcut-settings" data-test="shortcuts">
    <h3>{{ $t("shortcuts.title") }}</h3>
    <p class="bx--form__helper-text">{{ $t("shortcuts.help") }}</p>
    <p
      v-if="refusal !== ''"
      role="alert"
      class="shortcut-settings__refusal"
      data-test="shortcut-refusal"
    >
      {{ refusal }}
    </p>
    <table class="shortcut-settings__table">
      <tbody>
        <tr v-for="action in SHORTCUT_ACTIONS" :key="action">
          <th scope="row">{{ labels[action] }}</th>
          <td>
            <button
              type="button"
              class="shortcut-settings__key"
              :data-test="`shortcut-${action}`"
              :aria-pressed="listening === action"
              :aria-label="
                listening === action
                  ? $t('shortcuts.press', { action: labels[action] })
                  : $t('shortcuts.change', {
                      action: labels[action],
                      key: shownKey(shortcuts[action]),
                    })
              "
              @click="listen(action)"
              @keydown="pressed(action, $event)"
              @blur="listening = undefined"
            >
              <span v-if="listening === action">{{ $t("shortcuts.waiting") }}</span>
              <kbd v-else>{{ shownKey(shortcuts[action]) }}</kbd>
            </button>
          </td>
        </tr>
      </tbody>
    </table>
    <cv-button
      kind="tertiary"
      data-test="restore-shortcuts"
      @click="emit('save', { 'editor.shortcuts': null })"
    >
      {{ $t("shortcuts.restore_defaults") }}
    </cv-button>
  </section>
</template>

<style scoped>
.shortcut-settings {
  display: flex;
  flex-direction: column;
  gap: var(--cds-spacing-05);
}

.shortcut-settings__refusal {
  color: var(--cds-text-error);
}

.shortcut-settings__table th {
  padding: var(--cds-spacing-02) var(--cds-spacing-05) var(--cds-spacing-02) 0;
  font-weight: 400;
  text-align: left;
}

.shortcut-settings__key {
  min-width: 10rem;
  padding: var(--cds-spacing-02) var(--cds-spacing-03);
  border: 1px solid var(--cds-ui-04);
  background: var(--cds-field-01);
  color: var(--cds-text-01);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.shortcut-settings__key[aria-pressed="true"] {
  border-color: var(--cds-interactive-01);
}

.shortcut-settings__key:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: 2px;
}
</style>
