// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The breakpoints of the open test case, on nodes and on lines of code files. They belong to the
// editor, not to the test case: they are not written into its file and are no step of undo. A
// line breakpoint goes away with the code node of its file. A node breakpoint names a box of the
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

/** The lines of code files that have a breakpoint, by the path of the file (`code/n7.py`). */
export type LineBreakpoints = ReadonlyMap<string, ReadonlySet<number>>;

/** The breakpoints with these lines for a file; no line takes the file away. */
export function withLines(
  breakpoints: LineBreakpoints,
  file: string,
  lines: ReadonlySet<number>,
): LineBreakpoints {
  const all = new Map(breakpoints);
  if (lines.size === 0) all.delete(file);
  else all.set(file, lines);
  return all;
}

/** The line breakpoints whose file belongs to a code node that the test case still has. */
export function presentLines(model: TestcaseModel, lines: LineBreakpoints): LineBreakpoints {
  const files = new Set(
    model.graphs.flatMap((graph) =>
      graph.nodes.filter(({ type }) => type.startsWith("code.")).map(({ id }) => `code/${id}.py`),
    ),
  );
  return [...lines.keys()].every((file) => files.has(file))
    ? lines
    : new Map([...lines].filter(([file]) => files.has(file)));
}

export interface NodeBreakpoints {
  readonly all: ShallowRef<Breakpoints>;
  /** The lines of the code files: set in the code view. */
  readonly lines: ShallowRef<LineBreakpoints>;
  /** Sets the breakpoint of a box of a graph, or takes it away. */
  toggle(graph: string, box: string): void;
  /** The lines of a code file that have a breakpoint from now on. */
  setLines(file: string, lines: ReadonlySet<number>): void;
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
  const lines = shallowRef<LineBreakpoints>(new Map());
  let session: RuntimeSession | undefined;
  /** The breakpoints the runtime got last, as JSON. */
  let sent: string | undefined;

  function send(): void {
    const runtime = session;
    const params = {
      nodes: breakpointNodes(editor.value.model, all.value).map(({ graph, node }) => ({
        graph,
        node,
      })),
      code: [...lines.value].flatMap(([file, numbers]) =>
        [...numbers].sort((a, b) => a - b).map((line) => ({ file, line })),
      ),
    };
    const text = JSON.stringify(params);
    if (runtime === undefined || text === sent) return;
    sent = text;
    runtime.request("set_breakpoints", params).catch((error: unknown) => {
      // The runtime went away: the next one gets the breakpoints when it starts.
      if (!(error instanceof HostError)) throw error;
    });
  }

  const stopWatching = watch(
    editor,
    (current, before, onCleanup) => {
      if (before !== undefined) {
        all.value = new Map();
        lines.value = new Map();
      }
      send();
      onCleanup(
        current.onChange(() => {
          all.value = present(current.model, all.value);
          lines.value = presentLines(current.model, lines.value);
          send();
        }),
      );
    },
    { immediate: true },
  );

  return {
    all,
    lines,
    toggle: (graph, box) => {
      all.value = toggled(all.value, graph, box);
      send();
    },
    setLines: (file, numbers) => {
      lines.value = withLines(lines.value, file, numbers);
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
