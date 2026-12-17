// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { credentialsWith, textOrNull, withOrigin } from "./testcase-settings.js";

test("an emptied field is no value, and the spaces around a text are not kept", () => {
  expect(textOrNull(" Europe/Rome ")).toBe("Europe/Rome");
  expect(textOrNull("   ")).toBeNull();
  expect(textOrNull("")).toBeNull();
  expect(textOrNull(undefined)).toBeNull();
});

test("a user name makes credentials with a secret parameter, and no user name takes them away", () => {
  const current = { username: "admin", password_parameter: "vault", origin: "https://a.example" };
  // New credentials take the first secret parameter; without one there is nothing to take.
  expect(credentialsWith(undefined, "admin", ["password", "token"])).toEqual({
    username: "admin",
    password_parameter: "password",
  });
  expect(credentialsWith(undefined, "admin", [])).toBe("no_secret");
  // Credentials that exist keep their password and origin.
  expect(credentialsWith(current, "root", [])).toEqual({ ...current, username: "root" });
  expect(credentialsWith(current, null, ["password"])).toBeNull();
});

test("the origin of the credentials is set or taken away", () => {
  const credentials = { username: "admin", password_parameter: "password" };
  expect(withOrigin(credentials, "https://a.example")).toEqual({
    ...credentials,
    origin: "https://a.example",
  });
  expect(withOrigin({ ...credentials, origin: "https://a.example" }, null)).toEqual(credentials);
});
