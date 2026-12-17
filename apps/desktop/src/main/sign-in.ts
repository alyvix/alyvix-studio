// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Signing in to an Alyvix Server: the server says whether it has an identity provider
// (`GET /alpha/v1/sign-in`); with one, the user signs in there with the authorisation code flow
// and PKCE, in the browser of the system, and the provider sends the browser back to a loopback
// address of Studio (RFC 8252). Without one, the user gives a personal access token. Either way
// the token is tried on the server before Studio keeps it. The network goes through `fetch` of
// the caller, which checks the certificates.

import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Validator } from "@cfworker/json-schema";
import { HostError } from "@alyvix/editor-ui/host";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** A personal access token of the server: `axp_` and 64 hexadecimal digits in lower case. */
const ACCESS_TOKEN_PATTERN = /^axp_[0-9a-f]{64}$/;

/** Fails with `token_invalid`, and the rule in words, when `typed` is not an access token. */
export function checkAccessToken(typed: string | undefined): asserts typed is string {
  if (typed !== undefined && ACCESS_TOKEN_PATTERN.test(typed)) return;
  throw new HostError(
    "token_invalid",
    "This is not a whole personal access token: a token is axp_ followed by 64 characters, each a digit 0 to 9 or a small letter a to f, with no spaces. Copy the token again from the server, whole, and paste it here.",
  );
}

/** How long Studio waits for the user to finish in the browser. */
export const BROWSER_WAIT_MS = 5 * 60 * 1000;

/** The longest answer of a server or a provider that Studio reads. */
const MAX_ANSWER_BYTES = 1024 * 1024;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);

/**
 * An address Studio may send a token or a code to: `https`, or `http` on this machine only, with
 * no user name, password or fragment. Null when it is not one.
 */
function secureAddress(text: string): URL | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const secure =
    url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
  return secure && url.username === "" && url.password === "" && url.hash === "" ? url : null;
}

/** The address of a server profile: a secure address without a query. Null when it is not one. */
export function serverAddress(text: string): URL | null {
  const url = secureAddress(text);
  return url?.search === "" ? url : null;
}

/** The address of a route of `/alpha/v1` of the server at `base`, which may have a path. */
export function apiAddress(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}/alpha/v1/${path}`;
}

/** The identity provider of a server, as `GET /alpha/v1/sign-in` names it. */
export interface Provider {
  readonly issuer: string;
  readonly client_id: string;
}

const SIGN_IN_ANSWER = new Validator(
  {
    type: "object",
    properties: {
      identity_provider: {
        oneOf: [
          { type: "null" },
          {
            type: "object",
            properties: {
              issuer: { type: "string", minLength: 1 },
              client_id: { type: "string", minLength: 1 },
            },
            required: ["issuer", "client_id"],
          },
        ],
      },
    },
    required: ["identity_provider"],
  },
  "2020-12",
);

const DISCOVERY = new Validator(
  {
    type: "object",
    properties: {
      issuer: { type: "string" },
      authorization_endpoint: { type: "string" },
      token_endpoint: { type: "string" },
      code_challenge_methods_supported: { type: "array", items: { type: "string" } },
    },
    required: ["issuer", "authorization_endpoint", "token_endpoint"],
  },
  "2020-12",
);

const TOKEN_ANSWER = new Validator(
  {
    type: "object",
    properties: {
      id_token: { type: "string", pattern: "^[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]*$" },
    },
    required: ["id_token"],
  },
  "2020-12",
);

const ID_TOKEN_CLAIMS = new Validator(
  {
    type: "object",
    properties: { exp: { type: "number" } },
    required: ["exp"],
  },
  "2020-12",
);

/** The identity provider of the server at `base`, or null when it has none. */
export async function providerOf(fetch: Fetch, base: string): Promise<Provider | null> {
  const answer = await fetch(apiAddress(base, "sign-in"), {
    headers: { accept: "application/json" },
  });
  // A server without this route is older than Studio's sign-in through a provider.
  if (answer.status === 404) return null;
  const body = answer.ok ? await jsonOf(answer) : undefined;
  if (body === undefined || !SIGN_IN_ANSWER.validate(body).valid) throw notAlyvix();
  return (body as { identity_provider: Provider | null }).identity_provider;
}

/**
 * Tries a token on the tenant of the profile: it must at least read the test cases there, as
 * Studio needs it to. Fails with `token_refused` when the server does not take the token, and
 * with `forbidden` when it takes it but the role of the user does not allow reading the tenant.
 */
export async function tryToken(
  fetch: Fetch,
  base: string,
  tenant: string,
  token: string,
): Promise<void> {
  const answer = await fetch(
    `${apiAddress(base, `${encodeURIComponent(tenant)}/testcases`)}?limit=1`,
    { headers: { accept: "application/json", authorization: `Bearer ${token}` } },
  );
  await answer.body?.cancel();
  if (answer.ok) return;
  if (answer.status === 401) {
    throw new HostError(
      "token_refused",
      "The server did not accept the sign-in: the token is not valid, or it expired. Sign in again with a new token, or again at the identity provider.",
    );
  }
  // The server knows the user, whose role or tenants do not allow reading this tenant.
  if (answer.status === 403) {
    throw new HostError(
      "forbidden",
      `The server knows you, but your role does not allow reading the test cases of the tenant ${tenant}. Check the name of the tenant, or ask the administrator of the server for the role viewer or more on it.`,
    );
  }
  if (answer.status === 404) throw notAlyvix();
  throw new HostError(
    "server_failed",
    `The server answered with the error ${answer.status}. Try again later, or ask its administrator.`,
  );
}

/** A token of the identity provider, and when it ends (milliseconds since 1970). */
export interface ProviderToken {
  readonly token: string;
  readonly expiresAt: number;
}

/**
 * Signs the user in at an identity provider: the authorisation code flow with PKCE, in the browser
 * of the system, back to a loopback address of this machine with a random port. `openBrowser`
 * opens an address in that browser. Resolves with the ID token, which names the client of Alyvix
 * as its audience, as the server checks. Fails with `cancelled` when `signal` aborts.
 */
export async function signInAtProvider(
  fetch: Fetch,
  provider: Provider,
  openBrowser: (address: string) => Promise<void>,
  signal: AbortSignal,
): Promise<ProviderToken> {
  try {
    return await codeFlow(fetch, provider, openBrowser, signal);
  } catch (error) {
    // A request that the cancel stopped fails with an error of its own.
    if (signal.aborted) throw cancelled();
    throw error;
  }
}

async function codeFlow(
  fetch: Fetch,
  provider: Provider,
  openBrowser: (address: string) => Promise<void>,
  signal: AbortSignal,
): Promise<ProviderToken> {
  // The server names the provider: Studio asks it nothing unless its address is a secure one.
  if (serverAddress(provider.issuer) === null) throw providerFailed();
  const issuer = provider.issuer.replace(/\/+$/, "");
  const discovery = await fetch(`${issuer}/.well-known/openid-configuration`, {
    headers: { accept: "application/json" },
    signal,
  });
  const document = discovery.ok ? await jsonOf(discovery) : undefined;
  if (document === undefined || !DISCOVERY.validate(document).valid) throw providerFailed();
  const endpoints = document as {
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    code_challenge_methods_supported?: string[];
  };
  const authorization = secureAddress(endpoints.authorization_endpoint);
  const tokenEndpoint = secureAddress(endpoints.token_endpoint);
  if (
    endpoints.issuer.replace(/\/+$/, "") !== issuer ||
    authorization === null ||
    tokenEndpoint === null ||
    endpoints.code_challenge_methods_supported?.includes("S256") === false
  ) {
    throw providerFailed();
  }

  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  const callback = await LoopbackCallback.start(state);
  try {
    const redirect = `http://127.0.0.1:${callback.port}/callback`;
    const query = new URLSearchParams({
      response_type: "code",
      client_id: provider.client_id,
      redirect_uri: redirect,
      scope: "openid",
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    // The endpoint may have a query of its own, which the parameters join.
    for (const [name, value] of query) authorization.searchParams.set(name, value);
    await openBrowser(authorization.href);
    const code = await callback.code(signal);
    const answer = await fetch(tokenEndpoint.href, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        client_id: provider.client_id,
        code_verifier: verifier,
      }).toString(),
      signal,
    });
    const tokens = answer.ok ? await jsonOf(answer) : undefined;
    if (tokens === undefined || !TOKEN_ANSWER.validate(tokens).valid) throw providerFailed();
    const token = (tokens as { id_token: string }).id_token;
    return { token, expiresAt: expiryOf(token) };
  } finally {
    callback.close();
  }
}

/** When a JSON Web Token ends. The server checks its signature; Studio only reads `exp`. */
function expiryOf(token: string): number {
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    throw providerFailed();
  }
  if (!ID_TOKEN_CLAIMS.validate(claims).valid) throw providerFailed();
  return (claims as { exp: number }).exp * 1000;
}

const FINISHED_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Alyvix Studio</title></head>
<body><p>You are signed in. Close this tab and go back to Alyvix Studio.</p></body></html>`;

const FAILED_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Alyvix Studio</title></head>
<body><p>The sign-in did not succeed. Close this tab: Alyvix Studio says what to do.</p></body></html>`;

/** The address of this machine where the provider sends the browser back, once. */
class LoopbackCallback {
  readonly #server: ReturnType<typeof createServer>;
  readonly #answer: Promise<{ code: string } | { error: string }>;

  private constructor(
    server: ReturnType<typeof createServer>,
    answer: Promise<{ code: string } | { error: string }>,
  ) {
    this.#server = server;
    this.#answer = answer;
  }

  static async start(state: string): Promise<LoopbackCallback> {
    let settle: (answer: { code: string } | { error: string }) => void = () => undefined;
    const answer = new Promise<{ code: string } | { error: string }>((resolve) => {
      settle = resolve;
    });
    const server = createServer((request: IncomingMessage, response: ServerResponse) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const page = (status: number, body: string): void => {
        response
          .writeHead(status, {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy": "default-src 'none'",
            "cache-control": "no-store",
          })
          .end(body);
      };
      // Only the answer to this sign-in counts: another request, of another program of this
      // machine for example, changes nothing.
      if (
        request.method !== "GET" ||
        url.pathname !== "/callback" ||
        url.searchParams.get("state") !== state
      ) {
        page(400, FAILED_PAGE);
        return;
      }
      const code = url.searchParams.get("code");
      if (code !== null && code !== "") {
        page(200, FINISHED_PAGE);
        settle({ code });
      } else {
        page(400, FAILED_PAGE);
        settle({ error: url.searchParams.get("error") ?? "no_code" });
      }
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    return new LoopbackCallback(server, answer);
  }

  get port(): number {
    return (this.#server.address() as AddressInfo).port;
  }

  /** The code of the provider. Fails when the user said no, after a long wait, or on `signal`. */
  async code(signal: AbortSignal): Promise<string> {
    let timer: NodeJS.Timeout | undefined;
    const stopped = new Promise<never>((_resolve, reject) => {
      const cancel = (): void => reject(cancelled());
      if (signal.aborted) cancel();
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(
        () =>
          reject(
            new HostError(
              "sign_in_timeout",
              "The sign-in in the browser took too long. Sign in again, and finish it in the browser within five minutes.",
            ),
          ),
        BROWSER_WAIT_MS,
      );
    });
    try {
      const answer = await Promise.race([this.#answer, stopped]);
      if ("code" in answer) return answer.code;
      // The provider names the reason with a code of OAuth 2.0; its own text is not shown.
      throw new HostError(
        "sign_in_refused",
        answer.error === "access_denied"
          ? "The sign-in was refused at the identity provider. Sign in again, or ask its administrator for access to Alyvix."
          : `The identity provider ended the sign-in with the error ${answer.error}. Ask its administrator to check the client of Alyvix Studio.`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  close(): void {
    this.#server.close();
    this.#server.closeAllConnections();
  }
}

/** The JSON of an answer, read up to a limit; undefined when it is not JSON. */
export async function jsonOf(answer: Response, maxBytes = MAX_ANSWER_BYTES): Promise<unknown> {
  const reader = answer.body?.getReader();
  if (reader === undefined) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

function cancelled(): HostError {
  return new HostError("cancelled", "The sign-in was cancelled.");
}

function notAlyvix(): HostError {
  return new HostError(
    "not_alyvix_server",
    "This address does not answer as an Alyvix Server with the new test cases turned on. Check the address of the profile.",
  );
}

function providerFailed(): HostError {
  return new HostError(
    "provider_failed",
    "The identity provider of the server did not answer as expected. Try again later, or ask the administrator of the server.",
  );
}
