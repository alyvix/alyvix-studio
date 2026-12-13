// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The settings of pytest of a test case: one file next to the code, for the test files of its
// Script nodes. The runtime reads it; Studio only keeps it with the code.

/** Where the test case keeps the settings, as the runtime names them. */
export const PYTEST_SETTINGS = "code/pytest.ini";

/** The text of the settings when the user opens them for the first time. */
export const STARTER_SETTINGS =
  "[pytest]\n# Settings of pytest for the test files of this test case: markers, addopts, ...\n";

// A test function or a test class at the top of the file, as the runtime looks for them
// (`has_tests`). It reads lines, not Python: a docstring that starts a line so counts too.
const TOP_TEST = /^(?:(?:async[ \t]+)?def[ \t]+test_|class[ \t]+Test)/m;

/** Whether pytest runs this code: the file of a Script node with tests at its top. */
export function isTestFile(code: string): boolean {
  return TOP_TEST.test(code);
}

const SETTINGS_FAILURES: ReadonlySet<string> = new Set(["tests_invalid", "tests_missing"]);

/** Whether a node failed because of the settings: the runtime names the file then. */
export function failedBySettings(code: string | undefined, message: string | undefined): boolean {
  return (
    code !== undefined &&
    SETTINGS_FAILURES.has(code) &&
    message !== undefined &&
    message.includes(PYTEST_SETTINGS)
  );
}
