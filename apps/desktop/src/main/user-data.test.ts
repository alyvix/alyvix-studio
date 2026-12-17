// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { logFolder, userDataFolder } from "./user-data.js";

describe("the user data folder without Electron", () => {
  test("the folder of the arguments wins", () => {
    expect(userDataFolder(["--mcp", "--user-data-dir=/tmp/x"], {}, "linux", "/home/u")).toBe(
      "/tmp/x",
    );
  });

  test("each system has its own place", () => {
    expect(userDataFolder([], { APPDATA: "R" }, "win32", "H")).toBe(join("R", "Alyvix Studio"));
    expect(userDataFolder([], {}, "win32", "H")).toBe(
      join("H", "AppData", "Roaming", "Alyvix Studio"),
    );
    expect(userDataFolder([], {}, "darwin", "H")).toBe(
      join("H", "Library", "Application Support", "Alyvix Studio"),
    );
    expect(userDataFolder([], { XDG_CONFIG_HOME: "C" }, "linux", "H")).toBe(
      join("C", "Alyvix Studio"),
    );
    expect(userDataFolder([], { XDG_CONFIG_HOME: "" }, "linux", "H")).toBe(
      join("H", ".config", "Alyvix Studio"),
    );
  });
});

describe("the log folder", () => {
  test("macOS keeps it with the logs of the other applications", () => {
    const logs = join("H", "Library", "Logs", "Alyvix Studio");
    expect(logFolder([], {}, "darwin", "H")).toBe(logs);
    // The tool server that the window starts gets the usual folder as an argument.
    const usual = join("H", "Library", "Application Support", "Alyvix Studio");
    expect(logFolder([`--user-data-dir=${usual}`], {}, "darwin", "H")).toBe(logs);
  });

  test("elsewhere it is in the user data folder", () => {
    expect(logFolder([], { APPDATA: "R" }, "win32", "H")).toBe(join("R", "Alyvix Studio", "logs"));
    expect(logFolder([], {}, "linux", "H")).toBe(join("H", ".config", "Alyvix Studio", "logs"));
  });

  test("a user data folder of the arguments has the log inside, also on macOS", () => {
    expect(logFolder(["--user-data-dir=/tmp/x"], {}, "darwin", "H")).toBe(join("/tmp/x", "logs"));
  });
});
