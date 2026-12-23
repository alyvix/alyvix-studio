// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestcaseEditor, TestcaseModel } from "@alyvix/graph-model";
import { expect, test } from "vitest";
import { createTranslator } from "../i18n/index.js";
import { placeName, spanName } from "./names.js";

const { t } = createTranslator();

test("the span of an event graph has the name of its tab, any other span its own", () => {
  expect(spanName({ kind: "graph", name: "main" }, t)).toBe("Main");
  expect(spanName({ kind: "graph", name: "The whole order" }, t)).toBe("The whole order");
  expect(spanName({ kind: "node", name: "main" }, t)).toBe("main");
});

test("a place says the graph as its tab does and the node as its block does", () => {
  const editor = new TestcaseEditor(TestcaseModel.blank());
  const made = editor.execute(
    { type: "add_function", function: { id: "fn1", name: "Log in" } },
    {
      type: "add_node",
      graph: { kind: "function", id: "fn1" },
      node: { id: "n7", type: "web.click" },
      position: { x: 0, y: 0 },
    },
  );
  expect(made.ok).toBe(true);
  const place = (graph?: string, node?: string) => placeName(editor.model, { graph, node }, t);
  expect(place("fn1", "n7")).toBe("Log in › Click 7");
  expect(place("main", "n1")).toBe("Main › Start");
  expect(place("fail")).toBe("Fail");
  // What the runtime found before the node or the function went away.
  expect(place("main", "n9")).toBe("Main › a node that is no longer in the test case");
  expect(place("fn9", "n1")).toBe("a function that is no longer in the test case");
  // A problem of the test case as a whole.
  expect(place()).toBe("");
});
