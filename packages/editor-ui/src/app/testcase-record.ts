// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Records browser actions into the open test case through the runtime session (section
// "Recording" of the session protocol). The nodes come in while the user works in the browser;
// the user can change the test case meanwhile, and one undo takes the whole recording back.

import type { GraphRef, TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import { computed, ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from "vue";
import {
  HostError,
  type Disposable,
  type JsonObject,
  type RuntimeSession,
  type SessionEvent,
} from "../host/index.js";
import { VISION_OBJECT } from "../vision/components.js";
import type { CapturedPicture } from "../vision/vision-session.js";
import {
  anchorOf,
  recordedAction,
  restMoved,
  type NodeSize,
  type RecordingPlace,
} from "./record-nodes.js";
import type { Translate } from "./testcase-file.js";

/**
 * - `waiting`: "record from here": the run goes to the node and the recording starts there.
 * - `starting`: `record.start` is sent. `recording`: the runtime records.
 * - `stopping`: `record.stop` is sent; `record.finished` ends the recording.
 */
export type RecordPhase = "waiting" | "starting" | "recording" | "stopping";

/** Where the nodes of a recording go, and the settings of the recorder. */
export interface RecordRequest {
  readonly graph: GraphRef;
  /** The node the new nodes go after; missing, the last node of the chain from the start. */
  readonly anchor?: string | undefined;
  /** The nodes that followed the anchor are left unplugged. */
  readonly replaceRest?: boolean;
  readonly groupByPage: boolean;
  readonly screenshots: boolean;
}

/**
 * The browser settings of the test case in the editor, for a recording in a new browser. The
 * runtime may hold another test case, or none: with these settings a picture of the recording has
 * the size that a run of this test case gives.
 */
export function browserSettings(model: TestcaseModel): JsonObject {
  // The settings follow the schema of the test case, so they are JSON.
  return model.testcase.settings.browser as unknown as JsonObject;
}

/** A node that a recording added, and its graph. */
export interface AddedNode {
  readonly graph: GraphRef;
  readonly node: string;
}

/**
 * The size of a node on the canvas; `"pending"` while the canvas shows the node and has not
 * measured it yet, undefined when the canvas does not show its graph.
 */
export type MeasuredSize = (node: AddedNode) => NodeSize | "pending" | undefined;

/** How long a recorded node waits for the canvas to measure the node before it. */
const MEASURE_PATIENCE_MS = 400;
const MEASURE_RETRY_MS = 16;

export interface TestcaseRecorder {
  /** Undefined while nothing is recorded. */
  readonly phase: ShallowRef<RecordPhase | undefined>;
  /** The browser records: the nodes may change, by the recording and by the user. */
  readonly live: ComputedRef<boolean>;
  /** Why the last recording did not start or ended badly, or an action that was not added. */
  readonly notice: Ref<string>;
  /** The last node a recording added, for the canvas to show it. */
  readonly added: ShallowRef<AddedNode | undefined>;
  /**
   * A recording in a new browser at `url`. With `waitForUser` the user brings the page to the
   * right place first and starts the recording in the page ("record at URL").
   */
  start(request: RecordRequest, url: string, waitForUser: boolean): Promise<void>;
  /**
   * "Record from here": the recording starts when the run that the caller starts with `until`
   * waits after the anchor, and the run is stopped when the recording ends.
   */
  awaitRun(request: RecordRequest): void;
  /** Forgets a recording that waits for a run that did not start. */
  cancel(): void;
  /** Asks the runtime to end the recording. */
  stop(): Promise<void>;
  /**
   * "Add vision step": a vision node with a picture of the page goes after the last recorded node,
   * as a recorded action does, in a step of undo of its own. The node, or undefined when the
   * recording does not record or the node was not added (`notice` says why).
   */
  addVisionStep(picture: CapturedPicture): AddedNode | undefined;
  /** The runtime to use from now on; undefined while there is none. */
  useSession(session: RuntimeSession | undefined): void;
  dispose(): void;
}

/**
 * `measured`: the sizes of the canvas. With them a recorded node starts below the whole node
 * before it; a node that comes before the canvas measured the last one waits a moment for it.
 */
export function useTestcaseRecorder(
  editor: ShallowRef<TestcaseEditor>,
  t: Translate,
  measured?: MeasuredSize,
): TestcaseRecorder {
  const phase = shallowRef<RecordPhase>();
  const live = computed(() => phase.value !== undefined && phase.value !== "waiting");
  const notice = ref("");
  const added = shallowRef<AddedNode>();
  let session: RuntimeSession | undefined;
  let listening: Disposable | undefined;
  let place: RecordingPlace | undefined;
  let screenshots = true;
  /** The recording is in the browser of a run, which ends with it. */
  let inRun = false;
  // The undo list: the model before the recording; the model before the recorded steps that
  // came one after the other, with no change of the user between them; the last recorded model.
  let before: TestcaseModel | undefined;
  let mark: TestcaseModel | undefined;
  let last: TestcaseModel | undefined;
  // The events that wait for the canvas, in their order, and since when the first one waits.
  const waiting: (() => void)[] = [];
  let waitingSince: number | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  /** The size of a node of the recorded graph, when the canvas has measured it. */
  function sizeOf(node: string): NodeSize | undefined {
    const size = place === undefined ? undefined : measured?.({ graph: place.graph, node });
    return size === "pending" ? undefined : size;
  }

  /** True while the canvas is about to measure the node that the next one goes after. */
  function tailPending(): boolean {
    const tail = place === undefined ? undefined : [...place.ids.values()].at(-1);
    if (place === undefined || tail === undefined) return false;
    return measured?.({ graph: place.graph, node: tail }) === "pending";
  }

  /** Does the events that wait, oldest first, each one when the canvas is ready for it. */
  function drain(): void {
    clearTimeout(retry);
    while (waiting.length > 0) {
      waitingSince ??= Date.now();
      if (tailPending() && Date.now() - waitingSince < MEASURE_PATIENCE_MS) {
        retry = setTimeout(drain, MEASURE_RETRY_MS);
        return;
      }
      waitingSince = undefined;
      waiting.shift()?.();
    }
  }

  function later(work: () => void): void {
    waiting.push(work);
    drain();
  }

  function prepare(request: RecordRequest): boolean {
    const graph = editor.value.model.graph(request.graph);
    const anchor = graph === undefined ? undefined : anchorOf(graph, request.anchor);
    notice.value = "";
    if (anchor === undefined) return false;
    place = {
      graph: request.graph,
      anchor,
      replaceRest: request.replaceRest ?? false,
      groupByPage: request.groupByPage,
      ids: new Map(),
    };
    screenshots = request.screenshots;
    return true;
  }

  async function record(params: JsonObject): Promise<void> {
    const runtime = session;
    if (runtime === undefined) return;
    phase.value = "starting";
    before = mark = editor.value.model;
    last = undefined;
    try {
      await runtime.request("record.start", params);
      if (phase.value === "starting") phase.value = "recording";
    } catch (error) {
      if (!(error instanceof HostError)) {
        clear();
        throw error;
      }
      notice.value = error.message;
      await end();
    }
  }

  /** The recording is over: its steps become one, and a run it was in is stopped. */
  async function end(): Promise<void> {
    const runtime = session;
    const stopRun = inRun;
    clear();
    if (!stopRun || runtime === undefined) return;
    try {
      await runtime.request("stop", {});
    } catch (error) {
      // The run ended meanwhile, or the runtime went away: its events say so.
      if (!(error instanceof HostError)) throw error;
    }
  }

  function clear(): void {
    clearTimeout(retry);
    waiting.length = 0;
    waitingSince = undefined;
    if (before !== undefined) editor.value.joinSince(before);
    phase.value = undefined;
    place = before = mark = last = undefined;
    inRun = false;
  }

  /**
   * Puts the node of a `record.action` event into the graph; the node it added, if any. With
   * `ownStep` the change is a step of undo of its own, as a change of the user is.
   */
  function apply(params: JsonObject, ownStep = false): AddedNode | undefined {
    const current = editor.value;
    const base = current.model;
    const action = place === undefined ? undefined : recordedAction(base, place, params, sizeOf);
    if (action === undefined) return undefined;
    const result = current.execute(...action.commands);
    if (!result.ok) {
      notice.value = result.message;
      return undefined;
    }
    const node =
      params["replaces"] === undefined ? [...action.place.ids.values()].at(-1) : undefined;
    const shown = node === undefined ? undefined : { graph: action.place.graph, node };
    if (shown !== undefined) added.value = shown;
    place = action.place;
    if (current.model === base) return shown;
    // Recorded steps one after the other are one step: a long recording keeps its first model
    // in the undo list, which forgets the oldest steps.
    if (!ownStep && base === last && mark !== undefined) current.joinSince(mark);
    else mark = base;
    last = ownStep ? undefined : current.model;
    return shown;
  }

  function addVisionStep(picture: CapturedPicture): AddedNode | undefined {
    if (phase.value !== "recording" || place === undefined) return undefined;
    // The runtime names its recorded nodes `rec_<n>`, so this id is never one of them.
    const recordedId = `vision_${place.ids.size + 1}`;
    return apply(
      {
        node: { id: recordedId, type: VISION_OBJECT },
        // The picture is an answer of the runtime that `capturedOf` checked: it is JSON.
        screenshot: picture as unknown as JsonObject,
      },
      true,
    );
  }

  function heard({ method, params }: SessionEvent): void {
    switch (method) {
      case "paused":
        if (phase.value === "waiting" && params["reason"] === "until") void record({ screenshots });
        return;
      case "record.action":
        if (live.value) later(() => apply(params));
        return;
      case "record.finished":
        if (live.value) later(() => finished(params));
        return;
      case "run.finished":
        if (phase.value === "waiting" && params["error_code"] !== "stop_requested") {
          notice.value = t("record.not_reached");
        }
        if (inRun) clear();
        return;
    }
  }

  /** The runtime ended the recording: the rest of the flow makes room for the last node. */
  function finished(params: JsonObject): void {
    const message = params["error_message"];
    if (params["reason"] === "failed") {
      notice.value = typeof message === "string" ? message : t("record.failed");
    }
    const rest = place === undefined ? undefined : restMoved(editor.value.model, place, sizeOf);
    if (rest !== undefined) editor.value.execute(rest);
    void end();
  }

  async function start(request: RecordRequest, url: string, waitForUser: boolean): Promise<void> {
    if (session === undefined || phase.value !== undefined || !prepare(request)) return;
    await record({
      ...(url === "" ? {} : { url }),
      ...(waitForUser ? { wait_for_user: true } : {}),
      screenshots,
      browser: browserSettings(editor.value.model),
    });
  }

  function awaitRun(request: RecordRequest): void {
    if (session === undefined || phase.value !== undefined || !prepare(request)) return;
    inRun = true;
    phase.value = "waiting";
  }

  async function stop(): Promise<void> {
    const runtime = session;
    if (runtime === undefined || (phase.value !== "starting" && phase.value !== "recording")) {
      return;
    }
    phase.value = "stopping";
    try {
      await runtime.request("record.stop", {});
    } catch (error) {
      // The recording ended meanwhile: `record.finished` says so.
      if (!(error instanceof HostError)) throw error;
    }
  }

  function useSession(next: RuntimeSession | undefined): void {
    listening?.dispose();
    session = next;
    // A recording does not outlive its runtime.
    if (phase.value !== undefined) clear();
    listening = next?.onEvent(heard);
  }

  return {
    phase,
    live,
    notice,
    added,
    start,
    awaitRun,
    cancel: () => {
      if (phase.value === "waiting") clear();
    },
    stop,
    addVisionStep,
    useSession,
    dispose: () => listening?.dispose(),
  };
}
