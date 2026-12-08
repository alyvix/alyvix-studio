// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TestcaseModel } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { canvasEdges, type TestcaseCanvasEdge } from "./adapter.js";
import { statusLabel, withAnimation, withGroups, type NodeRunStatus } from "./run-status.js";

const fixtures = join(
  import.meta.dirname,
  ...["..", "..", "..", "..", "alyvix-alpha", "alyvix", "spec", "fixtures", "testcases"],
);
const fixture = (file: string): unknown =>
  JSON.parse(readFileSync(join(fixtures, "portal_login", file), "utf8"));

/** Start (n1), Go to (n2), Fill (n3): n1 → n2 → n3. */
function mainGraph() {
  const graph = TestcaseModel.load(fixture("testcase.json"), fixture("layout.json")).graph({
    kind: "event",
    id: "main",
  });
  if (graph === undefined) throw new Error("the graph is missing");
  return graph;
}

const statuses = (entries: [string, NodeRunStatus][]): ReadonlyMap<string, NodeRunStatus> =>
  new Map(entries);

const animated = (edges: TestcaseCanvasEdge[]): string[] =>
  edges.filter((edge) => edge.animated === true).map((edge) => edge.id);

test("the execution edge into a running node is animated, and stops when the node ends", () => {
  const edges = canvasEdges(mainGraph());
  expect(withAnimation(edges, statuses([]))).toBe(edges);

  const into = withAnimation(edges, statuses([["n2", "running"]]));
  expect(animated(into)).toEqual(["n1.then>n2.in"]);
  expect(into[1]).toBe(edges[1]);

  const next = withAnimation(
    into,
    statuses([
      ["n2", "ok"],
      ["n3", "running"],
    ]),
  );
  expect(animated(next)).toEqual(["n2.then>n3.in"]);
  expect(animated(withAnimation(next, statuses([["n3", "ok"]])))).toEqual([]);
});

test("into a node with several ways in, only the way from a node that ran moves", () => {
  const exec = (id: string, source: string, target: string): TestcaseCanvasEdge => ({
    id,
    source,
    target,
    data: { kind: "exec" },
  });
  const edges = [
    exec("a>c", "a", "c"),
    exec("b>c", "b", "c"),
    { ...exec("a.v>c.v", "a", "c"), data: { kind: "data" as const } },
  ];
  expect(
    animated(
      withAnimation(
        edges,
        statuses([
          ["b", "ok"],
          ["c", "running"],
        ]),
      ),
    ),
  ).toEqual(["b>c"]);
  // Neither way in ran a node with a span of its own: both may be the way.
  expect(animated(withAnimation(edges, statuses([["c", "running"]])))).toEqual(["a>c", "b>c"]);
});

test("every status has its word", () => {
  const statuses: NodeRunStatus[] = ["running", "ok", "warning", "critical", "failed", "skipped"];
  expect(statuses.map((status) => statusLabel(status, (key) => key))).toEqual(
    statuses.map((status) => `run.status.${status}`),
  );
});

test("a collapsed group without a status of its own takes it from its nodes", () => {
  const groups = new Map([["group:g1", ["n2", "n3"]]]);
  const none = statuses([["n1", "ok"]]);
  expect(withGroups(none, groups)).toBe(none);

  const during = withGroups(
    statuses([
      ["n2", "failed"],
      ["n3", "running"],
    ]),
    groups,
  );
  expect(during.get("group:g1")).toBe("running");
  const after = withGroups(
    statuses([
      ["n2", "ok"],
      ["n3", "warning"],
    ]),
    groups,
  );
  expect(after.get("group:g1")).toBe("warning");

  // A measured group has a span, and so a status that knows its limits.
  const measured = statuses([
    ["n2", "ok"],
    ["group:g1", "critical"],
  ]);
  expect(withGroups(measured, groups)).toBe(measured);
});
