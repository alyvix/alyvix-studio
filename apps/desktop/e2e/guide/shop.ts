// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// A small web shop, served on this computer, that the guide records and runs: a search page, a
// page of results with one product, and the cart.

import { createServer, type Server } from "node:http";

/** The port of the shop: fixed, so that the pictures always show the same address. */
const SHOP_PORT = 8765;
export const SHOP = `http://localhost:${SHOP_PORT}`;

const STYLE = `
body { font: 18px sans-serif; margin: 0; background: #fafafa; }
header { background: #0a9d81; color: white; padding: 16px 32px; font-size: 24px; }
main { padding: 32px; }
input { font-size: 22px; width: 420px; height: 48px; padding: 0 12px; }
button { font-size: 22px; width: 220px; height: 56px; margin-top: 24px; display: block; }
.product { border: 1px solid #ccc; background: white; padding: 24px; width: 420px; }
`;

const page = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>` +
  `<style>${STYLE}</style></head><body><header>Example shop</header><main>${body}</main></body></html>`;

const PAGES: Readonly<Record<string, string>> = {
  "/": page(
    "Example shop",
    `<form action="/results"><label for="search">Find a product</label><br>
     <input id="search" name="q" autocomplete="off"><button>Search</button></form>`,
  ),
  "/results": page(
    "Results - Example shop",
    `<div class="product"><h2>Blue mug</h2><p>12.00 EUR</p>
     <form action="/cart"><button>Add to cart</button></form></div>`,
  ),
  "/cart": page("Cart - Example shop", `<h2>Your cart</h2><p>Blue mug, 12.00 EUR</p>`),
};

/** Serves the shop at SHOP until the server is closed. */
export async function startShop(): Promise<Server> {
  const server = createServer((request, response) => {
    const body = PAGES[new URL(request.url ?? "/", SHOP).pathname];
    if (body === undefined) response.writeHead(404).end();
    else response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(SHOP_PORT, "127.0.0.1", resolve);
  });
  return server;
}
