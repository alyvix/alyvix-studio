// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The files of the editor, given to the window under an address of its own and with a strict
// content security policy.

import { randomBytes } from "node:crypto";
import { isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

export const APP_SCHEME = "alyvix-studio";
export const APP_ORIGIN = `${APP_SCHEME}://app`;

/**
 * The word that the build writes where a page names its nonce (`html.cspNonce` of Vite): each
 * answer puts a nonce of its own there.
 */
export const NONCE_PLACEHOLDER = "ALYVIX_STYLE_NONCE";

/**
 * Only files of the application are loaded and run. No inline script, no `eval`, no request to
 * the network, no plugin, no frame: what the editor needs from outside it asks the main process.
 * A style element is applied only with the nonce of the page: the code view makes its styles so.
 */
export function contentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    // The video of a report, at an address that the main process gave (`media.ts`).
    "media-src 'self'",
    "font-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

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
  const nonce = randomBytes(16).toString("base64");
  headers.set("Content-Security-Policy", contentSecurityPolicy(nonce));
  headers.set("X-Content-Type-Options", "nosniff");
  if (headers.get("Content-Type")?.startsWith("text/html") !== true) {
    return new Response(found.body, { status: found.status, headers });
  }
  headers.delete("Content-Length");
  const page = (await found.text()).replaceAll(NONCE_PLACEHOLDER, nonce);
  return new Response(page, { status: found.status, headers });
}
