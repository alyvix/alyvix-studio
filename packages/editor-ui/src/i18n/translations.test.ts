// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Every sentence a component shows comes from the translation files: a component may not hold one
// itself, and every key it uses must be in the English file.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { parse, type SFCDescriptor } from "vue/compiler-sfc";
import { expect, test } from "vitest";
import english from "./en.json" with { type: "json" };

type TemplateNode = NonNullable<NonNullable<SFCDescriptor["template"]>["ast"]>["children"][number];

// The node types of the Vue template compiler that matter here.
const ELEMENT = 1;
const TEXT = 2;
const ATTRIBUTE = 6;

// Attributes that people read or hear: labels, titles, help, messages.
const VISIBLE_ATTRIBUTE = /^(label|title|placeholder|alt|aria-.+|.+-(text|label|message|title))$/;
const LETTER = /\p{L}/u;
const SENTENCE = /\p{L}+\s+\p{L}/u;
// `t("key")` and `$t("key")`, in the script and in the template.
const TRANSLATION_CALL = /(?<![\w.])\$?t\(\s*(?:(["'])([^"']*)\1)?/g;

const sourceFolder = join(import.meta.dirname, "..");

function hasKey(key: string): boolean {
  let value: unknown = english;
  for (const part of key.split(".")) {
    value =
      typeof value === "object" && value !== null
        ? (value as Record<string, unknown>)[part]
        : undefined;
  }
  return typeof value === "string";
}

function templateProblems(nodes: readonly TemplateNode[]): string[] {
  return nodes.flatMap((node): string[] => {
    if (node.type === TEXT) {
      return LETTER.test(node.content) ? [`text in the template: "${node.content.trim()}"`] : [];
    }
    if (node.type !== ELEMENT) return [];
    const attributes = node.props.flatMap((prop) =>
      prop.type === ATTRIBUTE &&
      VISIBLE_ATTRIBUTE.test(prop.name) &&
      LETTER.test(prop.value?.content ?? "")
        ? [`attribute ${prop.name}: "${prop.value?.content ?? ""}"`]
        : [],
    );
    return [...attributes, ...templateProblems(node.children)];
  });
}

function scriptProblems(code: string): string[] {
  const problems: string[] = [];
  const visit = (node: ts.Node): void => {
    const literal =
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node);
    if (literal && SENTENCE.test(node.text)) {
      problems.push(`sentence in the script: "${node.text}"`);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("component.ts", code, ts.ScriptTarget.Latest, true));
  return problems;
}

/** What is wrong with the strings of one component. */
function problemsOf(source: string): string[] {
  const { descriptor } = parse(source);
  const problems = [
    ...templateProblems(descriptor.template?.ast?.children ?? []),
    ...scriptProblems(descriptor.scriptSetup?.content ?? ""),
    ...scriptProblems(descriptor.script?.content ?? ""),
  ];
  for (const [, , key] of source.matchAll(TRANSLATION_CALL)) {
    if (key === undefined) problems.push("a translation key that is not written out");
    else if (!hasKey(key)) problems.push(`a key missing from en.json: ${key}`);
  }
  return problems;
}

test("the check finds hard-coded sentences and missing keys", () => {
  const component = `
<script setup lang="ts">
const status = ref("Starting the runtime");
const name = computed(() => t(keyOf(status)));
</script>
<template>
  <h1>Alyvix Studio</h1>
  <cv-text-input label="Python" :helper-text="$t('settings.runtime.python_help')" />
  <p>{{ $t("settings.nothing") }} {{ $t("app.title") }}</p>
</template>`;
  expect(problemsOf(component)).toEqual([
    'text in the template: "Alyvix Studio"',
    'attribute label: "Python"',
    'sentence in the script: "Starting the runtime"',
    "a translation key that is not written out",
    "a key missing from en.json: settings.nothing",
  ]);
});

test("components show only translated sentences, with keys of the English file", () => {
  const components = readdirSync(sourceFolder, { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".vue"),
  );
  expect(components.length, "no component found: the search is broken").toBeGreaterThan(0);
  const problems = components.flatMap((file) =>
    problemsOf(readFileSync(join(sourceFolder, file), "utf8")).map(
      (problem) => `${file}: ${problem}`,
    ),
  );
  expect(problems).toEqual([]);
});
