// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The changes of a proposal of the assistant in the words of the user: one sentence for each
// command, and one for each code file, with the names the user sees on the canvas.

import type { Proposal } from "@alyvix/assistant-tools";
import { nodeName, type Command, type GraphRef, type TestcaseModel } from "@alyvix/graph-model";
import type { Translate } from "../app/testcase-file.js";
import { viewportKey } from "../app/views.js";

/** The node of a code file of the test case: `code/<node id>.py`. */
const CODE_FILE = /^code\/([A-Za-z0-9_]+)\.py$/;

/** A graph of a test case of the proposal, in which a change is shown. */
export interface ChangedGraph {
  readonly ref: GraphRef;
  readonly label: string;
}

/** Reads names in the test case after the changes first, then in the one before. */
class Names {
  private readonly models: readonly TestcaseModel[];

  constructor(
    proposal: Proposal,
    private readonly t: Translate,
  ) {
    this.models = [proposal.after, proposal.before];
  }

  graph(ref: GraphRef): string {
    if (ref.kind === "event") return this.t(`graphs.${ref.id}`);
    return this.function(ref.id);
  }

  function(id: string): string {
    for (const model of this.models) {
      const found = model.function(id);
      if (found !== undefined) return found.name;
    }
    return id;
  }

  node(ref: GraphRef, id: string): string {
    for (const model of this.models) {
      const graph = model.graph(ref);
      const node = graph?.node(id);
      if (graph !== undefined && node !== undefined) return nodeName(graph, node);
    }
    return id;
  }

  /** The names of nodes, each in quotes, as a list. */
  nodes(ref: GraphRef, ids: readonly string[]): string {
    return ids
      .map((id) => this.t("assistant.change.quoted", { name: this.node(ref, id) }))
      .join(", ");
  }

  group(ref: GraphRef, id: string): string {
    for (const model of this.models) {
      const group = model.graph(ref)?.group(id);
      if (group !== undefined) return group.name;
    }
    return id;
  }

  /** The node of a code file, in whichever graph has it. */
  codeNode(file: string): string {
    const id = CODE_FILE.exec(file)?.[1];
    if (id === undefined) return file;
    for (const model of this.models) {
      const graph = model.graphs.find((each) => each.node(id) !== undefined);
      if (graph !== undefined) return this.node(graph.ref, id);
    }
    return id;
  }
}

/** One sentence for a command. */
function sentence(command: Command, names: Names, t: Translate): string {
  const q = (name: string): string => t("assistant.change.quoted", { name });
  switch (command.type) {
    case "add_node":
      return t("assistant.change.add_node", {
        node: q(names.node(command.graph, command.node.id ?? "")),
        graph: q(names.graph(command.graph)),
      });
    case "remove_nodes":
      return t("assistant.change.remove_nodes", {
        nodes: names.nodes(command.graph, command.nodes),
        graph: q(names.graph(command.graph)),
      });
    case "move_nodes":
      return t("assistant.change.move_nodes", {
        nodes: names.nodes(command.graph, Object.keys(command.positions)),
      });
    case "resize_node":
      return t("assistant.change.resize_node", {
        node: q(names.node(command.graph, command.node)),
      });
    case "orient_nodes":
      return t("assistant.change.orient_nodes", {
        nodes: names.nodes(command.graph, command.nodes),
      });
    case "connect":
    case "disconnect":
      return t(`assistant.change.${command.type}`, {
        from: q(names.node(command.graph, command.from[0])),
        output: command.from[1],
        to: q(names.node(command.graph, command.to[0])),
        input: command.to[1],
      });
    case "set_input":
      return t("assistant.change.set_input", {
        input: q(command.input),
        node: q(names.node(command.graph, command.node)),
      });
    case "update_node":
      return t("assistant.change.update_node", {
        node: q(names.node(command.graph, command.node)),
      });
    case "add_group":
      return t("assistant.change.add_group", {
        group: q(command.group.name),
        nodes: [
          ...(command.groups ?? []).map((id) => q(names.group(command.graph, id))),
          ...(command.nodes.length > 0 ? [names.nodes(command.graph, command.nodes)] : []),
        ].join(", "),
      });
    case "remove_group":
    case "update_group":
      return t(`assistant.change.${command.type}`, {
        group: q(names.group(command.graph, command.group)),
      });
    case "collapse_group":
      return t(
        command.collapsed ? "assistant.change.collapse_group" : "assistant.change.expand_group",
        { group: q(names.group(command.graph, command.group)) },
      );
    case "add_function":
      return t("assistant.change.add_function", { function: q(command.function.name) });
    case "remove_function":
    case "update_function":
      return t(`assistant.change.${command.type}`, {
        function: q(names.function(command.function)),
      });
    case "rename_function_pin":
      return t("assistant.change.rename_function_pin", {
        pin: q(command.pin),
        id: q(command.id),
        function: q(names.function(command.function)),
      });
    case "function_from_nodes":
      return t("assistant.change.function_from_nodes", {
        nodes: names.nodes(command.graph, command.nodes),
        function: q(command.function.name),
      });
    case "expand_function":
      return t("assistant.change.expand_function", {
        node: q(names.node(command.graph, command.node)),
      });
    case "add_variable":
      return t("assistant.change.add_variable", { variable: q(command.variable.name) });
    case "update_variable":
    case "remove_variable":
      return t(`assistant.change.${command.type}`, { variable: q(command.variable) });
    case "add_parameter":
      return t("assistant.change.add_parameter", { parameter: q(command.parameter.name) });
    case "update_parameter":
    case "remove_parameter":
      return t(`assistant.change.${command.type}`, { parameter: q(command.parameter) });
    case "update_settings":
    case "add_screenshot":
    case "remove_screenshot":
      return t(`assistant.change.${command.type}`);
  }
}

/** The changes of a proposal in words: the commands in order, then the code files. */
export function changeSentences(proposal: Proposal, t: Translate): string[] {
  const names = new Names(proposal, t);
  return [
    ...proposal.commands.map((command) => sentence(command, names, t)),
    ...Object.keys(proposal.code).map((file) =>
      t("assistant.change.code", {
        node: t("assistant.change.quoted", { name: names.codeNode(file) }),
      }),
    ),
  ];
}

/** The node whose code a code file of the proposal holds, as the user knows it. */
export function codeNodeName(proposal: Proposal, file: string, t: Translate): string {
  return new Names(proposal, t).codeNode(file);
}

/** The graphs in which nodes changed, in the order of the test case after the changes. */
export function changedGraphs(
  proposal: Proposal,
  changed: ReadonlySet<string>,
  t: Translate,
): ChangedGraph[] {
  const names = new Names(proposal, t);
  const refs = new Map(
    [...proposal.after.graphs, ...proposal.before.graphs].map(({ ref }) => [viewportKey(ref), ref]),
  );
  return [...refs]
    .filter(([key]) => changed.has(key))
    .map(([, ref]) => ({ ref, label: names.graph(ref) }));
}
