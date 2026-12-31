// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the user can do with selected nodes and groups: put them in a group, in a group they
// touch, in a new group inside that one, or in a new group around them. A group can lie in a
// group, so the selection is read as items: a group with everything inside it selected is one
// item, and so is each other selected node.

import type { Command, GraphView, Group } from "@alyvix/graph-model";

/**
 * What a grouping does.
 *
 * - `group`: nodes that are in no group get a new one.
 * - `join_group`: the items touch one group, and it takes the others.
 * - `merge_groups`: the items touch several groups that lie next to each other: these become one.
 * - `subgroup`: the items touch one group, and the others become a new group inside it.
 * - `nest_group`: the items lie in one group, and become a new group inside it.
 * - `wrap_groups`: the items lie in no group and some are groups: a new group holds them.
 */
export type Grouping =
  "group" | "join_group" | "merge_groups" | "subgroup" | "nest_group" | "wrap_groups";

/** The three that end with the items in one group that holds no new group. */
const FLAT: readonly Grouping[] = ["group", "join_group", "merge_groups"];

export interface GroupingPlan {
  readonly action: Grouping;
  /** The group that the action names to the user. */
  readonly named?: Group;
  /** The commands of the action, to run as one step. `name`: the name of a group it makes. */
  readonly commands: (name: string) => Command[];
  /**
   * The group that takes nodes in, and the nodes that come to lie inside it. The group can be
   * drawn closed, and then the canvas gives the nodes places next to its own.
   */
  readonly into?: { readonly group: string; readonly nodes: readonly string[] };
  /** The groups that are groups no longer: one that is drawn closed opens first. */
  readonly dissolved: readonly string[];
  /** The whole groups that a new group takes in. */
  readonly groups: readonly string[];
}

interface Items {
  /** The selected nodes that are in no wholly selected group. */
  readonly nodes: readonly string[];
  /** The outermost groups with every node inside them selected. */
  readonly groups: readonly Group[];
}

function itemsOf(graph: GraphView, nodes: readonly string[]): Items {
  const chosen = new Set(nodes);
  const whole = graph.groups.filter(({ id }) => {
    const inside = graph.nodesIn(id);
    return inside.length > 0 && inside.every((node) => chosen.has(node));
  });
  const groups = whole.filter(
    ({ id }) => !graph.groupsAround(id).some((around) => whole.includes(around)),
  );
  const covered = new Set(groups.flatMap(({ id }) => graph.nodesIn(id)));
  return { nodes: nodes.filter((node) => !covered.has(node)), groups };
}

function isAround(graph: GraphView, outer: Group, inner: Group): boolean {
  return graph.groupsAround(inner.id).includes(outer);
}

/**
 * The groups that the items touch, innermost only, in the order of the nodes: each whole group,
 * and the group of each other node, without the ones that lie around another of them.
 */
function touched(graph: GraphView, nodes: readonly string[], items: Items): Group[] {
  const all = nodes.flatMap((node) => {
    const whole = items.groups.find(({ id }) => graph.nodesIn(id).includes(node));
    return whole ?? graph.groupOfNode(node) ?? [];
  });
  const found = [...new Set(all)];
  return found.filter((group) => !found.some((other) => isAround(graph, group, other)));
}

/**
 * What the user can do to group these nodes, in the order of the menu. The nodes of a group that
 * is drawn closed are all among them.
 */
export function groupings(graph: GraphView, nodes: readonly string[]): GroupingPlan[] {
  const items = itemsOf(graph, nodes);
  const leaves = touched(graph, nodes, items);
  const [first, ...others] = leaves;
  const plans: GroupingPlan[] = [];
  const add = (
    parent: Group | undefined,
    taken: readonly string[],
    groups: readonly string[] = [],
  ): GroupingPlan["commands"] => {
    return (name) => [
      {
        type: "add_group",
        graph: graph.ref,
        group: { name, ...(parent === undefined ? {} : { parent: parent.id }) },
        nodes: taken,
        groups,
      },
    ];
  };

  if (first === undefined) {
    if (items.nodes.length > 0) {
      plans.push({
        action: "group",
        commands: add(undefined, items.nodes),
        dissolved: [],
        groups: [],
      });
    }
    return plans;
  }

  // The nodes that are not in a touched group yet: in no group, or in a group around them.
  const outside = items.nodes.filter((node) => {
    const home = graph.groupOfNode(node);
    return home === undefined || !leaves.includes(home);
  });
  if (others.length === 0 && outside.length > 0) {
    const into = { group: first.id, nodes: outside };
    plans.push({
      action: "join_group",
      named: first,
      commands: () => [
        {
          type: "update_group",
          graph: graph.ref,
          group: first.id,
          changes: { nodes: [...first.nodes, ...outside] },
        },
      ],
      into,
      dissolved: [],
      groups: [],
    });
    plans.push({
      action: "subgroup",
      named: first,
      commands: add(first, outside),
      into,
      dissolved: [],
      groups: [],
    });
  }
  if (others.length > 0 && others.every((other) => other.parent === first.parent)) {
    const measure = leaves.find((group) => group.measure !== undefined)?.measure;
    const budget = leaves.find((group) => group.budget_ms !== undefined)?.budget_ms;
    plans.push({
      action: "merge_groups",
      // The first group takes what the others hold, and the nodes that were in none of them.
      commands: () => [
        ...others.flatMap(({ id }): Command[] => [
          { type: "remove_group", graph: graph.ref, group: id },
          ...graph.groupsIn(id).map((inside): Command => ({
            type: "update_group",
            graph: graph.ref,
            group: inside.id,
            changes: { parent: first.id },
          })),
        ]),
        {
          type: "update_group",
          graph: graph.ref,
          group: first.id,
          changes: {
            nodes: [...first.nodes, ...others.flatMap((other) => other.nodes), ...outside],
            name: leaves.map((group) => group.name).join(" + "),
            ...(measure === undefined ? {} : { measure }),
            ...(budget === undefined ? {} : { budget_ms: budget }),
          },
        },
      ],
      into: {
        group: first.id,
        nodes: [...others.flatMap(({ id }) => graph.nodesIn(id)), ...outside],
      },
      dissolved: others.map(({ id }) => id),
      groups: [],
    });
  }

  // A new group around the items, where they lie: all of them in the same group, or in none.
  const homes = new Set([
    ...items.nodes.map((node) => graph.groupOfNode(node)?.id),
    ...items.groups.map((group) => group.parent),
  ]);
  const [home] = homes;
  const around = graph.group(home ?? "");
  const whole = items.groups.map(({ id }) => id);
  if (homes.size === 1 && around === undefined) {
    plans.push({
      action: "wrap_groups",
      commands: add(undefined, items.nodes, whole),
      dissolved: [],
      groups: whole,
    });
  } else if (
    homes.size === 1 &&
    around !== undefined &&
    items.nodes.length + whole.length < around.nodes.length + graph.groupsIn(around.id).length
  ) {
    plans.push({
      action: "nest_group",
      named: around,
      commands: add(around, items.nodes, whole),
      dissolved: [],
      groups: whole,
    });
  }
  return plans;
}

/** Nodes and whole groups that can leave the group they lie in. */
export interface LeavePlan {
  /** The group that they leave. */
  readonly from: Group;
  /** The nodes that leave it, and the groups that do, each with everything inside it. */
  readonly nodes: readonly string[];
  readonly groups: readonly string[];
  /** The commands, to run as one step: what leaves lies in the group around, or in none. */
  readonly commands: Command[];
}

/**
 * How these nodes leave their group: all of them lie in one group, as nodes of it or as whole
 * groups in it. Everything of a group is that group, which then leaves the group around it.
 * Undefined when they lie in no group, or in different ones.
 */
export function leaving(graph: GraphView, nodes: readonly string[]): LeavePlan | undefined {
  const items = itemsOf(graph, nodes);
  const homes = new Set([
    ...items.nodes.map((node) => graph.groupOfNode(node)?.id),
    ...items.groups.map((group) => group.parent),
  ]);
  const [home] = homes;
  const from = graph.group(home ?? "");
  if (homes.size !== 1 || from === undefined) return undefined;
  const left = new Set(items.nodes);
  return {
    from,
    nodes: items.nodes,
    groups: items.groups.map(({ id }) => id),
    commands: [
      // The nodes that a group loses go to the group around it.
      ...(left.size === 0
        ? []
        : [
            {
              type: "update_group" as const,
              graph: graph.ref,
              group: from.id,
              changes: { nodes: from.nodes.filter((node) => !left.has(node)) },
            },
          ]),
      ...items.groups.map(({ id }): Command => ({
        type: "update_group",
        graph: graph.ref,
        group: id,
        changes: { parent: from.parent ?? null },
      })),
    ],
  };
}

/**
 * What a key does among the plans. The key of Group takes the plain grouping; when there is
 * none, selected nodes of one group become a group inside it. `inside`: the key that makes a
 * group in a group, or a group around groups.
 */
export function planOfKey(
  plans: readonly GroupingPlan[],
  inside: boolean,
): GroupingPlan | undefined {
  const flat = plans.find(({ action }) => FLAT.includes(action));
  const nested = plans.filter(({ action }) => !FLAT.includes(action));
  if (inside) return nested[0];
  // Pressed twice, the key does not put the new group in a group again.
  return (
    flat ?? nested.find(({ action, groups }) => action === "nest_group" && groups.length === 0)
  );
}
