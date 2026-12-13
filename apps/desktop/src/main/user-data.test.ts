// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { userDataFolder } from "./user-data.js";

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
