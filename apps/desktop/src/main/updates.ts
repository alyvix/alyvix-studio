// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Updates of an installed Studio from its releases on GitHub (docs/installers.md, "Updates").
// A signed build of Windows or macOS downloads the new version in the background and installs it
// only when the user chooses "Restart and update"; every other build says that a new version
// exists, with a button to its release page. A check that fails (no network) is only logged, and
// nothing waits for it. Only the releases of GitHub are asked, never a server profile.

import { shell } from "electron";
import electronUpdater, { type UpdateInfo } from "electron-updater";
import type { UpdateNotice } from "@alyvix/editor-ui/host";
import { plainNotes, releasePage } from "./update-policy.js";

export class Updates {
  private notice: UpdateNotice | null = null;
  private restarting = false;
  private readonly announce: (notice: UpdateNotice | null) => void;
  private readonly keepCopies: () => Promise<void>;

  /**
   * `announce` gives a notice, or null when it goes away, to every window. `keepCopies` has
   * every window write its recovery copy before the program ends for the update.
   */
  constructor(announce: (notice: UpdateNotice | null) => void, keepCopies: () => Promise<void>) {
    this.announce = announce;
    this.keepCopies = keepCopies;
  }

  get current(): UpdateNotice | null {
    return this.notice;
  }

  /**
   * True once the user chose "Restart and update": the windows then close without asking about
   * changes that are not saved, which their recovery copies keep for the next start.
   */
  get installing(): boolean {
    return this.restarting;
  }

  /** Looks for a newer version once. In `install` mode it is downloaded, to be installed on request. */
  check(mode: UpdateNotice["mode"]): void {
    const updater = electronUpdater.autoUpdater;
    updater.autoDownload = mode === "install";
    // An update is installed only when the user asks, never when Studio just ends.
    updater.autoInstallOnAppQuit = false;
    updater.logger = null;
    updater.on("error", (error: Error) => {
      console.error(`The update of Studio failed: ${error.message}`);
      // The installer did not start: the release page still has it.
      if (this.restarting && this.notice !== null) {
        this.restarting = false;
        this.show({ ...this.notice, mode: "notify" });
      }
    });
    const found = (info: UpdateInfo): void => {
      this.show({ version: info.version, notes: plainNotes(info.releaseNotes), mode });
    };
    if (mode === "install") updater.on("update-downloaded", found);
    else updater.on("update-available", found);
    updater.checkForUpdates().catch((error: unknown) => {
      console.error("The check for updates failed.", error);
    });
  }

  /**
   * "Restart and update": every window writes its recovery copy, then the installer runs once
   * Studio has ended, and starts Studio again.
   */
  async install(): Promise<void> {
    if (this.notice?.mode !== "install" || this.restarting) return;
    this.restarting = true;
    await this.keepCopies();
    // Silent, as the installers workflow checks the update of the Windows installer.
    electronUpdater.autoUpdater.quitAndInstall(true, true);
  }

  async openReleasePage(): Promise<void> {
    if (this.notice !== null) await shell.openExternal(releasePage(this.notice.version));
  }

  later(): void {
    this.show(null);
  }

  private show(notice: UpdateNotice | null): void {
    this.notice = notice;
    this.announce(notice);
  }
}
