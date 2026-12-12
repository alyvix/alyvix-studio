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
  type TestCaseLocation,
} from "../host/index.js";
import { reportOf, type OpenedReport } from "../report/report.js";
import { codePinsOf, type CodePins } from "./code-pins.js";

/** How long the editor waits after the last change before the runtime checks the test case. */
export const VALIDATION_DELAY_MS = 500;

/** How long the editor waits after the last change before the host keeps a recovery copy. */
export const RECOVERY_DELAY_MS = 1000;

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
  if (answer["kind"] === "report") return { kind: "report", report: reportOf(answer) };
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
  newTestcase(): Promise<void>;
  open(): Promise<void>;
  /** Opens the report file that the last run of this window wrote. */
  openReport(path: string): Promise<void>;
  save(): Promise<void>;
  saveAs(): Promise<void>;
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
  /** A new list of Python packages: a change of the test case like one of the code. */
  changeRequirements(text: string): void;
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
        ...(location === null ? {} : { location }),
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

  function replace(
    next: TestcaseEditor,
    nextLocation: FileLocation | null,
    nextCode: CodeFiles,
    nextRequirements: string,
  ): void {
    stopListening();
    editor.value = next;
    stopListening = next.onChange(changed);
    location = nextLocation;
    hasFile.value = nextLocation !== null;
    testcaseId.value = undefined;
    code.value = nextCode;
    savedCode = nextCode;
    requirements.value = nextRequirements;
    savedRequirements = nextRequirements;
    codePins.value = [];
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
      await write(target);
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

  const open = (): Promise<void> =>
    exclusive(async () => {
      const runtime = session;
      // Asked before the file is chosen: loading changes the archive the runtime keeps.
      if (runtime === undefined || !(await mayDiscard())) return;
      const chosen = await host.testCases.pickToOpen();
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

  async function write(target: FileLocation): Promise<void> {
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
      ...(location === null ? { fresh: true } : {}),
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
    location = target;
    hasFile.value = true;
    testcaseId.value = testcaseIdOf(answer);
    name.value = await host.testCases.displayName(target);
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
    return target === null ? saveAs() : exclusive(() => write(target), saveFailed);
  };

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
    newTestcase,
    open,
    openReport,
    save,
    saveAs,
    useSession,
    viewportChanged: (graph, viewport) => viewports.set(viewportKey(graph), viewport),
    changeCode,
    changeRequirements,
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
