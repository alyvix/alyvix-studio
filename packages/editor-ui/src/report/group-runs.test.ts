// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { groupRuns } from "./group-runs.js";

const groupOf = (name: string): { key: string; name: string } | undefined =>
  name === "" ? undefined : { key: name, name: name.toUpperCase() };

test("neighbours of the same group are one run, and a group that comes back is another", () => {
  expect(groupRuns(["", "a", "a", "", "a", "b", "b", "b"], groupOf)).toEqual([
    { key: "a", name: "A", from: 1, count: 2 },
    { key: "a", name: "A", from: 4, count: 1 },
    { key: "b", name: "B", from: 5, count: 3 },
  ]);
});

test("a list without groups has no run", () => {
  expect(groupRuns(["", ""], groupOf)).toEqual([]);
});
