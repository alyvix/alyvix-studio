// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The server profiles of the user (`servers.json` in the user data folder) and the sign-in to
// them. The tokens are in the vault, with the address they were given for: a token is never sent
// to another address. Studio reaches the servers through a session of its own, with the
// certificate checks of the system; a certificate that the system does not trust is taken only
// when the user saw its fingerprint and trusted it for that profile.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Validator } from "@cfworker/json-schema";
import { dialog, shell, type BrowserWindow, type Session } from "electron";
import {
  HostError,
  type ServerProfile,
  type ServerProfileFields,
  type SignInMethod,
} from "@alyvix/editor-ui/host";
import { PROFILE_FIELDS_SCHEMA } from "../shared/ipc.js";
import { writeAtomically } from "./files.js";
import {
  ACCESS_TOKEN_PATTERN,
  apiAddress,
  providerOf,
  serverAddress,
  signInAtProvider,
  tryToken,
  type Fetch,
} from "./sign-in.js";
import type { Vault } from "./vault.js";

export const PROFILES_FILE_NAME = "servers.json";

/** The longest wait for an answer of a server or of a provider. */
const REQUEST_TIMEOUT_MS = 30_000;

/** The one result of the certificate check of the system for which Studio offers trust. */
const UNKNOWN_AUTHORITY = "net::ERR_CERT_AUTHORITY_INVALID";

interface StoredProfile {
  readonly name: string;
  readonly url: string;
  readonly tenant: string;
  readonly method: SignInMethod;
  /** The fingerprint the user trusted, as Electron writes it: `sha256/` and Base64. */
  readonly trusted_certificate?: string;
}

const FILE_SCHEMA: object = {
  type: "object",
  properties: {
    format: { const: 1 },
    profiles: {
      type: "array",
      items: {
        ...PROFILE_FIELDS_SCHEMA,
        properties: {
          ...PROFILE_FIELDS_SCHEMA.properties,
          trusted_certificate: { type: "string", pattern: "^sha256/[A-Za-z0-9+/]+=*$" },
        },
      },
    },
  },
  required: ["format", "profiles"],
};
const FILE = new Validator(FILE_SCHEMA, "2020-12");

/** A certificate that the check of the system refused, for the host it was shown by. */
interface Refused {
  readonly fingerprint: string;
  readonly subject: string;
  readonly issuer: string;
  readonly result: string;
}

class CertificateRefused extends Error {
  constructor(
    readonly host: string,
    readonly certificate: Refused,
  ) {
    super(`The certificate of ${host} was refused: ${certificate.result}.`);
  }
}

/** The fingerprint as people compare it: hexadecimal pairs. */
export function shownFingerprint(fingerprint: string): string {
  const bytes = Buffer.from(fingerprint.replace(/^sha256\//, ""), "base64");
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(":");
}

/** The vault keeps the token of a profile in a scope that the window cannot name. */
const tokenScope = (profile: string): string => `server:${profile}`;

const invalidFile = (): HostError =>
  new HostError(
    "servers_file_invalid",
    `The file of the server profiles (${PROFILES_FILE_NAME}, in the folder of the Studio settings) has an error. Correct it or delete it, then try again.`,
  );

export class ServerProfiles {
  readonly #file: string;
  readonly #vault: Vault;
  readonly #newNetwork: () => Session;
  #network: Session;
  #profiles: readonly StoredProfile[];
  readonly #invalid: boolean;
  /** The certificates that the system refused, by host, until a request asks why it failed. */
  readonly #refused = new Map<string, Refused>();
  /** The sign-ins that wait for the browser, by profile. */
  readonly #waiting = new Map<string, AbortController>();
  #writing: Promise<void> = Promise.resolve();

  private constructor(
    file: string,
    profiles: readonly StoredProfile[] | null,
    vault: Vault,
    newNetwork: () => Session,
  ) {
    this.#file = file;
    this.#profiles = profiles ?? [];
    this.#invalid = profiles === null;
    this.#vault = vault;
    this.#newNetwork = newNetwork;
    this.#network = this.#checkedNetwork();
  }

  /**
   * The profiles of a user data folder. `newNetwork` makes a session through which Studio
   * reaches the servers and the identity providers; it is given its certificate check here. A
   * new one is made whenever the user trusts a certificate or takes the trust back, because a
   * session remembers the result of each certificate check it made.
   */
  static async open(
    folder: string,
    vault: Vault,
    newNetwork: () => Session,
  ): Promise<ServerProfiles> {
    const file = join(folder, PROFILES_FILE_NAME);
    let profiles: StoredProfile[] | null = [];
    try {
      const content: unknown = JSON.parse(await readFile(file, "utf8"));
      profiles = FILE.validate(content).valid
        ? (content as { profiles: StoredProfile[] }).profiles
        : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.error("The file of the server profiles cannot be read.", error);
        profiles = null;
      }
    }
    if (profiles === null) console.error("The file of the server profiles is not valid.");
    return new ServerProfiles(file, profiles, vault, newNetwork);
  }

  async list(): Promise<ServerProfile[]> {
    if (this.#invalid) throw invalidFile();
    return Promise.all(
      this.#profiles.map(async ({ trusted_certificate: trusted, ...fields }) => ({
        ...fields,
        signedIn: (await this.#token(fields)) !== undefined,
        ...(trusted === undefined ? {} : { trustedCertificate: shownFingerprint(trusted) }),
      })),
    );
  }

  /** Adds a profile or changes it; a new address or method signs it out. */
  async save(fields: ServerProfileFields): Promise<void> {
    const address = serverAddress(fields.url.trim());
    if (address === null) {
      throw new HostError(
        "invalid_address",
        "Type the address of the server with https://, for example https://neteye.example.com. Plain http:// is taken only for this computer.",
      );
    }
    const url = address.href.replace(/\/+$/, "");
    const before = this.#profiles.find(({ name }) => name === fields.name);
    const sameAddress = before?.url === url;
    if (before !== undefined && (!sameAddress || before.method !== fields.method)) {
      await this.#forgetToken(fields.name);
    }
    const trusted = sameAddress ? before.trusted_certificate : undefined;
    const profile: StoredProfile = {
      name: fields.name,
      url,
      tenant: fields.tenant,
      method: fields.method,
      ...(trusted === undefined ? {} : { trusted_certificate: trusted }),
    };
    await this.#write(
      before === undefined
        ? [...this.#profiles, profile]
        : this.#profiles.map((other) => (other === before ? profile : other)),
    );
  }

  async remove(name: string): Promise<void> {
    this.#find(name);
    await this.#forgetToken(name);
    await this.#write(this.#profiles.filter((profile) => profile.name !== name));
  }

  async forgetCertificate(name: string): Promise<void> {
    const before = this.#find(name);
    const { name: kept, url, tenant, method } = before;
    const profile: StoredProfile = { name: kept, url, tenant, method };
    await this.#write(this.#profiles.map((other) => (other === before ? profile : other)));
    await this.#renewNetwork();
  }

  async signOut(name: string): Promise<void> {
    this.#find(name);
    await this.#vault.removeScope(tokenScope(name));
  }

  cancelSignIn(name: string): void {
    this.#waiting.get(name)?.abort();
  }

  /**
   * Signs a profile in with the token the user typed, or at the identity provider of the server,
   * and keeps the token in the vault once the server took it. A certificate that the system does
   * not trust is shown to the user first.
   */
  async signIn(name: string, typed: string | undefined, window: BrowserWindow): Promise<void> {
    const profile = this.#find(name);
    if (this.#waiting.has(name)) {
      throw new HostError(
        "sign_in_running",
        "A sign-in to this server is already going on. Finish it in the browser, or cancel it.",
      );
    }
    // The vault must take the token before the user signs in for it.
    await this.#vault.has(tokenScope(name), "token");
    if (profile.method === "token" && (typed === undefined || !ACCESS_TOKEN_PATTERN.test(typed))) {
      throw new HostError(
        "token_invalid",
        "A personal access token starts with axp_ followed by 64 letters and digits. Copy it again from the server.",
      );
    }
    const waiting = new AbortController();
    this.#waiting.set(name, waiting);
    try {
      let signed: { token: string; expiresAt?: number };
      try {
        signed = await this.#signedToken(profile, typed, waiting.signal);
      } catch (error) {
        if (!(error instanceof CertificateRefused)) throw error;
        await this.#trust(name, error, window);
        signed = await this.#signedToken(this.#find(name), typed, waiting.signal);
      }
      // The profile may have changed while the user was in the browser.
      if (this.#find(name).url !== profile.url) {
        throw new HostError("cancelled", "The address of the profile changed: sign in again.");
      }
      const scope = tokenScope(name);
      await this.#vault.removeScope(scope);
      await this.#vault.store(scope, "url", profile.url);
      if (signed.expiresAt !== undefined) {
        await this.#vault.store(scope, "expires_at", String(signed.expiresAt));
      }
      await this.#vault.store(scope, "token", signed.token);
    } finally {
      this.#waiting.delete(name);
    }
  }

  /**
   * Calls a route of the tenant of a profile, `path` below `/alpha/v1/{tenant}/`, with the token
   * of the profile, which goes only to the address it was given for. No redirect, and at most
   * `timeoutMs`. Fails with `not_signed_in` when the profile has no token that can be used.
   */
  async callTenant(
    name: string,
    path: string,
    init: RequestInit & { headers?: Record<string, string> } = {},
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Response> {
    const profile = this.#find(name);
    const token = await this.#token(profile);
    if (token === undefined) {
      throw new HostError(
        "not_signed_in",
        `You are not signed in to the server "${name}". Sign in in Settings, Servers, then try again.`,
      );
    }
    const url = apiAddress(profile.url, `${encodeURIComponent(profile.tenant)}/${path}`);
    const headers = { ...init.headers, authorization: `Bearer ${token}` };
    try {
      return await this.#send(url, { ...init, headers }, timeoutMs);
    } catch (error) {
      // The trust in a certificate is given at the sign-in, where the user sees it.
      if (!(error instanceof CertificateRefused)) throw error;
      throw new HostError(
        "certificate_invalid",
        `The certificate of ${error.host} is not trusted. Sign in again in Settings, Servers, to see it.`,
      );
    }
  }

  /** A token the server took for the profile: the one typed, or one of its identity provider. */
  async #signedToken(
    profile: StoredProfile,
    typed: string | undefined,
    signal: AbortSignal,
  ): Promise<{ token: string; expiresAt?: number }> {
    const fetch = this.#fetch;
    if (profile.method === "token") {
      const token = typed ?? "";
      await tryToken(fetch, profile.url, profile.tenant, token);
      return { token };
    }
    const provider = await providerOf(fetch, profile.url);
    if (provider === null) {
      throw new HostError(
        "no_identity_provider",
        "This server has no identity provider. Change the profile to sign in with a personal access token.",
      );
    }
    const signed = await signInAtProvider(
      fetch,
      provider,
      (address) => shell.openExternal(address),
      signal,
    );
    await tryToken(fetch, profile.url, profile.tenant, signed.token);
    return signed;
  }

  /** Asks the user whether to trust a certificate for a profile, and keeps the answer yes. */
  async #trust(name: string, refused: CertificateRefused, window: BrowserWindow): Promise<void> {
    // Chromium keeps the refusal in its session: without a new one, the next try would not see
    // the certificate again, whatever the user answers.
    await this.#renewNetwork();
    const profile = this.#find(name);
    const { host, certificate } = refused;
    if (host !== new URL(profile.url).hostname || certificate.result !== UNKNOWN_AUTHORITY) {
      throw new HostError(
        "certificate_invalid",
        `The certificate of ${host} is not valid for this connection. Ask the administrator of the server to correct it.`,
      );
    }
    const { response } = await dialog.showMessageBox(window, {
      type: "warning",
      message: `This computer does not trust the certificate of ${host}.`,
      detail: [
        `SHA-256 fingerprint:\n${shownFingerprint(certificate.fingerprint)}`,
        `Issued to: ${certificate.subject}\nIssued by: ${certificate.issuer}`,
        `Trust it only if the administrator of the server gave you this same fingerprint. Studio then trusts this certificate for the profile "${name}" only. You can take this back in Settings, Servers.`,
      ].join("\n\n"),
      buttons: ["Trust this certificate", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) {
      throw new HostError(
        "certificate_not_trusted",
        "Studio did not connect, because the certificate of the server is not trusted. Sign in again to see the certificate, or ask the administrator of the server.",
      );
    }
    await this.#write(
      this.#profiles.map((other) =>
        other.name === name ? { ...other, trusted_certificate: certificate.fingerprint } : other,
      ),
    );
  }

  /** The token of a profile, when there is one for its address that has not ended. */
  async #token(profile: Pick<StoredProfile, "name" | "url">): Promise<string | undefined> {
    const scope = tokenScope(profile.name);
    try {
      const [token, url, expiresAt] = await Promise.all([
        this.#vault.value(scope, "token"),
        this.#vault.value(scope, "url"),
        this.#vault.value(scope, "expires_at"),
      ]);
      const current = expiresAt === undefined || Number(expiresAt) > Date.now();
      return url === profile.url && current ? token : undefined;
    } catch (error) {
      // A vault that is locked or cannot be read holds no token that can be used.
      if (error instanceof HostError) return undefined;
      throw error;
    }
  }

  /** Removes the token of a profile; a vault that is locked keeps it, bound to its old address. */
  async #forgetToken(name: string): Promise<void> {
    try {
      await this.#vault.removeScope(tokenScope(name));
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
    }
  }

  #find(name: string): StoredProfile {
    if (this.#invalid) throw invalidFile();
    const profile = this.#profiles.find((other) => other.name === name);
    if (profile === undefined) {
      throw new HostError("not_found", `There is no server profile named "${name}" any more.`);
    }
    return profile;
  }

  #write(profiles: readonly StoredProfile[]): Promise<void> {
    if (this.#invalid) return Promise.reject(invalidFile());
    const done = this.#writing.then(async () => {
      try {
        await writeAtomically(this.#file, `${JSON.stringify({ format: 1, profiles }, null, 2)}\n`);
      } catch (error) {
        console.error("The file of the server profiles could not be written.", error);
        throw new HostError(
          "servers_not_saved",
          "Studio could not save the server profiles. Check that the folder of the Studio settings can be written, then try again.",
        );
      }
      this.#profiles = profiles;
    });
    this.#writing = done.catch(() => undefined);
    return done;
  }

  /** A new session, where every certificate is checked again; the old one keeps no connection. */
  async #renewNetwork(): Promise<void> {
    const old = this.#network;
    this.#network = this.#checkedNetwork();
    await old.closeAllConnections();
  }

  /**
   * A session with the certificate check of Studio: the one of the system, except for a
   * certificate that the user trusted for the host of a profile. A refusal is kept, to ask the
   * user about it.
   */
  #checkedNetwork(): Session {
    const network = this.#newNetwork();
    network.setCertificateVerifyProc((request, callback) => {
      const { hostname, certificate, verificationResult } = request;
      if (verificationResult === "net::OK") {
        callback(-3);
        return;
      }
      const trusted = this.#profiles.some(
        (profile) =>
          profile.trusted_certificate === certificate.fingerprint &&
          new URL(profile.url).hostname === hostname,
      );
      if (trusted && verificationResult === UNKNOWN_AUTHORITY) {
        callback(0);
        return;
      }
      this.#refused.set(hostname, {
        fingerprint: certificate.fingerprint,
        subject: certificate.subjectName,
        issuer: certificate.issuerName,
        result: verificationResult,
      });
      callback(-3);
    });
    return network;
  }

  /** The requests of a sign-in, with the usual time limit. */
  readonly #fetch: Fetch = (url, init = {}) => this.#send(url, init, REQUEST_TIMEOUT_MS);

  /** Every request to a server or a provider: no redirect, a time limit, and a refusal that says why. */
  async #send(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    const { host, hostname } = new URL(url);
    this.#refused.delete(hostname);
    try {
      return await this.#network.fetch(url, { ...init, redirect: "error", signal });
    } catch (error) {
      if (init.signal?.aborted === true) throw error;
      const refused = this.#refused.get(hostname);
      if (refused !== undefined) throw new CertificateRefused(hostname, refused);
      console.error(`A request to ${host} failed.`, error);
      throw new HostError(
        "server_unreachable",
        `Studio could not reach ${host}. Check the address and the network, then try again.`,
      );
    }
  }
}
