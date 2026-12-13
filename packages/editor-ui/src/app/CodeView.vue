<!--
SPDX-FileCopyrightText: 2026 Alan Pipitone
SPDX-License-Identifier: GPL-3.0-or-later
-->
<script setup lang="ts">
import "./code-view.css";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { python as pythonLanguage } from "@codemirror/lang-python";
import { syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { useTranslation } from "i18next-vue";
import { onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from "vue";
import { HostError } from "../host/index.js";
import type { CodePins } from "./code-pins.js";
import {
  breakpointGutter,
  breakpointLines,
  cursorLine,
  smallestChange,
  toggledBreakpoint,
  withBreakpoints,
} from "./code-editor.js";
import { shownKey } from "../platform.js";
import { actionOf, type Shortcuts } from "./shortcuts.js";

// The code of one code node, in a tab of its own. The text is the one of the test case: each
// change goes to the test case at once, and the text editor keeps its own undo. A click in the
// gutter, or the key of the settings, sets a breakpoint on a line. A code file that is not
// Python, the settings of pytest, is plain text without breakpoints.

const props = defineProps<{
  /** The path of the file in the archive, `code/n7.py`. */
  file: string;
  /** The file is Python: its words have colors and its lines can have a breakpoint. */
  python: boolean;
  text: string;
  /** A run goes on: the code is shown, not changed. */
  readOnly: boolean;
  /** The lines with a breakpoint. */
  lines: ReadonlySet<number>;
  shortcuts: Shortcuts;
  /** The pins of the code, when the config of the node has other ones. */
  pins: CodePins | undefined;
  /** Gives the code to the IDE of the user, at a line; missing when the host has no IDE. */
  openInIde: ((line: number) => Promise<void>) | undefined;
  /** The test case has a file: only then does its code have a folder for the IDE. */
  hasFile: boolean;
}>();
const emit = defineEmits<{
  change: [text: string];
  lines: [lines: ReadonlySet<number>];
  "update-pins": [];
}>();
const { t } = useTranslation();
const helpId = useId();
const host = useTemplateRef("host");
const ideFailure = ref("");
const locked = new Compartment();
let view: EditorView | undefined;

function sameLines(left: ReadonlySet<number>, right: ReadonlySet<number>): boolean {
  return left.size === right.size && [...left].every((line) => right.has(line));
}

/** The nonce that the page allows style elements with: the text editor makes its styles so. */
function styleNonce(): string | undefined {
  const nonce = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce;
  return nonce === "" ? undefined : nonce;
}

async function giveToIde(): Promise<void> {
  if (props.openInIde === undefined || view === undefined) return;
  ideFailure.value = "";
  try {
    await props.openInIde(cursorLine(view.state));
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    ideFailure.value = t("code.ide_failed", { reason: error.message });
  }
}

onMounted(() => {
  const nonce = styleNonce();
  const parent = host.value;
  if (parent === null) return;
  view = new EditorView({
    parent,
    state: EditorState.create({
      doc: props.text,
      extensions: [
        ...(props.python ? [breakpointGutter()] : []),
        lineNumbers(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        ...(props.python ? [pythonLanguage(), syntaxHighlighting(classHighlighter)] : []),
        locked.of(EditorState.readOnly.of(props.readOnly)),
        EditorView.contentAttributes.of({
          "aria-label": t("code.label", { file: props.file }),
          "aria-describedby": helpId,
          "data-test": "code-text",
        }),
        EditorView.domEventHandlers({
          keydown: (event, editor) => {
            if (!props.python) return false;
            if (actionOf(props.shortcuts, event) !== "debug_toggle_breakpoint") return false;
            event.preventDefault();
            editor.dispatch(toggledBreakpoint(editor.state, cursorLine(editor.state)));
            return true;
          },
        }),
        EditorView.updateListener.of((update) => {
          const text = update.docChanged ? update.state.doc.toString() : props.text;
          if (text !== props.text) emit("change", text);
          if (!props.python) return;
          const lines = breakpointLines(update.state);
          if (!sameLines(lines, props.lines)) emit("lines", lines);
        }),
        ...(nonce === undefined ? [] : [EditorView.cspNonce.of(nonce)]),
      ],
    }),
  });
  if (props.python) view.dispatch(withBreakpoints(props.lines));
});

// A new text from outside (the IDE of the user): only what differs is replaced.
watch(
  () => props.text,
  (text) => {
    const current = view?.state.doc.toString();
    if (view !== undefined && current !== undefined && current !== text) {
      view.dispatch({ changes: smallestChange(current, text) });
    }
  },
);

watch(
  () => props.lines,
  (lines) => {
    if (props.python && view !== undefined && !sameLines(lines, breakpointLines(view.state))) {
      view.dispatch(withBreakpoints(lines));
    }
  },
);

watch(
  () => props.readOnly,
  (value) => view?.dispatch({ effects: locked.reconfigure(EditorState.readOnly.of(value)) }),
);

onBeforeUnmount(() => view?.destroy());
</script>

<template>
  <section class="code-view" data-test="code-view" :aria-label="t('code.label', { file })">
    <div class="code-view__bar">
      <code class="code-view__file" data-test="code-file">{{ file }}</code>
      <cv-button
        v-if="openInIde !== undefined"
        kind="ghost"
        size="sm"
        data-test="code-open-in-ide"
        :disabled="!hasFile"
        @click="giveToIde"
      >
        {{ t("code.open_in_ide") }}
      </cv-button>
      <span v-if="openInIde !== undefined && !hasFile" class="code-view__note">
        {{ t("code.save_first") }}
      </span>
      <span
        v-if="ideFailure !== ''"
        role="alert"
        class="code-view__error"
        data-test="code-ide-failure"
      >
        {{ ideFailure }}
      </span>
      <!-- What else the window offers for this file. -->
      <slot />
    </div>
    <div v-if="pins !== undefined" class="code-view__bar" data-test="code-pins-changed">
      <span>{{ t("code.pins_changed") }}</span>
      <cv-button
        kind="secondary"
        size="sm"
        data-test="code-update-pins"
        :disabled="readOnly"
        @click="emit('update-pins')"
      >
        {{ t("code.update_pins") }}
      </cv-button>
    </div>
    <p v-if="python" :id="helpId" class="code-view__note">
      {{ t("code.help", { key: shownKey(shortcuts.debug_toggle_breakpoint) }) }}
    </p>
    <p v-else :id="helpId" class="code-view__note" data-test="code-note">
      <slot name="note" />
    </p>
    <div ref="host" class="code-view__text"></div>
  </section>
</template>
