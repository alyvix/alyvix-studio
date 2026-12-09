// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The node breakpoints of the open test case. They belong to the editor, not to the test case:
// they are not written into its file and are no step of undo. A breakpoint names a box of the
// canvas, in one graph: a node, or a group by `groupNodeId`. The Start node of an event graph and
// the entry node of a function stand for their graph, so a breakpoint on them is the breakpoint
// of the event graph or of the function. The runtime knows only nodes: a group becomes each of
// its nodes that an execution edge from outside the group enters.

import {
  isGraphEntry,
  type GraphView,
  type TestcaseEditor,
  type TestcaseModel,
} from "@alyvix/graph-model";
import { shallowRef, watch, type ShallowRef } from "vue";
import { groupOf } from "../canvas/adapter.js";
import { HostError, type RuntimeSession } from "../host/index.js";
import type { NodeReference } from "./run-record.js";
import { graphOfProblem } from "./testcase-file.js";

/** The boxes of the canvas that have a breakpoint, by graph (`main`, `fail`, `exit` or a function). */
export type Breakpoints = ReadonlyMap<string, ReadonlySet<string>>;

/** The breakpoints with the one of a box set, or taken away when it was set. */
export function toggled(breakpoints: Breakpoints, graph: string, box: string): Breakpoints {
  const boxes = new Set(breakpoints.get(graph));
  if (!boxes.delete(box)) boxes.add(box);
  const all = new Map(breakpoints);
  if (boxes.size === 0) all.delete(graph);
  else all.set(graph, boxes);
  return all;
}

function viewOf(model: TestcaseModel, graph: string): GraphView | undefined {
  const ref = graphOfProblem({ graph }, model);
  return ref === undefined ? undefined : model.graph(ref);
}

/**
 * The breakpoints whose node or group the test case still has. A renamed node keeps its id, and
 * so its breakpoint; a breakpoint goes away with its node, and an undo does not bring it back.
 */
export function present(model: TestcaseModel, breakpoints: Breakpoints): Breakpoints {
  let all: Map<string, ReadonlySet<string>> | undefined;
  for (const [graph, boxes] of breakpoints) {
    const view = viewOf(model, graph);
    const kept = new Set(
      [...boxes].filter((box) => {
        const group = groupOf(box);
        return group === undefined
          ? view?.node(box) !== undefined
          : view?.group(group) !== undefined;
      }),
    );
    if (kept.size === boxes.size) continue;
    all ??= new Map(breakpoints);
    if (kept.size === 0) all.delete(graph);
    else all.set(graph, kept);
  }
  return all ?? breakpoints;
}

/** The nodes of a group where the flow comes in: the runtime waits before each of them. */
function entered(view: GraphView, nodes: readonly string[]): string[] {
  const inside = new Set(nodes);
  return nodes.filter(
    (id) =>
      isGraphEntry(view.node(id)?.type ?? "") ||
      view
        .edgesOfNode(id)
        .some((edge) => edge.kind === "exec" && edge.to[0] === id && !inside.has(edge.from[0])),
  );
}

/** The breakpoints as the runtime takes them: nodes, each once. */
export function breakpointNodes(model: TestcaseModel, breakpoints: Breakpoints): NodeReference[] {
  const found = new Map<string, NodeReference>();
  for (const [graph, boxes] of breakpoints) {
    const view = viewOf(model, graph);
    if (view === undefined) continue;
    for (const box of boxes) {
      const group = groupOf(box);
      const nodes = group === undefined ? [box] : entered(view, view.group(group)?.nodes ?? []);
      for (const node of nodes) {
        if (view.node(node) !== undefined) found.set(`${graph} ${node}`, { graph, node });
      }
    }
  }
  return [...found.values()];
}

export interface NodeBreakpoints {
  readonly all: ShallowRef<Breakpoints>;
  /** Sets the breakpoint of a box of a graph, or takes it away. */
  toggle(graph: string, box: string): void;
  /** The runtime to use from now on; it gets the breakpoints at once. */
  useSession(session: RuntimeSession | undefined): void;
  dispose(): void;
}

/**
 * The breakpoints of the test case of `editor`; another test case starts without any. The runtime
 * gets all of them with `set_breakpoints` each time the nodes they stand for change.
 */
export function useBreakpoints(editor: ShallowRef<TestcaseEditor>): NodeBreakpoints {
  const all = shallowRef<Breakpoints>(new Map());
  let session: RuntimeSession | undefined;
  /** The nodes the runtime got last, as JSON. */
  let sent: string | undefined;

  function send(): void {
    const runtime = session;
    const nodes = breakpointNodes(editor.value.model, all.value);
    const text = JSON.stringify(nodes);
    if (runtime === undefined || text === sent) return;
    sent = text;
    runtime
      .request("set_breakpoints", {
        nodes: nodes.map(({ graph, node }) => ({ graph, node })),
        // Lines of code files are set in the code view, which a later version brings.
        code: [],
      })
      .catch((error: unknown) => {
        // The runtime went away: the next one gets the breakpoints when it starts.
        if (!(error instanceof HostError)) throw error;
      });
  }

  const stopWatching = watch(
    editor,
    (current, before, onCleanup) => {
      if (before !== undefined) all.value = new Map();
      send();
      onCleanup(
        current.onChange(() => {
          all.value = present(current.model, all.value);
          send();
        }),
      );
    },
    { immediate: true },
  );

  return {
    all,
    toggle: (graph, box) => {
      all.value = toggled(all.value, graph, box);
      send();
    },
    useSession: (next) => {
      session = next;
      sent = undefined;
      send();
    },
    dispose: stopWatching,
  };
}
