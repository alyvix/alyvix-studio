// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ReportContent, ReportSpan, ReportValue } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import {
  detailsOf,
  logUntil,
  machineTime,
  stepOfSpan,
  transactionsOf,
  valuesAt,
} from "./moment.js";
import { stepsOf, Timeline } from "./timeline.js";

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

function value(offset: number, name: string, given: unknown, kind = "variable"): ReportValue {
  return {
    offset_us: offset,
    span_id: 1,
    kind: kind as ReportValue["kind"],
    name,
    type: "string",
    value: given,
  };
}

const SPANS: ReportSpan[] = [
  span(1, null, { kind: "run", start_offset_us: 0 }),
  span(2, 1, { kind: "graph", ref: { graph: "main" }, start_offset_us: 0 }),
  span(3, 2, { kind: "group", ref: { graph: "main", group: "g" }, start_offset_us: 100 }),
  span(4, 3, {
    ref: { graph: "main", node: "a" },
    start_offset_us: 100,
    wall_us: 200,
    duration_us: 200,
  }),
  span(5, 4, { kind: "detail", ref: { graph: "main", node: "a", detail: "ttfb" } }),
  span(6, 3, { ref: { graph: "main", node: "b" }, status: "not_executed" }),
];

const REPORT: ReportContent = {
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
    exit: "ok",
    state: 0,
  },
  spans: SPANS,
  flow: [],
  values: [
    value(10, "total", "1"),
    value(500, "total", "2"),
    value(300, "read", "Welcome", "text"),
    value(20, "price", "9", "output"),
  ],
  log: [
    { offset_us: 5, source: "runtime", level: "info", message: "Browser started." },
    { offset_us: 600, source: "user", level: "info", message: "Later." },
  ],
  artifacts: [],
  pictures: false,
};

test("the values at a moment are the last of each one until then", () => {
  expect(valuesAt(REPORT, 0)).toEqual([]);
  expect(valuesAt(REPORT, 400).map((each) => [each.kind, each.name, each.value])).toEqual([
    ["output", "price", "9"],
    ["text", "read", "Welcome"],
    ["variable", "total", "1"],
  ]);
  expect(valuesAt(REPORT, 500).find((each) => each.name === "total")?.value).toBe("2");
});

test("a moment of the run is found on the clock of the machine", () => {
  const step = (node: string, start: number, unmeasured?: number) => ({
    ref: { graph: "main", node },
    iteration: [],
    start_offset_us: start,
    ...(unmeasured === undefined ? {} : { unmeasured_us: unmeasured }),
  });
  // The browser started for 1500 before the first node, and a screenshot took 400 after "a".
  const flow = [step("start", 0, 1500), step("a", 100, 1500), step("b", 300, 1900)];
  const at = (run: number) => machineTime({ ...REPORT, flow }, run);
  expect([at(0), at(50), at(100), at(250)]).toEqual([1500, 1550, 1600, 1750]);
  // The node "a" ended at 300 of the run; the machine went on to 2200 while the run stood still.
  expect([at(299), at(300), at(1000)]).toEqual([1799, 2200, 2900]);
  // Before the first node the two clocks go together until the browser starts.
  expect(machineTime({ ...REPORT, flow: [step("start", 10, 1500)] }, 5)).toBe(5);
  // A report of an older runtime does not say it.
  expect(machineTime(REPORT, 100)).toBeUndefined();
  expect(machineTime({ ...REPORT, flow: [step("start", 0)] }, 100)).toBeUndefined();
});

test("the log at a moment has the lines written until then", () => {
  expect(logUntil(REPORT, 100).map((line) => line.message)).toEqual(["Browser started."]);
  expect(logUntil(REPORT, 1000)).toHaveLength(2);
});

test("a measure has its details, and the transactions are the measures of nodes, groups and calls", () => {
  const node = SPANS[3];
  if (node === undefined) throw new Error("no node span");
  expect(detailsOf(REPORT, node).map((each) => each.span_id)).toEqual([5]);
  expect(transactionsOf(REPORT).map((each) => each.span_id)).toEqual([3, 4, 6]);
});

test("a measure leads to the step where it begins; one not executed leads nowhere", () => {
  const timeline = new Timeline(stepsOf(REPORT), REPORT.run.duration_us, {
    skipWaits: true,
    follow: true,
  });
  const [group, node, skipped] = transactionsOf(REPORT);
  if (group === undefined || node === undefined || skipped === undefined) {
    throw new Error("missing transactions");
  }
  expect(stepOfSpan(timeline, node)).toBe(0);
  // A group has no step of its own: its first node.
  expect(stepOfSpan(timeline, group)).toBe(0);
  expect(stepOfSpan(timeline, skipped)).toBe(-1);
});
