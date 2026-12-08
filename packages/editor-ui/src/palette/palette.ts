// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the palette and the search menu of the canvas show: the node types of the catalog by
// category, found by the words the user types.

import type { Category, NodeCatalog, NodeDescriptor } from "@alyvix/graph-model";

/** The type of the data a palette item carries while it is dragged: its node type. */
export const NODE_DRAG_TYPE = "application/x-alyvix-node-type";

/** The order of the categories in a list: the ones a test case uses most come first. */
const CATEGORY_ORDER: Readonly<Record<Category, number>> = {
  web: 0,
  vision: 1,
  flow: 2,
  data: 3,
  perf: 4,
  code: 5,
  util: 6,
};

export interface NodeGroup {
  readonly category: Category;
  readonly nodes: readonly NodeDescriptor[];
}

/**
 * The node types whose title or type id holds every word of `query`, by category. `keep` leaves
 * out the types that do not fit where the node goes. Empty categories are left out.
 */
export function nodeGroups(
  catalog: NodeCatalog,
  query: string,
  keep: (descriptor: NodeDescriptor) => boolean = () => true,
): NodeGroup[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  const found = new Map<Category, NodeDescriptor[]>();
  const files = [...catalog.files].sort(
    (one, other) => CATEGORY_ORDER[one.category] - CATEGORY_ORDER[other.category],
  );
  for (const { category, nodes } of files) {
    for (const descriptor of nodes) {
      const text = `${descriptor.title} ${descriptor.id}`.toLowerCase();
      if (!words.every((word) => text.includes(word)) || !keep(descriptor)) continue;
      const list = found.get(category);
      if (list === undefined) found.set(category, [descriptor]);
      else list.push(descriptor);
    }
  }
  return [...found].map(([category, nodes]) => ({ category, nodes }));
}

/**
 * The item that a key makes active in a list of node types: the arrows move by one, Home and End
 * go to the ends. Undefined when the key does not move, or when the list is empty.
 */
export function movedActive(
  types: readonly string[],
  active: string | undefined,
  key: string,
): string | undefined {
  const last = types.length - 1;
  const index = active === undefined ? -1 : types.indexOf(active);
  switch (key) {
    case "ArrowDown":
      return types[Math.min(index + 1, last)];
    case "ArrowUp":
      return types[Math.max(index - 1, 0)];
    case "Home":
      return types[0];
    case "End":
      return types[last];
    default:
      return undefined;
  }
}

/** The id of the element of a node type in a list, unique with the prefix of the list. */
export function optionId(prefix: string, type: string): string {
  return `${prefix}-${type}`;
}
