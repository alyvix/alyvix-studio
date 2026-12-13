// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { failedBySettings, isTestFile, STARTER_SETTINGS } from "./pytest-settings.js";

test("a test file has a test function or a test class at its top", () => {
  expect(isTestFile("def test_login(page):\n    pass\n")).toBe(true);
  expect(isTestFile("import pytest\n\n@pytest.mark.slow\nasync def test_one():\n    pass\n")).toBe(
    true,
  );
  expect(isTestFile("class TestOrders:\n    def test_one(self):\n        pass\n")).toBe(true);
  // Inside something else, or only alike: not a test file.
  expect(isTestFile("class Helpers:\n    def test_one(self):\n        pass\n")).toBe(false);
  expect(isTestFile("def testing():\n    pass\n")).toBe(false);
  expect(isTestFile('"""Runs when the flow reaches this node."""\n')).toBe(false);
});

test("a failure is one of the settings when the runtime names them in it", () => {
  expect(
    failedBySettings(
      "tests_invalid",
      "pytest does not accept the settings of code/pytest.ini: unrecognized arguments: --x. Take that option out of the file, or correct it.",
    ),
  ).toBe(true);
  expect(
    failedBySettings(
      "tests_missing",
      "Every test of the file is deselected: look at -m and -k in code/pytest.ini.",
    ),
  ).toBe(true);
  expect(failedBySettings("tests_missing", "pytest found no test in the file.")).toBe(false);
  expect(failedBySettings("code_error", "code/pytest.ini")).toBe(false);
  expect(failedBySettings(undefined, undefined)).toBe(false);
});

test("the first settings are a section of pytest with one line that says what they are for", () => {
  const lines = STARTER_SETTINGS.split("\n");
  expect(lines[0]).toBe("[pytest]");
  expect(lines[1]).toMatch(/^# /);
  expect(lines.slice(2)).toEqual([""]);
});
