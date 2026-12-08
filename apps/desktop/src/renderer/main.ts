// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { mountEditor } from "@alyvix/editor-ui";
import type { DesktopApi } from "../shared/ipc.js";
import { createDesktopHost } from "./desktop-host.js";

declare global {
  interface Window {
    /** Added by the preload script (`DESKTOP_API_NAME`). */
    readonly alyvixDesktop: DesktopApi;
  }
}

mountEditor("#editor", createDesktopHost(window.alyvixDesktop));
