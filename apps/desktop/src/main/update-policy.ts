// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What updates.ts decides without Electron: how this build takes an update, the notes of the
// release as plain text for the window, and the page of the release.

import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** How a build takes an update: only a signed build of Windows or macOS installs it by itself. */
export function updateMode(platform: NodeJS.Platform, signed: boolean): "install" | "notify" {
  return signed && (platform === "win32" || platform === "darwin") ? "install" : "notify";
}

/** Whether the build is signed: electron-builder.ts writes it into the package.json of the app. */
export async function isSignedBuild(appPath: string): Promise<boolean> {
  try {
    const metadata: unknown = JSON.parse(await readFile(join(appPath, "package.json"), "utf8"));
    return (
      typeof metadata === "object" &&
      metadata !== null &&
      "signed" in metadata &&
      metadata.signed === true
    );
  } catch (error) {
    console.error("The package.json of Studio could not be read.", error);
    return false;
  }
}

/** The releases of Studio; the publish settings of electron-builder.ts name the same repository. */
const RELEASES = "https://github.com/alyvix/alyvix-studio/releases";

/** The most of the notes that the window shows; the release page has all of them. */
const NOTES_LENGTH = 2000;

const ENTITIES: Readonly<Record<string, string>> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
  "&amp;": "&",
};

/** The notes of a release, which GitHub gives as HTML, as plain text: the window shows no HTML. */
export function plainNotes(
  notes: string | readonly { readonly note: string | null }[] | null | undefined,
): string {
  const html =
    typeof notes === "string" ? notes : (notes ?? []).map(({ note }) => note ?? "").join("\n");
  const text = html
    .replace(/<br\s*\/?>|<\/(?:p|li|h\d)>/giu, "\n")
    .replace(/<[^>]*>/gu, "")
    .replace(/&(?:lt|gt|quot|#39|nbsp|amp);/gu, (entity) => ENTITIES[entity] ?? entity)
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  return text.length > NOTES_LENGTH ? `${text.slice(0, NOTES_LENGTH).trimEnd()}…` : text;
}

/** The page of the release of `version`. */
export function releasePage(version: string): string {
  return `${RELEASES}/tag/v${encodeURIComponent(version)}`;
}
