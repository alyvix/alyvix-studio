<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import { useTranslation } from "i18next-vue";
import { computed } from "vue";
import type { InstallPhase } from "./packages.js";
import PackagesInstall from "./PackagesInstall.vue";
import type { Problem } from "./testcase-documents.js";

// The Python packages that the code of the test case imports (`requirements.txt`): one plain text
// for the whole test case, shown with the code nodes. A change goes to the test case at once; the
// field keeps its own undo, as the code view does.

const props = defineProps<{
  text: string;
  /** What the last validation found: a line that cannot be used is shown here too. */
  problems: readonly Problem[];
  phase: InstallPhase | undefined;
  failure: string;
  output: string;
  /** Nothing can be installed now. */
  disabled: boolean;
}>();
const emit = defineEmits<{ change: [text: string]; install: []; cancel: [] }>();
const { t } = useTranslation();

const invalid = computed(() =>
  props.problems
    .filter((problem) => problem.code === "requirements_invalid")
    .map((problem) => problem.message)
    .join(" "),
);
</script>

<template>
  <section class="properties__section" data-test="packages">
    <cv-text-area
      data-test="packages-text"
      :label="t('packages.title')"
      :helper-text="t('packages.help')"
      :model-value="text"
      spellcheck="false"
      @update:model-value="(value: string) => emit('change', value)"
    >
      <template v-if="invalid !== ''" #invalid-message>
        <span role="alert" data-test="packages-invalid">{{ invalid }}</span>
      </template>
    </cv-text-area>
    <PackagesInstall
      :phase="phase"
      :failure="failure"
      :output="output"
      :disabled="disabled || text.trim() === ''"
      @install="emit('install')"
      @cancel="emit('cancel')"
    />
  </section>
</template>
