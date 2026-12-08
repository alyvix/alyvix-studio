// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The files of the editor, given to the window under an address of its own and with a strict
// content security policy.

import { isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

export const APP_SCHEME = "alyvix-studio";
export const APP_ORIGIN = `${APP_SCHEME}://app`;

/**
 * Only files of the application are loaded and run. No inline script, no `eval`, no request to
 * the network, no plugin, no frame: what the editor needs from outside it asks the main process.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** The file of `folder` that an address names, or null when the address leaves the folder. */
export function editorFile(address: string, folder: string): string | null {
  let path: string;
  try {
    const url = new URL(address);
    // Node.js gives no origin to an address with a scheme of our own, so its parts are compared.
    if (`${url.protocol}//${url.host}` !== APP_ORIGIN) return null;
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  const file = join(folder, path);
  const inside = relative(folder, file);
  return inside === "" || inside.startsWith("..") || isAbsolute(inside) ? null : file;
}

/** Answers a request of the window with a file of `folder`, read by `load` from its file address. */
export async function serveEditor(
  request: Request,
  folder: string,
  load: (fileAddress: string) => Promise<Response>,
): Promise<Response> {
  const file = request.method === "GET" ? editorFile(request.url, folder) : null;
  if (file === null) return new Response(null, { status: 404 });
  let found: Response;
  try {
    found = await load(pathToFileURL(file).toString());
  } catch {
    return new Response(null, { status: 404 });
  }
  const headers = new Headers(found.headers);
  headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(found.body, { status: found.status, headers });
}
