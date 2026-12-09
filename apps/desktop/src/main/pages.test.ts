// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import {
  APP_ORIGIN,
  contentSecurityPolicy,
  editorFile,
  NONCE_PLACEHOLDER,
  serveEditor,
} from "./pages.js";

const folder = resolve("built", "renderer");

test("an address of the application names a file of its folder", () => {
  expect(editorFile(`${APP_ORIGIN}/index.html`, folder)).toBe(join(folder, "index.html"));
  expect(editorFile(`${APP_ORIGIN}/assets/a%20b.js`, folder)).toBe(
    join(folder, "assets", "a b.js"),
  );
});

test.each([
  ["the folder itself", `${APP_ORIGIN}/`],
  ["a path that climbs out", `${APP_ORIGIN}/assets/%2e%2e%2f%2e%2e%2fsecret.txt`],
  ["another host", "alyvix-studio://other/index.html"],
  ["another scheme", "https://app/index.html"],
  ["a broken escape", `${APP_ORIGIN}/%zz`],
  ["no address at all", "index.html"],
])("%s names no file", (_name, address) => {
  expect(editorFile(address, folder)).toBeNull();
});

test("dots that the address parser removes stay inside the folder", () => {
  expect(editorFile(`${APP_ORIGIN}/%2e%2e/../secret.txt`, folder)).toBe(join(folder, "secret.txt"));
});

/** The nonce of the policy of an answer. */
function nonceOf(answer: Response): string {
  const policy = answer.headers.get("Content-Security-Policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1] ?? "";
  expect(policy).toBe(contentSecurityPolicy(nonce));
  return nonce;
}

test("a file is answered with the content security policy, and a page with its own nonce", async () => {
  const asked: string[] = [];
  const page = `<meta property="csp-nonce" nonce="${NONCE_PLACEHOLDER}" /><p>page</p>`;
  const serve = (): Promise<Response> =>
    serveEditor(new Request(`${APP_ORIGIN}/index.html`), folder, (address) => {
      asked.push(address);
      return Promise.resolve(
        new Response(page, {
          headers: { "Content-Type": "text/html", "Content-Length": String(page.length) },
        }),
      );
    });
  const answer = await serve();
  expect(asked[0]).toMatch(/^file:\/\/.*\/built\/renderer\/index\.html$/);
  const nonce = nonceOf(answer);
  expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  expect(await answer.text()).toBe(`<meta property="csp-nonce" nonce="${nonce}" /><p>page</p>`);
  expect(answer.headers.get("Content-Type")).toBe("text/html");
  expect(answer.headers.get("Content-Length")).toBeNull();
  expect(answer.headers.get("X-Content-Type-Options")).toBe("nosniff");
  // Another answer, another nonce.
  expect(nonceOf(await serve())).not.toBe(nonce);
  // The policy allows no inline style and no code made from text.
  expect(contentSecurityPolicy(nonce)).not.toMatch(/unsafe/);
});

test("a file that is not a page is answered as it is", async () => {
  const answer = await serveEditor(new Request(`${APP_ORIGIN}/assets/main.js`), folder, () =>
    Promise.resolve(
      new Response(`const word = "${NONCE_PLACEHOLDER}";`, {
        headers: { "Content-Type": "text/javascript" },
      }),
    ),
  );
  nonceOf(answer);
  expect(await answer.text()).toBe(`const word = "${NONCE_PLACEHOLDER}";`);
});

test("nothing is read for a file outside, a missing file or a request that is not a read", async () => {
  const never = (): Promise<Response> => Promise.reject(new Error("must not be read"));
  const outside = new Request(`${APP_ORIGIN}/%2e%2e%2fsecret.txt`);
  expect((await serveEditor(outside, folder, never)).status).toBe(404);
  const missing = new Request(`${APP_ORIGIN}/missing.js`);
  expect((await serveEditor(missing, folder, never)).status).toBe(404);
  const written = new Request(`${APP_ORIGIN}/index.html`, { method: "POST", body: "x" });
  expect((await serveEditor(written, folder, never)).status).toBe(404);
});
