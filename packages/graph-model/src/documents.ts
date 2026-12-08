// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { Validator, type OutputUnit, type Schema } from "@cfworker/json-schema";
import { specSchemas } from "./generated/spec-data.js";

/** A JSON document of a test case that the model reads. */
export type DocumentName = "testcase.json" | "layout.json";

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
  const isRoot = (schema: Schema): boolean => schema.$id?.endsWith(`/${file}`) === true;
  const root = specSchemas.find(isRoot);
  if (root?.$id === undefined) {
    throw new Error(`The schema ${file} is not part of the specification.`);
  }
  if (part === undefined) {
    const validator = new Validator(root, "2020-12", false);
    for (const schema of specSchemas) {
      if (!isRoot(schema)) validator.addSchema(schema);
    }
    return validator;
  }
  const validator = new Validator({ $ref: `${root.$id}#${part}` }, "2020-12", false);
  for (const schema of specSchemas) validator.addSchema(schema);
  return validator;
}

const validators: Record<DocumentName, Validator> = {
  "testcase.json": validatorFor("testcase.schema.json"),
  "layout.json": validatorFor("layout.schema.json"),
};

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
  | "identifier";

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
