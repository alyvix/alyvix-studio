// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Writes src/generated/tool-schemas.ts: every tool with its description and the JSON Schema of its
// input. The edit tools come from the type `Command` of graph-model, the other tools from the
// interface `ToolInputs`; the descriptions are the comments of the two types. Writes
// src/generated/guide.ts too: the chapters of the user guide (docs/guide), without pictures, for
// the tool read_guide. With --check it writes nothing and fails when a file on disk differs from
// what the sources give.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { format, resolveConfig } from "prettier";
import { createGenerator, type Schema } from "ts-json-schema-generator";

const packageRoot = resolve(import.meta.dirname, "..");
const repositoryRoot = resolve(packageRoot, "../..");
const commandsFile = join(repositoryRoot, "packages", "graph-model", "src", "commands.ts");
const inputsFile = join(packageRoot, "src", "inputs.ts");
const guideFolder = join(repositoryRoot, "docs", "guide");
const generatedFile = join(packageRoot, "src", "generated", "tool-schemas.ts");
const guideFile = join(packageRoot, "src", "generated", "guide.ts");

// A screenshot is made by a capture of the runtime, with its picture: a command alone would name
// a picture that does not exist.
const commandsLeftOut = new Set(["add_screenshot"]);

/** The first lines of a generated file: where it comes from, and how to make it again. */
function header(sources: string): string {
  return [
    "// SPDX-FileCopyrightText: 2026 Alan Pipitone",
    "// SPDX-License-Identifier: GPL-3.0-or-later",
    "",
    `// Generated from ${sources} by`,
    "// packages/assistant-tools/scripts/generate.ts. Do not edit: run",
    "// `npm run generate --workspace @alyvix/assistant-tools` after one of them changes.",
    "",
  ].join("\n");
}

/** The longest line about a chapter in the list of the guide. */
const MAX_SUMMARY = 240;

interface Chapter {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly sections: readonly string[];
  readonly text: string;
}

/** The chapters of the user guide, in their order; a picture says nothing to an assistant. */
function guideChapters(): Chapter[] {
  const names = readdirSync(guideFolder)
    .filter((name) => /^\d\d-[a-z0-9-]+\.md$/u.test(name))
    .sort();
  if (names.length === 0) throw new Error(`No chapter of the guide in ${guideFolder}.`);
  return names.map((name) => {
    const text = readFileSync(join(guideFolder, name), "utf8")
      .replace(/\r\n/gu, "\n")
      .split("\n")
      .filter((line) => !/^!\[[^\]]*\]\([^)]*\)\s*$/u.test(line))
      .join("\n")
      .replace(/\n{3,}/gu, "\n\n")
      .trim();
    const title = /^# (.+)$/mu.exec(text)?.[1];
    if (title === undefined) throw new Error(`The chapter ${name} has no title line "# ...".`);
    // The first paragraph that is not a title or a table says what the chapter is about.
    const paragraph =
      text
        .split("\n\n")
        .find((block) => !block.startsWith("#") && !block.startsWith("|"))
        ?.replace(/\s+/gu, " ") ?? "";
    const sections = [...text.matchAll(/^## (.+)$/gmu)].map((match) => match[1] ?? "");
    const summary =
      paragraph.length > MAX_SUMMARY ? `${paragraph.slice(0, MAX_SUMMARY - 1)}…` : paragraph;
    return { id: name.slice(0, -".md".length), title, summary, sections, text };
  });
}

interface Tool {
  readonly name: string;
  readonly kind: "command" | "other";
  readonly description: string;
  readonly inputSchema: Schema;
}

/** The schema of a type, with every type it names written in place: a tool schema stands alone. */
function schemaOf(path: string, type: string): Schema {
  return createGenerator({
    path,
    tsconfig: join(repositoryRoot, "tsconfig.json"),
    type,
    expose: "none",
    topRef: false,
    additionalProperties: false,
    skipTypeCheck: true,
  }).createSchema(type);
}

function isSchema(value: unknown): value is Schema {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function described(name: string, description: string | undefined): string {
  const text = description?.replace(/\s+/g, " ").trim() ?? "";
  if (text === "") {
    throw new Error(`The tool ${name} has no description: write a comment above it in its type.`);
  }
  return text;
}

/** One tool for each command: its input is the command without the member `type`. */
function commandTools(): Tool[] {
  const tools: Tool[] = [];
  for (const variant of schemaOf(commandsFile, "Command").anyOf ?? []) {
    if (!isSchema(variant)) throw new Error("A command is not an object type.");
    const { type, ...properties } = variant.properties ?? {};
    const name = isSchema(type) ? type.const : undefined;
    if (!isSchema(type) || typeof name !== "string") {
      throw new Error("A command has no literal `type`.");
    }
    if (commandsLeftOut.has(name)) continue;
    tools.push({
      name,
      kind: "command",
      description: described(name, type.description),
      inputSchema: {
        ...variant,
        properties,
        required: (variant.required ?? []).filter((member) => member !== "type"),
      },
    });
  }
  return tools;
}

/** One tool for each member of `ToolInputs`. */
function otherTools(): Tool[] {
  const members = schemaOf(inputsFile, "ToolInputs").properties ?? {};
  return Object.entries(members).map(([name, member]) => {
    if (!isSchema(member)) throw new Error(`The input of the tool ${name} is not an object type.`);
    const { description, ...schema } = member;
    return {
      name,
      kind: "other",
      description: described(name, description),
      // A tool without input is `Record<string, never>`, which the generator writes in a longer way.
      inputSchema:
        schema.properties === undefined ? { type: "object", additionalProperties: false } : schema,
    };
  });
}

/**
 * A schema whose tuples (`items` as a list, the form of draft 7) are arrays of their one item
 * type; `minItems` and `maxItems` keep the length. Some providers of assistants refuse a request
 * with a list in `items` (Z.ai answers 400). The tuples of the tools are pairs of strings, so the
 * check of an input loses nothing; a tuple of different types stops the generation.
 */
function withoutTuples(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutTuples);
  if (!isSchema(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, member]) => [
      key,
      key === "items" && Array.isArray(member) ? oneItem(member) : withoutTuples(member),
    ]),
  );
}

function oneItem(items: readonly unknown[]): unknown {
  const types = new Set(
    items.map((item) => {
      if (!isSchema(item)) throw new Error("An item of a tuple is not a schema.");
      // The name of a place says nothing about its type.
      const type = Object.entries(item).filter(([key]) => key !== "title" && key !== "description");
      return JSON.stringify(withoutTuples(Object.fromEntries(type)));
    }),
  );
  const [type] = types;
  if (type === undefined || types.size !== 1) {
    throw new Error(
      `A tuple of a tool has items of different types (${[...types].join(", ")}): some providers refuse such a schema. Use an object type instead.`,
    );
  }
  return JSON.parse(type) as unknown;
}

async function main(): Promise<number> {
  const tools = [...otherTools(), ...commandTools()].map((tool) => ({
    ...tool,
    inputSchema: withoutTuples(tool.inputSchema),
  }));
  const names = new Set(tools.map((tool) => tool.name));
  if (names.size !== tools.length) throw new Error("Two tools have the same name.");

  const outputs: ReadonlyArray<readonly [string, string]> = [
    [
      generatedFile,
      header("packages/graph-model/src/commands.ts and src/inputs.ts") +
        'import type { GeneratedTool } from "../definitions.js";\n\n' +
        `export const generatedTools: readonly GeneratedTool[] = ${JSON.stringify(tools)};\n`,
    ],
    [
      guideFile,
      header("docs/guide/*.md") +
        'import type { GuideChapter } from "../guide.js";\n\n' +
        `export const guideChapters: readonly GuideChapter[] = ${JSON.stringify(guideChapters())};\n`,
    ],
  ];

  let exitCode = 0;
  for (const [file, source] of outputs) {
    const options = await resolveConfig(file);
    const formatted = await format(source, { ...options, filepath: file });
    const name = relative(repositoryRoot, file);
    if (!process.argv.includes("--check")) {
      writeFileSync(file, formatted, "utf8");
      console.log(`wrote ${name}`);
    } else if (!existsSync(file) || readFileSync(file, "utf8") !== formatted) {
      console.error(
        `${name} does not match its sources.\n` +
          "Run `npm run generate --workspace @alyvix/assistant-tools` and commit the result.",
      );
      exitCode = 1;
    }
  }
  if (exitCode === 0 && process.argv.includes("--check")) {
    console.log("The generated files match the commands, the tool inputs and the guide.");
  }
  return exitCode;
}

process.exitCode = await main();
