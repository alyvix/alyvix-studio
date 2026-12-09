// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The install of the Python packages of the test case, as the window shows it: the host asks its
// user and runs the installer; the window follows the answer.

import { ref, type Ref } from "vue";
import { HostError } from "../host/index.js";
import type { TestcaseFile } from "./testcase-file.js";

/** Where the last install is; undefined before the first. */
export type InstallPhase = "installing" | "installed" | "cancelled" | "failed";

export interface PackageInstall {
  readonly phase: Ref<InstallPhase | undefined>;
  /** Why the last install failed, as a sentence of the host; empty when it did not fail. */
  readonly failure: Ref<string>;
  /** The last lines that the installer wrote before it failed; empty when there are none. */
  readonly output: Ref<string>;
  /** Saves the test case when needed, then installs its packages. True once they are installed. */
  install(): Promise<boolean>;
  cancel(): Promise<void>;
}

export function usePackageInstall(
  file: Pick<TestcaseFile, "installPackages" | "cancelInstall">,
): PackageInstall {
  const phase = ref<InstallPhase>();
  const failure = ref("");
  const output = ref("");

  async function install(): Promise<boolean> {
    if (phase.value === "installing") return false;
    phase.value = "installing";
    failure.value = "";
    output.value = "";
    try {
      const installed = await file.installPackages();
      // Not saved: the reason is shown where the failures of saving are.
      phase.value = installed ? "installed" : undefined;
      return installed;
    } catch (error) {
      phase.value = undefined;
      if (!(error instanceof HostError)) throw error;
      if (error.code === "cancelled") {
        phase.value = "cancelled";
        return false;
      }
      phase.value = "failed";
      failure.value = error.message;
      const lines = error.data?.["output"];
      output.value = typeof lines === "string" ? lines : "";
      return false;
    }
  }

  async function cancel(): Promise<void> {
    if (phase.value !== "installing") return;
    try {
      await file.cancelInstall();
    } catch (error) {
      // The runtime went away: its install ended with it.
      if (!(error instanceof HostError)) throw error;
    }
  }

  return { phase, failure, output, install, cancel };
}
