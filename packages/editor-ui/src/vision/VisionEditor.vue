<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { GraphRef, TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, inject, ref, shallowRef, watch } from "vue";
import { TESTCASE_SCREENSHOTS } from "../screenshots/screenshots.js";
import { componentsOf, newImageComponent } from "./components.js";
import type { SurfaceComponent } from "./surface.js";
import VisionSurface from "./VisionSurface.vue";

// The drawing surface of one `vision.object` node of the test case, in the place of the canvas:
// the definition screenshot of the node with its components on it. Each finished gesture on the
// surface is one step of the undo list of the editor.

const props = defineProps<{
  editor: TestcaseEditor;
  graph: GraphRef;
  node: string;
  /** A run goes on: the picture is shown, not changed. */
  readOnly: boolean;
}>();
const emit = defineEmits<{ close: []; refused: [message: string] }>();

const { t } = useTranslation();
const shots = inject(TESTCASE_SCREENSHOTS);

const model = shallowRef<TestcaseModel>(props.editor.model);
watch(
  () => props.editor,
  (editor, _before, onCleanup) => {
    model.value = editor.model;
    onCleanup(editor.onChange((changed) => (model.value = changed)));
  },
  { immediate: true },
);

const selected = ref<string>();
const found = computed(() => model.value.graph(props.graph)?.node(props.node));
const components = computed(() => (found.value === undefined ? null : componentsOf(found.value)));
const screenshot = computed(() => {
  const id = found.value?.screenshot_id;
  return id === undefined ? undefined : shots?.byId.value.get(id);
});
const create = computed(() => newImageComponent(props.node));

function changed(next: readonly SurfaceComponent[]): void {
  const node = found.value;
  if (node === undefined) return;
  const result = props.editor.execute({
    type: "update_node",
    graph: props.graph,
    node: node.id,
    changes: { config: { ...node.config, components: next } },
  });
  if (!result.ok) emit("refused", result.message);
}
</script>

<template>
  <VisionSurface
    v-if="screenshot !== undefined && components !== null"
    :src="shots?.pictureOf(screenshot)"
    :size="{ width: screenshot.width, height: screenshot.height }"
    :components="components"
    :selected="selected"
    :read-only="readOnly"
    :label="t('vision.label', { count: components.length })"
    :create="create"
    @change="changed"
    @select="selected = $event"
    @close="emit('close')"
  />
  <p v-else class="vision-surface__missing" data-test="vision-missing">
    {{ screenshot === undefined ? t("vision.no_picture") : t("vision.not_readable") }}
  </p>
</template>
