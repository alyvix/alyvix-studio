<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import type { Command, GraphRef, TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import { computed, inject, nextTick, ref, shallowRef, useId, useTemplateRef, watch } from "vue";
import { keyOf } from "../app/shortcuts.js";
import { TESTCASE_SCREENSHOTS } from "../screenshots/screenshots.js";
import {
  ACTION_KEYS,
  actionsOf,
  asMain,
  duplicated,
  reordered,
  withPins,
  withType,
  type ListAction,
} from "./component-list.js";
import ComponentList from "./ComponentList.vue";
import {
  clickHereCommands,
  componentsOf,
  newImageComponent,
  typeHereCommands,
  type VisionComponent,
} from "./components.js";
import { without } from "./surface.js";
import VisionSurface from "./VisionSurface.vue";

// The drawing surface of one `vision.object` node of the test case, in the place of the canvas:
// the definition screenshot of the node with its components on it, and the list of the
// components next to it. Each finished gesture on the surface and each action of the list is one
// step of the undo list of the editor.

const props = defineProps<{
  editor: TestcaseEditor;
  graph: GraphRef;
  node: string;
  /** A run goes on: the picture and the list are shown, not changed. */
  readOnly: boolean;
}>();
const emit = defineEmits<{ close: []; refused: [message: string] }>();

const { t } = useTranslation();
const shots = inject(TESTCASE_SCREENSHOTS);
const listId = useId();
const root = useTemplateRef("root");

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
/** The next click on the picture sets the interaction point of the selected component. */
const settingPoint = ref(false);
const listShown = ref(true);
/** The picture as the surface loaded it, for the thumbnails. */
const image = shallowRef<HTMLImageElement>();
const found = computed(() => model.value.graph(props.graph)?.node(props.node));
const components = computed(() => (found.value === undefined ? null : componentsOf(found.value)));
const screenshot = computed(() => {
  const id = found.value?.screenshot_id;
  return id === undefined ? undefined : shots?.byId.value.get(id);
});
const create = computed(() => newImageComponent(props.node));

function run(...commands: Command[]): void {
  if (commands.length === 0) return;
  const result = props.editor.execute(...commands);
  if (!result.ok) emit("refused", result.message);
}

function changed(next: readonly VisionComponent[]): void {
  const node = found.value;
  if (node === undefined || next === components.value) return;
  run({
    type: "update_node",
    graph: props.graph,
    node: node.id,
    changes: { config: { ...node.config, components: next } },
  });
}

/** The keyboard goes to the picture, which draws a new component on free space. */
function focusPicture(): void {
  void nextTick(() =>
    root.value?.querySelector<HTMLElement>('[data-test="vision-surface"]')?.focus(),
  );
}

/** Does what a row of the list or its key asks for the component at `index`. */
function act(action: ListAction, index: number): void {
  const all = components.value;
  const shot = screenshot.value;
  if (props.readOnly || all === null || shot === undefined) return;
  const picture = { width: shot.width, height: shot.height };
  const id = all[index]?.id;
  switch (action) {
    case "new":
      focusPicture();
      return;
    case "point":
      selected.value = id;
      settingPoint.value = true;
      focusPicture();
      return;
    case "click":
    case "type": {
      const graph = model.value.graph(props.graph);
      const commands = action === "click" ? clickHereCommands : typeHereCommands;
      if (graph !== undefined) run(...commands(graph, props.node, index));
      return;
    }
    case "remove": {
      const remaining = without(all, index);
      if (remaining !== all) selected.value = undefined;
      changed(remaining);
      return;
    }
    case "remove_all":
      selected.value = undefined;
      changed([]);
      return;
    case "duplicate": {
      const copied = duplicated(all, index, props.node, picture);
      changed(copied);
      selected.value = copied[index === 0 ? 1 : index + 1]?.id;
      return;
    }
    case "image":
    case "rectangle":
    case "text":
      changed(withType(all, index, action, props.node, picture));
      return;
    case "main":
      changed(asMain(all, index, picture));
      return;
    case "pins":
      changed(withPins(all, index, all[index]?.expose_pins !== true));
      return;
  }
}

function moved(from: number, to: number): void {
  const all = components.value;
  if (!props.readOnly && all !== null) changed(reordered(all, from, to));
}

/**
 * The keys of the list, while the picture or the list has the keyboard. They do not go on to the
 * editor behind: `Ctrl+X` there is "cut".
 */
function keyPressed(event: KeyboardEvent): void {
  const key = keyOf(event);
  const action = (Object.keys(ACTION_KEYS) as ListAction[]).find(
    (listed) => ACTION_KEYS[listed] === key,
  );
  // In the filter of the list, `Ctrl+X` cuts text.
  if (action === undefined || (event.target instanceof Element && event.target.closest("input"))) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  const all = components.value ?? [];
  const index = all.findIndex((component) => component.id === selected.value);
  if (action === "new") act(action, 0);
  else if (actionsOf(all, index).includes(action)) act(action, index);
}

/** `Escape` ends the mode "set point" before the picture takes it as "back to the graph". */
function escapePressed(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !settingPoint.value) return;
  settingPoint.value = false;
  event.preventDefault();
  event.stopPropagation();
}
</script>

<template>
  <div ref="root" class="vision-editor" @keydown="keyPressed" @keydown.capture="escapePressed">
    <template v-if="screenshot !== undefined && components !== null">
      <VisionSurface
        :src="shots?.pictureOf(screenshot)"
        :size="{ width: screenshot.width, height: screenshot.height }"
        :components="components"
        :selected="selected"
        :setting-point="settingPoint"
        :read-only="readOnly"
        :label="t('vision.label', { count: components.length })"
        :create="create"
        @change="changed"
        @select="selected = $event"
        @point-set="settingPoint = false"
        @picture="image = $event"
        @close="emit('close')"
      />
      <div class="vision-editor__side">
        <button
          type="button"
          class="vision-editor__toggle"
          data-test="component-list-toggle"
          :aria-expanded="listShown"
          :aria-controls="listId"
          @click="listShown = !listShown"
        >
          {{ listShown ? t("vision.list.hide") : t("vision.list.show") }}
        </button>
        <ComponentList
          v-if="listShown"
          :id="listId"
          :components="components"
          :selected="selected"
          :image="image"
          :read-only="readOnly"
          @select="selected = $event"
          @act="act"
          @move="moved"
        />
      </div>
    </template>
    <p v-else class="vision-surface__missing" data-test="vision-missing">
      {{ screenshot === undefined ? t("vision.no_picture") : t("vision.not_readable") }}
    </p>
  </div>
</template>
