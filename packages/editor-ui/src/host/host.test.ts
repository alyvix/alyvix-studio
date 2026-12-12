// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import {
  COMPANION_ALLOWED_METHODS,
  COMPANION_PORTS,
  HostError,
  type HostBridge,
  type SecretAccess,
} from "./index.js";

test("a host error carries a stable code and a message for the user", () => {
  const error = new HostError("wrong_state", "No run is in progress.", { state: "idle" });
  expect(error).toBeInstanceOf(Error);
  expect(error.name).toBe("HostError");
  expect(error.code).toBe("wrong_state");
  expect(error.message).toBe("No run is in progress.");
  expect(error.data).toEqual({ state: "idle" });
});

test("a paired page cannot make the companion touch files or end its runtime", () => {
  const allowed: readonly string[] = COMPANION_ALLOWED_METHODS;
  for (const method of ["load", "save", "shutdown", "initialize"]) {
    expect(allowed).not.toContain(method);
  }
  expect(new Set(allowed).size).toBe(allowed.length);
});

test("the companion ports are loopback candidates above the privileged range", () => {
  expect(COMPANION_PORTS.length).toBeGreaterThan(0);
  for (const port of COMPANION_PORTS) {
    expect(port).toBeGreaterThan(1024);
    expect(port).toBeLessThan(65536);
  }
});

test("the editor has no way to read a secret back from its host", () => {
  // A compile-time check: the vault of a host has exactly these methods, and none gives a value.
  const methods: Record<keyof SecretAccess, true> = {
    store: true,
    has: true,
    remove: true,
    state: true,
    unlock: true,
    reset: true,
  };
  type Vault = HostBridge["secrets"];
  const sameType: Vault extends SecretAccess ? true : false = true;
  expect(Object.keys(methods).sort()).toEqual([
    "has",
    "remove",
    "reset",
    "state",
    "store",
    "unlock",
  ]);
  expect(sameType).toBe(true);
});
