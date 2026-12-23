// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ReportContent, ReportSpan, ReportStep } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { stoppedIn, wasStopped } from "./stop.js";
import { restOf, stepsOf } from "./timeline.js";

const STOP = { error_code: "stop_requested", error_message: "The run was ended on request." };
const REAL = { error_code: "web_timeout", error_message: "The page took too long." };

function span(
  id: number,
  parent: number | null,
  kind: ReportSpan["kind"],
  ref: ReportSpan["ref"],
  [start, wall]: readonly [number, number],
  fields: Partial<ReportSpan> = {},
): ReportSpan {
  return {
    span_id: id,
    parent_span_id: parent,
    kind,
    ref,
    name: `span ${id}`,
    iteration: [],
    start_offset_us: start,
    wall_us: wall,
    status: "ok",
    ...fields,
  };
}

function line(
  graph: string,
  node: string,
  [start, wall]: readonly [number, number],
  more: Partial<ReportStep> = {},
): ReportStep {
  return {
    ref: { graph, node },
    iteration: [],
    start_offset_us: start,
    wall_us: wall,
    status: "ok",
    ...more,
  };
}

function report(
  spans: ReportSpan[],
  flow: ReportStep[],
  run: Partial<ReportContent["run"]> = {},
): ReportContent {
  return {
    run: {
      testcase_name: "example",
      hostname: "host",
      runtime_version: "0.1.0",
      platform: "windows",
      trigger: "editor",
      arguments: {},
      started_at: "2026-12-12T10:00:00.000Z",
      utc_offset_minutes: 60,
      duration_us: 1000,
      exit: "failed",
      state: 3,
      ...STOP,
      ...run,
    },
    spans,
    flow,
    values: [],
    log: [],
    artifacts: [],
    pictures: false,
  };
}

const failed = { status: "failed" } as const;
const inside = { call_stack: [{ graph: "main", node: "call" }] } as Partial<ReportStep>;

// `check` failed and its failure was handled. Then the run was stopped inside the function that
// `call` calls, in a node without a measure; the graph `exit` ran after it.
const STOPPED = report(
  [
    span(1, null, "run", {}, [0, 900], failed),
    span(2, 1, "graph", { graph: "main" }, [1, 700], failed),
    span(3, 2, "node", { graph: "main", node: "check" }, [10, 50], { ...failed, ...REAL }),
    span(4, 2, "group", { graph: "main", group: "g1" }, [100, 600], failed),
    span(5, 4, "function_call", { graph: "main", node: "call" }, [100, 600], {
      ...failed,
      ...STOP,
    }),
    span(6, 1, "graph", { graph: "exit" }, [710, 100]),
  ],
  [
    line("main", "check", [10, 50], { ...failed, span_id: 3 }),
    line("main", "call", [100, 600], { ...failed, span_id: 5 }),
    line("f", "wait", [110, 590], { ...failed, ...inside }),
    line("exit", "bye", [711, 90]),
  ],
);

test("what the stop of a run ended is stopped, and a node that failed before stays failed", () => {
  expect(wasStopped(STOPPED.run)).toBe(true);
  expect([...stoppedIn(STOPPED).spans]).toEqual([1, 2, 4, 5]);
  expect(stepsOf(STOPPED).map(({ node, status, message }) => [node, status, message])).toEqual([
    ["check", "failed", REAL.error_message],
    ["call", "stopped", STOP.error_message],
    ["wait", "stopped", undefined],
    ["bye", "ok", undefined],
  ]);
  expect(restOf(STOPPED).groups.get("main")?.get("g1")).toBe("stopped");
});

test("without the flow of the run, the measured nodes tell where the stop came", () => {
  const { spans } = stoppedIn({ ...STOPPED, flow: [] });
  expect([...spans]).toEqual([1, 2, 4, 5]);
});

test("a run stopped in fail did fail in main; a node that never ended was stopped", () => {
  const content = report(
    [
      span(1, null, "run", {}, [0, 900], failed),
      span(2, 1, "graph", { graph: "main" }, [1, 100], failed),
      span(3, 1, "graph", { graph: "fail" }, [101, 700], failed),
      span(4, 1, "graph", { graph: "exit" }, [801, 90]),
    ],
    [
      line("main", "check", [10, 91], failed),
      line("fail", "note", [102, 698], failed),
      { ref: { graph: "exit", node: "bye" }, iteration: [], start_offset_us: 802 },
    ],
  );
  expect([...stoppedIn(content).spans]).toEqual([1, 3]);
  expect(stepsOf(content).map(({ status }) => status)).toEqual(["failed", "stopped", "stopped"]);
});

test("in a run that failed, nothing is stopped", () => {
  const content = { ...STOPPED, run: { ...STOPPED.run, ...REAL } };
  expect(stoppedIn(content).steps.size).toBe(0);
  // What the runtime itself calls stopped does not make the run a stopped one.
  expect(stoppedIn(content).spans.size).toBe(0);
  expect(stepsOf(content)[2]?.status).toBe("failed");
});
