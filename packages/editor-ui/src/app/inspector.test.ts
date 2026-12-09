// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import type { JsonObject } from "../host/index.js";
import {
  inspectedOf,
  inspectorAvailability,
  locatorCode,
  locatorText,
  matchCountOf,
  outlineOf,
  outlineSearch,
  parsedLocator,
  parsedNth,
  refined,
  type OutlineRow,
} from "./inspector.js";
import { newRun, runEvent } from "./run-record.js";

const button: JsonObject = { strategy: "role", role: "button", name: "Sign in" };
const inFrame: JsonObject = {
  strategy: "frame",
  value: "iframe#pay",
  locator: { strategy: "label", name: "Card" },
};

test("a locator reads as one line with the names of the schema", () => {
  expect(locatorText(button)).toBe('role=button name="Sign in"');
  expect(locatorText({ ...button, exact: true, level: 2, checked: false })).toBe(
    'role=button name="Sign in" exact level=2 checked=false',
  );
  expect(locatorText({ strategy: "label", name: { pattern: "^Pass", flags: "i" } })).toBe(
    "label=/^Pass/i",
  );
  expect(locatorText({ strategy: "css", value: "#main > a", nth: -1 })).toBe(
    "css=#main > a nth=-1",
  );
  expect(locatorText(inFrame)).toBe('frame=iframe#pay >> label="Card"');
  expect(
    locatorText({
      strategy: "css",
      value: "li",
      has_text: "Total",
      has: { strategy: "text", name: "x" },
    }),
  ).toBe('css=li has_text="Total" has=(text="x")');
});

test("a simple locator is copied as the function of alyvix.web, any other as a Python literal", () => {
  expect(locatorCode(button)).toBe('web.role("button", "Sign in")');
  expect(locatorCode({ strategy: "role", role: "heading", exact: false })).toBe(
    'web.role("heading", exact=False)',
  );
  expect(locatorCode({ strategy: "label", name: 'Say "hi"', exact: true })).toBe(
    'web.label("Say \\"hi\\"", exact=True)',
  );
  expect(locatorCode({ strategy: "test_id", value: "login" })).toBe('web.test_id("login")');
  expect(locatorCode({ strategy: "css", value: "#a" })).toBe('web.css("#a")');
  expect(locatorCode({ strategy: "xpath", value: "/html/body" })).toBe('web.xpath("/html/body")');
  expect(locatorCode({ strategy: "text", name: "Hi", nth: 0 })).toBe(
    '{"strategy": "text", "name": "Hi", "nth": 0}',
  );
  expect(locatorCode({ strategy: "text", name: { pattern: "H." } })).toBe(
    '{"strategy": "text", "name": {"pattern": "H."}}',
  );
  expect(
    locatorCode({ ...inFrame, locator: { strategy: "label", name: "Card", exact: true } }),
  ).toBe(
    '{"strategy": "frame", "value": "iframe#pay", "locator": {"strategy": "label", "name": "Card", "exact": True}}',
  );
});

test("refine puts has_text and nth on the element itself, and the whole locator inside another", () => {
  expect(refined(button, {})).toEqual(button);
  expect(refined(button, { hasText: "", nth: undefined })).toEqual(button);
  expect(refined(button, { hasText: "Now", nth: -1 })).toEqual({
    ...button,
    has_text: "Now",
    nth: -1,
  });
  // Inside a frame, the filters belong to the element, not to the frame.
  expect(refined(inFrame, { nth: 1 })).toEqual({
    ...inFrame,
    locator: { strategy: "label", name: "Card", nth: 1 },
  });
  const form: JsonObject = { strategy: "css", value: "form#login" };
  expect(refined(button, { inside: form, hasText: "x" })).toEqual({
    ...form,
    locator: { ...button, has_text: "x" },
  });
  // The other locator may itself go through a frame: the element is searched at its end.
  expect(refined(button, { inside: inFrame })).toEqual({
    ...inFrame,
    locator: { strategy: "label", name: "Card", locator: button },
  });
});

test("the index of refine is an integer or nothing", () => {
  expect(parsedNth("")).toBeUndefined();
  expect(parsedNth(" 2 ")).toBe(2);
  expect(parsedNth("-1")).toBe(-1);
  expect(parsedNth("1.5")).toBeNull();
  expect(parsedNth("two")).toBeNull();
});

test("a typed or dragged locator is used only when it follows the schema", () => {
  expect(parsedLocator(JSON.stringify(button))).toEqual(button);
  expect(parsedLocator("not json")).toBeUndefined();
  expect(parsedLocator("[1]")).toBeUndefined();
  expect(parsedLocator('{"strategy": "role"}')).toBeUndefined();
  expect(parsedLocator('{"strategy": "css", "value": "a", "colour": "red"}')).toBeUndefined();
});

const rows: OutlineRow[] = [
  { depth: 0, role: "main", ref: "e1" },
  { depth: 1, role: "form", name: "Login", ref: "e2" },
  { depth: 2, role: "textbox", name: "Password", ref: "e3" },
  { depth: 2, role: "button", name: "Sign in", ref: "e4" },
  { depth: 0, role: "contentinfo", ref: "e5" },
  { depth: 2, role: "link", text: "Help", ref: "e6" },
];

test("the search of the outline keeps the rows above each match, in the order of the page", () => {
  expect(outlineSearch(rows, "")).toEqual([0, 1, 2, 3, 4, 5]);
  expect(outlineSearch(rows, "  sign ")).toEqual([0, 1, 3]);
  expect(outlineSearch(rows, "PASSWORD")).toEqual([0, 1, 2]);
  // A row deeper than the one before keeps only the rows that are really above it.
  expect(outlineSearch(rows, "help")).toEqual([4, 5]);
  expect(outlineSearch(rows, "nothing")).toEqual([]);
});

test("what the runtime sends is used only when it follows the protocol", () => {
  const candidate = { locator: button, count: 1, unique: true, score: 0.95, reason: "Role" };
  const properties = { tag: "button", classes: ["primary"], role: "button", frames: [] };
  expect(
    inspectedOf({ candidates: [candidate], properties, rect: { x: 1, y: 2, width: 3, height: 4 } }),
  ).toEqual({
    candidates: [candidate],
    properties: { tag: "button", classes: ["primary"], role: "button", frames: [], attributes: {} },
  });
  expect(inspectedOf({ candidates: [] })).toEqual({ candidates: [], properties: undefined });
  expect(inspectedOf({})).toBeUndefined();
  expect(inspectedOf({ candidates: [{ ...candidate, score: 2 }] })).toBeUndefined();
  expect(
    inspectedOf({ candidates: [{ ...candidate, locator: { strategy: "role" } }] }),
  ).toBeUndefined();
  expect(inspectedOf({ candidates: [], properties: { tag: "a" } })).toBeUndefined();
  expect(inspectedOf({ candidates: [], properties: { ...properties, name: 3 } })).toBeUndefined();
  expect(
    inspectedOf({ candidates: [], properties: { ...properties, attributes: { a: true } } }),
  ).toBeUndefined();
  expect(inspectedOf({ candidates: [], rect: { x: 1 } })).toBeUndefined();

  expect(outlineOf({ rows: [{ depth: 0, role: "main", ref: "e1" }], truncated: true })).toEqual({
    rows: [{ depth: 0, role: "main", ref: "e1", name: undefined, text: undefined }],
    truncated: true,
  });
  expect(outlineOf({ rows: [{ depth: -1, role: "main" }], truncated: false })).toBeUndefined();
  expect(outlineOf({ rows: [] })).toBeUndefined();

  expect(matchCountOf({ count: 2, rects: [{ x: 0, y: 0, width: 5, height: 5 }] })).toBe(2);
  expect(matchCountOf({ count: -1, rects: [] })).toBeUndefined();
  expect(matchCountOf({ count: 1 })).toBeUndefined();
});

test("the panel works in the states Recording and Paused of the session, and says why not in the others", () => {
  expect(inspectorAvailability(false, undefined, false, undefined)).toBe("no_runtime");
  expect(inspectorAvailability(true, undefined, false, undefined)).toBe("idle");
  // Inspect at URL, or a recording.
  expect(inspectorAvailability(true, undefined, true, undefined)).toBe("ready");
  expect(inspectorAvailability(true, "recording", false, undefined)).toBe("ready");
  // Record from here: the run goes to the node first.
  const running = runEvent(newRun(), { method: "run.started", params: { run_id: "r1" } });
  expect(inspectorAvailability(true, "waiting", false, running)).toBe("busy");
  expect(inspectorAvailability(true, undefined, false, running)).toBe("busy");
  const paused = runEvent(running, {
    method: "paused",
    params: { reason: "until", graph: "main", node: "n2", call_stack: [] },
  });
  expect(inspectorAvailability(true, undefined, false, paused)).toBe("ready");
  // A run that waits in the IDE is still running: its browser takes no command.
  const inIde = runEvent(running, {
    method: "paused",
    params: { reason: "code_breakpoint", graph: "main", node: "n2", call_stack: [] },
  });
  expect(inspectorAvailability(true, undefined, false, inIde)).toBe("busy");
  const resumed = runEvent(paused, { method: "resumed", params: {} });
  expect(inspectorAvailability(true, undefined, false, resumed)).toBe("busy");
  const finished = runEvent(paused, {
    method: "run.finished",
    params: { run_id: "r1", exit: "ok", state: 0, duration_us: 5 },
  });
  expect(inspectorAvailability(true, undefined, false, finished)).toBe("idle");
});
