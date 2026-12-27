<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import {
  applyCommand,
  nodeName,
  type Command,
  type GraphRef,
  type TestcaseEditor,
  type TestcaseModel,
} from "@alyvix/graph-model";
import { useTranslation } from "i18next-vue";
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from "vue";
import { keyOf } from "../app/shortcuts.js";
import type { Viewport } from "../app/views.js";
import { HostError, type JsonObject, type RuntimeSession } from "../host/index.js";
import { TESTCASE_SCREENSHOTS } from "../screenshots/screenshots.js";
import {
  ACTION_KEYS,
  actionsOf,
  asMain,
  duplicated,
  reordered,
  withPins,
  withPresetsAgain,
  withType,
  type ListAction,
} from "./component-list.js";
import ComponentList from "./ComponentList.vue";
import {
  clickHereCommands,
  componentsOf,
  lostConnections,
  newImageComponent,
  typeHereCommands,
  type VisionComponent,
} from "./components.js";
import ComponentSettings from "./ComponentSettings.vue";
import PictureSources from "./PictureSources.vue";
import { without, type Rect } from "./surface.js";
import { boxesOf, notWhole, testOutcomeOf, type TestOutcome } from "./vision-session.js";
import VisionSurface from "./VisionSurface.vue";

// The drawing surface of one `vision.object` node of the test case, in the place of the canvas:
// the definition screenshot of the node with its components on it, the list of the components
// next to it and the settings of the selected one. Each finished gesture on the surface, each
// action of the list and each setting is one step of the undo list of the editor. A change that
// would take a connection away from the node (a sub that is no longer a text loses the text it
// read) is asked first: nothing is removed without the user saying so. With a runtime the picture
// gets the proposals of the rectangle finder, and "test now" tries the components before the test
// case is saved.

const props = withDefaults(
  defineProps<{
    editor: TestcaseEditor;
    graph: GraphRef;
    node: string;
    /** A run goes on: the picture and the list are shown, not changed. */
    readOnly: boolean;
    /** The runtime session; without one there are no proposals and no "test now". */
    session?: RuntimeSession | undefined;
    /** A browser is open (a run that waits, a recording): "test now" can look at its page. */
    browserOpen?: boolean;
    /** No run is running: "test now" is offered. */
    testable?: boolean;
    /** A picture can be asked now: no run goes on, and no other picture is on its way. */
    canTakePicture?: boolean;
    /** A recording or the inspector has a browser open: its page gives the picture. */
    pageForPicture?: boolean;
    /** That browser is the one of the inspector, which can be closed from here. */
    pageClosable?: boolean;
    /** The address the test case starts at, for a browser that opens for the picture. */
    address?: string;
    /** Where a run will differ from the picture: one sentence for each difference. */
    warnings?: readonly string[];
    /** Where the user left the picture of a node. */
    viewportOf?: (graph: GraphRef, node: string) => Viewport | undefined;
  }>(),
  {
    session: undefined,
    browserOpen: false,
    testable: false,
    canTakePicture: false,
    pageForPicture: false,
    pageClosable: false,
    address: "",
    warnings: () => [],
    viewportOf: () => undefined,
  },
);
const emit = defineEmits<{
  close: [];
  refused: [message: string];
  /** The node wants a new picture: of the open page, or from a run of the test case up to it. */
  "take-picture": [from: "page" | "run"];
  /** A browser at this address, to take the picture from its page. */
  "open-page": [url: string];
  "close-page": [];
  /** A quiet line for the status bar; empty when there is nothing to say. */
  notice: [message: string];
  /** The place or zoom of the picture changed. */
  viewport: [graph: GraphRef, viewport: Viewport, node: string];
}>();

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
/** The user chooses where another picture comes from; without a picture it is always asked. */
const choosing = ref(false);
/** The picture as the surface loaded it, for the thumbnails. */
const image = shallowRef<HTMLImageElement>();
/** The boxes that the rectangle finder of the runtime proposes on the picture. */
const suggestions = shallowRef<readonly Rect[]>([]);
/** What the last "test now" found, and whether it looked at the picture or at the page. */
const tested = shallowRef<TestOutcome & { readonly onPicture: boolean }>();
const testing = ref(false);
const testFailure = ref("");
const found = computed(() => model.value.graph(props.graph)?.node(props.node));
const components = computed(() => (found.value === undefined ? null : componentsOf(found.value)));
const screenshot = computed(() => {
  const id = found.value?.screenshot_id;
  return id === undefined ? undefined : shots?.byId.value.get(id);
});
const create = computed(() => newImageComponent(props.node));
const sourcesShown = computed(
  () => components.value !== null && (choosing.value || screenshot.value === undefined),
);
// The node got its picture: the choice is made.
watch(
  () => found.value?.screenshot_id,
  () => (choosing.value = false),
);
const selectedIndex = computed(
  () => components.value?.findIndex((component) => component.id === selected.value) ?? -1,
);
/** The settings of the selected component are open next to the list. */
const settingsShown = computed(() => listShown.value && selectedIndex.value >= 0);
const outside = computed(() =>
  screenshot.value === undefined || components.value === null
    ? undefined
    : notWhole(components.value, screenshot.value),
);
const matchesOnPicture = computed(() =>
  tested.value?.onPicture === true
    ? [...tested.value.matches.values()].flatMap(({ found: seen, rect }) =>
        seen && rect !== undefined ? [rect] : [],
      )
    : [],
);
const canTest = computed(
  () => props.session !== undefined && props.testable && (components.value?.length ?? 0) > 0,
);
const testSummary = computed(() => {
  if (testing.value) return t("vision.test.running");
  if (testFailure.value !== "") return testFailure.value;
  const outcome = tested.value;
  if (outcome === undefined) return "";
  return outcome.found
    ? t("vision.test.found", { duration: Math.round(outcome.durationMs) })
    : t("vision.test.not_found");
});

function run(...commands: Command[]): void {
  if (commands.length === 0) return;
  const result = props.editor.execute(...commands);
  if (!result.ok) emit("refused", result.message);
}

/** A change that waits for the answer of the user: it takes these connections away. */
const question = shallowRef<{
  readonly commands: readonly Command[];
  readonly lost: readonly { readonly pin: string; readonly node: string }[];
}>();
/** Grows when the user keeps things as they are: the settings show the old values again. */
const kept = ref(0);
const questionId = useId();

/**
 * Asks before a change of the components that would take connections away: an output of this
 * node that the change removes, and the node it is connected to, in the words of the user. False
 * when the change takes nothing away (or the editor would refuse it anyway): there is no question
 * then, and the caller makes the change.
 */
function asked(commands: readonly Command[]): boolean {
  const before = model.value.graph(props.graph);
  if (before === undefined) return false;
  let after = model.value;
  for (const command of commands) {
    const outcome = applyCommand(after, command, props.editor.options);
    if (!outcome.ok) return false;
    after = outcome.model;
  }
  const lost = lostConnections(before, after.graph(props.graph), props.node).map(({ pin, to }) => {
    const other = before.node(to);
    return {
      pin: pin.replaceAll("_", " "),
      node: other === undefined ? to : nodeName(before, other),
    };
  });
  if (lost.length === 0) return false;
  question.value = { commands, lost };
  void nextTick(() =>
    root.value?.querySelector<HTMLElement>('[data-test="vision-connections-keep"]')?.focus(),
  );
  return true;
}

/** The answer to the question: make the change with what it removes, or leave everything. */
function answer(change: boolean): void {
  const waiting = question.value;
  question.value = undefined;
  if (waiting === undefined) return;
  if (change) run(...waiting.commands);
  else kept.value += 1;
  focusPicture();
}

function updated(next: readonly VisionComponent[]): Command[] {
  const node = found.value;
  if (node === undefined || next === components.value) return [];
  return [
    {
      type: "update_node",
      graph: props.graph,
      node: node.id,
      changes: { config: { ...node.config, components: next } },
    },
  ];
}

/** The node uses a screenshot that the test case already has; its old one stays in the list. */
function reuse(id: string): void {
  if (props.readOnly) return;
  run({
    type: "update_node",
    graph: props.graph,
    node: props.node,
    changes: { screenshot_id: id },
  });
}

function changed(next: readonly VisionComponent[]): void {
  const commands = updated(next);
  if (!asked(commands)) run(...commands);
}

/** A gesture on the picture: a rectangle with a preset whose box changed takes it again. */
function drawn(next: readonly VisionComponent[]): void {
  const shot = screenshot.value;
  changed(shot === undefined ? next : withPresetsAgain(components.value ?? [], next, shot));
}

/** A change of the settings; false when the node refused it, so the field says so. */
function written(next: readonly VisionComponent[]): boolean {
  const commands = updated(next);
  if (props.readOnly || commands.length === 0) return false;
  // With a question the field is not wrong: the question says what the change removes.
  return asked(commands) || props.editor.execute(...commands).ok;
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
  // In the filter of the list and in the settings, the keys edit text.
  const onPictureOrList =
    event.target instanceof Element &&
    event.target.closest('[data-test="vision-surface"], [data-test="component-list"]') !== null;
  if (action === undefined || !onPictureOrList) return;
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

/** The proposals of the rectangle finder for the picture; undefined when there are none. */
async function proposals(
  session: RuntimeSession,
  shot: NonNullable<typeof screenshot.value>,
): Promise<readonly Rect[] | undefined> {
  if (shots === undefined) return undefined;
  try {
    const answer = await session.request("vision.suggest", {
      image_path: await shots.fileOf(shot),
      scaling_factor: shot.context.device_scale_factor,
    });
    return boxesOf(answer);
  } catch (error) {
    // No proposals: drawing by hand always works.
    if (!(error instanceof HostError)) throw error;
    return undefined;
  }
}

watch(
  [() => props.session, screenshot],
  async ([session, shot], _before, onCleanup) => {
    let wanted = true;
    onCleanup(() => (wanted = false));
    suggestions.value = [];
    if (shot === undefined) {
      emit("notice", "");
      return;
    }
    const boxes = session === undefined ? undefined : await proposals(session, shot);
    if (!wanted) return;
    suggestions.value = boxes ?? [];
    emit("notice", boxes === undefined ? t("vision.no_proposals") : "");
  },
  { immediate: true },
);

/**
 * "Test now": one look for the components as the editor has them, not saved, on the picture of
 * the node or on the page of the open browser. The templates are cut from the picture.
 */
async function test(onPicture: boolean): Promise<void> {
  const session = props.session;
  const shot = screenshot.value;
  const node = found.value;
  if (session === undefined || shot === undefined || node === undefined || shots === undefined) {
    return;
  }
  testing.value = true;
  testFailure.value = "";
  tested.value = undefined;
  try {
    const picture = await shots.fileOf(shot);
    const answer = await session.request("vision.test", {
      config: (node.config ?? {}) as JsonObject,
      definition_path: picture,
      ...(onPicture && {
        image_path: picture,
        scaling_factor: shot.context.device_scale_factor,
      }),
    });
    const outcome = testOutcomeOf(answer);
    // The node changed meanwhile: the answer is about components it no longer has.
    if (found.value !== node) return;
    if (outcome === undefined) testFailure.value = t("vision.unreadable");
    else tested.value = { ...outcome, onPicture };
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    if (found.value !== node) return;
    testFailure.value = error.message;
    // The test could not use one component: its settings open, where the user puts it right.
    const about = error.data?.["component_id"];
    if (typeof about === "string" && components.value?.some(({ id }) => id === about) === true) {
      selected.value = about;
    }
  } finally {
    testing.value = false;
  }
}

// The next change of the node clears what the last test found, and a question about a change of
// the node as it was.
watch(found, () => {
  tested.value = undefined;
  testFailure.value = "";
  question.value = undefined;
});

onBeforeUnmount(() => emit("notice", ""));
</script>

<template>
  <div ref="root" class="vision-editor" @keydown="keyPressed" @keydown.capture="escapePressed">
    <div
      v-if="screenshot !== undefined && components !== null"
      class="vision-editor__parts"
      :class="{ 'vision-editor__parts--folded': !listShown }"
    >
      <VisionSurface
        :inert="sourcesShown || question !== undefined"
        :src="shots?.pictureOf(screenshot)"
        :size="{ width: screenshot.width, height: screenshot.height }"
        :components="components"
        :selected="selected"
        :suggestions="suggestions"
        :setting-point="settingPoint"
        :show-range="settingsShown"
        :matches="matchesOnPicture"
        :read-only="readOnly"
        :label="t('vision.label', { count: components.length })"
        :create="create"
        :start="viewportOf(graph, node)"
        @viewport="emit('viewport', graph, $event, node)"
        @change="drawn"
        @select="selected = $event"
        @point-set="settingPoint = false"
        @picture="image = $event"
        @close="emit('close')"
      />
      <div class="vision-editor__side" :inert="sourcesShown || question !== undefined">
        <div class="vision-editor__tools">
          <cv-button
            kind="secondary"
            size="sm"
            data-test="vision-change-picture"
            :disabled="readOnly"
            @click="choosing = true"
          >
            {{ t("vision.change_picture") }}
          </cv-button>
          <template v-if="canTest">
            <cv-button
              kind="secondary"
              size="sm"
              data-test="vision-test"
              :disabled="testing"
              @click="test(true)"
            >
              {{ t("vision.test.picture") }}
            </cv-button>
            <cv-button
              v-if="browserOpen"
              kind="secondary"
              size="sm"
              data-test="vision-test-page"
              :disabled="testing"
              @click="test(false)"
            >
              {{ t("vision.test.page") }}
            </cv-button>
          </template>
          <p class="vision-editor__result" role="status" data-test="vision-test-result">
            {{ testSummary }}
          </p>
        </div>
        <ul
          v-if="warnings.length > 0"
          class="vision-editor__warnings"
          data-test="vision-capture-warnings"
          :aria-label="t('vision.context.title')"
        >
          <li v-for="(warning, index) in warnings" :key="index">{{ warning }}</li>
        </ul>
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
          :results="tested?.matches"
          :not-whole="outside"
          @select="selected = $event"
          @act="act"
          @move="moved"
        />
        <ComponentSettings
          v-if="settingsShown"
          :key="`${selected ?? ''} ${kept}`"
          :inert="readOnly"
          :components="components"
          :index="selectedIndex"
          :picture="screenshot"
          :write="written"
        />
      </div>
    </div>
    <p v-else-if="components === null" class="vision-surface__missing" data-test="vision-missing">
      {{ t("vision.not_readable") }}
    </p>
    <div
      v-if="question !== undefined"
      class="vision-editor__question"
      role="alertdialog"
      data-test="vision-connections"
      :aria-labelledby="`${questionId}-title`"
      :aria-describedby="`${questionId}-text`"
      @keydown.esc.stop.prevent="answer(false)"
    >
      <h2 :id="`${questionId}-title`" class="vision-editor__question-title">
        {{ t("vision.connections.title") }}
      </h2>
      <div :id="`${questionId}-text`">
        <p>{{ t("vision.connections.why") }}</p>
        <ul class="vision-editor__question-list">
          <li v-for="(lost, index) in question.lost" :key="index" data-test="vision-connection">
            {{ t("vision.connections.one", lost) }}
          </li>
        </ul>
        <p>{{ t("vision.connections.undo") }}</p>
      </div>
      <div class="vision-editor__question-buttons">
        <cv-button
          kind="secondary"
          size="sm"
          data-test="vision-connections-keep"
          @click="answer(false)"
        >
          {{ t("vision.connections.keep") }}
        </cv-button>
        <cv-button kind="danger" size="sm" data-test="vision-connections-go" @click="answer(true)">
          {{ t("vision.connections.go") }}
        </cv-button>
      </div>
    </div>
    <PictureSources
      v-if="sourcesShown"
      :model="model"
      :current="screenshot?.id"
      :page-open="pageForPicture"
      :page-closable="pageClosable"
      :ready="canTakePicture && !readOnly"
      :address="address"
      @page="emit('take-picture', 'page')"
      @run="emit('take-picture', 'run')"
      @open-page="emit('open-page', $event)"
      @close-page="emit('close-page')"
      @reuse="reuse"
      @back="choosing = false"
    />
  </div>
</template>
