// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { Validator, type OutputUnit, type Schema } from "@cfworker/json-schema";
import { specSchemas } from "./generated/spec-data.js";

/**
 * A JSON document that the model reads: one of a test case, or `report`, what a session gives
 * for a report file (the run, its spans, its flow, its values and its log).
 */
export type DocumentName =
  "testcase.json" | "layout.json" | "assets/screenshots/index.json" | "report";

/** One reason why a document was refused, with the place in the document. */
export interface DocumentIssue {
  readonly document: DocumentName;
  /** JSON Pointer to the refused value; the empty string is the whole document. */
  readonly path: string;
  readonly message: string;
}

/** Thrown when a document does not follow its schema of the specification. */
export class DocumentError extends Error {
  override readonly name = "DocumentError";

  constructor(readonly issues: readonly DocumentIssue[]) {
    super("The test case cannot be opened because its content is not valid.");
  }
}

// The validator interprets the schemas; it never compiles code, so it also works under a
// content security policy that forbids eval.
function validatorFor(file: string, part?: string): Validator {
  const id = schemaId(file);
  if (part === undefined) {
    const root = specSchemas.find((schema) => schema.$id === id) as Schema;
    const validator = new Validator(root, "2020-12", false);
    for (const schema of specSchemas) {
      if (schema !== root) validator.addSchema(schema);
    }
    return validator;
  }
  return withSpec({ $ref: `${id}#${part}` });
}

/** The `$id` of a schema file of the specification. */
function schemaId(file: string): string {
  const id = specSchemas.find((schema) => schema.$id?.endsWith(`/${file}`) === true)?.$id;
  if (id === undefined) throw new Error(`The schema ${file} is not part of the specification.`);
  return id;
}

/** A validator of a schema that may name any schema of the specification. */
function withSpec(schema: Schema): Validator {
  const validator = new Validator(schema, "2020-12", false);
  for (const one of specSchemas) validator.addSchema(one);
  return validator;
}

const validators: Record<DocumentName, Validator> = {
  "testcase.json": validatorFor("testcase.schema.json"),
  "layout.json": validatorFor("layout.schema.json"),
  "assets/screenshots/index.json": validatorFor("screenshots-index.schema.json"),
  report: validatorFor("report-content.schema.json"),
};

/** The properties of an entry of the screenshots index in the schema of the specification. */
const indexEntry = `${schemaId("screenshots-index.schema.json")}#/$defs/screenshot/properties`;

/**
 * A definition screenshot as the editor keeps it: an entry of the index without its place in the
 * store, or a new picture of a recording with the path of its file in the session folder.
 */
const screenshotValidator = withSpec({
  type: "object",
  properties: {
    ...Object.fromEntries(
      ["id", "width", "height", "control_rect", "captured_at", "context"].map((name) => [
        name,
        { $ref: `${indexEntry}/${name}` },
      ]),
    ),
    path: { type: "string", minLength: 1 },
  },
  required: ["id", "width", "height", "context"],
  additionalProperties: false,
});

/**
 * The errors worth showing: those that no deeper error explains. "A subschema had errors" and
 * similar summaries are left out when the error they summarise is in the list.
 */
function issuesOf(document: DocumentName, errors: readonly OutputUnit[]): DocumentIssue[] {
  const seen = new Set<string>();
  const issues: DocumentIssue[] = [];
  for (const error of errors) {
    const explained = errors.some((other) =>
      other.keywordLocation.startsWith(`${error.keywordLocation}/`),
    );
    const path = error.instanceLocation.replace(/^#/, "");
    const key = `${path}\n${error.error}`;
    if (explained || seen.has(key)) continue;
    seen.add(key);
    issues.push({ document, path, message: error.error });
  }
  return issues;
}

/** A part of a document that a command changes, and checks without reading the whole document. */
export type DocumentPart =
  | "node"
  | "node_place"
  | "edge"
  | "group"
  | "group_place"
  | "function"
  | "variable"
  | "parameter"
  | "identifier"
  | "settings"
  | "screenshot";

const partsOf: Record<DocumentPart, DocumentName> = {
  node: "testcase.json",
  node_place: "layout.json",
  edge: "testcase.json",
  group: "testcase.json",
  group_place: "layout.json",
  function: "testcase.json",
  variable: "testcase.json",
  parameter: "testcase.json",
  identifier: "testcase.json",
  settings: "testcase.json",
  screenshot: "assets/screenshots/index.json",
};

const partValidators: Record<DocumentPart, Validator> = {
  node: validatorFor("testcase.schema.json", "/$defs/node"),
  node_place: validatorFor(
    "layout.schema.json",
    "/$defs/graphLayout/properties/nodes/additionalProperties",
  ),
  edge: validatorFor("testcase.schema.json", "/$defs/edge"),
  group: validatorFor("testcase.schema.json", "/$defs/group"),
  group_place: validatorFor(
    "layout.schema.json",
    "/$defs/graphLayout/properties/groups/additionalProperties",
  ),
  function: validatorFor("testcase.schema.json", "/$defs/function"),
  variable: validatorFor("testcase.schema.json", "/$defs/variable"),
  parameter: validatorFor("testcase.schema.json", "/$defs/parameter"),
  identifier: validatorFor("common.schema.json", "/$defs/identifier"),
  settings: validatorFor("testcase.schema.json", "/$defs/settings"),
  screenshot: screenshotValidator,
};

/** Validates one part of a document against its part of the schema. */
export function partIssues(part: DocumentPart, value: unknown): DocumentIssue[] {
  const result = partValidators[part].validate(value);
  return result.valid ? [] : issuesOf(partsOf[part], result.errors);
}

const locatorValidator = validatorFor("common.schema.json", "/$defs/locator");

/** Whether a value is a locator as the specification defines it. */
export function isLocator(value: unknown): boolean {
  return locatorValidator.validate(value).valid;
}

// A descriptor never changes, so the validator of its config schema is made once.
const configValidators = new WeakMap<object, Validator>();

/** Validates the config of a node against the config schema of its node type. */
export function configIssues(
  schema: Readonly<Record<string, unknown>>,
  config: unknown,
): DocumentIssue[] {
  let validator = configValidators.get(schema);
  if (validator === undefined) {
    validator = new Validator(schema as Schema, "2020-12", false);
    configValidators.set(schema, validator);
  }
  const result = validator.validate(config);
  return result.valid ? [] : issuesOf("testcase.json", result.errors);
}

/** Validates a document against its schema; returns the issues, empty when it is valid. */
export function documentIssues(document: DocumentName, value: unknown): DocumentIssue[] {
  const result = validators[document].validate(value);
  return result.valid ? [] : issuesOf(document, result.errors);
}
