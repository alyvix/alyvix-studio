// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The vault of Studio: the secret parameters the user keeps and the tokens of the servers, in one
// encrypted file of the user data folder. The operating system protects it when it can (Electron
// `safeStorage`: the credential store of Windows, the Keychain of macOS, the secret service of
// Linux). On Linux without a secret service Electron would only hide the data with a fixed key,
// so Studio protects the vault with a passphrase of the user instead: Argon2id makes the key,
// AES-256-GCM encrypts and authenticates. The values live only in this process.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { Validator } from "@cfworker/json-schema";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { HostError, type VaultState } from "@alyvix/editor-ui/host";
import { writeAtomically } from "./files.js";

export const VAULT_FILE_NAME = "vault.json";

/** The shortest passphrase of a new vault. */
export const PASSPHRASE_MIN_LENGTH = 12;

/** What the operating system offers to encrypt a text for this user. */
export interface SystemCipher {
  /** False when the system has no real protection here: only a fixed key. */
  available(): boolean;
  encrypt(text: string): Buffer;
  decrypt(data: Buffer): string;
}

/** The parameters of Argon2id: the second recommended option of RFC 9106. */
export interface KeyParameters {
  readonly algorithm: "argon2id";
  readonly memory_kib: number;
  readonly passes: number;
  readonly parallelism: number;
  /** Base64. */
  readonly salt: string;
}

/** Makes the 32-byte key of a vault from a passphrase. */
export type DeriveKey = (passphrase: string, parameters: KeyParameters) => Promise<Buffer>;

/**
 * Argon2id. Node.js has it only when built with OpenSSL 3.2 or later; Electron builds Node.js
 * with BoringSSL, which has no Argon2, so a library computes it. The asynchronous form gives the
 * main process back its event loop while it works (about one second).
 */
export const argon2idKey: DeriveKey = async (passphrase, parameters) =>
  Buffer.from(
    await argon2idAsync(passphrase, Buffer.from(parameters.salt, "base64"), {
      t: parameters.passes,
      m: parameters.memory_kib,
      p: parameters.parallelism,
      dkLen: 32,
    }),
  );

/** The secrets, by scope and name. */
type Entries = Record<string, Record<string, string>>;

const base64 = { type: "string", pattern: "^[A-Za-z0-9+/]*={0,2}$" } as const;
const FILE = new Validator(
  {
    oneOf: [
      {
        type: "object",
        properties: { format: { const: 1 }, protection: { const: "system" }, data: base64 },
        required: ["format", "protection", "data"],
      },
      {
        type: "object",
        properties: {
          format: { const: 1 },
          protection: { const: "passphrase" },
          key: {
            type: "object",
            properties: {
              algorithm: { const: "argon2id" },
              memory_kib: { type: "integer", minimum: 8192, maximum: 4194304 },
              passes: { type: "integer", minimum: 1, maximum: 64 },
              parallelism: { type: "integer", minimum: 1, maximum: 64 },
              salt: base64,
            },
            required: ["algorithm", "memory_kib", "passes", "parallelism", "salt"],
          },
          nonce: base64,
          data: base64,
        },
        required: ["format", "protection", "key", "nonce", "data"],
      },
    ],
  },
  "2020-12",
);
const ENTRIES = new Validator(
  {
    type: "object",
    additionalProperties: { type: "object", additionalProperties: { type: "string" } },
  },
  "2020-12",
);

type VaultFile =
  | { readonly format: 1; readonly protection: "system"; readonly data: string }
  | {
      readonly format: 1;
      readonly protection: "passphrase";
      readonly key: KeyParameters;
      readonly nonce: string;
      /** The encrypted entries followed by the tag of GCM. */
      readonly data: string;
    };

const TAG_BYTES = 16;

const unreadable = (): HostError =>
  new HostError(
    "vault_unreadable",
    "Studio cannot read its vault. Delete the vault in Settings, Vault, then store your secrets and sign in again.",
  );

const notWritten = (): HostError =>
  new HostError(
    "vault_not_saved",
    "Studio could not save its vault. Check that the folder of the Studio settings can be written, then try again.",
  );

export class Vault {
  readonly #file: string;
  readonly #system: SystemCipher;
  readonly #derive: DeriveKey;
  /** What the file holds; undefined when there is no file. */
  #stored: VaultFile | undefined;
  /** The file is there but is not a vault. */
  #invalid: boolean;
  /** The secrets, once the file was read and decrypted. */
  #entries: Entries | undefined;
  /** The key of a vault with a passphrase, once the passphrase was typed. */
  #key: Buffer | undefined;
  #writing: Promise<void> = Promise.resolve();

  private constructor(
    file: string,
    stored: VaultFile | undefined,
    invalid: boolean,
    system: SystemCipher,
    derive: DeriveKey,
  ) {
    this.#file = file;
    this.#stored = stored;
    this.#invalid = invalid;
    this.#system = system;
    this.#derive = derive;
  }

  /**
   * The vault of a user data folder. A file that is not a vault is never overwritten: every use
   * fails with `vault_unreadable` until the user deletes the vault.
   */
  static async open(folder: string, system: SystemCipher, derive: DeriveKey): Promise<Vault> {
    const file = join(folder, VAULT_FILE_NAME);
    let stored: VaultFile | undefined;
    let invalid = false;
    try {
      const content: unknown = JSON.parse(await readFile(file, "utf8"));
      if (FILE.validate(content).valid) stored = content as VaultFile;
      else invalid = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.error("The vault file cannot be read.", error);
        invalid = true;
      }
    }
    return new Vault(file, stored, invalid, system, derive);
  }

  state(): VaultState {
    const protection =
      this.#stored?.protection ?? (this.#system.available() ? "system" : "passphrase");
    if (protection === "system") return "system";
    if (this.#stored === undefined) return "new";
    return this.#key === undefined ? "locked" : "open";
  }

  /** Opens the vault with a passphrase, or makes a new one with it. */
  async unlock(passphrase: string): Promise<void> {
    if (this.#invalid) throw unreadable();
    const state = this.state();
    if (state === "system" || state === "open") return;
    const stored = this.#stored;
    if (stored === undefined) {
      if ([...passphrase].length < PASSPHRASE_MIN_LENGTH) {
        throw new HostError(
          "passphrase_too_short",
          `Choose a passphrase of at least ${PASSPHRASE_MIN_LENGTH} characters.`,
        );
      }
      const parameters: KeyParameters = {
        algorithm: "argon2id",
        memory_kib: 65536,
        passes: 3,
        parallelism: 4,
        salt: randomBytes(16).toString("base64"),
      };
      const key = await this.#derive(passphrase, parameters);
      await this.#queue(() => this.#write({}, { key, parameters }));
      return;
    }
    if (stored.protection !== "passphrase") throw unreadable();
    const key = await this.#derive(passphrase, stored.key);
    let entries: Entries;
    try {
      entries = parseEntries(decryptWithKey(key, stored.nonce, stored.data));
    } catch {
      throw new HostError(
        "wrong_passphrase",
        "This is not the passphrase of the vault. Type it again, or delete the vault in Settings, Vault, if you forgot it.",
      );
    }
    this.#key = key;
    this.#entries = entries;
  }

  async has(scope: string, name: string): Promise<boolean> {
    return (await this.value(scope, name)) !== undefined;
  }

  /** The value of a secret, for this process only; undefined when there is none. */
  async value(scope: string, name: string): Promise<string | undefined> {
    await this.#writing;
    // A parameter may be named like a member of every object, such as `constructor`.
    const entries = this.#load();
    const values = Object.hasOwn(entries, scope) ? entries[scope] : undefined;
    return values !== undefined && Object.hasOwn(values, name) ? values[name] : undefined;
  }

  store(scope: string, name: string, value: string): Promise<void> {
    return this.#change((entries) => ({
      ...entries,
      [scope]: { ...entries[scope], [name]: value },
    }));
  }

  remove(scope: string, name: string): Promise<void> {
    return this.#change((entries) => {
      const others = Object.entries(entries[scope] ?? {}).filter(([other]) => other !== name);
      return withScope(entries, scope, Object.fromEntries(others));
    });
  }

  /** Removes every secret of a scope. */
  removeScope(scope: string): Promise<void> {
    return this.#change((entries) => withScope(entries, scope, {}));
  }

  /** Deletes the vault file and forgets every secret and the passphrase. */
  reset(): Promise<void> {
    return this.#queue(async () => {
      await rm(this.#file, { force: true });
      this.#stored = undefined;
      this.#entries = undefined;
      this.#key = undefined;
      this.#invalid = false;
    });
  }

  /** The secrets; decrypted at the first use. */
  #load(): Entries {
    if (this.#entries !== undefined) return this.#entries;
    if (this.#invalid) throw unreadable();
    const state = this.state();
    if (state === "locked" || state === "new") {
      throw new HostError(
        "vault_locked",
        state === "new"
          ? "Choose a passphrase for the vault in Settings, Vault: this computer cannot protect secrets without one."
          : "The vault is locked. Type its passphrase in Settings, Vault.",
      );
    }
    const stored = this.#stored;
    if (stored === undefined) return (this.#entries = {});
    if (stored.protection !== "system") throw unreadable();
    try {
      this.#entries = parseEntries(this.#system.decrypt(Buffer.from(stored.data, "base64")));
    } catch (error) {
      console.error("The vault could not be decrypted by the system.", error);
      throw unreadable();
    }
    return this.#entries;
  }

  #change(update: (entries: Entries) => Entries): Promise<void> {
    return this.#queue(async () => {
      const entries = update(this.#load());
      const key = this.#key;
      await this.#write(entries, key === undefined ? undefined : { key });
    });
  }

  /** Writes the entries; with a key, protected by the passphrase, else by the system. */
  async #write(
    entries: Entries,
    secret: { readonly key: Buffer; readonly parameters?: KeyParameters } | undefined,
  ): Promise<void> {
    const text = JSON.stringify(entries);
    let next: VaultFile;
    if (secret === undefined) {
      next = {
        format: 1,
        protection: "system",
        data: this.#system.encrypt(text).toString("base64"),
      };
    } else {
      const stored = this.#stored;
      const parameters =
        secret.parameters ?? (stored?.protection === "passphrase" ? stored.key : undefined);
      if (parameters === undefined) throw unreadable();
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", secret.key, nonce);
      const data = Buffer.concat([
        cipher.update(text, "utf8"),
        cipher.final(),
        cipher.getAuthTag(),
      ]);
      next = {
        format: 1,
        protection: "passphrase",
        key: parameters,
        nonce: nonce.toString("base64"),
        data: data.toString("base64"),
      };
    }
    try {
      await writeAtomically(this.#file, `${JSON.stringify(next, null, 2)}\n`, 0o600);
    } catch (error) {
      console.error("The vault file could not be written.", error);
      throw notWritten();
    }
    this.#stored = next;
    this.#entries = entries;
    if (secret !== undefined) this.#key = secret.key;
  }

  /** One change at a time, each on what the one before left. */
  #queue(work: () => Promise<void>): Promise<void> {
    const done = this.#writing.then(work);
    this.#writing = done.catch(() => undefined);
    return done;
  }
}

function withScope(entries: Entries, scope: string, values: Record<string, string>): Entries {
  const others = Object.fromEntries(Object.entries(entries).filter(([other]) => other !== scope));
  return Object.keys(values).length === 0 ? others : { ...others, [scope]: values };
}

function decryptWithKey(key: Buffer, nonce: string, data: string): string {
  const bytes = Buffer.from(data, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(nonce, "base64"));
  decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
  return Buffer.concat([
    decipher.update(bytes.subarray(0, bytes.length - TAG_BYTES)),
    decipher.final(),
  ]).toString("utf8");
}

function parseEntries(text: string): Entries {
  const entries: unknown = JSON.parse(text);
  if (!ENTRIES.validate(entries).valid) throw new Error("The vault does not hold secrets.");
  return entries as Entries;
}
