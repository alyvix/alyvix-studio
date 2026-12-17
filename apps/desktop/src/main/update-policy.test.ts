// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { isSignedBuild, plainNotes, releasePage, updateMode } from "./update-policy.js";

test("only a signed build of Windows or macOS installs an update by itself", () => {
  expect(updateMode("win32", true)).toBe("install");
  expect(updateMode("darwin", true)).toBe("install");
  expect(updateMode("linux", true)).toBe("notify");
  expect(updateMode("win32", false)).toBe("notify");
  expect(updateMode("darwin", false)).toBe("notify");
});

test("the package.json of the build says whether it is signed", async () => {
  const folder = await mkdtemp(join(tmpdir(), "studio-signed-"));
  try {
    await writeFile(join(folder, "package.json"), JSON.stringify({ name: "x", signed: true }));
    expect(await isSignedBuild(folder)).toBe(true);
    await writeFile(join(folder, "package.json"), JSON.stringify({ name: "x", signed: "yes" }));
    expect(await isSignedBuild(folder)).toBe(false);
    await writeFile(join(folder, "package.json"), JSON.stringify({ name: "x" }));
    expect(await isSignedBuild(folder)).toBe(false);
    // A package.json that cannot be read means an unsigned build, and a line in the log.
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await writeFile(join(folder, "package.json"), "{");
    expect(await isSignedBuild(folder)).toBe(false);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("the notes of a release become plain text", () => {
  expect(
    plainNotes(
      "<h2>Changes</h2><ul><li>Faster <b>runs</b> &amp; reports</li><li>a &lt;fix&gt;</li></ul>",
    ),
  ).toBe("Changes\nFaster runs & reports\na <fix>");
  expect(plainNotes([{ note: "<p>One</p>" }, { note: null }, { note: "Two" }])).toBe("One\n\nTwo");
  expect(plainNotes(null)).toBe("");
  expect(plainNotes("x".repeat(3000))).toHaveLength(2001);
});

test("the release page is the one of the version", () => {
  expect(releasePage("1.2.0")).toBe("https://github.com/alyvix/alyvix-studio/releases/tag/v1.2.0");
  expect(releasePage("1.2.0/../x")).toBe(
    "https://github.com/alyvix/alyvix-studio/releases/tag/v1.2.0%2F..%2Fx",
  );
});
