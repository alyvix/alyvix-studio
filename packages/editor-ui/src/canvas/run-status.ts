// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The state of a run on the canvas: a status on each node that ran, and an animation on the
// execution edges that lead to a node that is running. Each node reads its status itself; only
// the edges whose animation changed become new objects, so the library draws only those again.

import type { TestcaseCanvasEdge } from "./adapter.js";

/**
 * What a run did with a node of the canvas. `skipped`: the node was not executed, because the
 * flow stopped before it. `stopped`: it ended because the run was stopped. `next`: the run waits before the node. `ide`: the run waits on a line
 * of the code of the node, in the IDE of the user.
 */
export type NodeRunStatus =
  "next" | "ide" | "running" | "ok" | "warning" | "critical" | "failed" | "stopped" | "skipped";

/** The word for a status, from the translation of the editor. */
export function statusLabel(status: NodeRunStatus, t: (key: string) => string): string {
  switch (status) {
    case "next":
      return t("run.status.next");
    case "ide":
      return t("run.status.ide");
    case "running":
      return t("run.status.running");
    case "ok":
      return t("run.status.ok");
    case "warning":
      return t("run.status.warning");
    case "critical":
      return t("run.status.critical");
    case "failed":
      return t("run.status.failed");
    case "stopped":
      return t("run.status.stopped");
    case "skipped":
      return t("run.status.skipped");
  }
}

// What a box that stands for several nodes shows: the first of these that one of them has.
const BY_WEIGHT: readonly NodeRunStatus[] = [
  "ide",
  "next",
  "running",
  "failed",
  "stopped",
  "critical",
  "warning",
  "ok",
  "skipped",
];

/**
 * The statuses, with one for each collapsed group that has none of its own (a group that is not
 * measured has no span): `running` while one of its nodes runs, then the worst of its nodes.
 * `groups` are the collapsed groups of the graph, by their id on the canvas.
 */
export function withGroups(
  statuses: ReadonlyMap<string, NodeRunStatus>,
  groups: ReadonlyMap<string, readonly string[]>,
): ReadonlyMap<string, NodeRunStatus> {
  let all: Map<string, NodeRunStatus> | undefined;
  for (const [group, nodes] of groups) {
    if (statuses.has(group)) continue;
    const inside = new Set(nodes.map((node) => statuses.get(node)));
    const status = BY_WEIGHT.find((known) => inside.has(known));
    if (status !== undefined) (all ??= new Map(statuses)).set(group, status);
  }
  return all ?? statuses;
}

/**
 * The edges, with the execution edges into a running node animated. When a node can be reached
 * from several nodes, only the edges from nodes that already ran are the way the execution took;
 * when none of them has a status of its own (a node without a measure has no span), all are.
 */
export function withAnimation(
  edges: TestcaseCanvasEdge[],
  statuses: ReadonlyMap<string, NodeRunStatus>,
): TestcaseCanvasEdge[] {
  const into = new Map<string, TestcaseCanvasEdge[]>();
  for (const edge of edges) {
    if (edge.data?.kind !== "exec" || statuses.get(edge.target) !== "running") continue;
    into.set(edge.target, [...(into.get(edge.target) ?? []), edge]);
  }
  const followed = new Set<TestcaseCanvasEdge>();
  for (const candidates of into.values()) {
    const ran = candidates.filter((edge) => statuses.has(edge.source));
    for (const edge of ran.length > 0 ? ran : candidates) followed.add(edge);
  }
  let changed = false;
  const marked = edges.map((edge) => {
    const animated = followed.has(edge);
    if ((edge.animated ?? false) === animated) return edge;
    changed = true;
    return { ...edge, animated };
  });
  return changed ? marked : edges;
}
