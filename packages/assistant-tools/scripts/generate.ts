// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Writes src/generated/tool-schemas.ts: every tool with its description and the JSON Schema of its
// input. The edit tools come from the type `Command` of graph-model, the other tools from the
// interface `ToolInputs`; the descriptions are the comments of the two types. With --check it
// writes nothing and fails when the file on disk differs from what the types give.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { format, resolveConfig } from "prettier";
import { createGenerator, type Schema } from "ts-json-schema-generator";

const packageRoot = resolve(import.meta.dirname, "..");
const repositoryRoot = resolve(packageRoot, "../..");
const commandsFile = join(repositoryRoot, "packages", "graph-model", "src", "commands.ts");
const inputsFile = join(packageRoot, "src", "inputs.ts");
const generatedFile = join(packageRoot, "src", "generated", "tool-schemas.ts");

// A screenshot is made by a capture of the runtime, with its picture: a command alone would name
// a picture that does not exist.
const commandsLeftOut = new Set(["add_screenshot"]);

const header = [
  "// SPDX-FileCopyrightText: 2026 Alan Pipitone",
  "// SPDX-License-Identifier: GPL-3.0-or-later",
  "",
  "// Generated from packages/graph-model/src/commands.ts and src/inputs.ts by",
  "// packages/assistant-tools/scripts/generate.ts. Do not edit: run",
  "// `npm run generate --workspace @alyvix/assistant-tools` after one of the two files changes.",
  "",
].join("\n");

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

async function main(): Promise<number> {
  const tools = [...otherTools(), ...commandTools()];
  const names = new Set(tools.map((tool) => tool.name));
  if (names.size !== tools.length) throw new Error("Two tools have the same name.");

  const source =
    header +
    'import type { GeneratedTool } from "../definitions.js";\n\n' +
    `export const generatedTools: readonly GeneratedTool[] = ${JSON.stringify(tools)};\n`;
  const options = await resolveConfig(generatedFile);
  const formatted = await format(source, { ...options, filepath: generatedFile });
  const name = relative(repositoryRoot, generatedFile);

  if (!process.argv.includes("--check")) {
    writeFileSync(generatedFile, formatted, "utf8");
    console.log(`wrote ${name}`);
    return 0;
  }
  if (!existsSync(generatedFile) || readFileSync(generatedFile, "utf8") !== formatted) {
    console.error(
      `${name} does not match the commands and the tool inputs.\n` +
        "Run `npm run generate --workspace @alyvix/assistant-tools` and commit the result.",
    );
    return 1;
  }
  console.log("The generated tool schemas match the commands and the tool inputs.");
  return 0;
}

process.exitCode = await main();
