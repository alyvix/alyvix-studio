// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The open test case: opening, saving and checking it through the runtime session. The editor
// never reads or writes an archive itself; the runtime does (`load`, `save`, `validate`).

import {
  DocumentError,
  screenshotsOf,
  TestcaseEditor,
  TestcaseModel,
  type DefinitionScreenshot,
  type Testcase,
  type GraphRef,
  type Layout,
} from "@alyvix/graph-model";
import { ref, shallowRef, type Ref, type ShallowRef } from "vue";
import {
  HostError,
  type FoundRecoveryCopy,
  type HostBridge,
  type JsonObject,
  type JsonValue,
  type Disposable,
  type RuntimeSession,
  type ServerCopy,
  type ServerExecution,
  type TestCaseLocation,
} from "../host/index.js";
import { reportOf, type OpenedReport } from "../report/report.js";
import { codePinsOf, type CodePins } from "./code-pins.js";
import { notesOf, type ConversionNote } from "./conversion.js";

/** How long the editor waits after the last change before the runtime checks the test case. */
export const VALIDATION_DELAY_MS = 500;

/** How long the editor waits after the last change before the host keeps a recovery copy. */
export const RECOVERY_DELAY_MS = 1000;

/** The runtime could not use a path: the user gets its sentence and what to do about it. */
const FILE_REFUSALS: ReadonlySet<string> = new Set(["file_not_found", "file_not_readable"]);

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

/**
 * The code files, with a starter file for every code node that has none: a code node that was
 * just added is not a problem of the test case.
 */
export function withStarterCode(
  testcase: Pick<Testcase, "graphs" | "functions">,
  code: CodeFiles,
): CodeFiles {
  const added: Record<string, string> = {};
  for (const graph of [...Object.values(testcase.graphs), ...Object.values(testcase.functions)]) {
    for (const node of graph.nodes) {
      const starter = STARTER_CODE[node.type];
      const path = `code/${node.id}.py`;
      if (starter !== undefined && code[path] === undefined) added[path] = starter;
    }
  }
  return { ...added, ...code };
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

/** The place and zoom of a canvas, as `layout.json` keeps them. */
export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/** A translated sentence by its key in `en.json`. */
export type Translate = (key: string, values?: Record<string, string>) => string;

type FileLocation = Extract<TestCaseLocation, { kind: "file" }>;

/** Someone else saved the test case on the server after the revision the editor started from. */
export interface ServerConflict {
  /** ISO 8601. */
  readonly savedAt: string;
  /** Missing when the server does not know who. */
  readonly savedBy?: string;
}

/**
 * What the user does about a conflict: save the changes on top of the newer revision, open the
 * newer revision (the changes are lost), save the changes in a file of this computer, or nothing
 * for now.
 */
export type ConflictChoice = "mine" | "theirs" | "local" | "cancel";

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

/** The graph a problem, or a span of a run, names, when the test case has it. */
export function graphOfProblem(
  problem: Partial<Problem>,
  model: TestcaseModel,
): GraphRef | undefined {
  const id = problem.graph;
  if (id === undefined) return undefined;
  const graph: GraphRef =
    id === "main" || id === "fail" || id === "exit"
      ? { kind: "event", id }
      : { kind: "function", id };
  return model.graph(graph) === undefined ? undefined : graph;
}

export function viewportKey(graph: GraphRef): string {
  return `${graph.kind}:${graph.id}`;
}

/** The layout of a model with the place and zoom that the canvas had on each graph. */
export function layoutWithViewports(
  model: TestcaseModel,
  viewports: ReadonlyMap<string, Viewport>,
): Layout {
  let { graphs, functions } = model.layout;
  for (const graph of model.graphs) {
    const viewport = viewports.get(viewportKey(graph.ref));
    if (viewport === undefined) continue;
    const placed = {
      // A graph without a layout is drawn in the default direction of TestcaseEditor.
      ...(graph.layout ?? { orientation: "vertical" as const, nodes: {} }),
      viewport: { x: viewport.x, y: viewport.y, zoom: viewport.zoom },
    };
    if (graph.ref.kind === "event") graphs = { ...graphs, [graph.ref.id]: placed };
    else functions = { ...functions, [graph.ref.id]: placed };
  }
  return { ...model.layout, graphs, functions };
}

function codeFilesOf(value: JsonValue | undefined): CodeFiles {
  if (!isObject(value) || !Object.values(value).every((file) => typeof file === "string")) {
    throw new HostError("protocol_error", "The Alyvix runtime sent code files Studio cannot read.");
  }
  return value as Record<string, string>;
}

/** The documents follow their schemas, so they are JSON. */
function asJson(document: object): JsonObject {
  return document as JsonObject;
}

/** A screenshot as `save` takes it: the id of one of the file, or a new picture with its file. */
function sentScreenshot({ id, path, context, control_rect }: DefinitionScreenshot): JsonObject {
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
export async function loadFile(session: RuntimeSession, path: string): Promise<Opened> {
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
function testcaseIdOf(answer: JsonObject): string | undefined {
  const manifest = answer["manifest"];
  return isObject(manifest) ? text(manifest["testcase_id"]) : undefined;
}

export interface TestcaseFile {
  readonly editor: ShallowRef<TestcaseEditor>;
  /** The name of the test case: its file name, or a name for a new one. */
  readonly name: Ref<string>;
  /** The test case has changes that are not saved. */
  readonly modified: Ref<boolean>;
  /** The test case was opened from a file or saved into one: the runtime keeps that file. */
  readonly hasFile: Ref<boolean>;
  /**
   * The identity of the test case, from its file; undefined for a test case that was not opened
   * or saved since it was made or restored. The vault keeps its secret parameters under it.
   */
  readonly testcaseId: Ref<string | undefined>;
  /** A runtime is there: files can be opened and saved, and the test case is checked. */
  readonly hasRuntime: Ref<boolean>;
  /** Opening or saving is going on. */
  readonly busy: Ref<boolean>;
  /** Why the last opening or saving failed, as a sentence for the user; empty when it did not. */
  readonly failure: Ref<string>;
  /** The code files of the test case, by their path in the archive. */
  readonly code: ShallowRef<CodeFiles>;
  /** The list of Python packages that the code imports (`requirements.txt`); empty for none. */
  readonly requirements: Ref<string>;
  /**
   * The report of a run that the user looks at; undefined when none is open. It lies over the
   * test case, which stays as it is: closing the report (setting this to undefined) shows it again.
   */
  readonly report: ShallowRef<OpenedReport | undefined>;
  /** What the last validation found. */
  readonly problems: ShallowRef<readonly Problem[]>;
  /** The pins of the `code.python` nodes as their files have them, from the last validation. */
  readonly codePins: ShallowRef<readonly CodePins[]>;
  /** Why the last validation could not be done; empty when it was done. */
  readonly validationFailure: Ref<string>;
  /**
   * The test case of a server that is open: Save sends it there as a new revision. Undefined for
   * a file of this computer or a new test case.
   */
  readonly server: ShallowRef<ServerCopy | undefined>;
  /** A save to the server found a newer revision there; undefined once the user chose. */
  readonly conflict: ShallowRef<ServerConflict | undefined>;
  newTestcase(): Promise<void>;
  /** Opens the file that the user chooses, or `location`: a file dropped on the editor. */
  open(location?: TestCaseLocation): Promise<void>;
  /** Opens the report file that the last run of this window wrote. */
  openReport(path: string): Promise<void>;
  /**
   * Opens a run of the server of the open test case in the report player: the host downloads it as
   * a report file. `panel` is the tab of the panels in front. Rejects with the HostError of the
   * host, for the dialog to show.
   */
  openServerRun(runId: string, panel?: OpenedReport["panel"]): Promise<void>;
  /** Closes the report; the file of a run of a server goes with it. */
  closeReport(): void;
  save(): Promise<void>;
  saveAs(): Promise<void>;
  /**
   * Opens a test case of a server, after the question about unsaved changes; with `edit` the
   * host takes its editing lease. False when nothing was opened. Rejects with the HostError of the
   * host, for the dialog to show: `lease_held` says who edits it, and it can be opened read-only.
   */
  openFromServer(profile: string, testcaseId: string, edit: boolean): Promise<boolean>;
  /**
   * Sends the test case to a server as a new test case named `name`, and goes on with it there.
   * `newIdentity` sends a copy with an identity of its own, for a test case that the server
   * already has. Rejects with the HostError of the host; `testcase_exists` has the identity of
   * the file as `testcaseId` in its `data`.
   */
  saveToServer(profile: string, name: string, newIdentity: boolean): Promise<boolean>;
  /**
   * Sends the test case to a server as the new head revision of the test case `testcaseId` that
   * the server has, on top of its head `headId`, and goes on with it there; with `name` that test
   * case is renamed first. Rejects with the HostError of the host (`lease_held`, `head_changed`,
   * `name_taken`).
   */
  saveAsRevision(
    profile: string,
    testcaseId: string,
    headId: string,
    name: string | undefined,
  ): Promise<boolean>;
  /** The newer revision of the server that `conflict` is about. Rejects with a HostError. */
  newerRevision(): Promise<TestcaseModel>;
  /** Changes how the server runs the open test case; resolves with the warnings of the server. */
  setExecution(execution: ServerExecution): Promise<readonly string[]>;
  /** Does what the user chose about `conflict`. */
  resolveConflict(choice: ConflictChoice): Promise<void>;
  /**
   * The runtime to use from now on; undefined while there is none. A new runtime gets the file of
   * the test case: the promise resolves once it has it.
   */
  useSession(session: RuntimeSession | undefined): Promise<void>;
  /** Remembers where the canvas of a graph is, to write it into `layout.json` when saving. */
  viewportChanged(graph: GraphRef, viewport: Viewport): void;
  /**
   * A new text of a code file, typed in the code view or saved by the IDE of the user: like any
   * change, the test case is not saved, and it is checked and kept in the recovery copy. It is no
   * step of the undo list of the graphs.
   */
  changeCode(file: string, text: string): void;
  /** Takes a code file out of the test case: a change like a new text. */
  removeCode(file: string): void;
  /** A new list of Python packages: a change of the test case like one of the code. */
  changeRequirements(text: string): void;
  /**
   * The notes of the conversion when the test case on screen was imported from a script, for as
   * long as it stays the one on screen (also once saved); undefined for any other test case.
   */
  readonly conversion: ShallowRef<readonly ConversionNote[] | undefined>;
  /**
   * Imports a script that the user chose or dropped: the runtime converts it (`convert`), with
   * `asScript` into one node that runs it as it is, and the editor shows the result as a new test
   * case that is not saved. The question about unsaved changes comes once the script could be
   * converted; a script that cannot leaves the open test case as it is, and the reason in
   * `failure`.
   */
  importScript(script: TestCaseLocation, asScript: boolean): Promise<void>;
  /**
   * Saves the test case when it has changes or no file, then asks the host to install the packages
   * of its list. False when nothing was asked, because the test case was not saved (the reason is
   * in `failure`). Rejects with the HostError of `RuntimeSession.installPackages`.
   */
  installPackages(): Promise<boolean>;
  /** Ends the install of the packages that is going on. */
  cancelInstall(): Promise<void>;
  /**
   * Gives the code files to the IDE of the user, which opens `file` at `line`; from then on what
   * the IDE saves comes back as a change of the code. Nothing happens for a test case without a
   * file: the host would write into the folder of the test case it loaded last. Rejects with a
   * HostError.
   */
  openInIde(file: string, line: number): Promise<void>;
  /**
   * Opens the changes that an earlier session did not save, as changes that are not saved yet.
   * The host then keeps them as the copy of this editor and forgets the old copy. `cancelled`:
   * the user kept the open test case; `not_valid`: the changes do not form a valid test case.
   */
  restore(copy: FoundRecoveryCopy): Promise<"restored" | "cancelled" | "not_valid">;
  dispose(): void;
}

/** The test case of the editor, on a new test case until the user opens a file. */
export function useTestcaseFile(host: HostBridge, t: Translate): TestcaseFile {
  const editor = shallowRef(new TestcaseEditor(TestcaseModel.blank()));
  const name = ref(t("file.untitled"));
  const modified = ref(false);
  const hasFile = ref(false);
  const testcaseId = ref<string>();
  const hasRuntime = ref(false);
  const busy = ref(false);
  const failure = ref("");
  const report = shallowRef<OpenedReport>();
  const problems = shallowRef<readonly Problem[]>([]);
  const codePins = shallowRef<readonly CodePins[]>([]);
  const validationFailure = ref("");
  const server = shallowRef<ServerCopy>();
  const conflict = shallowRef<ServerConflict>();
  const conversion = shallowRef<readonly ConversionNote[]>();

  let session: RuntimeSession | undefined;
  let codeListener: Disposable | undefined;
  let location: FileLocation | null = null;
  const code = shallowRef<CodeFiles>({});
  /** The code files as the file has them; each change makes a new object. */
  let savedCode = code.value;
  const requirements = ref("");
  let savedRequirements = "";
  const viewports = new Map<string, Viewport>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let keepTimer: ReturnType<typeof setTimeout> | undefined;
  let validations = 0;
  /**
   * Restored changes of a file whose screenshots the editor has not read yet: until it has, a
   * save leaves the screenshots of the file as they are.
   */
  let indexWanted = false;

  function followModified(): void {
    const unsaved =
      editor.value.isModified ||
      code.value !== savedCode ||
      requirements.value !== savedRequirements;
    if (unsaved === modified.value) return;
    modified.value = unsaved;
    // The question before the window closes is a help: a host that cannot ask loses nothing else.
    host.testCases.setUnsavedChanges(unsaved).catch(() => undefined);
  }

  function changed(): void {
    followModified();
    validateSoon();
    clearTimeout(keepTimer);
    keepTimer = setTimeout(() => void keep(), RECOVERY_DELAY_MS);
  }

  /** Gives the host a copy of the test case while it has changes; true when the host kept it. */
  async function keep(): Promise<boolean> {
    if (!modified.value) return false;
    const model = editor.value.model;
    try {
      await host.recovery.keep({
        name: name.value,
        // The copy of a test case of a server does not outlive the editor.
        ...(location === null || server.value !== undefined ? {} : { location }),
        testcase: asJson(model.testcase),
        layout: asJson(layoutWithViewports(model, viewports)),
        code: withStarterCode(model.testcase, code.value),
        requirements: requirements.value,
      });
      return true;
    } catch (error) {
      // The copy is a safety net: without it the test case on screen is still there.
      if (!(error instanceof HostError)) throw error;
      return false;
    }
  }

  let stopListening = editor.value.onChange(changed);

  /** The test case of a server goes on, or ends: then the host ends its lease and its copy. */
  function useServer(next: ServerCopy | undefined): void {
    if (server.value !== undefined && next === undefined) {
      // The lease ends by itself on the server when the host cannot end it.
      host.servers.closeTestcase().catch(() => undefined);
    }
    server.value = next;
    conflict.value = undefined;
  }

  function replace(
    next: TestcaseEditor,
    nextLocation: FileLocation | null,
    nextCode: CodeFiles,
    nextRequirements: string,
    nextServer?: ServerCopy,
  ): void {
    stopListening();
    editor.value = next;
    stopListening = next.onChange(changed);
    location = nextLocation;
    hasFile.value = nextLocation !== null;
    useServer(nextServer);
    testcaseId.value = undefined;
    code.value = nextCode;
    savedCode = nextCode;
    requirements.value = nextRequirements;
    savedRequirements = nextRequirements;
    codePins.value = [];
    conversion.value = undefined;
    indexWanted = false;
    viewports.clear();
    followModified();
  }

  function validateSoon(): void {
    clearTimeout(timer);
    timer = setTimeout(() => void validate(), VALIDATION_DELAY_MS);
  }

  async function validate(): Promise<void> {
    const runtime = session;
    if (runtime === undefined) return;
    const mine = ++validations;
    try {
      const answer = await runtime.request("validate", {
        testcase: asJson(editor.value.model.testcase),
        code: withStarterCode(editor.value.model.testcase, code.value),
        requirements: requirements.value,
      });
      if (mine !== validations) return;
      problems.value = problemsOf(answer["problems"]);
      codePins.value = codePinsOf(answer["code_pins"]);
      validationFailure.value = "";
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      if (mine === validations) validationFailure.value = error.message;
    }
  }

  /**
   * Gives the open file to the runtime again. A runtime keeps the archive it loaded last, and
   * `save` takes from it what the JSON documents do not hold (screenshots, the identity of the
   * test case): it must be the archive of the test case on screen. The screenshots that the file
   * has, when it could be read.
   */
  async function reloadInRuntime(
    runtime: RuntimeSession,
  ): Promise<DefinitionScreenshot[] | undefined> {
    if (location === null) return undefined;
    try {
      const answer = await runtime.request("load", { path: location.path });
      return screenshotsOf(answer["screenshots"]);
    } catch (error) {
      // The file may be gone, or be something else now; saving still writes the documents.
      if (error instanceof HostError || error instanceof DocumentError) return undefined;
      throw error;
    }
  }

  /** The screenshots of the file, for restored changes that do not know them yet. */
  function takeIndex(index: DefinitionScreenshot[] | undefined): void {
    if (!indexWanted || index === undefined) return;
    indexWanted = false;
    editor.value.replaceScreenshots(index);
  }

  /** True when there is nothing to lose: no changes, or the user saved them or gave them up. */
  async function mayDiscard(): Promise<boolean> {
    if (!modified.value) return true;
    const answer = await host.testCases.askAboutChanges();
    if (answer !== "save") return answer === "discard";
    const target = location ?? (await host.testCases.pickToSave(name.value));
    if (target?.kind !== "file") return false;
    try {
      if (server.value !== undefined && target === location) await sendToServer(target, false);
      else await write(target);
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      failure.value = saveFailed(error.message);
      return false;
    }
    // Without a runtime nothing was written, and a change made meanwhile is not in the file.
    return !modified.value;
  }

  /** Runs one file action at a time; a failure becomes a sentence for the user. */
  async function exclusive(
    action: () => Promise<void>,
    failed: (reason: string) => string,
  ): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    failure.value = "";
    try {
      await action();
    } catch (error) {
      if (error instanceof DocumentError) failure.value = t("file.not_valid");
      else if (error instanceof HostError) failure.value = failed(error.message);
      else throw error;
    } finally {
      busy.value = false;
    }
  }

  const openFailed = (reason: string): string => t("file.open_failed", { reason });
  const saveFailed = (reason: string): string => t("file.save_failed", { reason });

  const newTestcase = (): Promise<void> =>
    exclusive(async () => {
      if (!(await mayDiscard())) return;
      replace(new TestcaseEditor(TestcaseModel.blank()), null, {}, "");
      name.value = t("file.untitled");
      problems.value = [];
      validateSoon();
    }, openFailed);

  const openReport = (path: string): Promise<void> =>
    exclusive(async () => {
      if (session === undefined) return;
      const opened = await loadFile(session, path);
      if (opened.kind === "report") report.value = opened.report;
    }, openFailed);

  /** The report on screen is a run of a server, whose file the host keeps until it closes. */
  let serverReport = false;

  const openServerRun = async (runId: string, panel?: OpenedReport["panel"]): Promise<void> => {
    await guarded(async () => {
      const runtime = session;
      if (runtime === undefined) return false;
      const path = await host.servers.openRun(runId);
      let opened: Opened;
      try {
        opened = await loadFile(runtime, path);
      } catch (error) {
        // The runtime keeps a file that the editor refused: it gets the open one back.
        if (error instanceof DocumentError) await reloadInRuntime(runtime);
        await host.servers.closeRun().catch(() => undefined);
        throw error;
      }
      if (opened.kind !== "report") {
        // The runtime took the file for its test case: it gets the one of the window back.
        await reloadInRuntime(runtime);
        await host.servers.closeRun().catch(() => undefined);
        throw new HostError("not_valid", t("server.runs.not_a_report"));
      }
      report.value = { ...opened.report, panel };
      serverReport = true;
      return true;
    });
  };

  function closeReport(): void {
    report.value = undefined;
    if (!serverReport) return;
    serverReport = false;
    // A file that stays goes when the window closes or Studio ends.
    host.servers.closeRun().catch(() => undefined);
  }

  const open = (given?: TestCaseLocation): Promise<void> =>
    exclusive(async () => {
      const runtime = session;
      // Asked before the file is chosen: loading changes the archive the runtime keeps.
      if (runtime === undefined || !(await mayDiscard())) return;
      const chosen = given ?? (await host.testCases.pickToOpen());
      if (chosen?.kind !== "file") return;
      let opened: Opened;
      try {
        opened = await loadFile(runtime, chosen.path);
      } catch (error) {
        // The runtime keeps a file that the editor refused: it gets the open one back.
        if (error instanceof DocumentError) await reloadInRuntime(runtime);
        throw error;
      }
      if (opened.kind === "report") {
        // The runtime keeps the test case it had: a report is only looked at.
        report.value = opened.report;
        return;
      }
      const displayed = await host.testCases.displayName(chosen);
      replace(new TestcaseEditor(opened.model), chosen, opened.code, opened.requirements);
      testcaseId.value = opened.testcaseId;
      name.value = displayed;
      problems.value = opened.problems;
      validationFailure.value = "";
      // The answer of `load` has no pins of the code: a validation gives them.
      validateSoon();
    }, openFailed);

  const importScript = (script: TestCaseLocation, asScript: boolean): Promise<void> =>
    exclusive(
      async () => {
        const runtime = session;
        if (runtime === undefined || script.kind !== "file") return;
        let answer: JsonObject;
        try {
          answer = await runtime.request("convert", {
            path: script.path,
            ...(asScript ? { as_script: true } : {}),
          });
        } catch (error) {
          if (!(error instanceof HostError) || !FILE_REFUSALS.has(error.code)) throw error;
          throw new HostError(error.code, t("import.check_file", { reason: error.message }));
        }
        let model: TestcaseModel;
        try {
          model = TestcaseModel.load(answer["testcase"], answer["layout"]);
        } catch (error) {
          if (!(error instanceof DocumentError)) throw error;
          throw new HostError("not_valid", t("import.not_valid"));
        }
        const files = codeFilesOf(answer["code"]);
        // `convert` changes nothing in the runtime, so the question can wait until here.
        if (!(await mayDiscard())) return;
        const displayed = await host.testCases.displayName(script);
        const converted = new TestcaseEditor(model);
        // A new test case that is not saved yet: the user saves it where they want.
        converted.markUnsaved();
        replace(converted, null, files, "");
        conversion.value = notesOf(answer["notes"]);
        name.value = displayed;
        problems.value = problemsOf(answer["problems"]);
        validationFailure.value = "";
        validateSoon();
      },
      (reason) => t("import.failed", { reason }),
    );

  /**
   * Writes the test case into `target`. `upload` then sends the file to a server: the test case
   * counts as saved only once it is there, and goes on as the test case of the server that
   * `upload` gives. Any other write ends the test case of a server. `newIdentity` gives the file
   * an identity of its own.
   */
  async function write(
    target: FileLocation,
    {
      upload,
      newIdentity = false,
    }: {
      /** Gets the identity of the file that was written. */
      upload?: (written: string | undefined) => Promise<ServerCopy>;
      newIdentity?: boolean;
    } = {},
  ): Promise<void> {
    if (session === undefined) return;
    const current = editor.value;
    const model = current.model;
    const files = code.value;
    const listed = requirements.value;
    // Every save says which screenshots the file has from now on; without the list the file
    // keeps the ones it has.
    const sent = indexWanted ? undefined : model.screenshots;
    const answer = await session.request("save", {
      path: target.path,
      testcase: asJson(model.testcase),
      layout: asJson(layoutWithViewports(model, viewports)),
      code: withStarterCode(model.testcase, files),
      // An empty list takes `requirements.txt` out of the file.
      requirements: listed,
      ...(sent === undefined ? {} : { screenshots: sent.map(sentScreenshot) }),
      // A new test case has an identity of its own and nothing of the last file loaded: no
      // picture, no file that a step sends.
      ...(location === null ? { fresh: true } : newIdentity ? { new_identity: true } : {}),
    });
    let stored: DefinitionScreenshot[];
    try {
      stored = screenshotsOf(answer["screenshots"]);
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      throw new HostError(
        "protocol_error",
        "The Alyvix runtime sent screenshots Studio cannot read.",
      );
    }
    const written = testcaseIdOf(answer);
    const copy = await upload?.(written);
    location = target;
    hasFile.value = true;
    testcaseId.value = written;
    useServer(copy);
    name.value = copy?.testcase.name ?? (await host.testCases.displayName(target));
    // A change made while the file was written is not in the file.
    if (current.model === model) current.markSaved();
    if (code.value === files) savedCode = files;
    if (requirements.value === listed) savedRequirements = listed;
    // The new pictures are in the file now: a later save keeps them by their id.
    current.replaceScreenshots(
      sent === undefined ? stored : savedScreenshots(current.model.screenshots, sent, stored),
    );
    indexWanted = false;
    followModified();
  }

  const saveAs = (): Promise<void> =>
    exclusive(async () => {
      if (session === undefined) return;
      const chosen = await host.testCases.pickToSave(name.value);
      if (chosen?.kind === "file") await write(chosen);
    }, saveFailed);

  const save = (): Promise<void> => {
    const target = location;
    if (target === null) return saveAs();
    return exclusive(
      () => (server.value === undefined ? write(target) : sendToServer(target, false)),
      saveFailed,
    );
  };

  /**
   * Saves the copy of the test case of the server and sends it there as a new revision; with
   * `onTop`, on top of the newer revision of a conflict. A conflict waits for the user's choice.
   */
  async function sendToServer(target: FileLocation, onTop: boolean): Promise<void> {
    try {
      await write(target, { upload: () => host.servers.saveTestcase(onTop) });
    } catch (error) {
      if (!(error instanceof HostError) || error.code !== "head_changed") throw error;
      const savedAt = text(error.data?.["savedAt"]) ?? "";
      const savedBy = text(error.data?.["savedBy"]);
      conflict.value = savedBy === undefined ? { savedAt } : { savedAt, savedBy };
    }
  }

  /**
   * Runs one action of the server dialogs at a time. Unlike `exclusive`, a refusal goes back to
   * the dialog, which shows it with the choices it has.
   */
  async function guarded(action: () => Promise<boolean>): Promise<boolean> {
    if (busy.value) return false;
    busy.value = true;
    failure.value = "";
    try {
      return await action();
    } catch (error) {
      if (error instanceof DocumentError) throw new HostError("not_valid", t("file.not_valid"));
      throw error;
    } finally {
      busy.value = false;
    }
  }

  /** Opens the copy of a test case of a server that the host downloads. */
  async function openServerCopy(
    runtime: RuntimeSession,
    profile: string,
    id: string,
    edit: boolean,
  ): Promise<void> {
    const copy = await host.servers.openTestcase(profile, id, edit);
    /** The host keeps only the new copy now: the test case on screen stays, without a file. */
    async function notOpened(): Promise<void> {
      await host.servers.closeTestcase().catch(() => undefined);
      if (server.value === undefined) {
        await reloadInRuntime(runtime);
        return;
      }
      server.value = undefined;
      location = null;
      hasFile.value = false;
    }
    let opened: Opened;
    try {
      opened = await loadFile(runtime, copy.path);
    } catch (error) {
      await notOpened();
      throw error;
    }
    if (opened.kind === "report") {
      await notOpened();
      throw new HostError("not_valid", t("file.not_valid"));
    }
    replace(
      new TestcaseEditor(opened.model),
      { kind: "file", path: copy.path },
      opened.code,
      opened.requirements,
      copy,
    );
    testcaseId.value = opened.testcaseId;
    name.value = copy.testcase.name;
    problems.value = opened.problems;
    validationFailure.value = "";
    validateSoon();
  }

  const openFromServer = (profile: string, id: string, edit: boolean): Promise<boolean> =>
    guarded(async () => {
      const runtime = session;
      if (runtime === undefined || !(await mayDiscard())) return false;
      await openServerCopy(runtime, profile, id, edit);
      return true;
    });

  /** Creates a test case on a server; `testcase_exists` gets the identity of the file in `data`. */
  async function create(
    profile: string,
    serverName: string,
    path: string,
    written: string | undefined,
  ): Promise<ServerCopy> {
    try {
      return await host.servers.createTestcase(profile, serverName, path);
    } catch (error) {
      const exists = error instanceof HostError && error.code === "testcase_exists";
      if (!exists || written === undefined) throw error;
      throw new HostError(error.code, error.message, { testcaseId: written });
    }
  }

  const saveToServer = (profile: string, serverName: string, newIdentity: boolean) =>
    guarded(async () => {
      if (session === undefined) return false;
      const path = await host.servers.newCopy();
      await write(
        { kind: "file", path },
        { upload: (written) => create(profile, serverName, path, written), newIdentity },
      );
      return true;
    });

  const saveAsRevision = (
    profile: string,
    id: string,
    headId: string,
    serverName: string | undefined,
  ): Promise<boolean> =>
    guarded(async () => {
      if (session === undefined) return false;
      const path = await host.servers.newCopy();
      await write(
        { kind: "file", path },
        { upload: () => host.servers.saveAsRevision(profile, id, headId, path, serverName) },
      );
      return true;
    });

  async function newerRevision(): Promise<TestcaseModel> {
    const graph = await host.servers.newerGraph();
    try {
      return TestcaseModel.load(graph.testcase, graph.layout);
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      throw new HostError("not_valid", t("server.compare.not_valid"));
    }
  }

  async function setExecution(execution: ServerExecution): Promise<readonly string[]> {
    const saved = await host.servers.setExecution(execution);
    const copy = server.value;
    if (copy !== undefined) {
      server.value = { ...copy, testcase: { ...copy.testcase, execution: saved.execution } };
    }
    return saved.warnings;
  }

  async function resolveConflict(choice: ConflictChoice): Promise<void> {
    conflict.value = undefined;
    const copy = server.value;
    const target = location;
    const runtime = session;
    if (choice === "cancel" || copy === undefined || target === null || runtime === undefined) {
      return;
    }
    if (choice === "mine") {
      await exclusive(() => sendToServer(target, true), saveFailed);
    } else if (choice === "theirs") {
      // The user chose to lose the changes: no question about them.
      const { profile, testcase } = copy;
      await exclusive(() => openServerCopy(runtime, profile, testcase.id, true), openFailed);
    } else {
      await saveAs();
    }
  }

  async function restore(copy: FoundRecoveryCopy): Promise<"restored" | "cancelled" | "not_valid"> {
    if (busy.value || !(await mayDiscard())) return "cancelled";
    let model: TestcaseModel;
    try {
      model = TestcaseModel.load(copy.testcase, copy.layout);
    } catch (error) {
      if (error instanceof DocumentError) return "not_valid";
      throw error;
    }
    const restored = new TestcaseEditor(model);
    restored.markUnsaved();
    replace(
      restored,
      copy.location?.kind === "file" ? copy.location : null,
      copy.code,
      copy.requirements ?? "",
    );
    name.value = copy.name;
    problems.value = [];
    failure.value = "";
    // The runtime takes what the documents do not hold (the screenshots) from the file, and the
    // editor learns which screenshots that is; without a runtime, when one starts.
    indexWanted = location !== null;
    if (session !== undefined) takeIndex(await reloadInRuntime(session));
    validateSoon();
    // The old copy goes only once the new one is kept. One that stays is offered again later.
    if (await keep()) {
      await host.recovery.discard().catch((error: unknown) => {
        if (!(error instanceof HostError)) throw error;
      });
    }
    return "restored";
  }

  // The host asks for a save when the user chose it in a question of the host, before closing.
  const saveRequests = host.testCases.onSaveRequested(async () => {
    await save();
    return !modified.value;
  });

  function changeCode(file: string, text: string): void {
    if (code.value[file] === text) return;
    code.value = { ...code.value, [file]: text };
    changed();
  }

  function removeCode(file: string): void {
    if (code.value[file] === undefined) return;
    code.value = Object.fromEntries(Object.entries(code.value).filter(([name]) => name !== file));
    changed();
  }

  function changeRequirements(text: string): void {
    if (requirements.value === text) return;
    requirements.value = text;
    changed();
  }

  async function installPackages(): Promise<boolean> {
    // The host installs the list of the file, as the runtime runs the file.
    if (modified.value || location === null) await save();
    const runtime = session;
    if (runtime === undefined || modified.value || location === null) return false;
    await runtime.installPackages();
    return true;
  }

  async function openInIde(file: string, line: number): Promise<void> {
    if (session === undefined || location === null) return;
    await session.openInIde(withStarterCode(editor.value.model.testcase, code.value), file, line);
  }

  async function useSession(next: RuntimeSession | undefined): Promise<void> {
    session = next;
    hasRuntime.value = next !== undefined;
    codeListener?.dispose();
    // Only a test case with a file has a workspace: a new one is not the test case of the folder.
    codeListener = next?.onCodeChanged((file, text) => {
      if (location !== null) changeCode(file, text);
    });
    if (next === undefined) return;
    takeIndex(await reloadInRuntime(next));
    void validate();
  }

  return {
    editor,
    name,
    modified,
    hasFile,
    testcaseId,
    hasRuntime,
    busy,
    failure,
    report,
    code,
    requirements,
    problems,
    codePins,
    validationFailure,
    server,
    conflict,
    newTestcase,
    open,
    openReport,
    openServerRun,
    closeReport,
    save,
    saveAs,
    openFromServer,
    saveToServer,
    saveAsRevision,
    newerRevision,
    setExecution,
    resolveConflict,
    useSession,
    viewportChanged: (graph, viewport) => viewports.set(viewportKey(graph), viewport),
    changeCode,
    removeCode,
    changeRequirements,
    conversion,
    importScript,
    installPackages,
    cancelInstall: async () => {
      await session?.cancelInstall();
    },
    openInIde,
    restore,
    dispose: () => {
      clearTimeout(timer);
      clearTimeout(keepTimer);
      stopListening();
      saveRequests.dispose();
      codeListener?.dispose();
    },
  };
}
