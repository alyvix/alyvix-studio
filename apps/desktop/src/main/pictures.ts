// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The pictures that the runtime writes into its session folder, given to the window as addresses
// it can show. The window itself never reads a file.

import { open } from "node:fs/promises";
import { HostError } from "@alyvix/editor-ui/host";

/** A larger file is not given to the window: a picture of a page is far smaller. */
export const MAX_PICTURE_BYTES = 32 * 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The PNG file as a `data:` address, which the content security policy of the window allows. */
export async function pictureAddress(path: string): Promise<string> {
  let bytes: Buffer;
  try {
    const file = await open(path, "r");
    try {
      if ((await file.stat()).size > MAX_PICTURE_BYTES) throw tooLarge();
      bytes = await file.readFile();
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error instanceof HostError) throw error;
    // The details stay here: the session folder is gone, or the runtime wrote the file again.
    console.error("A picture of the runtime could not be read.", error);
    throw new HostError("not_found", "The picture is not there any more.");
  }
  // The file may have grown after it was measured.
  if (bytes.length > MAX_PICTURE_BYTES) throw tooLarge();
  if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new HostError("not_a_picture", "The file is not a PNG picture.");
  }
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

function tooLarge(): HostError {
  return new HostError("too_large", "The picture is too large to show.");
}
