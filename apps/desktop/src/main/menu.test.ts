// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { MenuItemConstructorOptions } from "electron";
import { expect, test } from "vitest";
import { USER_GUIDE, menuTemplate } from "./menu.js";

const help = (menu: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] => {
  const submenu = menu.find((item) => item.role === "help")?.submenu;
  if (!Array.isArray(submenu)) throw new Error("the menu has no Help");
  return submenu as MenuItemConstructorOptions[];
};

test("Help has only the user guide, which opens its fixed address in the browser of the system", () => {
  for (const platform of ["win32", "linux", "darwin"] as const) {
    const opened: string[] = [];
    const items = help(menuTemplate(platform, { openExternal: (address) => opened.push(address) }));
    expect(items.map((item) => item.label)).toEqual(["User guide"]);
    (items[0]?.click as () => void)();
    expect(opened).toEqual([USER_GUIDE]);
  }
  expect(USER_GUIDE).toBe("https://github.com/alyvix/alyvix-studio/blob/main/docs/guide/README.md");
});

test("only macOS has the menu of the application, with the command line tool when given", () => {
  const appMenu = (menu: MenuItemConstructorOptions[]): string[] => {
    const submenu = menu.find((item) => item.role === "appMenu")?.submenu;
    return Array.isArray(submenu)
      ? (submenu as MenuItemConstructorOptions[]).flatMap((item) =>
          item.label === undefined ? [] : [item.label],
        )
      : [];
  };
  const open = { openExternal: () => undefined };
  expect(menuTemplate("win32", open).map((item) => item.role)).toEqual([
    "fileMenu",
    "editMenu",
    "viewMenu",
    "windowMenu",
    "help",
  ]);
  expect(appMenu(menuTemplate("darwin", open))).toEqual([]);
  expect(
    appMenu(menuTemplate("darwin", { ...open, installCommandLineTool: () => undefined })),
  ).toEqual(["Install the Command Line Tool…"]);
});
