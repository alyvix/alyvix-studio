// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import {
  checkInstall,
  installCommand,
  installQuestion,
  listedPackages,
  PackagesInstall,
} from "./packages.js";

/** Node.js in the place of the install command: it runs `script`. */
const installer = (script: string) => ({ file: process.execPath, args: ["-e", script] });

test("the command is the Python of the runtime with the file as one argument, without a shell", () => {
  expect(installCommand("C:\\envs\\alyvix\\python.exe", "C:\\My cases\\a & b.alyvix")).toEqual({
    file: "C:\\envs\\alyvix\\python.exe",
    args: ["-P", "-m", "alyvix", "packages", "install", "C:\\My cases\\a & b.alyvix"],
  });
});

test("the question lists the packages, says where they come from, and Cancel is its default", () => {
  const listed = listedPackages("# for the reports\r\nrequests==2.32.3\n\n  pandas==2.2.3  \n");
  expect(listed).toEqual(["requests==2.32.3", "pandas==2.2.3"]);
  const question = installQuestion(listed);
  expect(question.buttons).toEqual(["Install", "Cancel"]);
  expect(question.defaultId).toBe(1);
  expect(question.cancelId).toBe(1);
  expect(question.detail).toMatch(/^requests==2\.32\.3\npandas==2\.2\.3\n\n/);
  expect(question.detail).toContain("downloaded from the internet");
  expect(question.detail).toContain("their code runs with the test case");
  // A list that would not fit a screen: its first lines, and how many more there are.
  const long = installQuestion(Array.from({ length: 45 }, (_, n) => `p${n}==1`));
  expect(long.detail).toContain("p29==1\n… and 15 more: the whole list is in the editor.\n\n");
  expect(long.detail).not.toContain("p30==1");
});

test("an install that ends well, and one that fails with the last lines of what it wrote", async () => {
  const done = PackagesInstall.start(installer("console.log('Packages: a==1')"));
  const end = await done.ended;
  expect(end).toEqual({ code: 0, cancelled: false, output: "Packages: a==1" });
  expect(() => checkInstall(end)).not.toThrow();

  const failed = await PackagesInstall.start(
    installer(
      "for (let i = 1; i <= 100; i++) console.log('line ' + i);" +
        "console.error('x'.repeat(20000)); process.exit(1);",
    ),
  ).ended;
  expect(failed.code).toBe(1);
  expect(failed.output.length).toBeLessThanOrEqual(8 * 1024);
  expect(() => checkInstall(failed)).toThrow(
    expect.objectContaining({
      code: "packages_not_installed",
      data: { output: failed.output },
    }),
  );
  const short = await PackagesInstall.start(
    installer("for (let i = 1; i <= 100; i++) console.log('line ' + i); process.exit(1);"),
  ).ended;
  expect(short.output.split("\n")).toEqual(
    Array.from({ length: 40 }, (_, index) => `line ${index + 61}`),
  );
});

test("a list that cannot be used, and a command that cannot start, are failures of their own", async () => {
  expect(() => checkInstall({ code: 2, cancelled: false, output: "" })).toThrow(
    expect.objectContaining({ code: "requirements_invalid" }),
  );
  const missing = await PackagesInstall.start({ file: "C:\\no\\such\\python.exe", args: [] }).ended;
  expect(missing.code).toBeNull();
  expect(() => checkInstall(missing)).toThrow(
    expect.objectContaining({ code: "packages_not_installed" }),
  );
});

test("a cancelled install ends its process and says so", async () => {
  const install = PackagesInstall.start(installer("setInterval(() => {}, 1000)"));
  install.cancel();
  const end = await install.ended;
  expect(end.cancelled).toBe(true);
  expect(() => checkInstall(end)).toThrow(expect.objectContaining({ code: "cancelled" }));
  // Once ended there is nothing to cancel.
  install.cancel();
});
