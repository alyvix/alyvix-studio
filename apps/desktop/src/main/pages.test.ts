// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import { APP_ORIGIN, CONTENT_SECURITY_POLICY, editorFile, serveEditor } from "./pages.js";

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

test("a file is answered with the content security policy", async () => {
  const asked: string[] = [];
  const answer = await serveEditor(new Request(`${APP_ORIGIN}/index.html`), folder, (address) => {
    asked.push(address);
    return Promise.resolve(
      new Response("<p>page</p>", { headers: { "Content-Type": "text/html" } }),
    );
  });
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatch(/^file:\/\/.*\/built\/renderer\/index\.html$/);
  expect(await answer.text()).toBe("<p>page</p>");
  expect(answer.headers.get("Content-Type")).toBe("text/html");
  expect(answer.headers.get("Content-Security-Policy")).toBe(CONTENT_SECURITY_POLICY);
  expect(answer.headers.get("X-Content-Type-Options")).toBe("nosniff");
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
