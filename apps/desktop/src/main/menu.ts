// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The menu of the application: the menus of Electron, and Help with the user guide in place of
// the links of Electron. On macOS an installed Studio also has the command that installs its
// command line tool (command-line.ts).

import type { MenuItemConstructorOptions } from "electron";
import english from "@alyvix/editor-ui/en.json" with { type: "json" };

/** The user guide of the Studio that this program is: a fixed address, never one of a setting. */
export const USER_GUIDE = "https://github.com/alyvix/alyvix-studio/blob/main/docs/guide/README.md";

interface MenuActions {
  /** Opens an address in the browser of the system. */
  readonly openExternal: (address: string) => void;
  /** Only an installed Studio of macOS has the launcher that this command links. */
  readonly installCommandLineTool?: () => void;
}

export function menuTemplate(
  platform: NodeJS.Platform,
  { openExternal, installCommandLineTool }: MenuActions,
): MenuItemConstructorOptions[] {
  const application: MenuItemConstructorOptions[] =
    platform === "darwin"
      ? [
          {
            role: "appMenu",
            submenu: [
              { role: "about" },
              { type: "separator" },
              ...(installCommandLineTool === undefined
                ? []
                : [
                    { label: "Install the Command Line Tool…", click: installCommandLineTool },
                    { type: "separator" } as const,
                  ]),
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : [];
  return [
    ...application,
    { role: "fileMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [{ label: english.menu.user_guide, click: () => openExternal(USER_GUIDE) }],
    },
  ];
}
