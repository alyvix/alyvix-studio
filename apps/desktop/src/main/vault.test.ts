// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { scryptSync } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { argon2idKey, Vault, VAULT_FILE_NAME, type DeriveKey, type SystemCipher } from "./vault.js";

const SECRET = "correct horse battery staple";
const PASSPHRASE = "a passphrase of the user";

let folder: string;
const file = (): string => join(folder, VAULT_FILE_NAME);
const onDisk = (): Promise<string> => readFile(file(), "utf8");

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "alyvix-vault-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** A system that encrypts by reversing the bytes: enough to see what goes through it. */
function system(available = true): SystemCipher & { calls: number } {
  const cipher = {
    calls: 0,
    available: () => available,
    encrypt: (text: string) => {
      cipher.calls++;
      return Buffer.from(text, "utf8").reverse();
    },
    decrypt: (data: Buffer) => {
      cipher.calls++;
      return Buffer.from(data).reverse().toString("utf8");
    },
  };
  return cipher;
}

/**
 * The key of the tests: a fast scrypt instead of Argon2id with 64 MiB. The parameters of Argon2id
 * still reach the function and must be the same at each opening.
 */
const derive: DeriveKey = (passphrase, parameters) =>
  Promise.resolve(scryptSync(passphrase, JSON.stringify(parameters), 32));

test("the key of a passphrase is Argon2id version 1.3", async () => {
  // A test vector of the reference implementation of Argon2: m=65536, t=2, p=1.
  const key = await argon2idKey("password", {
    algorithm: "argon2id",
    memory_kib: 65536,
    passes: 2,
    parallelism: 1,
    salt: Buffer.from("somesalt").toString("base64"),
  });
  expect(key.toString("hex")).toBe(
    "09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7",
  );
});

test("the system protects the vault where it can, and a value is only kept, never written plain", async () => {
  const cipher = system();
  const vault = await Vault.open(folder, cipher, derive);
  expect(vault.state()).toBe("system");
  expect(await vault.has("parameter:t1", "password")).toBe(false);
  await vault.store("parameter:t1", "password", SECRET);
  await vault.store("server:prod", "token", "axp_1");
  expect(await onDisk()).not.toContain(SECRET);
  expect(JSON.parse(await onDisk())).toMatchObject({ format: 1, protection: "system" });

  // Another start reads it back, through the system.
  const again = await Vault.open(folder, cipher, derive);
  expect(await again.value("parameter:t1", "password")).toBe(SECRET);
  await again.remove("parameter:t1", "password");
  await again.removeScope("server:prod");
  expect(await again.has("parameter:t1", "password")).toBe(false);
  expect(await again.has("server:prod", "token")).toBe(false);
  expect(await (await Vault.open(folder, cipher, derive)).value("server:prod", "token")).toBe(
    undefined,
  );
});

test("a secret named like a member of every object is there only when it was kept", async () => {
  const vault = await Vault.open(folder, system(), derive);
  await vault.store("parameter:t1", "password", SECRET);
  for (const name of ["constructor", "toString", "__proto__"]) {
    expect(await vault.has("parameter:t1", name)).toBe(false);
    expect(await vault.value("parameter:t1", name)).toBe(undefined);
    expect(await vault.has(name, "password")).toBe(false);
  }
  await vault.store("parameter:t1", "__proto__", "kept");
  await vault.store("parameter:t1", "constructor", "kept too");
  const again = await Vault.open(folder, system(), derive);
  expect(await again.value("parameter:t1", "__proto__")).toBe("kept");
  expect(await again.value("parameter:t1", "constructor")).toBe("kept too");
  expect(await again.value("parameter:t1", "password")).toBe(SECRET);
  await again.remove("parameter:t1", "__proto__");
  expect(await again.has("parameter:t1", "__proto__")).toBe(false);
  expect(await again.has("parameter:t1", "constructor")).toBe(true);
});

test("changes made at the same time are all kept", async () => {
  const vault = await Vault.open(folder, system(), derive);
  await Promise.all(
    Array.from({ length: 10 }, (_, index) => vault.store("parameter:t1", `p${index}`, "v")),
  );
  const again = await Vault.open(folder, system(), derive);
  for (let index = 0; index < 10; index++) {
    expect(await again.has("parameter:t1", `p${index}`)).toBe(true);
  }
});

test("without real protection of the system the vault needs a passphrase, and refuses until it has one", async () => {
  const cipher = system(false);
  const vault = await Vault.open(folder, cipher, derive);
  expect(vault.state()).toBe("new");
  await expect(vault.store("parameter:t1", "password", SECRET)).rejects.toMatchObject({
    code: "vault_locked",
  });
  await expect(vault.unlock("too short")).rejects.toMatchObject({ code: "passphrase_too_short" });
  await vault.unlock(PASSPHRASE);
  expect(vault.state()).toBe("open");
  await vault.store("parameter:t1", "password", SECRET);
  // The system never sees a secret of this vault.
  expect(cipher.calls).toBe(0);
  const stored = JSON.parse(await onDisk()) as Record<string, unknown>;
  expect(stored).toMatchObject({
    protection: "passphrase",
    key: { algorithm: "argon2id", memory_kib: 65536, passes: 3, parallelism: 4 },
  });
  expect(await onDisk()).not.toContain(SECRET);

  // The next start finds it locked: a wrong passphrase opens nothing, the right one opens it.
  const again = await Vault.open(folder, cipher, derive);
  expect(again.state()).toBe("locked");
  await expect(again.has("parameter:t1", "password")).rejects.toMatchObject({
    code: "vault_locked",
  });
  await expect(again.unlock("not the passphrase")).rejects.toMatchObject({
    code: "wrong_passphrase",
  });
  expect(again.state()).toBe("locked");
  await again.unlock(PASSPHRASE);
  expect(await again.value("parameter:t1", "password")).toBe(SECRET);
});

test("a vault whose bytes were changed does not open, and is never overwritten", async () => {
  const vault = await Vault.open(folder, system(false), derive);
  await vault.unlock(PASSPHRASE);
  await vault.store("parameter:t1", "password", SECRET);
  const stored = JSON.parse(await onDisk()) as { data: string };
  const bytes = Buffer.from(stored.data, "base64");
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  await writeFile(file(), JSON.stringify({ ...stored, data: bytes.toString("base64") }));
  const changed = await Vault.open(folder, system(false), derive);
  await expect(changed.unlock(PASSPHRASE)).rejects.toMatchObject({ code: "wrong_passphrase" });

  await writeFile(file(), "not a vault");
  const broken = await Vault.open(folder, system(), derive);
  await expect(broken.store("parameter:t1", "password", SECRET)).rejects.toMatchObject({
    code: "vault_unreadable",
  });
  await expect(broken.unlock(PASSPHRASE)).rejects.toMatchObject({ code: "vault_unreadable" });
  expect(await onDisk()).toBe("not a vault");

  // Deleting the vault is the way out.
  await broken.reset();
  expect(broken.state()).toBe("system");
  await broken.store("parameter:t1", "password", SECRET);
  expect(await broken.value("parameter:t1", "password")).toBe(SECRET);
});

test("a vault that the system cannot decrypt any more says how to go on", async () => {
  await (await Vault.open(folder, system(), derive)).store("parameter:t1", "password", SECRET);
  const elsewhere: SystemCipher = {
    available: () => true,
    encrypt: () => Buffer.alloc(0),
    decrypt: () => {
      throw new Error("Error while decrypting the ciphertext provided to safeStorage.");
    },
  };
  const vault = await Vault.open(folder, elsewhere, derive);
  await expect(vault.has("parameter:t1", "password")).rejects.toMatchObject({
    code: "vault_unreadable",
    message: expect.stringContaining("Delete the vault in Settings, Vault") as unknown,
  });
});
