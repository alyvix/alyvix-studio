// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Validator } from "@cfworker/json-schema";
import { describe, expect, test } from "vitest";
import { specSchemas } from "./generated/spec-data.js";
import { builtinCatalog, DocumentError, TestcaseModel, type DocumentIssue } from "./index.js";

const spec = join(import.meta.dirname, "..", "..", "..", "alyvix-alpha", "alyvix", "spec");
const readSpec = (...path: string[]): unknown =>
  JSON.parse(readFileSync(join(spec, ...path), "utf8"));
const fixture = (name: string, file: string): unknown =>
  readSpec("fixtures", "testcases", name, file);

/** The issues of a refused load; fails the test when the load is accepted. */
function refusal(testcase: unknown, layout: unknown): readonly DocumentIssue[] {
  try {
    TestcaseModel.load(testcase, layout);
  } catch (error) {
    if (error instanceof DocumentError) return error.issues;
    throw error;
  }
  throw new Error("the documents were accepted");
}

describe("valid fixtures", () => {
  test("minimal loads into a model with its three event graphs", () => {
    const model = TestcaseModel.load(
      fixture("minimal", "testcase.json"),
      fixture("minimal", "layout.json"),
    );
    expect(model.graphs.map((graph) => graph.ref)).toEqual([
      { kind: "event", id: "main" },
      { kind: "event", id: "fail" },
      { kind: "event", id: "exit" },
    ]);
    expect(model.graph({ kind: "event", id: "fail" })?.node("f1")?.type).toBe("flow.start");
    // A new test case is this fixture, so it is valid as well.
    const blank = TestcaseModel.blank();
    expect(blank.testcase).toEqual(model.testcase);
    expect(blank.layout).toEqual(model.layout);
  });

  test("portal_login loads, and its nodes, pins, edges and groups can be looked up", () => {
    const model = TestcaseModel.load(
      fixture("portal_login", "testcase.json"),
      fixture("portal_login", "layout.json"),
    );
    const main = model.graph({ kind: "event", id: "main" });
    expect(main?.node("n2")?.type).toBe("web.goto");
    expect(main?.group("g1")?.nodes).toEqual(["n2", "n3"]);
    expect(main?.layout?.nodes["n3"]?.orientation).toBe("horizontal");

    const pins = main?.pins("n2");
    expect(pins?.found).toBe(true);
    if (pins?.found !== true) return;
    expect(pins.pins).toContainEqual({ kind: "exec", side: "input", id: "in" });
    expect(pins.pins).toContainEqual({ kind: "data", side: "input", id: "url", type: "string" });

    expect(main?.edgesOf({ node: "n2", pin: "in", side: "input" })).toEqual([
      { kind: "exec", from: ["n1", "then"], to: ["n2", "in"] },
    ]);
    expect(main?.edgesOf({ node: "n2", pin: "then", side: "output" })).toHaveLength(1);
    expect(main?.edgesOf({ node: "n2", pin: "url", side: "input" })).toEqual([]);
  });
});

describe("invalid documents", () => {
  const minimal = fixture("minimal", "testcase.json") as Record<string, unknown>;
  const layout = fixture("minimal", "layout.json");
  const withMain = (change: (main: { nodes: unknown[]; edges: unknown[] }) => void): unknown => {
    const testcase = structuredClone(minimal) as {
      graphs: { main: { nodes: unknown[]; edges: unknown[] } };
    };
    change(testcase.graphs.main);
    return testcase;
  };
  // A case of cases.json names the whole schema or one of its definitions; a definition is put
  // where it appears in a test case, so that the whole document is refused.
  const placed: Record<string, (document: unknown) => [unknown, unknown]> = {
    "testcase.schema.json": (document) => [document, layout],
    "layout.schema.json": (document) => [minimal, document],
    "testcase.schema.json#/$defs/parameter": (document) => [
      { ...minimal, parameters: [document] },
      layout,
    ],
    "testcase.schema.json#/$defs/variable": (document) => [
      { ...minimal, variables: [document] },
      layout,
    ],
    "testcase.schema.json#/$defs/settings/properties/browser": (document) => [
      { ...minimal, settings: { ...(minimal.settings as object), browser: document } },
      layout,
    ],
    "testcase.schema.json#/$defs/node": (document) => [
      withMain((main) => main.nodes.push(document)),
      layout,
    ],
    "testcase.schema.json#/$defs/group": (document) => [
      withMain((main) => Object.assign(main, { groups: [document] })),
      layout,
    ],
    "testcase.schema.json#/$defs/edge": (document) => [
      withMain((main) => main.edges.push(document)),
      layout,
    ],
    "testcase.schema.json#/$defs/inputSource": (document) => [
      withMain((main) =>
        main.nodes.push({ id: "n2", type: "util.log", inputs: { message: document } }),
      ),
      layout,
    ],
  };
  const cases = (
    readSpec("fixtures", "invalid", "cases.json") as {
      schema: string;
      reason: string;
      document: unknown;
    }[]
  )
    // The locator cases concern common.schema.json: in testcase.json a locator is a literal input,
    // which the schema of the test case does not check.
    .filter((item) => /^(testcase|layout)\.schema\.json/.test(item.schema));

  test("a correct value in the place of the browser settings is accepted", () => {
    const place = placed["testcase.schema.json#/$defs/settings/properties/browser"];
    const browser = (minimal.settings as { browser: unknown }).browser;
    expect(place).toBeDefined();
    if (place !== undefined) TestcaseModel.load(...place(browser));
  });

  test("the fixture has cases for both documents", () => {
    expect(cases.length).toBeGreaterThan(0);
    expect(cases.some((item) => item.schema === "layout.schema.json")).toBe(true);
  });

  test.each(cases)("$reason", ({ schema, document }) => {
    const place = placed[schema];
    expect(place, `no place for a case of ${schema}`).toBeDefined();
    if (place === undefined) return;
    expect(refusal(...place(document)).length).toBeGreaterThan(0);
  });

  test("an issue names the document and the place of the wrong value", () => {
    const testcase = fixture("portal_login", "testcase.json") as {
      graphs: { main: { nodes: { measure?: { enabled: unknown } }[] } };
    };
    const measure = testcase.graphs.main.nodes[1]?.measure;
    if (measure !== undefined) measure.enabled = "yes";
    expect(refusal(testcase, fixture("portal_login", "layout.json"))).toEqual([
      {
        document: "testcase.json",
        path: "/graphs/main/nodes/1/measure/enabled",
        message: expect.any(String) as string,
      },
    ]);
  });

  test("a missing graph is named at the top of the document", () => {
    const { graphs, ...rest } = minimal as { graphs: Record<string, unknown> };
    const issues = refusal(
      { ...rest, graphs: { main: graphs["main"], exit: graphs["exit"] } },
      layout,
    );
    expect(issues.map((issue) => issue.path)).toContain("/graphs");
  });

  test("two nodes with the same id in one graph are refused", () => {
    const testcase = withMain((main) => main.nodes.push({ id: "n1", type: "flow.start" }));
    expect(refusal(testcase, layout)).toEqual([
      {
        document: "testcase.json",
        path: "/graphs/main/nodes/1/id",
        message: 'The id "n1" is used twice in this graph.',
      },
    ]);
  });
});

describe("node descriptors", () => {
  test("pins are not known for an unknown type or a version the catalog does not describe", () => {
    const testcase = structuredClone(fixture("minimal", "testcase.json")) as {
      graphs: { main: { nodes: object[] } };
    };
    testcase.graphs.main.nodes.push(
      { id: "x1", type: "web.not_a_node" },
      { id: "x2", type: "web.click", version: 2 },
    );
    const main = TestcaseModel.load(testcase, fixture("minimal", "layout.json")).graph({
      kind: "event",
      id: "main",
    });
    expect(main?.pins("x1")).toEqual({ found: false, reason: "unknown_type" });
    expect(main?.pins("x2")).toEqual({ found: false, reason: "unknown_version" });
    expect(main?.pins("nowhere")).toEqual({ found: false, reason: "unknown_node" });
  });

  test("the catalog holds every descriptor of spec/nodes with its category, and every file follows its schema", () => {
    const validator = new Validator(
      { $ref: "https://alyvix.com/spec/1/node-descriptor.schema.json" },
      "2020-12",
      false,
    );
    for (const schema of specSchemas) validator.addSchema(schema);

    const files = readdirSync(join(spec, "nodes")).filter((name) => name.endsWith(".json"));
    expect(files.length).toBeGreaterThan(0);
    const ids: string[] = [];
    for (const name of files) {
      const file = readSpec("nodes", name);
      expect(validator.validate(file).errors, name).toEqual([]);
      const { category, nodes } = file as { category: string; nodes: { id: string }[] };
      ids.push(...nodes.map((node) => node.id));
      for (const node of nodes) expect(builtinCatalog.category(node.id), node.id).toBe(category);
    }
    expect(builtinCatalog.descriptors.map((descriptor) => descriptor.id).sort()).toEqual(
      ids.sort(),
    );
    for (const id of ids) expect(builtinCatalog.get(id)?.id).toBe(id);
  });

  test("no descriptor uses one id for an execution pin and a data pin on the same side", () => {
    for (const descriptor of builtinCatalog.descriptors) {
      const inputs = descriptor.data_inputs.map((pin) => pin.id);
      const outputs = descriptor.data_outputs.map((pin) => pin.id);
      expect(
        inputs.filter((id) => descriptor.exec?.inputs.includes(id)),
        descriptor.id,
      ).toEqual([]);
      expect(
        outputs.filter((id) => descriptor.exec?.outputs.includes(id)),
        descriptor.id,
      ).toEqual([]);
    }
  });
});
