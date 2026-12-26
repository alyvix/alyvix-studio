// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The host of the tools of an assistant in a program without a window (`AssistantHost`): the
// open test case lives in a TestcaseEditor, and the runtime session starts when a tool first
// needs it. Opening and saving go through the session (`load`, `save`), as in Studio: the tool
// server never reads or writes an archive itself.

import { basename, isAbsolute, parse } from "node:path";
import {
  AssistantTools,
  type AssistantHost,
  type CodeFiles,
  type SessionTool,
  type ToolInputs,
  type ToolResult,
} from "@alyvix/assistant-tools";
import {
  DocumentError,
  screenshotsOf,
  TestcaseEditor,
  TestcaseModel,
  type GraphRef,
} from "@alyvix/graph-model";
import { HostError, type JsonObject, type JsonValue } from "@alyvix/editor-ui/host";
import {
  agreeOnProtocol,
  anchorOf,
  asJson,
  browserSettings,
  changedPins,
  codePinsOf,
  isActive,
  loadFile,
  newRun,
  problemsOf,
  recordedAction,
  restMoved,
  runEvent,
  runRefused,
  runResult,
  runStarted,
  runtimeLost,
  savedScreenshots,
  sentScreenshot,
  updatePins,
  testcaseCode,
  type Opened,
  type RecordingPlace,
  type RunState,
} from "@alyvix/editor-ui/session";
import type { FileToolInputs } from "./file-tools.js";
import type { RuntimeConnection, StartRuntime } from "./runtime.js";

export interface ToolSessionOptions {
  readonly startRuntime: StartRuntime;
  /** `inspect_page` gives the content of pages: the program was started with the switch for it. */
  readonly allowPageContent: boolean;
}

/** The open test case, with what its documents do not hold. */
interface OpenTestcase {
  readonly editor: TestcaseEditor;
  readonly tools: AssistantTools;
  /** The file it was opened from or saved into last; undefined for a new test case. */
  file: string | undefined;
  code: CodeFiles;
  /** The list of Python packages of the file (`requirements.txt`), which no tool changes. */
  readonly requirements: string;
}

const MAIN: GraphRef = { kind: "event", id: "main" };

/** The longest name the protocol takes for the test case in the report of a run. */
const MAX_NAME_LENGTH = 100;

/** Why the runtime could not start, and what to do, by the code of the HostError. */
const START_FAILURES: Readonly<Record<string, string>> = {
  runtime_not_configured:
    "The tool server does not know where the Alyvix runtime is. Install Python with the alyvix package, then enter the full path of that Python interpreter in Alyvix Studio, under Settings, Runtime.",
  runtime_not_started:
    "The Python interpreter of the Alyvix runtime could not be started. In Alyvix Studio, under Settings, Runtime, enter the full path of the Python interpreter of an environment where the alyvix package is installed.",
  runtime_closed:
    "The Python interpreter started, but the Alyvix runtime did not answer. Install the alyvix package into the environment of that interpreter, or choose an interpreter that has it in Alyvix Studio, under Settings, Runtime.",
  runtime_timeout:
    "The Python interpreter started, but the Alyvix runtime did not answer in time. Check that the alyvix package is installed in the environment of that interpreter, then try again.",
  protocol_version_not_supported:
    "This Alyvix runtime and this version of Alyvix Studio do not work together. Install the alyvix package of the same release as Alyvix Studio.",
};

function done(content: unknown): ToolResult {
  return { ok: true, content };
}

function refused(reason: string, message: string): ToolResult {
  return { ok: false, reason, message };
}

const noTestcase = refused(
  "no_testcase",
  "No test case is open. Open one with open_testcase, or start a new one with new_testcase.",
);

const testcaseChanged = refused(
  "testcase_changed",
  "A recording changed the test case meanwhile, so this change was dropped. Read the test case again before changing it.",
);

const pageContentNotAllowed = refused(
  "page_content_not_allowed",
  "The content of pages may not leave this computer: the tool server was started without the switch that allows it. Whoever set up the tool server can add --allow-page-content to its arguments, once the user agrees that the content of pages goes to the assistant.",
);

const recordingGoesOn = refused(
  "recording_going_on",
  "The user is recording into the test case. Wait until the user ends the recording in the browser.",
);

const runGoesOn = refused(
  "run_going_on",
  "A run of the test case is going on. get_run_result tells how it goes; start another one when it has ended.",
);

/** The test case files that the tool server opens and saves: a full path, ending with .alyvix. */
function notTestcaseFile(path: string): ToolResult | undefined {
  // On Windows a share makes the system sign in at another computer, and a name with a colon is a
  // stream hidden in another file: the assistant gets neither.
  if (process.platform === "win32" && (/^[\\/]{2}/.test(path) || basename(path).includes(":"))) {
    return refused(
      "not_a_local_file",
      "The tool server opens and saves only files on a drive of this computer: a network share (a path that starts with \\\\) or a name with a colon is refused. Give the path with a drive letter, for example a share that the user connected as a drive.",
    );
  }
  if (isAbsolute(path) && path.toLowerCase().endsWith(".alyvix")) return undefined;
  return refused(
    "not_a_testcase_file",
    "The tool server opens and saves only Alyvix test case files: give the full path of a file whose name ends with .alyvix.",
  );
}

/** A failure as a tool result: the message of a HostError is safe to show, anything else is not. */
function failure(error: unknown): ToolResult {
  if (error instanceof HostError) return refused(error.code, error.message);
  // The details go to the standard error of the program, never to the client.
  console.error("A tool call failed.", error);
  return refused(
    "internal_error",
    "The tool server failed to do this. Try again; when it fails again, start the tool server again.",
  );
}

/** A failure to start the runtime, with what to do about it. */
function startFailure(error: unknown): unknown {
  if (!(error instanceof HostError)) return error;
  const message = START_FAILURES[error.code];
  return message === undefined ? error : new HostError(error.code, message);
}

/** The test case of the tool server and its runtime session. */
export class ToolSession implements AssistantHost {
  private open: OpenTestcase | undefined;
  private runtime: Promise<RuntimeConnection> | undefined;
  private run: RunState | undefined;
  /** Where the nodes of the recording go; undefined while the user does not record. */
  private recording: RecordingPlace | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: ToolSessionOptions) {}

  /** Does one tool call. Calls are done one after the other, in the order they came. */
  call(name: string, input: unknown): Promise<ToolResult> {
    const result = this.queue.then(() => this.callNow(name, input));
    this.queue = result;
    return result;
  }

  /** Ends the runtime process, with what it runs. */
  async close(): Promise<void> {
    const runtime = this.runtime;
    this.runtime = undefined;
    const connection = await runtime?.catch(() => undefined);
    await connection?.close();
  }

  code(): CodeFiles {
    return this.open?.code ?? {};
  }

  writeCode(files: CodeFiles): void {
    if (this.open !== undefined) this.open.code = { ...this.open.code, ...files };
  }

  /** Never asked: the program that calls the tool server asks its user before every call. */
  review(): Promise<boolean> {
    return Promise.resolve(true);
  }

  async validate(model: TestcaseModel, code: CodeFiles): Promise<ToolResult> {
    const runtime = await this.connection();
    const answer = await runtime.request("validate", {
      testcase: asJson(model.testcase),
      code: testcaseCode(model.testcase, code),
      requirements: this.open?.requirements ?? "",
    });
    const updated = this.followCodePins(model, answer["code_pins"]);
    return done({
      problems: problemsOf(answer["problems"]),
      ...(updated.length > 0 ? { updated_pins: updated } : {}),
    });
  }

  async session(name: SessionTool, input: ToolInputs[SessionTool]): Promise<ToolResult> {
    switch (name) {
      case "run":
        return this.startRun();
      case "get_run_result":
        return this.run === undefined
          ? refused("no_run", "No run was started yet. Start one with run.")
          : done(runResult(this.run));
      case "start_recording":
        return this.startRecording(input as ToolInputs["start_recording"]);
      case "test_locator": {
        if (this.recording === undefined) return noBrowser;
        // The schema of the tool takes an object, and the client sent JSON.
        const locator = (input as ToolInputs["test_locator"]).locator as JsonObject;
        return done(await (await this.connection()).request("inspect.test_locator", { locator }));
      }
      case "inspect_page":
        if (this.recording === undefined) return noBrowser;
        return done(await (await this.connection()).request("inspect.outline", {}));
    }
  }

  private async callNow(name: string, input: unknown): Promise<ToolResult> {
    try {
      switch (name) {
        case "open_testcase":
          return await this.openFile((input as FileToolInputs["open_testcase"]).path);
        case "new_testcase":
          return this.newTestcase();
        case "save_testcase":
          return await this.save((input as FileToolInputs["save_testcase"]).path);
      }
      const open = this.open;
      if (open === undefined) return noTestcase;
      const result = await open.tools.call(name, input);
      // The change is applied at once: the client asked its user before the call.
      if ((await open.tools.settle()) === "testcase_changed") return testcaseChanged;
      return !result.ok && result.reason === "page_content_not_allowed"
        ? pageContentNotAllowed
        : result;
    } catch (error) {
      return failure(error);
    }
  }

  private replace(
    editor: TestcaseEditor,
    file: string | undefined,
    code: CodeFiles,
    requirements: string,
  ): void {
    const tools = new AssistantTools(editor, this);
    tools.autoApply = true;
    tools.pageContentAllowed = this.options.allowPageContent;
    this.open = { editor, tools, file, code, requirements };
    // The last run was a run of the test case that was open.
    this.run = undefined;
  }

  /**
   * An editor that knows the code files: a new code node never takes the id of a file that is
   * kept, and the code that comes along with a new code node becomes its file.
   */
  private editorOf(model: TestcaseModel): TestcaseEditor {
    const editor = new TestcaseEditor(model, {
      defaultOrientation: "vertical",
      codeOf: (node) => this.code()[`code/${node}.py`],
    });
    editor.onChange((_model, _adjusted, copied) =>
      this.writeCode(
        Object.fromEntries(Object.entries(copied).map(([node, text]) => [`code/${node}.py`, text])),
      ),
    );
    return editor;
  }

  private newTestcase(): ToolResult {
    if (this.recording !== undefined) return recordingGoesOn;
    this.replace(this.editorOf(TestcaseModel.blank()), undefined, {}, "");
    return done({});
  }

  private async openFile(path: string): Promise<ToolResult> {
    const notFile = notTestcaseFile(path);
    if (notFile !== undefined) return notFile;
    if (this.recording !== undefined) return recordingGoesOn;
    const runtime = await this.connection();
    let opened: Opened;
    try {
      opened = await loadFile(runtime, path);
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      // The runtime keeps the file it loaded: it gets the one of the open test case back.
      await this.reload(runtime);
      return refused(
        "not_valid",
        "The file was not opened: its test case is not valid for this version of Alyvix Studio.",
      );
    }
    if (opened.kind === "report") {
      return refused(
        "not_a_testcase",
        "This file is the report of a run, not a test case. Open the test case file that the run used.",
      );
    }
    this.replace(this.editorOf(opened.model), path, opened.code, opened.requirements);
    return done({ name: parse(path).name, problems: opened.problems });
  }

  private async save(path: string | undefined): Promise<ToolResult> {
    const open = this.open;
    if (open === undefined) return noTestcase;
    const target = path ?? open.file;
    if (target === undefined) {
      return refused(
        "no_file",
        "The test case has no file yet. Give the full path of a new .alyvix file in path.",
      );
    }
    const notFile = notTestcaseFile(target);
    if (notFile !== undefined) return notFile;
    await this.write(open, target);
    return done({ path: target });
  }

  /** Writes the test case into `target` through the runtime, which keeps that file from then on. */
  private async write(open: OpenTestcase, target: string): Promise<void> {
    const runtime = await this.connection();
    const { editor } = open;
    const model = editor.model;
    const sent = model.screenshots;
    const answer = await runtime.request("save", {
      path: target,
      testcase: asJson(model.testcase),
      layout: asJson(model.layout),
      code: testcaseCode(model.testcase, open.code),
      requirements: open.requirements,
      screenshots: sent.map(sentScreenshot),
      // A new test case has an identity of its own and nothing of the last file loaded.
      ...(open.file === undefined ? { fresh: true } : {}),
    });
    const stored = screenshotsOf(answer["screenshots"]);
    open.file = target;
    // A recorded node that came while the file was written is not in the file.
    if (editor.model === model) editor.markSaved();
    editor.replaceScreenshots(savedScreenshots(editor.model.screenshots, sent, stored));
  }

  /** Gives the runtime the file of the open test case again: `save` takes the pictures from it. */
  private async reload(runtime: RuntimeConnection): Promise<void> {
    const file = this.open?.file;
    if (file === undefined) return;
    try {
      await runtime.request("load", { path: file });
    } catch (error) {
      // The file may be gone, or be something else now; saving still writes the documents.
      if (!(error instanceof HostError)) throw error;
    }
  }

  /**
   * Writes the pins that the code of each code node has into the config of the node, as the
   * description of write_code_node says. Only for the test case of the editor: changes that wait
   * are not the test case yet. The ids of the nodes whose pins changed.
   */
  private followCodePins(model: TestcaseModel, found: JsonValue | undefined): string[] {
    const open = this.open;
    if (open === undefined || model !== open.editor.model) return [];
    const pins = codePinsOf(found);
    const changed = model.graphs.flatMap((graph) =>
      graph.nodes.flatMap((node) => {
        const code = changedPins(pins, graph.ref.id, node);
        return code === undefined ? [] : [updatePins(graph.ref, node, code)];
      }),
    );
    if (changed.length === 0 || !open.editor.execute(...changed).ok) return [];
    return changed.flatMap((command) => (command.type === "update_node" ? [command.node] : []));
  }

  private async startRun(): Promise<ToolResult> {
    const open = this.open;
    if (open === undefined) return noTestcase;
    if (isActive(this.run)) return runGoesOn;
    if (this.recording !== undefined) return recordingGoesOn;
    if (open.file === undefined) {
      return refused(
        "not_saved",
        "A run uses the file of the test case, and this one has none yet. Save it with save_testcase and a path, then start the run.",
      );
    }
    // The runtime runs the test case it loaded or saved last.
    await this.write(open, open.file);
    const runtime = await this.connection();
    this.run = newRun();
    try {
      const answer = await runtime.request("run", {
        trigger: "editor",
        testcase_name: parse(open.file).name.slice(0, MAX_NAME_LENGTH),
        arguments: {},
        headed: true,
      });
      const runId = answer["run_id"];
      if (this.run !== undefined && typeof runId === "string") {
        this.run = runStarted(this.run, runId);
      }
      return done({ run_id: runId });
    } catch (error) {
      if (this.run !== undefined) {
        this.run = runRefused(this.run, error instanceof HostError ? error.message : undefined);
      }
      throw error;
    }
  }

  private async startRecording(input: ToolInputs["start_recording"]): Promise<ToolResult> {
    const open = this.open;
    if (open === undefined) return noTestcase;
    if (this.recording !== undefined) return recordingGoesOn;
    if (isActive(this.run)) return runGoesOn;
    const ref = input.graph ?? MAIN;
    const model = open.editor.model;
    const graph = model.graph(ref);
    if (graph === undefined) {
      return refused(
        "unknown_graph",
        "The test case has no such graph. get_testcase_outline lists its graphs.",
      );
    }
    if (input.after !== undefined && graph.node(input.after) === undefined) {
      return refused("unknown_node", "This graph has no node with this id.");
    }
    const anchor = anchorOf(graph, input.after);
    if (anchor === undefined) {
      return refused(
        "no_anchor",
        "The graph has no start node to record after. Name the node that the new nodes go after in after.",
      );
    }
    const runtime = await this.connection();
    // The place is ready before the first event of the recording can come.
    this.recording = { graph: ref, anchor, replaceRest: false, groupByPage: false, ids: new Map() };
    try {
      await runtime.request("record.start", {
        ...(input.url === undefined ? {} : { url: input.url }),
        screenshots: true,
        browser: browserSettings(model),
      });
    } catch (error) {
      this.recording = undefined;
      throw error;
    }
    return done({
      after: anchor,
      note: "The browser is open. The user does the steps there and ends the recording with the button at the top of the page; each step becomes a node. Read the test case again with get_testcase_outline once the user has ended the recording.",
    });
  }

  private connection(): Promise<RuntimeConnection> {
    if (this.runtime === undefined) {
      const starting = this.startRuntime();
      this.runtime = starting;
      // A runtime that could not start is started again by the next tool that needs it.
      starting.catch(() => {
        if (this.runtime === starting) this.runtime = undefined;
      });
    }
    return this.runtime;
  }

  private async startRuntime(): Promise<RuntimeConnection> {
    let connection: RuntimeConnection;
    try {
      connection = await this.options.startRuntime({
        event: (method, params) => this.heard(method, params),
        closed: () => this.lost(),
      });
    } catch (error) {
      throw startFailure(error);
    }
    try {
      await agreeOnProtocol(connection);
    } catch (error) {
      await connection.close().catch(() => undefined);
      throw startFailure(error);
    }
    // A runtime that started again gets the file of the open test case.
    await this.reload(connection);
    return connection;
  }

  /** The runtime process ended: a run or a recording that went on is over. */
  private lost(): void {
    this.runtime = undefined;
    this.recording = undefined;
    if (this.run !== undefined) this.run = runtimeLost(this.run);
  }

  private heard(method: string, params: JsonObject): void {
    if (this.run !== undefined) this.run = runEvent(this.run, { method, params });
    if (method === "record.action") this.recorded(params);
    else if (method === "record.finished") this.recordingEnded();
  }

  /** Puts the node of a `record.action` event into the graph of the recording. */
  private recorded(params: JsonObject): void {
    const open = this.open;
    const place = this.recording;
    if (open === undefined || place === undefined) return;
    const action = recordedAction(open.editor.model, place, params);
    // An action that the commands refuse is left out; the next one goes after the last node.
    if (action !== undefined && open.editor.execute(...action.commands).ok) {
      this.recording = action.place;
    }
  }

  private recordingEnded(): void {
    const open = this.open;
    const place = this.recording;
    this.recording = undefined;
    if (open === undefined || place === undefined) return;
    // No canvas measured the nodes: the rest of the flow makes room for a node of the usual size.
    const rest = restMoved(open.editor.model, place, () => undefined);
    if (rest !== undefined) open.editor.execute(rest);
  }
}

const noBrowser = refused(
  "no_browser",
  "No browser is open. This tool works on the page of a recording: start one with start_recording first.",
);
