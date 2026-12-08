// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { builtinCatalog } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { movedActive, nodeGroups } from "./palette.js";

const typesOf = (groups: ReturnType<typeof nodeGroups>): string[] =>
  groups.flatMap((group) => group.nodes.map((node) => node.id));

test("without a search every node type is listed, by category, web first", () => {
  const groups = nodeGroups(builtinCatalog, "");
  expect(groups.map((group) => group.category)).toEqual([
    "web",
    "vision",
    "flow",
    "data",
    "perf",
    "code",
    "util",
  ]);
  expect(typesOf(groups).sort()).toEqual(
    builtinCatalog.descriptors.map((descriptor) => descriptor.id).sort(),
  );
  for (const group of groups) {
    for (const node of group.nodes) expect(builtinCatalog.category(node.id)).toBe(group.category);
  }
});

test("the search finds every word in the title or the type, whatever the case", () => {
  expect(typesOf(nodeGroups(builtinCatalog, "  GET   variable "))).toEqual(["data.get_variable"]);
  expect(typesOf(nodeGroups(builtinCatalog, "web.goto"))).toEqual(["web.goto"]);
  expect(nodeGroups(builtinCatalog, "go to").map((group) => group.category)).toEqual(["web"]);
  expect(nodeGroups(builtinCatalog, "no such node")).toEqual([]);
});

test("a filter leaves out the node types that do not fit", () => {
  const groups = nodeGroups(builtinCatalog, "", (node) => node.id.startsWith("perf."));
  expect(groups.map((group) => group.category)).toEqual(["perf"]);
  expect(typesOf(groups)).toEqual(
    builtinCatalog.descriptors.filter((node) => node.id.startsWith("perf.")).map((node) => node.id),
  );
});

test("the arrows, Home and End move the active item and stop at the ends", () => {
  const types = ["a", "b", "c"];
  expect(movedActive(types, undefined, "ArrowDown")).toBe("a");
  expect(movedActive(types, "a", "ArrowDown")).toBe("b");
  expect(movedActive(types, "c", "ArrowDown")).toBe("c");
  expect(movedActive(types, "b", "ArrowUp")).toBe("a");
  expect(movedActive(types, "a", "ArrowUp")).toBe("a");
  expect(movedActive(types, "b", "Home")).toBe("a");
  expect(movedActive(types, "a", "End")).toBe("c");
  expect(movedActive(types, "a", "Enter")).toBeUndefined();
  expect(movedActive([], undefined, "ArrowDown")).toBeUndefined();
});
