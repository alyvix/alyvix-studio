// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { HostError } from "../host/index.js";
import { usePackageInstall } from "./packages.js";

interface Installs {
  finish: (installed: boolean) => void;
  fail: (error: Error) => void;
  cancels: number;
}

/** A test case whose install the test finishes by hand. */
function testcase(): { state: Installs; install: ReturnType<typeof usePackageInstall> } {
  const state: Installs = { finish: () => undefined, fail: () => undefined, cancels: 0 };
  const file = {
    installPackages: () =>
      new Promise<boolean>((resolve, reject) => {
        state.finish = resolve;
        state.fail = reject;
      }),
    cancelInstall: () => {
      state.cancels++;
      return Promise.resolve();
    },
  };
  return { state, install: usePackageInstall(file) };
}

test("an install shows that it runs, can be cancelled, and ends installed", async () => {
  const { state, install } = testcase();
  const installing = install.install();
  expect(install.phase.value).toBe("installing");
  // One at a time.
  expect(await install.install()).toBe(false);
  await install.cancel();
  expect(state.cancels).toBe(1);
  state.finish(true);
  expect(await installing).toBe(true);
  expect(install.phase.value).toBe("installed");
  // Nothing runs: nothing to cancel.
  await install.cancel();
  expect(state.cancels).toBe(1);
});

test("a cancelled install, one that failed with what the installer wrote, and one not saved", async () => {
  const { state, install } = testcase();
  let installing = install.install();
  state.fail(new HostError("cancelled", "The packages were not installed."));
  expect(await installing).toBe(false);
  expect(install.phase.value).toBe("cancelled");

  installing = install.install();
  state.fail(
    new HostError("packages_not_installed", "The packages could not be installed.", {
      output: "ERROR: No matching distribution found",
    }),
  );
  expect(await installing).toBe(false);
  expect(install.phase.value).toBe("failed");
  expect(install.failure.value).toBe("The packages could not be installed.");
  expect(install.output.value).toBe("ERROR: No matching distribution found");

  // The test case was not saved: the window says why where saving fails.
  installing = install.install();
  expect(install.output.value).toBe("");
  state.finish(false);
  expect(await installing).toBe(false);
  expect(install.phase.value).toBeUndefined();
});
