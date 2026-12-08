// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { checkConnection, TestcaseModel, type GraphView, type PinAddress } from "./index.js";

const minimal = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "alyvix-alpha",
  "alyvix",
  "spec",
  "fixtures",
  "testcases",
  "minimal",
);
const readFixture = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(minimal, file), "utf8")) as Record<string, unknown>;

const exec = (from: string, to: string): object => ({
  kind: "exec",
  from: from.split("."),
  to: to.split("."),
});
const data = (from: string, to: string): object => ({ ...exec(from, to), kind: "data" });

// The minimal test case with more nodes in main and one function.
const model = TestcaseModel.load(
  {
    ...readFixture("testcase.json"),
    graphs: {
      main: {
        nodes: [
          { id: "n1", type: "flow.start" },
          { id: "count", type: "web.count" },
          { id: "text", type: "web.get_text" },
          { id: "round", type: "math.round" },
          { id: "add", type: "math.add" },
          { id: "append", type: "list.append" },
          { id: "append2", type: "list.append" },
          { id: "log", type: "util.log" },
          { id: "totp", type: "web.totp" },
          { id: "reveal", type: "util.reveal_secret" },
          { id: "evaluate", type: "web.evaluate" },
          { id: "call", type: "flow.call_function", config: { function: "login" } },
          { id: "list", type: "data.make_list", config: { count: 2 } },
          {
            id: "format",
            type: "string.format",
            inputs: { template: { value: "Order ${order}" } },
          },
        ],
        edges: [exec("n1.then", "count.in"), data("text.text", "append.item")],
      },
      fail: { nodes: [{ id: "f1", type: "flow.start" }], edges: [] },
      exit: { nodes: [{ id: "e1", type: "flow.start" }], edges: [] },
    },
    functions: {
      login: {
        name: "Login",
        inputs: [{ id: "user", type: "string" }],
        outputs: [{ id: "ok", type: "boolean" }],
        nodes: [
          { id: "entry", type: "flow.function_entry" },
          { id: "done", type: "flow.return" },
        ],
        edges: [exec("entry.then", "done.in")],
      },
    },
  },
  readFixture("layout.json"),
);

function graph(id: "main" | "login"): GraphView {
  const found = model.graph(id === "main" ? { kind: "event", id } : { kind: "function", id });
  if (found === undefined) throw new Error(`no graph ${id}`);
  return found;
}

const output = (address: string): PinAddress => {
  const [node = "", pin = ""] = address.split(".");
  return { node, pin, side: "output" };
};
const input = (address: string): PinAddress => ({ ...output(address), side: "input" });
const check = (from: PinAddress, to: PinAddress, id: "main" | "login" = "main") =>
  checkConnection(graph(id), from, to);
const reason = (
  from: PinAddress,
  to: PinAddress,
  id: "main" | "login" = "main",
): string | undefined => {
  const result = check(from, to, id);
  return result.allowed ? undefined : result.reason;
};

test("an execution output connects to an execution input", () => {
  expect(check(output("count.then"), input("text.in"))).toEqual({ allowed: true, kind: "exec" });
});

test("an edge goes from an output to an input", () => {
  expect(reason(input("text.in"), output("count.then"))).toBe("wrong_direction");
  expect(reason(output("count.then"), output("text.then"))).toBe("wrong_direction");
});

test("execution pins and data pins do not connect", () => {
  expect(reason(output("count.then"), input("log.message"))).toBe("exec_and_data");
  expect(reason(output("text.text"), input("log.in"))).toBe("exec_and_data");
});

test("data types must match", () => {
  expect(check(output("text.text"), input("log.message"))).toEqual({
    allowed: true,
    kind: "data",
    fit: "same",
  });
  const refused = check(output("text.text"), input("round.value"));
  expect(refused).toEqual({
    allowed: false,
    reason: "type_mismatch",
    message: "A value of type string cannot go into an input of type float.",
  });
});

test("an integer goes into a float input, the one implicit conversion", () => {
  expect(check(output("count.count"), input("round.value"))).toEqual({
    allowed: true,
    kind: "data",
    fit: "integer_to_float",
  });
  expect(reason(output("round.result"), input("text.locator"))).toBe("type_mismatch");
});

test("a pin that is full accepts no more edges", () => {
  // An execution output has one edge; a data input has one source.
  expect(reason(output("n1.then"), input("text.in"))).toBe("pin_full");
  expect(reason(output("text.text"), input("append.item"))).toBe("pin_full");
  // An edge that takes the place of the other one is no refusal, as long as the types fit.
  const replace = (from: PinAddress, to: PinAddress): boolean =>
    checkConnection(graph("main"), from, to, { replacing: true }).allowed;
  expect(replace(output("n1.then"), input("text.in"))).toBe(true);
  expect(replace(output("text.text"), input("append.item"))).toBe(true);
  expect(replace(output("count.count"), input("append.item"))).toBe(false);
  // An execution input and a data output take many.
  expect(check(output("text.then"), input("count.in")).allowed).toBe(true);
  expect(check(output("text.text"), input("log.message")).allowed).toBe(true);
});

test("type variables follow their limits and the pins already connected", () => {
  expect(reason(output("text.text"), input("add.a"))).toBe("type_mismatch");
  expect(check(output("count.count"), input("add.a")).allowed).toBe(true);
  // T of append is a string because text.text feeds its item.
  expect(reason(output("count.count"), input("append.list"))).toBe("type_mismatch");
  expect(reason(output("append.list"), input("log.message"))).toBe("type_mismatch");
  // T of append2 is still free, but a list<T> input never takes a single value.
  expect(check(output("count.count"), input("append2.item")).allowed).toBe(true);
  expect(reason(output("count.count"), input("append2.list"))).toBe("type_mismatch");
});

test("a secret reaches only secret inputs", () => {
  expect(check(output("totp.code"), input("reveal.secret")).allowed).toBe(true);
  expect(check(output("totp.code"), input("log.message"))).toEqual({
    allowed: false,
    reason: "type_mismatch",
    message: "A secret can become text only through the Reveal secret node.",
  });
  expect(reason(output("totp.code"), input("evaluate.argument"))).toBe("type_mismatch");
  expect(check(output("reveal.text"), input("log.message")).allowed).toBe(true);
  expect(check(output("evaluate.result"), input("log.message")).allowed).toBe(true);
});

test("the pins of function nodes come from the function", () => {
  expect(check(output("text.text"), input("call.user")).allowed).toBe(true);
  expect(check(output("call.ok"), input("log.message")).allowed).toBe(false);
  expect(reason(output("entry.user"), input("done.ok"), "login")).toBe("type_mismatch");
});

test("the pins that a rule of the descriptor gives can be connected", () => {
  expect(check(output("text.text"), input("list.item_0")).allowed).toBe(true);
  expect(reason(output("text.text"), input("list.item_2"))).toBe("unknown_pin");
  expect(reason(output("count.nothing"), input("log.message"))).toBe("unknown_pin");
});

test("a name of a text template takes every type except a secret", () => {
  expect(check(output("count.count"), input("format.order")).allowed).toBe(true);
  expect(check(output("list.list"), input("format.order")).allowed).toBe(true);
  expect(reason(output("totp.code"), input("format.order"))).toBe("type_mismatch");
});
