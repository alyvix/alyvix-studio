// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The steps and the measures of a run that belong to one group lie next to each other in a list.
// A view marks such a row of neighbours as one piece, with the name of the group.

/** A group as a list of a report names it: `key` tells it from every other group of the run. */
export interface GroupPlace {
  readonly key: string;
  readonly name: string;
}

/** Neighbours of a list with the same group: where they begin and how many they are. */
export interface GroupRun extends GroupPlace {
  readonly from: number;
  readonly count: number;
}

/** The rows of neighbours that are in the same group, in the order of the list. */
export function groupRuns<T>(
  items: readonly T[],
  groupOf: (item: T) => GroupPlace | undefined,
): GroupRun[] {
  const runs: { key: string; name: string; from: number; count: number }[] = [];
  items.forEach((item, index) => {
    const group = groupOf(item);
    if (group === undefined) return;
    const last = runs.at(-1);
    if (last !== undefined && last.key === group.key && last.from + last.count === index) {
      last.count += 1;
    } else {
      runs.push({ ...group, from: index, count: 1 });
    }
  });
  return runs;
}
