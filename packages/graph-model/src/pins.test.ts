// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The fixture `fixtures/pins` of the specification: a test case with every rule of `dynamic_pins`
// and every kind of `type_bindings`, and the pins each of its nodes must have. The runtime is
// tested against the same file.
//
// `fixtures/golden.json`: what every reader of the format must find in the fixtures. The runtime
// writes it from its own readers; here the model is compared with it on the graphs and the pins
// of each test case, so that the editor and the runtime agree.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { TestcaseModel, type GraphRef, type NodePin } from "./index.js";

type ExpectedPin = [side: string, id: string, type?: string];
type ExpectedGraphs = Record<string, Record<string, ExpectedPin[]>>;

const fixtures = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "alyvix-alpha",
  "alyvix",
  "spec",
  "fixtures",
);
const read = (...path: string[]): unknown =>
  JSON.parse(readFileSync(join(fixtures, ...path), "utf8"));

const expected = read("pins", "expected.json") as {
  graphs: ExpectedGraphs;
  functions: ExpectedGraphs;
};
// The fixture has no layout.json: the model takes the one of the smallest test case.
const model = TestcaseModel.load(
  read("pins", "testcase.json"),
  read("testcases", "minimal", "layout.json"),
);

const written = (pin: NodePin): ExpectedPin =>
  pin.kind === "exec" ? [`exec_${pin.side}`, pin.id] : [`data_${pin.side}`, pin.id, pin.type];

const graphs: [GraphRef, Record<string, ExpectedPin[]>][] = [
  ...Object.entries(expected.graphs).map(([id, nodes]): [GraphRef, typeof nodes] => [
    { kind: "event", id: id as "main" | "fail" | "exit" },
    nodes,
  ]),
  ...Object.entries(expected.functions).map(([id, nodes]): [GraphRef, typeof nodes] => [
    { kind: "function", id },
    nodes,
  ]),
];

test.each(graphs)(
  "every node of $kind graph $id has the pins of the specification",
  (ref, nodes) => {
    const graph = model.graph(ref);
    expect(graph?.nodes.map((node) => node.id)).toEqual(Object.keys(nodes));
    for (const [nodeId, pins] of Object.entries(nodes)) {
      const found = graph?.pins(nodeId);
      expect(found?.found, nodeId).toBe(true);
      if (found?.found === true) expect(found.pins.map(written), nodeId).toEqual(pins);
    }
  },
);

interface GoldenGraph {
  nodes: { id: string; pins: ExpectedPin[] }[];
  edges: number;
}
interface GoldenTestcase {
  graphs: Record<string, GoldenGraph>;
  functions: Record<string, GoldenGraph>;
}

const golden = read("golden.json") as { testcases: Record<string, GoldenTestcase> };

test.each(Object.entries(golden.testcases))(
  "the model of the test case %s has the graphs and pins of golden.json",
  (name, wanted) => {
    const testcase = TestcaseModel.load(
      read("testcases", name, "testcase.json"),
      read("testcases", name, "layout.json"),
    );
    const found: GoldenTestcase = { graphs: {}, functions: {} };
    for (const graph of testcase.graphs) {
      const nodes = graph.nodes.map((node) => {
        const pins = graph.pins(node.id);
        return { id: node.id, pins: pins.found ? pins.pins.map(written) : [] };
      });
      found[graph.ref.kind === "event" ? "graphs" : "functions"][graph.ref.id] = {
        nodes,
        edges: graph.edges.length,
      };
    }
    expect(
      found,
      "golden.json and the model disagree; after a wanted change in the runtime, write it again " +
        "with `ALYVIX_UPDATE_FIXTURES=1 python -m pytest tests/test_spec_golden.py`",
    ).toEqual(wanted);
  },
);

test("a rule gives its pins the titles of the config", () => {
  const main = model.graph({ kind: "event", id: "main" });
  expect(main?.pin({ node: "map", pin: "value_1", side: "input" })).toEqual({
    kind: "data",
    side: "input",
    id: "value_1",
    type: "T",
    title: "port number",
  });
  expect(main?.pin({ node: "switch", pin: "case_0", side: "output" })).toEqual({
    kind: "exec",
    side: "output",
    id: "case_0",
    title: "red",
  });
});

test("a count far over the limit gives a bounded number of pins", () => {
  const testcase = read("pins", "testcase.json") as {
    graphs: { main: { nodes: { id: string; config?: Record<string, unknown> }[] } };
  };
  const list = testcase.graphs.main.nodes.find((node) => node.id === "list");
  if (list !== undefined) list.config = { count: 1_000_000_000 };
  const pins = TestcaseModel.load(testcase, read("testcases", "minimal", "layout.json"))
    .graph({ kind: "event", id: "main" })
    ?.pins("list");
  expect(pins?.found === true && pins.pins.length).toBe(257);
});
