// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { copyReport, fileNameOf } from "./files.js";

test("a name becomes a file name that names no folder and no stream", () => {
  expect(fileNameOf("Login of the shop")).toBe("Login of the shop");
  expect(fileNameOf("..\\..\\Start Menu\\run")).toBe(".._.._Start Menu_run");
  expect(fileNameOf("/etc/passwd")).toBe("_etc_passwd");
  expect(fileNameOf('a:b*c?d"e<f>g|h')).toBe("a_b_c_d_e_f_g_h");
  expect(fileNameOf("line\nbreak\u0085end")).toBe("line_break_end");
});

test("the report of a run is copied whole where the user chose, and a refusal says which one", async () => {
  const folder = await mkdtemp(join(tmpdir(), "studio-files-"));
  try {
    const report = join(folder, "shop_20261217T101500+0100.report.alyvix");
    await writeFile(report, "the report");
    const kept = join(folder, "kept.report.alyvix");
    await writeFile(kept, "an older report");
    await copyReport(report, kept);
    expect(await readFile(kept, "utf8")).toBe("the report");

    // A folder that is not there: nothing is written, and the report is still there.
    await expect(
      copyReport(report, join(folder, "gone", "kept.report.alyvix")),
    ).rejects.toMatchObject({ code: "not_written" });
    // The report itself went with a newer run.
    await rm(report);
    await expect(copyReport(report, kept)).rejects.toMatchObject({ code: "report_gone" });
    expect(await readFile(kept, "utf8")).toBe("the report");
    expect(await readdir(folder)).toEqual(["kept.report.alyvix"]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
