// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { IDE_NOT_OPENED_EVENT, type JsonObject, type SessionEvent } from "../host/index.js";
import {
  failedStep,
  isActive,
  isWaiting,
  MAX_LOG_LINES,
  newRun,
  resumeRequested,
  runEvent,
  runRefused,
  runStarted,
  runtimeLost,
  statusesOf,
  stopRequested,
  withoutNodeStates,
  type RunState,
} from "./run-record.js";
import { runResult } from "./run-result.js";

const RUN_ID = "019ae5c9-11d0-7a44-8c3e-5b6c7d8e9f10";

const event = (method: string, params: JsonObject): SessionEvent => ({ method, params });

/** A `span.started` event of a span of a node. */
function started(id: number, parent: number | null, ref: JsonObject, kind = "node"): SessionEvent {
  return event("span.started", {
    span_id: id,
    parent_span_id: parent,
    kind,
    ref,
    name: `span ${id}`,
    iteration: [],
    start_offset_us: 1000,
  });
}

/** A `span.finished` event, as the runtime writes it to `spans.jsonl`. */
function finished(
  id: number,
  parent: number | null,
  ref: JsonObject,
  status: string,
  more: JsonObject = {},
  kind = "node",
): SessionEvent {
  const times =
    status === "not_executed"
      ? {}
      : { start_offset_us: 1000, wall_us: 2500, duration_us: 2000, timing_source: "wall" };
  return event("span.finished", {
    span_id: id,
    parent_span_id: parent,
    kind,
    ref,
    name: `span ${id}`,
    iteration: [],
    status,
    ...times,
    ...more,
  });
}

const runFinished = (exit: string, state: number, more: JsonObject = {}): SessionEvent =>
  event("run.finished", { run_id: RUN_ID, exit, state, duration_us: 3_200_000, ...more });

const play = (events: readonly SessionEvent[], from: RunState = newRun()): RunState =>
  events.reduce(runEvent, from);

const main = (node: string): JsonObject => ({ graph: "main", node });

/** A `node.started` event, or `node.finished` with a status. */
const reached = (node: string, status?: string): SessionEvent =>
  status === undefined
    ? event("node.started", { ref: main(node), iteration: [] })
    : event("node.finished", { ref: main(node), iteration: [], status });

test("every node that runs shows its state, also one without a span", () => {
  let state = play([reached("start"), reached("start", "ok"), reached("n2")]);
  expect(statusesOf(state, "main")).toEqual(
    new Map([
      ["start", "ok"],
      ["n2", "running"],
    ]),
  );
  // The span of a measured node ends after the node and knows its limits: it has the last word.
  state = play(
    [
      started(3, null, main("n2")),
      reached("n2", "ok"),
      finished(3, null, main("n2"), "warning"),
      reached("n3"),
      reached("n3", "timed_out"),
    ],
    state,
  );
  expect(statusesOf(state, "main")).toEqual(
    new Map([
      ["start", "ok"],
      ["n2", "warning"],
      ["n3", "failed"],
    ]),
  );
  expect(state.spans.map(({ id }) => id)).toEqual([3]);

  // Events of another shape are left out.
  const same = play(
    [
      event("node.started", { ref: { graph: "main" }, iteration: [] }),
      event("node.finished", { ref: main("n4"), iteration: [], status: "warning" }),
      event("node.finished", { ref: "n4", iteration: [], status: "ok" }),
    ],
    state,
  );
  expect(same).toBe(state);
});

test("a run that passes: the states of its nodes, its spans with their durations, its log", () => {
  let state = play([
    event("run.started", {
      run_id: RUN_ID,
      testcase_id: RUN_ID,
      started_at: "2026-12-08T09:00:00Z",
    }),
    started(1, null, {}, "run"),
    started(2, 1, { graph: "main" }, "graph"),
    started(3, 2, main("n2")),
  ]);
  expect(state.phase).toBe("running");
  expect(state.runId).toBe(RUN_ID);
  expect(statusesOf(state, "main")).toEqual(new Map([["n2", "running"]]));
  expect(isActive(state)).toBe(true);

  state = play(
    [
      event("log", {
        offset_us: 10,
        source: "runtime",
        level: "info",
        message: "Browser started.",
      }),
      finished(3, 2, main("n2"), "warning", { warning_ms: 1, critical_ms: 5 }),
      started(4, 2, main("n3")),
      finished(4, 2, main("n3"), "ok"),
      finished(2, 1, { graph: "main" }, "warning", {}, "graph"),
      finished(1, null, {}, "warning", {}, "run"),
      runFinished("warning", 1),
    ],
    state,
  );
  expect(state.phase).toBe("finished");
  expect(isActive(state)).toBe(false);
  expect(state.end).toEqual({
    exit: "warning",
    state: 1,
    durationMs: 3200,
    stopped: false,
    errorMessage: undefined,
  });
  expect(statusesOf(state, "main")).toEqual(
    new Map([
      ["n2", "warning"],
      ["n3", "ok"],
    ]),
  );
  expect(state.spans.map(({ id, depth, status }) => [id, depth, status])).toEqual([
    [1, 0, "warning"],
    [2, 1, "warning"],
    [3, 2, "warning"],
    [4, 2, "ok"],
  ]);
  expect(state.spans[2]).toMatchObject({ durationMs: 2, warningMs: 1, criticalMs: 5 });
  expect(state.log).toEqual([{ level: "info", source: "runtime", message: "Browser started." }]);
});

test("a run that fails keeps the sentence of the runtime, and the nodes it did not reach are skipped", () => {
  const sentence = "The page did not finish loading within 10 seconds.";
  const state = play([
    started(1, null, {}, "run"),
    started(2, 1, main("n2")),
    finished(2, 1, main("n2"), "timed_out", { error_code: "web_timeout", error_message: sentence }),
    finished(3, 1, main("n3"), "not_executed"),
    runFinished("failed", 3, { error_code: "web_timeout", error_message: sentence }),
  ]);
  expect(statusesOf(state, "main")).toEqual(
    new Map([
      ["n2", "failed"],
      ["n3", "skipped"],
    ]),
  );
  expect(state.spans[1]).toMatchObject({
    status: "timed_out",
    errorCode: "web_timeout",
    errorMessage: sentence,
  });
  expect(state.spans[2]).toMatchObject({ id: 3, depth: 1, status: "not_executed" });
  expect(state.end).toMatchObject({
    exit: "failed",
    state: 3,
    errorCode: "web_timeout",
    errorMessage: sentence,
  });
});

test("the step where a run failed is the innermost failed node, with whether the page has a picture", () => {
  const sentence = "The text of the element does not contain the expected text.";
  const failure = { error_code: "assertion_failed", error_message: sentence };
  const call = { graph: "main", node: "n4" };
  const state = play([
    started(1, null, {}, "run"),
    finished(2, 1, main("n2"), "ok", { screenshots: { on_success: 0 } }),
    started(3, 1, call, "function_call"),
    finished(4, 3, { graph: "f1", node: "check" }, "failed", {
      ...failure,
      screenshots: { on_failure: 1 },
    }),
    finished(3, 1, call, "failed", failure, "function_call"),
    finished(5, 1, main("n5"), "not_executed"),
    runFinished("failed", 3, failure),
  ]);
  expect(failedStep(state)).toMatchObject({ id: 4, node: "check", picture: true });
  expect(state.spans.find(({ id }) => id === 3)?.picture).toBe(false);

  // A check of the page whose test case takes no pictures, and a run where no node failed.
  const without = play([
    started(1, null, {}, "run"),
    finished(2, 1, main("n2"), "failed", failure),
    runFinished("failed", 3, failure),
  ]);
  expect(failedStep(without)).toMatchObject({ id: 2, picture: false });
  expect(failedStep(play([started(1, null, {}, "run"), runFinished("ok", 0)]))).toBeUndefined();
});

test("a node of a function is named by its graph, a collapsed group by its id on the canvas", () => {
  const state = play([
    started(1, null, main("n4"), "function_call"),
    started(2, 1, { graph: "login", node: "f2" }),
    started(3, 1, { graph: "main", group: "g1" }, "group"),
  ]);
  expect(statusesOf(state, "main")).toEqual(
    new Map([
      ["n4", "running"],
      ["group:g1", "running"],
    ]),
  );
  expect(statusesOf(state, "login")).toEqual(new Map([["f2", "running"]]));
  expect(statusesOf(state, "exit").size).toBe(0);
});

test("a stopped run: the run ends with run.finished, which says it was stopped", () => {
  let state = play([started(1, null, main("n2"))]);
  state = stopRequested(state);
  expect(state.phase).toBe("stopping");
  expect(isActive(state)).toBe(true);
  state = play(
    [
      finished(1, null, main("n2"), "failed", { error_code: "stop_requested" }),
      runFinished("failed", 3, { error_code: "stop_requested" }),
    ],
    state,
  );
  expect(state).toMatchObject({ phase: "finished", end: { stopped: true } });
  expect(statusesOf(state, "main")).toEqual(new Map([["n2", "stopped"]]));
  // A request to stop after the end changes nothing.
  expect(stopRequested(state)).toBe(state);

  // The node that was running when Stop came failed on its own: the run failed.
  const failed = play(
    [runFinished("failed", 3, { error_code: "web_timeout" })],
    stopRequested(play([started(1, null, main("n2"))])),
  );
  expect(failed).toMatchObject({ phase: "finished", end: { stopped: false } });
  expect(statusesOf(failed, "main")).toEqual(new Map([["n2", "failed"]]));
  expect(failed.spans.map(({ status }) => status)).toEqual(["failed"]);
});

const STOP = { error_code: "stop_requested", error_message: "The run was ended on request." };
const TIMEOUT = { error_code: "web_timeout", error_message: "The page took too long." };
const ofGraph = (graph: string): JsonObject => ({ graph });

/** A run whose node `check` failed, and whose failure was handled: the run went on. */
const handled: readonly SessionEvent[] = [
  started(1, null, {}, "run"),
  started(2, 1, ofGraph("main"), "graph"),
  reached("check"),
  started(3, 2, main("check")),
  reached("check", "failed"),
  finished(3, 2, main("check"), "failed", TIMEOUT),
];

test("what the stop ended is stopped, as soon as exit begins; a node that failed before stays failed", () => {
  const wait = { graph: "f1", node: "wait" };
  // The stop comes in a node without a measure, inside a function, inside a measured group.
  let state = play([
    ...handled,
    started(4, 2, { graph: "main", group: "g1" }, "group"),
    reached("call"),
    started(5, 4, main("call"), "function_call"),
    event("node.started", { ref: wait, iteration: [] }),
    event("node.finished", { ref: wait, iteration: [], status: "failed" }),
    reached("call", "failed"),
    finished(5, 4, main("call"), "failed", STOP, "function_call"),
    finished(4, 2, { graph: "main", group: "g1" }, "failed", {}, "group"),
    finished(2, 1, ofGraph("main"), "failed", {}, "graph"),
    started(6, 1, ofGraph("exit"), "graph"),
  ]);
  const nodes = new Map([
    ["check", "failed"],
    ["group:g1", "stopped"],
    ["call", "stopped"],
  ]);
  expect(statusesOf(state, "main")).toEqual(nodes);
  expect(statusesOf(state, "f1")).toEqual(new Map([["wait", "stopped"]]));

  state = play(
    [
      event("node.started", { ref: { graph: "exit", node: "bye" }, iteration: [] }),
      event("node.finished", { ref: { graph: "exit", node: "bye" }, iteration: [], status: "ok" }),
      finished(6, 1, ofGraph("exit"), "ok", {}, "graph"),
      finished(1, null, {}, "failed", {}, "run"),
      runFinished("failed", 3, STOP),
    ],
    state,
  );
  expect(statusesOf(state, "main")).toEqual(nodes);
  expect(statusesOf(state, "exit")).toEqual(new Map([["bye", "ok"]]));
  expect(state.spans.map(({ id, status }) => [id, status])).toEqual([
    [1, "stopped"],
    [2, "stopped"],
    [3, "failed"],
    [4, "stopped"],
    [5, "stopped"],
    [6, "ok"],
  ]);
  expect(failedStep(state)?.node).toBe("check");
});

test("a run stopped before its next node: only the graph and the run say so", () => {
  const state = play([
    started(1, null, {}, "run"),
    started(2, 1, ofGraph("main"), "graph"),
    reached("n2"),
    reached("n2", "ok"),
    finished(2, 1, ofGraph("main"), "failed", {}, "graph"),
    started(3, 1, ofGraph("exit"), "graph"),
    finished(3, 1, ofGraph("exit"), "ok", {}, "graph"),
    finished(1, null, {}, "failed", {}, "run"),
    runFinished("failed", 3, STOP),
  ]);
  expect(state.spans.map(({ status }) => status)).toEqual(["stopped", "stopped", "ok"]);
  expect(statusesOf(state, "main")).toEqual(new Map([["n2", "ok"]]));
});

test("a failure of main stays one when the run is stopped after it, in fail", () => {
  const note = { graph: "fail", node: "note" };
  const state = play([
    ...handled,
    finished(2, 1, ofGraph("main"), "failed", {}, "graph"),
    started(4, 1, ofGraph("fail"), "graph"),
    event("node.started", { ref: note, iteration: [] }),
    event("node.finished", { ref: note, iteration: [], status: "failed" }),
    finished(4, 1, ofGraph("fail"), "failed", {}, "graph"),
    started(5, 1, ofGraph("exit"), "graph"),
    finished(5, 1, ofGraph("exit"), "ok", {}, "graph"),
    finished(1, null, {}, "failed", {}, "run"),
    runFinished("failed", 3, STOP),
  ]);
  expect(statusesOf(state, "main")).toEqual(new Map([["check", "failed"]]));
  expect(statusesOf(state, "fail")).toEqual(new Map([["note", "stopped"]]));
  expect(state.spans.map(({ status }) => status)).toEqual([
    "stopped",
    "failed",
    "failed",
    "stopped",
    "ok",
  ]);
});

test("what still was running when a stopped run ended was stopped", () => {
  const state = play([
    started(1, null, {}, "run"),
    started(2, 1, ofGraph("main"), "graph"),
    reached("n2"),
    started(3, 2, main("n2")),
    runFinished("failed", 3, STOP),
  ]);
  expect(state.spans.map(({ status }) => status)).toEqual(["stopped", "stopped", "stopped"]);
  expect(statusesOf(state, "main")).toEqual(new Map([["n2", "stopped"]]));
});

test("what the assistant and the tool server are told of a stopped run does not call it failed", () => {
  const result = runResult(play([...handled.slice(0, 2), runFinished("failed", 3, STOP)]));
  expect(result).toMatchObject({ exit: "stopped", stopped: true, failed_nodes: [] });
  expect(JSON.stringify(result)).not.toContain('"failed"');
});

test("when the runtime goes away, what was running failed, and later events are left out", () => {
  let state = play([started(1, null, {}, "run"), started(2, 1, main("n2"))]);
  state = runtimeLost(state);
  expect(state.phase).toBe("lost");
  expect(statusesOf(state, "main")).toEqual(new Map([["n2", "failed"]]));
  expect(state.spans.map((span) => span.status)).toEqual(["failed", "failed"]);
  expect(play([started(3, 1, main("n3")), runFinished("ok", 0)], state)).toBe(state);
  // Without a run going on there is nothing to lose.
  const ended = play([runFinished("ok", 0)]);
  expect(runtimeLost(ended)).toBe(ended);
});

test("events in an unexpected order", () => {
  // Events may come before the answer to `run`; a span may end without a start; a late start of
  // a span that ended changes nothing; a span whose parent is unknown is at the top.
  let state = play([
    finished(5, 4, main("n2"), "ok"),
    started(5, 4, main("n2")),
    started(6, 99, main("n3")),
  ]);
  expect(state.phase).toBe("starting");
  expect(state.spans.map(({ id, depth, status }) => [id, depth, status])).toEqual([
    [5, 0, "ok"],
    [6, 0, "running"],
  ]);
  expect(statusesOf(state, "main").get("n2")).toBe("ok");
  state = runStarted(state, RUN_ID);
  expect(state.phase).toBe("running");
  // run.finished of another run is not the end of this one.
  expect(
    play([event("run.finished", { ...runFinished("ok", 0).params, run_id: "other" })], state),
  ).toBe(state);
  state = play([runFinished("ok", 0)], state);
  expect(state.phase).toBe("finished");
  // The answer to `run` after the end changes nothing.
  expect(runStarted(state, RUN_ID)).toBe(state);
});

test("a span of a node the test case does not have is listed, and no other node changes", () => {
  const state = play([started(1, null, main("ghost")), finished(1, null, main("ghost"), "ok")]);
  expect(state.spans).toHaveLength(1);
  expect(statusesOf(state, "main")).toEqual(new Map([["ghost", "ok"]]));
});

test("events of another shape are left out", () => {
  const before = play([started(1, null, main("n2"))]);
  const wrong: SessionEvent[] = [
    event("run.started", { run_id: 7 }),
    event("span.started", { span_id: 0, parent_span_id: null, kind: "node", ref: {}, name: "x" }),
    event("span.started", { span_id: 2, parent_span_id: "1", kind: "node", ref: {}, name: "x" }),
    event("span.started", { span_id: 2, parent_span_id: null, kind: "step", ref: {}, name: "x" }),
    event("span.started", { span_id: 2, parent_span_id: null, kind: "node", ref: [], name: "x" }),
    event("span.started", { span_id: 2, parent_span_id: null, kind: "node", ref: {} }),
    finished(1, null, main("n2"), "great"),
    event("log", { offset_us: 0, source: "runtime", level: "loud", message: "x" }),
    event("log", { offset_us: 0, source: "shell", level: "info", message: "x" }),
    event("log", { offset_us: 0, source: "runtime", level: "info" }),
    event("run.finished", { run_id: RUN_ID, exit: "great", state: 0, duration_us: 1 }),
    event("run.finished", { run_id: RUN_ID, exit: "ok", state: 4, duration_us: 1 }),
    event("run.finished", { run_id: RUN_ID, exit: "ok", state: 0, duration_us: -1 }),
    event("run.finished", { exit: "ok", state: 0, duration_us: 1 }),
    event("value.changed", {
      offset_us: 0,
      span_id: 1,
      kind: "variable",
      name: "x",
      type: "integer",
      value: 1,
    }),
    event("record.action", {}),
  ];
  expect(play(wrong, before)).toBe(before);
});

test("a run that did not start says why; the log keeps its newest lines", () => {
  expect(runRefused(newRun(), "No test case is loaded.")).toMatchObject({
    phase: "refused",
    refusal: "No test case is loaded.",
  });
  const lines = Array.from({ length: MAX_LOG_LINES + 5 }, (_, index) =>
    event("log", { offset_us: index, source: "user", level: "debug", message: `${index}` }),
  );
  const state = play(lines);
  expect(state.log).toHaveLength(MAX_LOG_LINES);
  expect(state.log[0]?.message).toBe("5");
});

test("a change of the test case takes the states of the nodes away and keeps the rest", () => {
  const state = play([started(1, null, main("n2")), finished(1, null, main("n2"), "ok")]);
  const changed = withoutNodeStates(state);
  expect(statusesOf(changed, "main").size).toBe(0);
  expect(changed.spans).toBe(state.spans);
  expect(withoutNodeStates(changed)).toBe(changed);
  expect(statusesOf(undefined, "main").size).toBe(0);
});

const paused = (reason: string, node = "n2", more: JsonObject = {}): SessionEvent =>
  event("paused", { reason, graph: "main", node, call_stack: [], ...more });

test("the node where the run waits is the next one; after until it keeps its state", () => {
  const running = runStarted(newRun(), RUN_ID);
  let state = play([reached("n1"), reached("n1", "ok"), paused("breakpoint")], running);
  expect(state.paused).toEqual({ reason: "breakpoint", graph: "main", node: "n2", callStack: [] });
  expect(statusesOf(state, "main")).toEqual(
    new Map([
      ["n1", "ok"],
      ["n2", "next"],
    ]),
  );
  expect(isWaiting(state)).toBe(true);

  // A command was sent: the run takes no other until it goes on.
  state = resumeRequested(state);
  expect(state.resuming).toBe(true);
  expect(isWaiting(state)).toBe(false);
  expect(resumeRequested(state)).toBe(state);
  state = play([event("resumed", {}), reached("n2")], state);
  expect(state.paused).toBeUndefined();
  expect(state.resuming).toBe(false);
  expect(statusesOf(state, "main").get("n2")).toBe("running");

  const until = play([reached("n2", "ok"), paused("until")], state);
  expect(statusesOf(until, "main").get("n2")).toBe("ok");
  expect(isWaiting(until)).toBe(true);
});

test("a stop on a line of code is a wait in the IDE: the run takes no command meanwhile", () => {
  const state = play([reached("n2"), paused("code_breakpoint")], runStarted(newRun(), RUN_ID));
  expect(statusesOf(state, "main").get("n2")).toBe("ide");
  expect(isWaiting(state)).toBe(false);
  expect(resumeRequested(state)).toBe(state);
});

test("code that waits for the IDE says where and on which port, until the IDE has it", () => {
  const place = { file: "C:\\workspaces\\w\\code\\n2.py", line: 12, port: 50712 };
  const waiting = play([reached("n2"), event("debug.attach", place)], runStarted(newRun(), RUN_ID));
  expect(waiting.attach).toEqual(place);
  // An event of the host alone says nothing; after `debug.attach` it says the IDE did not open.
  expect(play([event(IDE_NOT_OPENED_EVENT, {})], runStarted(newRun(), RUN_ID)).attach).toBe(
    undefined,
  );
  const alone = play([event(IDE_NOT_OPENED_EVENT, {})], waiting);
  expect(alone.attach).toEqual({ ...place, notOpened: true });
  expect(play([event("debug.attach", { file: 1, line: 12, port: 50712 })], alone)).toBe(alone);
  // The IDE attached: the code stands on the line, and goes on.
  const stopped = play([paused("code_breakpoint")], alone);
  expect(stopped.attach).toBe(undefined);
  expect(statusesOf(stopped, "main").get("n2")).toBe("ide");
});

test("a wait inside a function names the calls that lead there; the end of the run ends the wait", () => {
  const inFunction = event("paused", {
    reason: "step",
    graph: "f_login",
    node: "f3",
    call_stack: [main("n4")],
  });
  const state = play([inFunction], runStarted(newRun(), RUN_ID));
  expect(state.paused?.callStack).toEqual([{ graph: "main", node: "n4" }]);
  expect(statusesOf(state, "f_login").get("f3")).toBe("next");
  expect(statusesOf(state, "main").size).toBe(0);

  const ended = play([runFinished("ok", 0)], resumeRequested(state));
  expect(ended.paused).toBeUndefined();
  expect(ended.resuming).toBe(false);
  expect(isWaiting(ended)).toBe(false);
});

test("a paused event of another shape is left out", () => {
  const before = runStarted(newRun(), RUN_ID);
  const wrong = [
    paused("nap"),
    event("paused", { reason: "pause", graph: "main", call_stack: [] }),
    paused("pause", "n2", { call_stack: [{ graph: "main" }] }),
    paused("pause", "n2", { call_stack: "main" }),
  ];
  expect(play(wrong, before)).toBe(before);
});
