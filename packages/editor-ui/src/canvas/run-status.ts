// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The state of a run on the canvas: a status on each node that ran, and an animation on the
// execution edges that lead to a node that is running. Each node reads its status itself; only
// the edges whose animation changed become new objects, so the library draws only those again.

import type { TestcaseCanvasEdge } from "./adapter.js";

/**
 * What a run did with a node of the canvas. `skipped`: the node was not executed, because the
 * flow stopped before it.
 */
export type NodeRunStatus = "running" | "ok" | "warning" | "critical" | "failed" | "skipped";

/** The word for a status, from the translation of the editor. */
export function statusLabel(status: NodeRunStatus, t: (key: string) => string): string {
  switch (status) {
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
    case "skipped":
      return t("run.status.skipped");
  }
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
