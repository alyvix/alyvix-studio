// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  apiAddress,
  checkAccessToken,
  providerOf,
  serverAddress,
  signInAtProvider,
  tryToken,
  type Provider,
} from "./sign-in.js";

const CLIENT = "alyvix-studio";
const TOKEN = `axp_${"ab".repeat(32)}`;
const VIEWER_ELSEWHERE = `axp_${"ef".repeat(32)}`;

/** An ID token as a provider makes it; the server checks the signature, Studio does not. */
function idToken(exp: number): string {
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256", kid: "k1" })}.${part({ iss: "x", aud: CLIENT, exp })}.c2lnbmF0dXJl`;
}

interface Asked {
  readonly method: string;
  readonly url: URL;
  readonly headers: IncomingMessage["headers"];
  readonly body: string;
}

/**
 * A small OpenID Connect provider and an Alyvix Server on one loopback port. `deny` makes the
 * provider refuse the user; `wrongIssuer` makes its discovery document name another issuer.
 */
const provider = {
  deny: false,
  wrongIssuer: false,
  asked: [] as Asked[],
  /** The authorisation requests: the code is given only for the challenge of its verifier. */
  challenges: new Map<string, string>(),
};
let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", base);
      const body = Buffer.concat(chunks).toString("utf8");
      provider.asked.push({ method: request.method ?? "", url, headers: request.headers, body });
      const json = (status: number, value: unknown): void => {
        response
          .writeHead(status, { "content-type": "application/json" })
          .end(JSON.stringify(value));
      };
      if (url.pathname === "/alpha/v1/sign-in") {
        json(200, { identity_provider: { issuer: `${base}/realms/alyvix`, client_id: CLIENT } });
      } else if (url.pathname === "/alpha/v1/our%20team/testcases") {
        const good = request.headers.authorization === `Bearer ${TOKEN}`;
        // A known user whose role does not allow reading the tenant.
        const known = request.headers.authorization === `Bearer ${VIEWER_ELSEWHERE}`;
        if (good) json(200, { testcases: [] });
        else if (known) json(403, { code: "forbidden" });
        else json(401, { code: "unauthorized" });
      } else if (url.pathname === "/realms/alyvix/.well-known/openid-configuration") {
        json(200, {
          issuer: provider.wrongIssuer ? `${base}/realms/other` : `${base}/realms/alyvix`,
          authorization_endpoint: `${base}/realms/alyvix/auth?prompt=login`,
          token_endpoint: `${base}/realms/alyvix/token`,
          code_challenge_methods_supported: ["plain", "S256"],
        });
      } else if (url.pathname === "/realms/alyvix/auth") {
        // The user signs in at once; the browser goes back to Studio.
        const back = new URL(url.searchParams.get("redirect_uri") ?? "");
        back.searchParams.set("state", url.searchParams.get("state") ?? "");
        if (provider.deny) {
          back.searchParams.set("error", "access_denied");
        } else {
          back.searchParams.set("code", "code-1");
          provider.challenges.set("code-1", url.searchParams.get("code_challenge") ?? "");
        }
        response.writeHead(302, { location: back.href }).end();
      } else if (url.pathname === "/realms/alyvix/token" && request.method === "POST") {
        const form = new URLSearchParams(body);
        const challenge = createHash("sha256")
          .update(form.get("code_verifier") ?? "")
          .digest("base64url");
        const good =
          form.get("grant_type") === "authorization_code" &&
          form.get("client_id") === CLIENT &&
          provider.challenges.get(form.get("code") ?? "") === challenge;
        json(
          good ? 200 : 400,
          good
            ? { id_token: idToken(2_000_000_000), access_token: "a" }
            : {
                error: "invalid_grant",
              },
        );
      } else {
        json(404, { code: "not_found" });
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** The browser of the user: it follows the redirects of the provider back to Studio. */
async function browser(address: string): Promise<void> {
  await (await fetch(address)).text();
}

test("a token or a code goes only to https, or to http on this machine", () => {
  expect(serverAddress("https://neteye.example.com/alyvix")?.href).toBe(
    "https://neteye.example.com/alyvix",
  );
  expect(serverAddress("http://127.0.0.1:8443")).not.toBeNull();
  expect(serverAddress("http://localhost")).not.toBeNull();
  for (const refused of [
    "http://neteye.example.com",
    "https://user:password@neteye.example.com",
    "https://neteye.example.com/?x=1",
    "https://neteye.example.com/#x",
    "ftp://neteye.example.com",
    "neteye.example.com",
  ]) {
    expect(serverAddress(refused), refused).toBeNull();
  }
  expect(apiAddress("https://neteye.example.com/alyvix/", "sign-in")).toBe(
    "https://neteye.example.com/alyvix/alpha/v1/sign-in",
  );
});

test("a token of the wrong shape is refused with the rule that Studio applies", () => {
  expect(() => {
    checkAccessToken(TOKEN);
  }).not.toThrow();
  // Capital letters, letters after f, a character missing, a space, or nothing at all.
  const wrongs = [
    `axp_${"AB".repeat(32)}`,
    `axp_${"gh".repeat(32)}`,
    TOKEN.slice(0, -1),
    ` ${TOKEN}`,
    undefined,
  ];
  for (const wrong of wrongs) {
    expect(() => {
      checkAccessToken(wrong);
    }).toThrow(
      expect.objectContaining({
        code: "token_invalid",
        message: expect.stringContaining(
          "64 characters, each a digit 0 to 9 or a small letter a to f",
        ) as unknown,
      }),
    );
  }
});

test("the server names its identity provider, and a token is tried on the tenant", async () => {
  expect(await providerOf(fetch, base)).toEqual({
    issuer: `${base}/realms/alyvix`,
    client_id: CLIENT,
  });
  await tryToken(fetch, base, "our team", TOKEN);
  expect(provider.asked.at(-1)?.url.search).toBe("?limit=1");
  await expect(tryToken(fetch, base, "our team", `axp_${"cd".repeat(32)}`)).rejects.toMatchObject({
    code: "token_refused",
    message: expect.stringContaining("not valid") as unknown,
  });
  await expect(tryToken(fetch, base, "our team", VIEWER_ELSEWHERE)).rejects.toMatchObject({
    code: "forbidden",
    message: expect.stringContaining("our team") as unknown,
  });
  // Something that is not an Alyvix Server says so.
  await expect(providerOf(fetch, `${base}/elsewhere`)).resolves.toBeNull();
  await expect(tryToken(fetch, `${base}/elsewhere`, "t", TOKEN)).rejects.toMatchObject({
    code: "not_alyvix_server",
  });
});

test("the sign-in at the provider is the code flow with PKCE, back to a loopback address", async () => {
  const found = (await providerOf(fetch, base)) as Provider;
  const signal = new AbortController().signal;
  const signed = await signInAtProvider(fetch, found, browser, signal);
  expect(signed).toEqual({ token: idToken(2_000_000_000), expiresAt: 2_000_000_000_000 });

  const authorization = provider.asked.find(({ url }) => url.pathname.endsWith("/auth"));
  const query = authorization?.url.searchParams;
  expect(query?.get("prompt")).toBe("login");
  expect(query?.get("response_type")).toBe("code");
  expect(query?.get("client_id")).toBe(CLIENT);
  expect(query?.get("scope")).toBe("openid");
  expect(query?.get("code_challenge_method")).toBe("S256");
  expect(query?.get("state")).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(query?.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:[0-9]+\/callback$/);
  const exchange = provider.asked.find(({ url }) => url.pathname.endsWith("/token"));
  const form = new URLSearchParams(exchange?.body);
  expect(form.get("redirect_uri")).toBe(query?.get("redirect_uri"));
  expect(form.get("code_verifier")?.length).toBe(43);
});

test("only the answer with the state of the sign-in counts", async () => {
  const found = (await providerOf(fetch, base)) as Provider;
  const strangers: number[] = [];
  const signed = await signInAtProvider(
    fetch,
    found,
    async (address) => {
      const back = new URL(new URL(address).searchParams.get("redirect_uri") ?? "");
      // Another program of the machine tries a code of its own first.
      back.searchParams.set("code", "planted");
      back.searchParams.set("state", "guessed");
      strangers.push((await fetch(back)).status);
      await browser(address);
    },
    new AbortController().signal,
  );
  expect(strangers).toEqual([400]);
  expect(signed.token).toBe(idToken(2_000_000_000));
});

test("a refusal, a provider that is not the one named, and a cancel each say what happened", async () => {
  const found = (await providerOf(fetch, base)) as Provider;
  provider.deny = true;
  await expect(
    signInAtProvider(fetch, found, browser, new AbortController().signal),
  ).rejects.toMatchObject({ code: "sign_in_refused" });
  provider.deny = false;

  provider.wrongIssuer = true;
  await expect(
    signInAtProvider(fetch, found, browser, new AbortController().signal),
  ).rejects.toMatchObject({ code: "provider_failed" });
  provider.wrongIssuer = false;

  // A provider whose address is not a secure one gets no request at all.
  const asked = provider.asked.length;
  await expect(
    signInAtProvider(
      fetch,
      { ...found, issuer: base.replace("127.0.0.1", "provider.invalid") },
      browser,
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: "provider_failed" });
  expect(provider.asked.length).toBe(asked);

  // The user never finishes in the browser, and cancels in Studio.
  const cancel = new AbortController();
  const waiting = signInAtProvider(fetch, found, () => Promise.resolve(), cancel.signal);
  setTimeout(() => cancel.abort(), 50);
  await expect(waiting).rejects.toMatchObject({ code: "cancelled" });
});
