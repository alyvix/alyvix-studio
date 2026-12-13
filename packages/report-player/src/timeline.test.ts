// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ReportContent, ReportSpan, ReportStep } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import {
  MAX_DWELL_MS,
  MIN_DWELL_MS,
  restOf,
  SHOWN_END_MS,
  stepsOf,
  Timeline,
  TRAVEL_MS,
} from "./timeline.js";

const MS = 1000;

function span(id: number, parent: number | null, fields: Partial<ReportSpan>): ReportSpan {
  return {
    span_id: id,
    parent_span_id: parent,
    kind: "node",
    ref: {},
    name: `span ${id}`,
    iteration: [],
    status: "ok",
    ...fields,
  };
}

function ran(id: number, node: string, start: number, wall: number, status = "ok"): ReportSpan {
  return span(id, 1, {
    ref: { graph: "main", node },
    start_offset_us: start,
    wall_us: wall,
    duration_us: wall,
    timing_source: "wall",
    status: status as ReportSpan["status"],
  });
}

function line(
  node: string,
  start: number,
  wall: number,
  more: Partial<ReportStep> = {},
): ReportStep {
  return {
    ref: { graph: "main", node },
    iteration: [],
    start_offset_us: start,
    wall_us: wall,
    status: "ok",
    ...more,
  };
}

function report(
  fields: Partial<ReportContent>,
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
      duration_us: 5000 * MS,
      exit: "ok",
      state: 0,
      ...run,
    },
    spans: [],
    flow: [],
    values: [],
    log: [],
    artifacts: [],
    pictures: false,
    ...fields,
  };
}

// start (no measure) -> open (3 s, measured, warning) -> check (failed, no measure) in a run of 5 s.
const FAILED = report(
  {
    spans: [
      span(1, null, { kind: "run" }),
      ran(2, "open", 100 * MS, 3000 * MS, "warning"),
      span(3, 1, { ref: { graph: "main", node: "later" }, status: "not_executed" }),
      span(4, 1, { kind: "group", ref: { graph: "main", group: "g1" }, status: "critical" }),
    ],
    flow: [
      line("start", 10 * MS, 1),
      line("open", 100 * MS, 3000 * MS, { span_id: 2 }),
      line("check", 3200 * MS, 50 * MS, { status: "failed" }),
    ],
  },
  { exit: "failed", state: 3, error_message: "The page is not the one that was expected." },
);

test("the flow gives every node that ran, and the span of a measured node has the last word", () => {
  const steps = stepsOf(FAILED);
  expect(steps.map((step) => [step.node, step.status, step.end])).toEqual([
    ["start", "ok", 10 * MS + 1],
    ["open", "warning", 3100 * MS],
    ["check", "failed", 3250 * MS],
  ]);
  // The node the failure comes from has no span: it gets the sentence of the run.
  expect(steps[2]?.message).toBe("The page is not the one that was expected.");
  expect(steps[1]?.span?.span_id).toBe(2);
});

test("a report without its flow is replayed through its measured nodes", () => {
  const call = span(2, 1, {
    kind: "function_call",
    ref: { graph: "main", node: "call" },
    start_offset_us: 0,
    wall_us: 900,
  });
  const inner = span(3, 2, {
    ref: { graph: "f", node: "inner" },
    start_offset_us: 100,
    wall_us: 50,
  });
  const steps = stepsOf(report({ spans: [span(1, null, { kind: "run" }), inner, call] }));
  expect(steps.map((step) => step.node)).toEqual(["call", "inner"]);
  expect(steps[1]?.callStack).toEqual([{ graph: "main", node: "call" }]);
});

test("the failure of a call belongs to the node that failed inside it", () => {
  const steps = stepsOf(
    report(
      {
        flow: [
          line("call", 0, 900, { status: "failed" }),
          {
            ...line("inner", 100, 50, { status: "failed" }),
            ref: { graph: "f", node: "inner" },
            call_stack: [{ graph: "main", node: "call" }],
          },
        ],
      },
      { exit: "failed", error_message: "Why it failed." },
    ),
  );
  expect(steps.map((step) => step.message)).toEqual([undefined, "Why it failed."]);
});

test("each step is a travel and then its time, never shorter than the least and capped", () => {
  const steps = stepsOf(FAILED);
  const skipping = new Timeline(steps, 5000 * MS, { skipWaits: true, follow: true });
  // Before the first node 10 ms, then start (90 ms), open (3.1 s), check (1.8 s to the end).
  const least = 4 * MIN_DWELL_MS;
  expect(skipping.length).toBe(3 * TRAVEL_MS + 2 * MIN_DWELL_MS + 2 * MAX_DWELL_MS);
  expect(skipping.length).toBeGreaterThan(least);
  const real = new Timeline(steps, 5000 * MS, { skipWaits: false, follow: true });
  expect(real.length).toBe(3 * TRAVEL_MS + 2 * MIN_DWELL_MS + 3100 + 1800);

  // The marker is half way into the first node: no step has begun, the run stands still.
  const onTheWay = skipping.at(MIN_DWELL_MS + TRAVEL_MS / 2);
  expect(onTheWay).toMatchObject({ step: -1, travel: 0.5, run: 10 * MS });
  // Where a step has just begun.
  expect(skipping.at(skipping.playOfStep(1))).toMatchObject({ step: 1, run: 100 * MS });
  expect(skipping.at(skipping.playOfStep(1)).travel).toBeUndefined();
  // The time of the run goes both ways.
  expect(skipping.at(skipping.playOf(1650 * MS)).run).toBeCloseTo(1650 * MS);
  expect(skipping.at(1e9).play).toBe(skipping.length);
  expect(skipping.blocks[1]).toEqual({
    from: skipping.playOfStep(1) - TRAVEL_MS,
    to: skipping.playOfStep(1) + MAX_DWELL_MS,
  });
  expect(skipping.blocks).toHaveLength(3);
});

test("a node is running from its start, then it has the status it ended with", () => {
  const timeline = new Timeline(stepsOf(FAILED), 5000 * MS, { skipWaits: true, follow: true });
  const shown = (play: number): Record<string, string> =>
    Object.fromEntries(timeline.statuses(timeline.at(play)).get("main") ?? []);
  expect(shown(0)).toEqual({});
  expect(shown(timeline.playOfStep(0))).toEqual({ start: "running" });
  // Shown long enough, a node that took no time has ended.
  expect(shown(timeline.playOfStep(0) + MIN_DWELL_MS * 0.6)).toEqual({ start: "ok" });
  expect(shown(timeline.playOfStep(1) + 10)).toEqual({ start: "ok", open: "running" });
  expect(shown(timeline.playOfStep(2) - 1)).toEqual({ start: "ok", open: "warning" });
  expect(shown(timeline.length)).toEqual({ start: "ok", open: "warning", check: "failed" });
  // The picture changes only when the stamp does.
  const [one, other] = [
    timeline.at(timeline.playOfStep(1) + 10),
    timeline.at(timeline.playOfStep(1) + 20),
  ];
  expect(timeline.stamp(one)).toBe(timeline.stamp(other));
  expect(timeline.stamp(one)).not.toBe(timeline.stamp(timeline.at(timeline.playOfStep(2))));
});

test("a step that ends when the next one begins still shows how it ended, in its own part", () => {
  const steps = stepsOf(
    report({
      flow: [line("slow", 0, 2000 * MS, { status: "failed" }), line("after", 2000 * MS, 10)],
    }),
  );
  for (const skipWaits of [true, false]) {
    const timeline = new Timeline(steps, 2100 * MS, { skipWaits, follow: true });
    const moment = timeline.at(timeline.playOfEnd(0));
    expect(moment.step).toBe(0);
    expect(moment.travel).toBeUndefined();
    expect(timeline.statuses(moment).get("main")?.get("slow")).toBe("failed");
    // Not long before: the node still runs.
    const before = timeline.at(timeline.playOfEnd(0) - SHOWN_END_MS);
    expect(timeline.statuses(before).get("main")?.get("slow")).toBe("running");
  }
});

test("without following the functions a call is one step that lasts as long as its function", () => {
  const steps = stepsOf(
    report({
      flow: [
        line("call", 0, 900 * MS),
        {
          ...line("inner", 100 * MS, 500 * MS),
          ref: { graph: "f", node: "inner" },
          call_stack: [{ graph: "main", node: "call" }],
        },
        line("after", 1000 * MS, 10 * MS),
      ],
    }),
  );
  const over = new Timeline(steps, 1100 * MS, { skipWaits: false, follow: false });
  expect(over.steps.map((step) => step.node)).toEqual(["call", "after"]);
  expect(over.length).toBe(2 * TRAVEL_MS + 1000 + MIN_DWELL_MS);
  const inside = new Timeline(steps, 1100 * MS, { skipWaits: false, follow: true });
  const during = inside.statuses(inside.at(inside.playOfStep(1) + 10));
  // The call is still running while the node of its function runs.
  expect(during.get("main")?.get("call")).toBe("running");
  expect(during.get("f")?.get("inner")).toBe("running");
});

test("what never ran and the measured groups are told apart from the steps", () => {
  const { nodes, groups } = restOf(FAILED);
  expect(Object.fromEntries(nodes.get("main") ?? [])).toEqual({ later: "skipped" });
  expect(Object.fromEntries(groups.get("main") ?? [])).toEqual({ g1: "critical" });
});

test("a run without a node is still a replay of its time", () => {
  const empty = new Timeline([], 2000 * MS, { skipWaits: false, follow: true });
  expect(empty.length).toBe(2000);
  expect(empty.at(1000)).toMatchObject({ step: -1, run: 1000 * MS });
});

test("what the report tells of the inside of a step is played as it was, also when the waits are skipped", () => {
  // A script of 10 s: its calls go on until 4 s (one of them inside another detail), then it
  // works for 6 s without telling anything.
  const steps = stepsOf(
    report({
      spans: [
        span(1, null, { kind: "run" }),
        ran(2, "script", 0, 10_000 * MS),
        span(3, 2, { kind: "detail", start_offset_us: 500 * MS, wall_us: 1500 * MS }),
        span(4, 3, { kind: "detail", start_offset_us: 3000 * MS, wall_us: 1000 * MS }),
        ran(5, "after", 10_000 * MS, 10 * MS),
      ],
      flow: [
        { ...line("script", 0, 10_000 * MS), span_id: 2 },
        { ...line("after", 10_000 * MS, 10 * MS), span_id: 5 },
      ],
    }),
  );
  expect(steps.map((step) => step.busyUntil)).toEqual([4000 * MS, undefined]);

  const skipping = new Timeline(steps, 10_010 * MS, { skipWaits: true, follow: true });
  expect(skipping.length).toBe(2 * TRAVEL_MS + 4000 + MAX_DWELL_MS + MIN_DWELL_MS);
  const began = skipping.playOfStep(0);
  // The calls: one second of the replay is one second of the run.
  expect(skipping.at(began + 2500).run).toBeCloseTo(2500 * MS);
  expect(skipping.playOf(2500 * MS)).toBeCloseTo(began + 2500);
  // The rest: 6 s of the run in `MAX_DWELL_MS` of the replay.
  expect(skipping.at(began + 4000 + MAX_DWELL_MS / 2).run).toBeCloseTo(7000 * MS);
  expect(skipping.playOf(7000 * MS)).toBeCloseTo(began + 4000 + MAX_DWELL_MS / 2);

  const real = new Timeline(steps, 10_010 * MS, { skipWaits: false, follow: true });
  expect(real.length).toBe(2 * TRAVEL_MS + 10_000 + MIN_DWELL_MS);
  expect(real.at(real.playOfStep(0) + 7000).run).toBeCloseTo(7000 * MS);
});
