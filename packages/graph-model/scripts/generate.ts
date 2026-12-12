// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Writes src/generated/ from the specification in the runtime repository (the submodule
// alyvix-alpha). With --check it writes nothing and fails when the files on disk differ from what
// the pinned specification gives.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { compile, type JSONSchema } from "json-schema-to-typescript";
import { format, resolveConfig } from "prettier";

const packageRoot = resolve(import.meta.dirname, "..");
const repositoryRoot = resolve(packageRoot, "../..");
const specRoot = join(repositoryRoot, "alyvix-alpha", "alyvix", "spec");
const generatedFolder = join(packageRoot, "src", "generated");

// The schemas the model needs, with the name of the TypeScript type of each whole document.
const documentTypes: Record<string, string> = {
  "testcase.schema.json": "Testcase",
  "layout.schema.json": "Layout",
  "node-descriptor.schema.json": "NodeDescriptorFile",
  "screenshots-index.schema.json": "ScreenshotsIndex",
};
const schemaFiles = ["common.schema.json", "report.schema.json", ...Object.keys(documentTypes)];

// What a session gives for a report file: the member `report` of the answer to `load`. It is a
// part of the schema of the session protocol, and is kept here as a schema of its own.
const reportContentFile = "report-content.schema.json";
const reportContentType = "ReportContent";

// Definitions whose default name would hide a global type or say too little.
const definitionTypes: Record<string, Record<string, string>> = {
  "testcase.schema.json": { function: "TestcaseFunction" },
  "node-descriptor.schema.json": { descriptor: "NodeDescriptor" },
  "report.schema.json": {
    run: "ReportRun",
    span: "ReportSpan",
    step: "ReportStep",
    value: "ReportValue",
    log: "ReportLog",
  },
};

const header = [
  "// SPDX-FileCopyrightText: 2026 Alan Pipitone",
  "// SPDX-License-Identifier: GPL-3.0-or-later",
  "",
  "// Generated from alyvix-alpha/alyvix/spec by packages/graph-model/scripts/generate.ts. Do not edit:",
  "// run `npm run generate --workspace @alyvix/graph-model` after the specification changes.",
  "",
].join("\n");

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

/**
 * Rewrites a schema into the form the type generator understands. Only the copy given to the
 * generator changes; validation uses the schemas as they are.
 */
function forTypeGenerator(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(forTypeGenerator);
  if (!isObject(value)) return value;
  const copy: JsonObject = {};
  for (const [key, child] of Object.entries(value)) copy[key] = forTypeGenerator(child);
  // Draft 2020-12 tuples: the generator reads only the older items/additionalItems form.
  if ("prefixItems" in copy) {
    copy["additionalItems"] = copy["items"] ?? true;
    copy["items"] = copy["prefixItems"];
    delete copy["prefixItems"];
  }
  // A schema with only annotations accepts any value; the generator would make it an object.
  const keys = Object.keys(copy);
  if (keys.length > 0 && keys.every((key) => key === "description" || key === "title")) {
    copy["tsType"] = "unknown";
  }
  return copy;
}

function schemasForTypes(schemas: ReadonlyMap<string, JsonObject>): Map<string, JsonObject> {
  const prepared = new Map<string, JsonObject>();
  for (const [file, schema] of schemas) {
    const copy = forTypeGenerator(schema) as JsonObject;
    const typeName = file === reportContentFile ? reportContentType : documentTypes[file];
    if (typeName !== undefined) copy["title"] = typeName;
    const definitions = copy["$defs"];
    for (const [name, typeNameOfDefinition] of Object.entries(definitionTypes[file] ?? {})) {
      const definition = isObject(definitions) ? definitions[name] : undefined;
      if (!isObject(definition)) throw new Error(`${file} has no definition "${name}"`);
      definition["title"] = typeNameOfDefinition;
    }
    prepared.set(file, copy);
  }
  return prepared;
}

async function generateTypes(schemas: ReadonlyMap<string, JsonObject>): Promise<string> {
  const prepared = schemasForTypes(schemas);
  // References between the schema files are served from memory, never from the network.
  const localSchemas = {
    order: 1,
    canRead: (file: { url: string }) => prepared.has(basename(file.url)),
    read: (file: { url: string }) => JSON.stringify(prepared.get(basename(file.url))),
  };
  const parts: string[] = [];
  const documents = { ...documentTypes, [reportContentFile]: reportContentType };
  for (const [file, typeName] of Object.entries(documents)) {
    const schema = prepared.get(file);
    if (schema === undefined) throw new Error(`${file} is missing`);
    parts.push(
      await compile(schema as JSONSchema, typeName, {
        bannerComment: "",
        cwd: join(specRoot, "schemas"),
        format: false,
        $refOptions: { resolve: { file: false, http: false, local: localSchemas } },
      }),
    );
  }
  return header + parts.join("\n");
}

/** The scalar types of the type system, read from the dataType pattern of common.schema.json. */
function scalarTypes(common: JsonObject): string[] {
  const definitions = common["$defs"];
  const dataType = isObject(definitions) ? definitions["dataType"] : undefined;
  const pattern = isObject(dataType) ? dataType["pattern"] : undefined;
  const scalars = typeof pattern === "string" ? /^\^\(\?:\(\?:([a-z|]+)\)\|/.exec(pattern) : null;
  if (scalars?.[1] === undefined) {
    throw new Error("the dataType pattern of common.schema.json has an unknown form");
  }
  return scalars[1].split("|");
}

function generateData(schemas: ReadonlyMap<string, JsonObject>): string {
  const common = schemas.get("common.schema.json");
  if (common === undefined) throw new Error("common.schema.json is missing");
  const nodeFiles = readdirSync(join(specRoot, "nodes"))
    .filter((name) => name.endsWith(".json"))
    .sort();
  const files = nodeFiles.map((name) => {
    const file = readJson(join(specRoot, "nodes", name));
    const nodes = isObject(file) ? file["nodes"] : undefined;
    if (!Array.isArray(nodes)) throw new Error(`nodes/${name} has no list of nodes`);
    return file as JsonObject;
  });
  const descriptors = files.flatMap((file) => file["nodes"] as unknown[]);
  const nodeTypes = descriptors.map((descriptor) =>
    isObject(descriptor) ? String(descriptor["id"]) : "",
  );
  const blank = join(specRoot, "fixtures", "testcases", "minimal");
  const quoted = (values: readonly string[]): string =>
    values.map((value) => JSON.stringify(value)).join(" | ");
  return [
    header,
    'import type { Schema } from "@cfworker/json-schema";',
    'import type { Layout, NodeDescriptorFile, Testcase } from "./spec-types.js";',
    "",
    "/** The schemas that validate the documents the model reads. */",
    `export const specSchemas: readonly Schema[] = ${JSON.stringify([...schemas.values()])};`,
    "",
    "/** The scalar types of the type system; lists and maps hold one of them. */",
    `export const scalarTypes: readonly string[] = ${JSON.stringify(scalarTypes(common))};`,
    "",
    "/** The node types described in spec/nodes. */",
    `export type BuiltinNodeType = ${quoted(nodeTypes)};`,
    "",
    "/** The files of spec/nodes, in the order of their names: each holds the descriptors of one category. */",
    `export const builtinNodeFiles: readonly NodeDescriptorFile[] = ${JSON.stringify(files)};`,
    "",
    "/** The smallest valid test case (fixtures/testcases/minimal): a new test case starts as this. */",
    `export const blankTestcase: Testcase = ${JSON.stringify(readJson(join(blank, "testcase.json")))};`,
    `export const blankLayout: Layout = ${JSON.stringify(readJson(join(blank, "layout.json")))};`,
    "",
  ].join("\n");
}

/** The schema of the member `report` of the answer to `load`, with an `$id` next to the others. */
function reportContentSchema(common: JsonObject): JsonObject {
  const protocol = readJson(join(specRoot, "schemas", "session-protocol.schema.json"));
  let part: unknown = protocol;
  for (const key of ["$defs", "result:load", "properties", "report"]) {
    part = isObject(part) ? part[key] : undefined;
  }
  const id = common["$id"];
  if (!isObject(part) || typeof id !== "string") {
    throw new Error("the answer to load of the session protocol has no member report");
  }
  return { $id: id.replace("common.schema.json", reportContentFile), ...part };
}

async function main(): Promise<number> {
  const check = process.argv.includes("--check");
  const schemas = new Map<string, JsonObject>();
  for (const file of schemaFiles) {
    const schema = readJson(join(specRoot, "schemas", file));
    if (!isObject(schema)) throw new Error(`${file} is not a JSON object`);
    schemas.set(file, schema);
  }
  schemas.set(reportContentFile, reportContentSchema(schemas.get("common.schema.json") ?? {}));

  const outputs = new Map<string, string>([
    [join(generatedFolder, "spec-types.ts"), await generateTypes(schemas)],
    [join(generatedFolder, "spec-data.ts"), generateData(schemas)],
  ]);

  const stale: string[] = [];
  for (const [path, source] of outputs) {
    const options = await resolveConfig(path);
    const formatted = await format(source, { ...options, filepath: path });
    const name = relative(repositoryRoot, path);
    if (!check) {
      mkdirSync(generatedFolder, { recursive: true });
      writeFileSync(path, formatted, "utf8");
      console.log(`wrote ${name}`);
      continue;
    }
    if (!existsSync(path) || readFileSync(path, "utf8") !== formatted) stale.push(name);
  }

  if (stale.length > 0) {
    console.error(
      `These generated files do not match the pinned specification: ${stale.join(", ")}.\n` +
        "Run `npm run generate --workspace @alyvix/graph-model` and commit the result.",
    );
    return 1;
  }
  if (check) console.log("The generated files match the pinned specification.");
  return 0;
}

process.exitCode = await main();
