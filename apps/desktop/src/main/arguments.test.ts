// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import { filesOfArguments } from "./arguments.js";

const here = resolve("work");
const application = resolve("studio", "apps", "desktop");

test("the files to open are the arguments that are not switches, as full paths", () => {
  const login = join(here, "login.alyvix");
  expect(
    filesOfArguments(
      ["studio", "--user-data-dir=x", "login.alyvix", login, "--allow-file-access-from-files"],
      here,
      application,
    ),
  ).toEqual([login, login]);
});

test("the folder of an application that is not packaged is not a file to open", () => {
  expect(
    filesOfArguments(["electron", "--inspect=0", "../studio/apps/desktop"], here, application),
  ).toEqual([]);
  expect(filesOfArguments(["studio"], here, application)).toEqual([]);
});
