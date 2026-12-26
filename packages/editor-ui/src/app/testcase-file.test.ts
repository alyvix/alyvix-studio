// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  copyNodes,
  pasteCommands,
  TestcaseModel,
  type DefinitionScreenshot,
} from "@alyvix/graph-model";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  HostError,
  type FoundRecoveryCopy,
  type HostBridge,
  type JsonObject,
  type JsonValue,
  type RecoveryCopy,
  type RuntimeSession,
  type TestCaseLocation,
  type UnsavedAnswer,
} from "../host/index.js";
import { createTranslator } from "../i18n/index.js";
import { problemsOf, savedScreenshots, testcaseCode } from "./testcase-documents.js";
import {
  graphOfProblem,
  layoutWithViewports,
  RECOVERY_DELAY_MS,
  useTestcaseFile,
  VALIDATION_DELAY_MS,
} from "./testcase-file.js";
import { viewportKey } from "./views.js";

const fixtures = join(import.meta.dirname, "..", "..", "..", "..", "alyvix-alpha", "alyvix");
const fixture = (file: string): JsonObject =>
  JSON.parse(
    readFileSync(join(fixtures, "spec", "fixtures", "testcases", "portal_login", file), "utf8"),
  ) as JsonObject;

/** The index of portal_login: one screenshot, s0, which the Go to node n2 names. */
const index = (): JsonObject => fixture("assets/screenshots/index.json");

const translator = createTranslator();
const t = (key: string, values: Record<string, string> = {}): string => translator.t(key, values);

/** portal_login with a script node, n7: the node of the code file that these tests change. */
const withScript = (): JsonObject => {
  const testcase = fixture("testcase.json") as { graphs: { main: { nodes: JsonObject[] } } };
  testcase.graphs.main.nodes.push({ id: "n7", type: "code.script" });
  return testcase;
};

const portalLogin = (): JsonObject => ({
  kind: "testcase",
  manifest: {},
  testcase: withScript(),
  layout: fixture("layout.json"),
  screenshots: index(),
  code: { "code/n7.py": "print(1)\n" },
  problems: [
    { severity: "warning", code: "input_not_set", message: "Empty.", graph: "main", node: "n3" },
  ],
});

describe("problemsOf", () => {
  test("keeps the problems of the protocol and leaves out anything else", () => {
    expect(
      problemsOf([
        { severity: "error", code: "no_start", message: "No start.", graph: "main" },
        { severity: "fatal", code: "x", message: "y" },
        { severity: "warning", code: 3, message: "y" },
        "text",
      ]),
    ).toEqual([
      {
        severity: "error",
        code: "no_start",
        message: "No start.",
        graph: "main",
        node: undefined,
        pin: undefined,
      },
    ]);
    expect(problemsOf(undefined)).toEqual([]);
  });
});

describe("graphOfProblem", () => {
  const model = TestcaseModel.blank();
  const problem = { severity: "error", code: "x", message: "y" } as const;

  test("finds event graphs, and refuses a graph the test case does not have", () => {
    expect(graphOfProblem({ ...problem, graph: "fail" }, model)).toEqual({
      kind: "event",
      id: "fail",
    });
    expect(graphOfProblem({ ...problem, graph: "login" }, model)).toBeUndefined();
    expect(graphOfProblem(problem, model)).toBeUndefined();
  });
});

describe("layoutWithViewports", () => {
  test("writes the place of each canvas, keeps the rest, and gives a valid layout", () => {
    const model = TestcaseModel.blank();
    const viewports = new Map([
      [viewportKey({ kind: "event", id: "fail" }), { x: 5, y: -3, zoom: 0.5 }],
    ]);
    const layout = layoutWithViewports(model, viewports);
    expect(layout.graphs.fail).toEqual({
      orientation: "vertical",
      nodes: { f1: { x: 0, y: 0 } },
      viewport: { x: 5, y: -3, zoom: 0.5 },
    });
    expect(layout.graphs.main).toBe(model.layout.graphs.main);
    expect(model.layout.graphs.fail?.viewport).toBeUndefined();
    expect(() => TestcaseModel.load(model.testcase, layout)).not.toThrow();
  });
});

interface Fake {
  readonly host: HostBridge;
  readonly session: RuntimeSession;
  readonly sent: { method: string; params: JsonObject }[];
  readonly unsaved: boolean[];
  /** The recovery copies the host was given, and how often it was told to discard one. */
  readonly kept: RecoveryCopy[];
  discarded: number;
  answers: Record<string, (params: JsonObject) => JsonObject>;
  openPick: TestCaseLocation | null;
  savePick: TestCaseLocation | null;
  /** What the user answers when asked about unsaved changes. */
  answer: UnsavedAnswer;
  /** Asks for a save, as a host does before it closes the editor. */
  requestSave: () => Promise<boolean>;
  /** Asks for the recovery copy now, as a host does before it restarts on an update. */
  requestKeep: () => Promise<void>;
  /** Tells the editor that the IDE saved a code file. */
  codeChanged: ((file: string, text: string) => void) | undefined;
  /** What the editor gave to the IDE. */
  readonly opened: { code: Readonly<Record<string, string>>; file: string; line: number }[];
  /** How the host answers an install of the packages, and how many it was asked for. */
  install: () => Promise<void>;
  installs: number;
}

function fake(): Fake {
  const state: Fake = {
    sent: [],
    unsaved: [],
    kept: [],
    discarded: 0,
    answers: {
      load: () => portalLogin(),
      save: () => ({ manifest: {} }),
      validate: () => ({ problems: [], required_capabilities: [], declared_measures: [] }),
    },
    openPick: { kind: "file", path: "C:\\cases\\portal_login.alyvix" },
    savePick: { kind: "file", path: "C:\\cases\\copy.alyvix" },
    answer: "cancel",
    requestSave: () => Promise.resolve(false),
    requestKeep: () => Promise.resolve(),
    codeChanged: undefined,
    opened: [],
    install: () => Promise.resolve(),
    installs: 0,
    session: {} as RuntimeSession,
    host: {} as HostBridge,
  };
  const session = {
    request: (method: string, params: JsonObject) => {
      state.sent.push({ method, params });
      const answer = state.answers[method];
      return answer === undefined
        ? Promise.reject(new HostError("not_found", "No such command."))
        : Promise.resolve(answer(params));
    },
    openInIde: (code: Readonly<Record<string, string>>, file: string, line: number) => {
      state.opened.push({ code, file, line });
      return Promise.resolve();
    },
    installPackages: () => {
      state.installs++;
      return state.install();
    },
    onCodeChanged: (listener: (file: string, text: string) => void) => {
      state.codeChanged = listener;
      return { dispose: () => (state.codeChanged = undefined) };
    },
  } as unknown as RuntimeSession;
  const host = {
    testCases: {
      pickToOpen: () => Promise.resolve(state.openPick),
      pickToSave: () => Promise.resolve(state.savePick),
      displayName: (location: TestCaseLocation) =>
        Promise.resolve(
          location.kind === "file"
            ? (location.path.split("\\").pop() ?? "").replace(".alyvix", "")
            : "",
        ),
      askAboutChanges: () => Promise.resolve(state.answer),
      onSaveRequested: (listener: () => Promise<boolean>) => {
        state.requestSave = listener;
        return { dispose: () => undefined };
      },
      setUnsavedChanges: (unsaved: boolean) => {
        state.unsaved.push(unsaved);
        return Promise.resolve();
      },
    },
    recovery: {
      keep: (copy: RecoveryCopy) => {
        state.kept.push(copy);
        return Promise.resolve();
      },
      discard: () => {
        state.discarded++;
        return Promise.resolve();
      },
      onKeepRequested: (listener: () => Promise<void>) => {
        state.requestKeep = listener;
        return { dispose: () => undefined };
      },
    },
  } as unknown as HostBridge;
  return Object.assign(state, { session, host });
}

/** A change of the test case: n1 of the main graph moves. */
const moveStart = {
  type: "move_nodes",
  graph: { kind: "event", id: "main" },
  positions: { n1: { x: 40, y: 0 } },
} as const;

describe("useTestcaseFile", () => {
  let runtime: Fake;
  beforeEach(() => {
    vi.useFakeTimers();
    runtime = fake();
  });
  afterEach(() => vi.useRealTimers());

  async function opened(): Promise<ReturnType<typeof useTestcaseFile>> {
    const file = useTestcaseFile(runtime.host, t);
    file.useSession(runtime.session);
    await file.open();
    return file;
  }

  test("starts on a new test case, and offers no file without a runtime", async () => {
    const file = useTestcaseFile(runtime.host, t);
    expect(file.name.value).toBe("New test case");
    expect(file.hasRuntime.value).toBe(false);
    await file.open();
    expect(runtime.sent).toEqual([]);
  });

  test("opens a file through the runtime, with its name, code and problems", async () => {
    const file = await opened();
    expect(runtime.sent.find(({ method }) => method === "load")?.params).toEqual({
      path: "C:\\cases\\portal_login.alyvix",
    });
    expect(file.name.value).toBe("portal_login");
    expect(file.editor.value.model.graph({ kind: "event", id: "main" })?.node("n3")).toBeDefined();
    expect(file.problems.value.map((problem) => problem.node)).toEqual(["n3"]);
    expect(file.modified.value).toBe(false);
    expect(file.failure.value).toBe("");
  });

  test("a change is marked, told to the host, checked after a short delay, and saved with the place of the canvas", async () => {
    const file = await opened();
    expect(file.editor.value.execute(moveStart).ok).toBe(true);
    expect(file.modified.value).toBe(true);
    expect(runtime.unsaved).toEqual([true]);
    runtime.sent.length = 0;

    runtime.answers["validate"] = () => ({
      problems: [{ severity: "error", code: "no_start", message: "No start." }],
      required_capabilities: [],
      declared_measures: [],
    });
    await vi.advanceTimersByTimeAsync(VALIDATION_DELAY_MS - 1);
    expect(runtime.sent.filter(({ method }) => method === "validate")).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    const validate = runtime.sent.find(({ method }) => method === "validate");
    expect(validate?.params["code"]).toEqual({ "code/n7.py": "print(1)\n" });
    expect(file.problems.value.map((problem) => problem.code)).toEqual(["no_start"]);

    file.viewportChanged({ kind: "event", id: "main" }, { x: 7, y: 8, zoom: 0.75 });
    await file.save();
    const save = runtime.sent.find(({ method }) => method === "save");
    expect(save?.params).toMatchObject({
      path: "C:\\cases\\portal_login.alyvix",
      code: { "code/n7.py": "print(1)\n" },
      layout: {
        graphs: { main: { viewport: { x: 7, y: 8, zoom: 0.75 }, nodes: { n1: { x: 40, y: 0 } } } },
      },
    });
    expect(save?.params).not.toHaveProperty("fresh");
    // The viewport is not a step of the undo list.
    expect(file.editor.value.model.layout.graphs.main?.viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(file.modified.value).toBe(false);
    expect(runtime.unsaved).toEqual([true, false]);
  });

  test("the views of the graphs and of the pictures follow the test case: over a reopen, a save as, another test case", async () => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    });
    const main = { kind: "event", id: "main" } as const;
    const graphView = { x: 7, y: 8, zoom: 0.75 };
    const pictureView = { x: 640, y: 360, zoom: 2 };

    const file = await opened();
    expect(file.viewportOf(main)).toBeUndefined();
    file.viewportChanged(main, graphView);
    file.viewportChanged(main, pictureView, "n3");
    file.viewportChanged(main, pictureView, "gone");
    expect(file.viewportOf(main)).toEqual(graphView);
    expect(file.viewportOf(main, "n3")).toEqual(pictureView);
    // A view is no change: nothing to save, to undo or to keep a copy of.
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY_MS);
    expect(file.modified.value).toBe(false);
    expect(file.editor.value.canUndo).toBe(false);
    expect(runtime.kept).toEqual([]);

    // Another test case, saved for the first time, has views of its own.
    await file.newTestcase();
    expect(file.viewportOf(main)).toBeUndefined();
    file.viewportChanged(main, { x: 1, y: 2, zoom: 1 });
    await file.save();
    await file.open();
    expect(file.viewportOf(main)).toEqual(graphView);
    expect(file.viewportOf(main, "n3")).toEqual(pictureView);
    expect(file.viewportOf(main, "gone")).toBeUndefined();
    file.dispose();

    // As after a new start of the window.
    runtime.openPick = runtime.savePick;
    const next = await opened();
    expect(next.viewportOf(main)).toEqual({ x: 1, y: 2, zoom: 1 });
    vi.unstubAllGlobals();
  });

  test("a change of the code is a change of the test case: marked, checked, kept and saved", async () => {
    const file = await opened();
    await vi.advanceTimersByTimeAsync(VALIDATION_DELAY_MS);
    runtime.sent.length = 0;
    file.changeCode("code/n7.py", "print(1)\n");
    expect(file.modified.value).toBe(false);
    file.changeCode("code/n7.py", "print(2)\n");
    expect(file.modified.value).toBe(true);
    expect(runtime.unsaved).toEqual([true]);
    // The graphs have nothing to undo.
    expect(file.editor.value.canUndo).toBe(false);

    const pins = { graph: "main", node: "n7", inputs: [], outputs: [{ id: "x", type: "string" }] };
    runtime.answers["validate"] = () => ({
      problems: [],
      required_capabilities: [],
      declared_measures: [],
      code_pins: [pins],
    });
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY_MS);
    expect(runtime.sent.find(({ method }) => method === "validate")?.params["code"]).toEqual({
      "code/n7.py": "print(2)\n",
    });
    expect(file.codePins.value).toEqual([pins]);
    expect(runtime.kept.at(-1)?.code).toEqual({ "code/n7.py": "print(2)\n" });

    await file.save();
    expect(runtime.sent.find(({ method }) => method === "save")?.params["code"]).toEqual({
      "code/n7.py": "print(2)\n",
    });
    expect(file.modified.value).toBe(false);
    expect(runtime.unsaved).toEqual([true, false]);
  });

  test("a new code node never starts with the code of a deleted one, and a pasted one keeps its code", async () => {
    const file = await opened();
    const editor = file.editor.value;
    const main = { kind: "event", id: "main" } as const;
    const added = (): string[] => {
      const result = editor.execute({
        type: "add_node",
        graph: main,
        node: { type: "code.script" },
        position: { x: 0, y: 0 },
      });
      return result.ok ? [...result.created] : [];
    };
    const [first = ""] = added();
    file.changeCode(`code/${first}.py`, "print('first')\n");
    editor.execute({ type: "remove_nodes", graph: main, nodes: [first] });
    const [second = ""] = added();
    // The file of the deleted node is kept for an undo, so its id is no id for a new node.
    expect(first).not.toBe("");
    expect(second).not.toBe("");
    expect(second).not.toBe(first);
    expect(file.code.value[`code/${second}.py`]).toBeUndefined();
    editor.undo();
    editor.undo();
    expect(editor.model.graph(main)?.node(first)?.type).toBe("code.script");
    expect(file.code.value[`code/${first}.py`]).toBe("print('first')\n");

    const graph = editor.model.graph(main);
    const text = (graph && copyNodes(graph, ["n7"], editor.options.codeOf))?.text ?? "";
    const result = editor.execute(
      ...(pasteCommands(editor.model, main, text, { x: 0, y: 0 }, editor.options) ?? []),
    );
    const [pasted = ""] = result.ok ? result.created : [];
    expect(pasted).not.toBe("");
    expect(file.code.value[`code/${pasted}.py`]).toBe("print(1)\n");
    expect(file.modified.value).toBe(true);
  });

  test("the settings of pytest come with the code and go back with it; taken out, they are a change", async () => {
    const settings = "[pytest]\nmarkers =\n    slow: long tests\n";
    runtime.answers["load"] = () => ({
      ...portalLogin(),
      code: { "code/n7.py": "def test_one():\n    pass\n", "code/pytest.ini": settings },
    });
    const file = await opened();
    expect(file.code.value["code/pytest.ini"]).toBe(settings);
    const saved = (): JsonObject | undefined =>
      runtime.sent.findLast(({ method }) => method === "save")?.params;
    await file.save();
    expect(saved()?.["code"]).toMatchObject({ "code/pytest.ini": settings });

    file.removeCode("code/pytest.ini");
    expect(file.modified.value).toBe(true);
    await file.save();
    expect(saved()?.["code"]).not.toHaveProperty(["code/pytest.ini"]);
    // A file that is not there is no change.
    file.removeCode("code/pytest.ini");
    expect(file.modified.value).toBe(false);
  });

  test("the list of packages comes with the file; a change of it is checked, kept and saved like one of the code", async () => {
    runtime.answers["load"] = () => ({ ...portalLogin(), requirements: "requests==2.32.3\n" });
    const file = await opened();
    expect(file.requirements.value).toBe("requests==2.32.3\n");
    await vi.advanceTimersByTimeAsync(VALIDATION_DELAY_MS);
    const validated = (): JsonObject | undefined =>
      runtime.sent.findLast(({ method }) => method === "validate")?.params;
    expect(validated()?.["requirements"]).toBe("requests==2.32.3\n");

    file.changeRequirements("requests==2.32.3\n");
    expect(file.modified.value).toBe(false);
    file.changeRequirements("requests==2.32.4\n");
    expect(file.modified.value).toBe(true);
    expect(runtime.unsaved).toEqual([true]);
    // The field has its own undo, as the code view has.
    expect(file.editor.value.canUndo).toBe(false);
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY_MS);
    expect(validated()?.["requirements"]).toBe("requests==2.32.4\n");
    expect(runtime.kept.at(-1)?.requirements).toBe("requests==2.32.4\n");

    await file.save();
    const saved = (): JsonValue | undefined =>
      runtime.sent.findLast(({ method }) => method === "save")?.params["requirements"];
    expect(saved()).toBe("requests==2.32.4\n");
    expect(file.modified.value).toBe(false);
    // An empty list takes `requirements.txt` out of the file.
    file.changeRequirements("");
    await file.save();
    expect(saved()).toBe("");
    expect(file.modified.value).toBe(false);

    // A file without a list has an empty one.
    runtime.answers["load"] = () => portalLogin();
    await file.open();
    expect(file.requirements.value).toBe("");
  });

  test("Install packages saves the test case first, and asks the host only for a saved one", async () => {
    const file = useTestcaseFile(runtime.host, t);
    file.useSession(runtime.session);
    file.changeRequirements("requests==2.32.3\n");
    // The user cancels the choice of a file: nothing is installed.
    runtime.savePick = null;
    expect(await file.installPackages()).toBe(false);
    expect(runtime.installs).toBe(0);

    runtime.savePick = { kind: "file", path: "C:\\cases\\new.alyvix" };
    expect(await file.installPackages()).toBe(true);
    expect(runtime.sent.at(-1)).toMatchObject({
      method: "save",
      params: { path: "C:\\cases\\new.alyvix", requirements: "requests==2.32.3\n" },
    });
    expect(runtime.installs).toBe(1);

    // Saved already: the host is asked at once, and its refusal comes back.
    runtime.sent.length = 0;
    runtime.install = () => Promise.reject(new HostError("cancelled", "Not installed."));
    await expect(file.installPackages()).rejects.toMatchObject({ code: "cancelled" });
    expect(runtime.sent).toEqual([]);
    expect(runtime.installs).toBe(2);
  });

  test("code that the IDE saved comes back as a change, only for a test case with a file", async () => {
    const file = useTestcaseFile(runtime.host, t);
    file.useSession(runtime.session);
    // A new test case is not the test case of any workspace.
    runtime.codeChanged?.("code/n7.py", "from_another_test_case = 1\n");
    expect(file.code.value).toEqual({});
    expect(file.modified.value).toBe(false);
    await file.openInIde("code/n7.py", 1);
    expect(runtime.opened).toEqual([]);

    await file.open();
    await file.openInIde("code/n7.py", 3);
    expect(runtime.opened).toEqual([
      { code: { "code/n7.py": "print(1)\n" }, file: "code/n7.py", line: 3 },
    ]);
    runtime.codeChanged?.("code/n7.py", "print('from the IDE')\n");
    expect(file.code.value).toEqual({ "code/n7.py": "print('from the IDE')\n" });
    expect(file.modified.value).toBe(true);

    // Without a runtime nothing comes any more.
    file.useSession(undefined);
    expect(runtime.codeChanged).toBeUndefined();
  });

  test("the screenshots of the file come with it; a save sends them all and takes what was stored", async () => {
    const file = await opened();
    expect(file.editor.value.model.screenshots.map(({ id }) => id)).toEqual(["s0"]);
    const [s0] = index()["screenshots"] as JsonObject[];
    const context = file.editor.value.model.screenshots[0]?.context;
    if (context === undefined) throw new Error("the screenshot s0 is missing");
    const picture = { width: 1280, height: 800, context };
    for (const id of ["shot_1", "shot_2"]) {
      file.editor.value.execute({
        type: "add_screenshot",
        screenshot: {
          ...picture,
          id,
          path: `C:\\session\\${id}.png`,
          control_rect: { x: 1, y: 2, width: 3, height: 4 },
        },
      });
    }
    // The runtime stored shot_1, and left shot_2 out: its file was gone.
    const stored: JsonObject = {
      ...s0,
      frame: 1,
      captured_at: "2026-12-09T10:00:00.000Z",
      control_rect: { x: 1, y: 2, width: 3, height: 4 },
    };
    runtime.answers["save"] = () => ({
      manifest: {},
      screenshots: {
        format: 1,
        screenshots: [{ ...s0 }, { ...stored, id: "shot_1" }],
      },
    });
    await file.save();
    expect(runtime.sent.findLast(({ method }) => method === "save")?.params["screenshots"]).toEqual(
      [
        { id: "s0" },
        ...["shot_1", "shot_2"].map((id) => ({
          id,
          path: `C:\\session\\${id}.png`,
          context: picture.context,
          control_rect: { x: 1, y: 2, width: 3, height: 4 },
        })),
      ],
    );
    const kept = file.editor.value.model.screenshots;
    expect(kept.map(({ id }) => id)).toEqual(["s0", "shot_1"]);
    expect(kept.every(({ path }) => path === undefined)).toBe(true);
    expect(file.modified.value).toBe(false);

    // The next save keeps them by their id.
    await file.save();
    expect(runtime.sent.findLast(({ method }) => method === "save")?.params["screenshots"]).toEqual(
      [{ id: "s0" }, { id: "shot_1" }],
    );
  });

  test("a screenshot added while the file was written stays as it is", () => {
    const shot = (id: string, path?: string): DefinitionScreenshot => ({
      id,
      width: 10,
      height: 10,
      context: {} as DefinitionScreenshot["context"],
      ...(path === undefined ? {} : { path }),
    });
    expect(
      savedScreenshots(
        [shot("a", "a.png"), shot("b", "b.png"), shot("c", "c.png")],
        [shot("a", "a.png"), shot("b", "b.png")],
        [shot("a")],
      ),
    ).toEqual([shot("a"), shot("c", "c.png")]);
  });

  test("save as writes another file and takes its name", async () => {
    const file = await opened();
    await file.saveAs();
    expect(runtime.sent.at(-1)).toMatchObject({
      method: "save",
      params: { path: "C:\\cases\\copy.alyvix" },
    });
    expect(file.name.value).toBe("copy");
  });

  test("a new test case is saved with an identity of its own, after a place is chosen", async () => {
    const file = useTestcaseFile(runtime.host, t);
    file.useSession(runtime.session);
    expect(file.testcaseId.value).toBeUndefined();
    runtime.answers["save"] = () => ({ manifest: { testcase_id: "id-new" } });
    await file.save();
    expect(runtime.sent.at(-1)).toMatchObject({
      method: "save",
      params: { path: "C:\\cases\\copy.alyvix", fresh: true, code: {} },
    });
    // The vault keeps the secrets of a test case under this identity.
    expect(file.testcaseId.value).toBe("id-new");
  });

  test("the identity of an opened test case is the one of its file, and a new test case has none", async () => {
    runtime.answers["load"] = () => ({
      ...portalLogin(),
      manifest: { testcase_id: "id-opened" },
    });
    const file = await opened();
    expect(file.testcaseId.value).toBe("id-opened");
    await file.newTestcase();
    expect(file.testcaseId.value).toBeUndefined();
  });

  test("unsaved changes are kept when the user does not want to lose them", async () => {
    const file = await opened();
    file.editor.value.execute(moveStart);
    const before = file.editor.value;
    await file.newTestcase();
    await file.open();
    expect(file.editor.value).toBe(before);
    expect(runtime.sent.filter(({ method }) => method === "load")).toHaveLength(1);

    runtime.answer = "discard";
    await file.newTestcase();
    expect(file.editor.value).not.toBe(before);
    expect(file.name.value).toBe("New test case");
    expect(file.modified.value).toBe(false);
  });

  test("unsaved changes are saved first when the user says so, and a save that fails stops", async () => {
    const file = await opened();
    file.editor.value.execute(moveStart);
    const before = file.editor.value;
    runtime.answer = "save";
    runtime.answers["save"] = () => {
      throw new HostError("io_error", "The disk is full.");
    };
    await file.newTestcase();
    expect(file.editor.value).toBe(before);
    expect(file.failure.value).toContain("The disk is full.");

    runtime.answers["save"] = () => ({ manifest: {} });
    await file.newTestcase();
    expect(runtime.sent.findLast(({ method }) => method === "save")?.params).toMatchObject({
      path: "C:\\cases\\portal_login.alyvix",
      layout: { graphs: { main: { nodes: { n1: { x: 40, y: 0 } } } } },
    });
    expect(file.editor.value).not.toBe(before);
    expect(file.name.value).toBe("New test case");
  });

  test("a host that asks for a save hears whether the test case is saved now", async () => {
    const file = await opened();
    file.editor.value.execute(moveStart);
    runtime.answers["save"] = () => {
      throw new HostError("io_error", "The disk is full.");
    };
    expect(await runtime.requestSave()).toBe(false);
    runtime.answers["save"] = () => ({ manifest: {} });
    expect(await runtime.requestSave()).toBe(true);
    expect(file.modified.value).toBe(false);
  });

  test("a run of a server opens as a report, its file goes when the report closes, and a test case in its place is refused", async () => {
    const file = await opened();
    const calls: string[] = [];
    Object.assign(runtime.host, {
      servers: {
        openRun: (runId: string) => {
          calls.push(`open ${runId}`);
          return Promise.resolve("C:\\copies\\r1\\run.report.alyvix");
        },
        closeRun: () => {
          calls.push("close");
          return Promise.resolve();
        },
      },
    });
    const report = {
      run: {
        testcase_name: "portal_login",
        hostname: "monitor01",
        runtime_version: "0.1.0",
        platform: "linux",
        trigger: "schedule",
        arguments: {},
        started_at: "2026-12-12T10:00:00.000Z",
        utc_offset_minutes: 0,
        duration_us: 1000,
        exit: "ok",
        state: 0,
      },
      spans: [],
      flow: [],
      values: [],
      log: [],
      artifacts: [],
      pictures: false,
    };
    runtime.answers["load"] = () => ({ ...portalLogin(), kind: "report", report });
    runtime.sent.length = 0;
    await file.openServerRun("r1");
    expect(runtime.sent[0]).toEqual({
      method: "load",
      params: { path: "C:\\copies\\r1\\run.report.alyvix" },
    });
    expect(file.report.value?.content.run.hostname).toBe("monitor01");
    // The file is read again for a picture of a step; the step panel is in front.
    expect(file.report.value?.path).toBe("C:\\copies\\r1\\run.report.alyvix");
    expect(file.report.value?.panel).toBeUndefined();
    expect(file.report.value?.lastRun).toBeUndefined();
    file.closeReport();
    expect(file.report.value).toBeUndefined();
    expect(calls).toEqual(["open r1", "close"]);

    // A report of this computer has no file of a server to remove. Unlike a run of the server,
    // the last run of the window is kept only until its next run.
    await file.openReport("C:\\reports\\1\\run.report.alyvix");
    expect(file.report.value?.lastRun).toBe(true);
    file.closeReport();
    expect(calls).toHaveLength(2);

    // A test case where a report should be: the runtime gets the file of the window back.
    runtime.answers["load"] = () => portalLogin();
    runtime.sent.length = 0;
    await expect(file.openServerRun("r2")).rejects.toMatchObject({ code: "not_valid" });
    expect(runtime.sent.map(({ params }) => params["path"])).toEqual([
      "C:\\copies\\r1\\run.report.alyvix",
      "C:\\cases\\portal_login.alyvix",
    ]);
    expect(file.report.value).toBeUndefined();
    expect(calls).toEqual(["open r1", "close", "open r2", "close"]);
    expect(file.name.value).toBe("portal_login");
  });

  test("a file the server refuses to read says that the server is probably older, on every save to a server", async () => {
    const file = await opened();
    const reason = 'the entry name "code/pytest.ini" is not allowed in this kind of archive';
    const refused = (): Promise<never> => Promise.reject(new HostError("archive_invalid", reason));
    const copy = {
      profile: "neteye",
      testcase: { id: "t1", name: "portal_login", head: { id: "r1", savedAt: "2026-12-01" } },
      editing: true,
      path: "C:\\copies\\t1\\testcase.alyvix",
    };
    Object.assign(runtime.host, {
      servers: {
        newCopy: () => Promise.resolve("C:\\copies\\new\\testcase.alyvix"),
        createTestcase: refused,
        saveAsRevision: refused,
        saveTestcase: refused,
        openTestcase: () => Promise.resolve(copy),
      },
    });
    const said = t("server.save.archive_invalid", { reason });
    expect(said).toContain(`“${reason}”`);
    expect(said).toContain("ask the administrator of the server to update it");
    // Save to server, as a new test case and as a revision: the dialog shows the sentence.
    await expect(file.saveToServer("neteye", "portal_login", false)).rejects.toMatchObject({
      code: "archive_invalid",
      message: said,
    });
    await expect(file.saveAsRevision("neteye", "t1", "r1", undefined)).rejects.toMatchObject({
      message: said,
    });

    // Save of a test case of the server: the status bar shows it.
    expect(await file.openFromServer("neteye", "t1", true)).toBe(true);
    expect(file.editor.value.execute(moveStart).ok).toBe(true);
    await file.save();
    expect(file.failure.value).toBe(t("file.save_failed", { reason: said }));
    expect(file.modified.value).toBe(true);
  });

  test("each save to the server of a scheduled test case says what the server warns about its runs", async () => {
    const file = await opened();
    const copy = {
      profile: "neteye",
      testcase: { id: "t1", name: "portal_login", head: { id: "r1", savedAt: "2026-12-01" } },
      editing: true,
      path: "C:\\copies\\t1\\testcase.alyvix",
    };
    const warning = "No runner of the tenant has the browser Firefox.";
    let check: object | undefined = { warnings: [warning] };
    Object.assign(runtime.host, {
      servers: {
        openTestcase: () => Promise.resolve(copy),
        saveTestcase: () =>
          Promise.resolve(check === undefined ? copy : { ...copy, runCheck: check }),
      },
    });
    expect(await file.openFromServer("neteye", "t1", true)).toBe(true);
    runtime.answers["save"] = () => ({ manifest: {} });

    file.editor.value.execute(moveStart);
    await file.save();
    expect(file.serverNotice.value).toBe(t("server.save.warnings", { warnings: warning }));

    // Studio could not ask: the test case is saved all the same, and the sentence says so.
    check = { reason: "Studio could not reach the server." };
    file.editor.value.execute(moveStart);
    await file.save();
    expect(file.modified.value).toBe(false);
    expect(file.serverNotice.value).toBe(
      t("server.save.runs_unknown", { reason: "Studio could not reach the server." }),
    );

    // No enabled schedule: nothing to say, and the sentence of the save before goes.
    check = undefined;
    file.editor.value.execute(moveStart);
    await file.save();
    expect(file.serverNotice.value).toBe("");
  });

  test("a report, a file the runtime refuses and a test case that is not valid leave the open one", async () => {
    const file = await opened();
    const before = file.editor.value;

    // A report is shown over the test case, which stays the open one.
    const report = {
      run: {
        testcase_name: "portal_login",
        hostname: "host",
        runtime_version: "0.1.0",
        platform: "windows",
        trigger: "editor",
        arguments: {},
        started_at: "2026-12-12T10:00:00.000Z",
        utc_offset_minutes: 60,
        duration_us: 1000,
        exit: "ok",
        state: 0,
      },
      spans: [],
      flow: [{ ref: { graph: "main", node: "n1" }, iteration: [], start_offset_us: 5 }],
      values: [],
      log: [],
      artifacts: [],
      pictures: false,
    };
    runtime.answers["load"] = () => ({ ...portalLogin(), kind: "report", report });
    await file.open();
    expect(file.failure.value).toBe("");
    expect(file.report.value?.content.flow[0]?.ref.node).toBe("n1");
    expect(file.report.value?.model.testcase).toEqual(before.model.testcase);
    file.report.value = undefined;

    // A report that does not say what the run did is refused as a whole.
    runtime.answers["load"] = () => ({ ...portalLogin(), kind: "report", report: { spans: [] } });
    await file.open();
    expect(file.failure.value).toContain("is not valid");
    expect(file.report.value).toBeUndefined();

    runtime.answers["load"] = () => {
      throw new HostError("archive_invalid", "The file is not an Alyvix archive.");
    };
    await file.open();
    expect(file.failure.value).toBe("The file was not opened: The file is not an Alyvix archive.");

    runtime.sent.length = 0;
    let loads = 0;
    runtime.answers["load"] = () =>
      ++loads === 1 ? { ...portalLogin(), layout: { format: 1 } } : portalLogin();
    runtime.openPick = { kind: "file", path: "C:\\cases\\broken.alyvix" };
    await file.open();
    expect(file.failure.value).toContain("is not valid");
    // The runtime gets the open file back.
    expect(runtime.sent.map(({ params }) => params["path"])).toEqual([
      "C:\\cases\\broken.alyvix",
      "C:\\cases\\portal_login.alyvix",
    ]);
    expect(file.editor.value).toBe(before);
    expect(file.name.value).toBe("portal_login");

    // An Alyvix 3 test case has a sentence of its own, not the one of the runtime.
    runtime.answers["load"] = () => {
      throw new HostError("alyvix3_file", "This is a test case of Alyvix 3.");
    };
    await file.open();
    expect(file.failure.value).toContain("cannot open test cases of Alyvix 3");

    // The file that the window was opened for: the refusal goes to the dialog, not to the status
    // bar, and the open test case stays.
    const given = { kind: "file", path: "C:\\cases\\old.alyvix" } as const;
    await expect(file.openGiven(given)).rejects.toMatchObject({ code: "alyvix3_file" });
    runtime.answers["load"] = () => ({ ...portalLogin(), layout: { format: 1 } });
    await expect(file.openGiven(given)).rejects.toMatchObject({ code: "not_valid" });
    expect(file.failure.value).toBe("");
    expect(file.editor.value).toBe(before);
    expect(file.busy.value).toBe(false);
  });

  test("a new runtime gets the open file again, and the panel learns when checking fails", async () => {
    const file = await opened();
    // The validation after the opening, which gives the pins of the code.
    await vi.runAllTimersAsync();
    runtime.sent.length = 0;
    runtime.answers["validate"] = () => {
      throw new HostError("runtime_closed", "The Alyvix runtime is not running any more.");
    };
    file.useSession(undefined);
    expect(file.hasRuntime.value).toBe(false);
    file.useSession(runtime.session);
    await vi.runAllTimersAsync();
    expect(runtime.sent.map(({ method }) => method)).toEqual(["load", "validate"]);
    expect(file.validationFailure.value).toBe("The Alyvix runtime is not running any more.");
  });

  test("a change is kept as a recovery copy a little later, unless it was saved first", async () => {
    const file = await opened();
    file.editor.value.execute(moveStart);
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY_MS - 1);
    expect(runtime.kept).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(runtime.kept).toHaveLength(1);
    expect(runtime.kept[0]).toMatchObject({
      name: "portal_login",
      location: { kind: "file", path: "C:\\cases\\portal_login.alyvix" },
      code: { "code/n7.py": "print(1)\n" },
      layout: { graphs: { main: { nodes: { n1: { x: 40, y: 0 } } } } },
    });

    file.editor.value.undo();
    await file.save();
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY_MS);
    expect(runtime.kept).toHaveLength(1);
  });

  test("a change is kept at once when the host asks, before the program restarts", async () => {
    const file = await opened();
    file.editor.value.execute(moveStart);
    await runtime.requestKeep();
    expect(runtime.kept).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY_MS);
    expect(runtime.kept).toHaveLength(1);
  });

  test("restored changes count as not saved, save to their file, and take the place of the old copy", async () => {
    const file = useTestcaseFile(runtime.host, t);
    file.useSession(runtime.session);
    const found: FoundRecoveryCopy = {
      name: "portal_login",
      location: { kind: "file", path: "C:\\cases\\portal_login.alyvix" },
      testcase: withScript(),
      layout: fixture("layout.json"),
      code: { "code/n7.py": "print(2)\n" },
      requirements: "requests==2.32.3\n",
      savedAt: "2026-12-08T09:30:00.000Z",
    };
    expect(await file.restore({ ...found, layout: { format: 1 } })).toBe("not_valid");
    expect(file.name.value).toBe("New test case");

    expect(await file.restore(found)).toBe("restored");
    expect(file.name.value).toBe("portal_login");
    expect(file.modified.value).toBe(true);
    expect(runtime.kept).toHaveLength(1);
    expect(runtime.discarded).toBe(1);
    // The runtime gets the file, for what the documents do not hold.
    expect(runtime.sent.filter(({ method }) => method === "load").at(-1)?.params).toEqual({
      path: "C:\\cases\\portal_login.alyvix",
    });

    // The screenshots of the file, which the copy does not hold.
    expect(file.editor.value.model.screenshots.map(({ id }) => id)).toEqual(["s0"]);
    expect(file.modified.value).toBe(true);

    await file.save();
    expect(runtime.sent.at(-1)).toMatchObject({
      method: "save",
      params: {
        path: "C:\\cases\\portal_login.alyvix",
        code: { "code/n7.py": "print(2)\n" },
        requirements: "requests==2.32.3\n",
        screenshots: [{ id: "s0" }],
      },
    });
    expect(file.modified.value).toBe(false);
  });

  test("restored without a runtime, the screenshots of the file are read when one starts", async () => {
    const file = useTestcaseFile(runtime.host, t);
    await file.restore({
      name: "portal_login",
      location: { kind: "file", path: "C:\\cases\\portal_login.alyvix" },
      testcase: fixture("testcase.json"),
      layout: fixture("layout.json"),
      code: {},
      savedAt: "2026-12-08T09:30:00.000Z",
    });
    expect(file.editor.value.model.screenshots).toEqual([]);
    file.useSession(runtime.session);
    await vi.runAllTimersAsync();
    expect(file.editor.value.model.screenshots.map(({ id }) => id)).toEqual(["s0"]);
    expect(file.modified.value).toBe(true);
  });

  test("a save before the screenshots of the file are known leaves them in the file", async () => {
    const file = useTestcaseFile(runtime.host, t);
    file.useSession(runtime.session);
    // The file cannot be read again: the editor does not learn its screenshots.
    runtime.answers["load"] = () => {
      throw new HostError("file_not_found", "The file is gone.");
    };
    await file.restore({
      name: "portal_login",
      location: { kind: "file", path: "C:\\cases\\portal_login.alyvix" },
      testcase: fixture("testcase.json"),
      layout: fixture("layout.json"),
      code: {},
      savedAt: "2026-12-08T09:30:00.000Z",
    });
    runtime.answers["save"] = () => ({ manifest: {}, screenshots: index() });
    await file.save();
    expect(runtime.sent.at(-1)?.params).not.toHaveProperty("screenshots");
    expect(file.editor.value.model.screenshots.map(({ id }) => id)).toEqual(["s0"]);
  });

  describe("importing a script", () => {
    const script = { kind: "file", path: "C:\\scripts\\kept_code.py" } as const;
    /** The answer of `convert` for the conversion fixture of the runtime: one note, on n3. */
    const converted = (): JsonObject => {
      const expected = JSON.parse(
        readFileSync(join(fixtures, "..", "tests", "conversions", "kept_code.py.json"), "utf8"),
      ) as { testcase: JsonObject; code: Record<string, string[]>; notes: JsonValue };
      // The fixture keeps each code file as a list of its lines.
      const code = Object.fromEntries(
        Object.entries(expected.code).map(([path, lines]) => [path, lines.join("\n")]),
      );
      return {
        testcase: expected.testcase,
        layout: { format: expected.testcase["format"] ?? null, graphs: {}, functions: {} },
        code,
        problems: [],
        notes: expected.notes,
      };
    };

    test("opens as a new test case that is not saved, with its notes, until another test case opens", async () => {
      const file = await opened();
      runtime.answers["convert"] = () => converted();
      await file.importScript(script, false);
      expect(runtime.sent.at(-1)).toEqual({ method: "convert", params: { path: script.path } });
      expect(file.failure.value).toBe("");
      expect(file.name.value).toContain("kept_code");
      expect(file.hasFile.value).toBe(false);
      expect(file.modified.value).toBe(true);
      expect(
        file.editor.value.model.graph({ kind: "event", id: "main" })?.node("n3"),
      ).toBeDefined();
      expect(Object.keys(file.code.value)).toContain("code/n3.py");
      expect(file.conversion.value).toEqual([
        {
          kind: "code",
          line: 20,
          message: "Lines 20 to 28 of the script have no node: kept as code.",
          node: "n3",
        },
      ]);

      // Saved, it is a new test case with an identity of its own, and still the converted one.
      await file.save();
      expect(runtime.sent.at(-1)).toMatchObject({
        method: "save",
        params: { path: "C:\\cases\\copy.alyvix", fresh: true },
      });
      expect(file.modified.value).toBe(false);
      expect(file.conversion.value).toHaveLength(1);

      await file.open();
      expect(file.conversion.value).toBeUndefined();
    });

    test("run as it is asks the runtime for one node that runs the script", async () => {
      const file = await opened();
      runtime.answers["convert"] = () => converted();
      await file.importScript(script, true);
      expect(runtime.sent.at(-1)).toEqual({
        method: "convert",
        params: { path: script.path, as_script: true },
      });
    });

    test("a script that cannot be converted leaves the open test case and says what to do; unsaved changes are asked about only then", async () => {
      const file = await opened();
      file.editor.value.execute(moveStart);
      const before = file.editor.value;
      runtime.answer = "cancel";

      runtime.answers["convert"] = () => {
        throw new HostError(
          "script_invalid",
          "Line 3 is not Python. Correct it, then import again.",
        );
      };
      await file.importScript(script, false);
      expect(file.failure.value).toBe(
        "The script was not imported: Line 3 is not Python. Correct it, then import again.",
      );
      runtime.answers["convert"] = () => {
        throw new HostError("file_not_found", "The file does not exist.");
      };
      await file.importScript(script, false);
      expect(file.failure.value).toBe(
        "The script was not imported: The file does not exist. Check that the script is still in its folder and that you may read it, then import it again.",
      );
      runtime.answers["convert"] = () => ({ ...converted(), layout: { format: 1 } });
      await file.importScript(script, false);
      expect(file.failure.value).toContain("cannot show the test case");
      expect(file.editor.value).toBe(before);
      expect(file.modified.value).toBe(true);

      // Converted, but the user keeps the changes of the open test case.
      runtime.answers["convert"] = () => converted();
      await file.importScript(script, false);
      expect(file.editor.value).toBe(before);
      expect(file.conversion.value).toBeUndefined();
      expect(file.failure.value).toBe("");

      runtime.answer = "discard";
      await file.importScript(script, false);
      expect(file.editor.value).not.toBe(before);
      expect(file.conversion.value).toHaveLength(1);
    });
  });
});

test("a code node without a file gets a starter file, and a file that is there is kept", () => {
  const testcase = {
    graphs: {
      main: {
        nodes: [
          { id: "n1", type: "flow.start" },
          { id: "n2", type: "code.python" },
          { id: "n3", type: "code.python" },
        ],
        edges: [],
      },
      fail: { nodes: [{ id: "f1", type: "flow.start" }], edges: [] },
      exit: { nodes: [{ id: "e1", type: "flow.start" }], edges: [] },
    },
    functions: {
      fn1: {
        name: "f",
        inputs: [],
        outputs: [],
        nodes: [{ id: "n9", type: "code.script" }],
        edges: [],
      },
    },
  };
  const code = testcaseCode(testcase, { "code/n3.py": "kept" });
  expect(Object.keys(code).sort()).toEqual(["code/n2.py", "code/n3.py", "code/n9.py"]);
  expect(code["code/n2.py"]).toContain("@node\ndef run(ctx):");
  expect(code["code/n3.py"]).toBe("kept");

  // The file of a node that was deleted (n8), or that is no code node (n1), is not of the test
  // case any more. A shared module and the settings of pytest are.
  const kept = {
    "code/n3.py": "kept",
    "code/lib/tools.py": "shared",
    "code/pytest.ini": "[pytest]",
  };
  const now = testcaseCode(testcase, { ...kept, "code/n8.py": "gone", "code/n1.py": "gone" });
  expect(Object.keys(now).sort()).toEqual([
    "code/lib/tools.py",
    "code/n2.py",
    "code/n3.py",
    "code/n9.py",
    "code/pytest.ini",
  ]);
  expect(now).toMatchObject(kept);
});
