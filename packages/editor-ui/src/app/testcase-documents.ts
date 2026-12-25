// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// A test case as the runtime session gives and takes it (`load`, `save`, `validate`): its code
// files, the problems the runtime finds, its screenshots. Nothing here keeps state, so every host
// of a runtime session uses it: the editor, and the tool server without a window.

import {
  screenshotsOf,
  TestcaseModel,
  type DefinitionScreenshot,
  type Testcase,
} from "@alyvix/graph-model";
import { HostError, type JsonObject, type JsonValue, type RuntimeSession } from "../host/index.js";
import { reportOf, type OpenedReport } from "../report/report.js";

/** The code files of a test case, by their path in the archive (for example `code/n7.py`). */
export type CodeFiles = Readonly<Record<string, string>>;

/** The file a new code node starts with, by node type: code that the runtime takes as it is. */
const STARTER_CODE: Readonly<Record<string, string>> = {
  "code.python": [
    "from alyvix import node",
    "",
    "",
    "@node",
    "def run(ctx):",
    '    """Runs when the flow reaches this node."""',
    "",
  ].join("\n"),
  "code.script": '"""Runs when the flow reaches this node."""\n',
};

/** The file of a node: a Python file of `code` itself. The modules of `code/lib` are shared. */
const NODE_FILE = /^code\/[^/]+\.py$/;

/**
 * The code files that the test case has now, from the ones the editor keeps. A code node without
 * a file gets a starter file: a code node that was just added is not a problem of the test case.
 * The file of a node that is gone, or that is no code node any more, is left out: the editor
 * keeps it, so that an undo brings the node back with its code, but it is not saved, not run and
 * not shown in the IDE.
 */
export function testcaseCode(
  testcase: Pick<Testcase, "graphs" | "functions">,
  code: CodeFiles,
): CodeFiles {
  const ofNodes: Record<string, string> = {};
  for (const graph of [...Object.values(testcase.graphs), ...Object.values(testcase.functions)]) {
    for (const node of graph.nodes) {
      const starter = STARTER_CODE[node.type];
      const path = `code/${node.id}.py`;
      if (starter !== undefined) ofNodes[path] = code[path] ?? starter;
    }
  }
  const shared = Object.entries(code).filter(([path]) => !NODE_FILE.test(path));
  return { ...ofNodes, ...Object.fromEntries(shared) };
}

/** One finding of the validation of the runtime: `problem` of the session protocol. */
export interface Problem {
  readonly severity: "error" | "warning";
  readonly code: string;
  readonly message: string;
  /** `main`, `fail`, `exit` or the id of a function. */
  readonly graph?: string | undefined;
  readonly node?: string | undefined;
  readonly pin?: string | undefined;
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** The problems in an answer of the runtime. An item of another shape is left out. */
export function problemsOf(value: JsonValue | undefined): Problem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Problem[] => {
    if (!isObject(item)) return [];
    const { severity, code, message } = item;
    if (severity !== "error" && severity !== "warning") return [];
    if (typeof code !== "string" || typeof message !== "string") return [];
    return [
      {
        severity,
        code,
        message,
        graph: text(item["graph"]),
        node: text(item["node"]),
        pin: text(item["pin"]),
      },
    ];
  });
}

export function codeFilesOf(value: JsonValue | undefined): CodeFiles {
  if (!isObject(value) || !Object.values(value).every((file) => typeof file === "string")) {
    throw new HostError("protocol_error", "The Alyvix runtime sent code files Studio cannot read.");
  }
  return value as Record<string, string>;
}

/** The documents follow their schemas, so they are JSON. */
export function asJson(document: object): JsonObject {
  return document as JsonObject;
}

/** A screenshot as `save` takes it: the id of one of the file, or a new picture with its file. */
export function sentScreenshot({
  id,
  path,
  context,
  control_rect,
}: DefinitionScreenshot): JsonObject {
  if (path === undefined) return { id };
  return asJson({ id, path, context, ...(control_rect === undefined ? {} : { control_rect }) });
}

/**
 * The screenshots of the editor after a save: each one that was sent becomes the entry that the
 * file has now, or goes when the runtime left it out; one added while the file was written stays.
 */
export function savedScreenshots(
  current: readonly DefinitionScreenshot[],
  sent: readonly DefinitionScreenshot[],
  stored: readonly DefinitionScreenshot[],
): DefinitionScreenshot[] {
  const sentIds = new Set(sent.map(({ id }) => id));
  const storedById = new Map(stored.map((screenshot) => [screenshot.id, screenshot]));
  return current.flatMap((screenshot) =>
    sentIds.has(screenshot.id) ? (storedById.get(screenshot.id) ?? []) : [screenshot],
  );
}

export type Opened =
  | {
      readonly kind: "testcase";
      readonly model: TestcaseModel;
      readonly code: CodeFiles;
      /** The list of Python packages; empty when the file has none. */
      readonly requirements: string;
      readonly problems: Problem[];
      /** The identity of the test case (`testcase_id` of its manifest). */
      readonly testcaseId: string | undefined;
    }
  | { readonly kind: "report"; readonly report: OpenedReport };

/** Asks the runtime to open a file. Throws a HostError, or a DocumentError for documents that are not valid. */
export async function loadFile(
  session: Pick<RuntimeSession, "request">,
  path: string,
): Promise<Opened> {
  const answer = await session.request("load", { path });
  if (answer["kind"] === "report") {
    return {
      kind: "report",
      report: { ...reportOf(answer), path, testcaseId: testcaseIdOf(answer) },
    };
  }
  return {
    kind: "testcase",
    model: TestcaseModel.load(answer["testcase"], answer["layout"]).withScreenshots(
      screenshotsOf(answer["screenshots"]),
    ),
    code: codeFilesOf(answer["code"]),
    requirements: text(answer["requirements"]) ?? "",
    problems: problemsOf(answer["problems"]),
    testcaseId: testcaseIdOf(answer),
  };
}

/** The identity of the test case in an answer of `load` or `save`. */
export function testcaseIdOf(answer: JsonObject): string | undefined {
  const manifest = answer["manifest"];
  return isObject(manifest) ? text(manifest["testcase_id"]) : undefined;
}
