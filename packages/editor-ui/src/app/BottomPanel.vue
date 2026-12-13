<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed } from "vue";

// The panel under the canvas, with one tab for each of its parts. The parts stay in the page
// while another tab is shown, so a list keeps where it was scrolled to.

type BottomTab = "problems" | "run" | "variables" | "measures" | "inspector" | "conversion";

/** `conversion`: the test case was imported from a script, and its notes have a tab. */
const props = defineProps<{ conversion: boolean }>();
const tab = defineModel<BottomTab>({ required: true });
const { t } = useTranslation();

const tabs = computed((): readonly { id: BottomTab; label: string }[] => [
  { id: "problems", label: t("problems.title") },
  { id: "run", label: t("run.panel.title") },
  { id: "variables", label: t("variables.title") },
  { id: "measures", label: t("measures.title") },
  { id: "inspector", label: t("inspector.title") },
  ...(props.conversion ? [{ id: "conversion" as const, label: t("import.report.title") }] : []),
]);
</script>

<template>
  <section class="bottom-panel">
    <div class="bottom-panel__tabs" role="tablist" :aria-label="t('bottom.title')">
      <button
        v-for="each in tabs"
        :key="each.id"
        type="button"
        role="tab"
        class="bottom-panel__tab"
        :data-test="`bottom-${each.id}`"
        :aria-selected="tab === each.id"
        @click="tab = each.id"
      >
        {{ each.label }}
      </button>
    </div>
    <div v-show="tab === 'problems'" class="bottom-panel__part" role="tabpanel">
      <slot name="problems" />
    </div>
    <div v-show="tab === 'run'" class="bottom-panel__part" role="tabpanel">
      <slot name="run" />
    </div>
    <div v-show="tab === 'variables'" class="bottom-panel__part" role="tabpanel">
      <slot name="variables" />
    </div>
    <div v-show="tab === 'measures'" class="bottom-panel__part" role="tabpanel">
      <slot name="measures" />
    </div>
    <div v-show="tab === 'inspector'" class="bottom-panel__part" role="tabpanel">
      <slot name="inspector" />
    </div>
    <div v-if="conversion" v-show="tab === 'conversion'" class="bottom-panel__part" role="tabpanel">
      <slot name="conversion" />
    </div>
  </section>
</template>

<style scoped>
.bottom-panel {
  display: grid;
  /* The window sets the height; hidden, the tabs stay. */
  grid-template-rows: auto var(--bottom-panel, 12rem);
}

.bottom-panel__tabs {
  display: flex;
}

.bottom-panel__tab {
  padding: var(--cds-spacing-02) var(--cds-spacing-05);
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--cds-text-02);
  font: inherit;
  font-size: 0.875rem;
  cursor: pointer;
}

.bottom-panel__tab[aria-selected="true"] {
  border-bottom-color: var(--cds-interactive-01);
  color: var(--cds-text-01);
}

.bottom-panel__tab:focus-visible {
  outline: 2px solid var(--cds-focus);
  outline-offset: -2px;
}

.bottom-panel__part {
  min-height: 0;
  overflow: auto;
}
</style>
