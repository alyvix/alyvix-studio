// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { fileNameOf } from "./files.js";

test("a name becomes a file name that names no folder and no stream", () => {
  expect(fileNameOf("Login of the shop")).toBe("Login of the shop");
  expect(fileNameOf("..\\..\\Start Menu\\run")).toBe(".._.._Start Menu_run");
  expect(fileNameOf("/etc/passwd")).toBe("_etc_passwd");
  expect(fileNameOf('a:b*c?d"e<f>g|h')).toBe("a_b_c_d_e_f_g_h");
  expect(fileNameOf("line\nbreak\u0085end")).toBe("line_break_end");
});
