// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Settings } from "@alyvix/graph-model";

type Credentials = NonNullable<Settings["browser"]["http_credentials"]>;

/** The text of a field without the spaces around it; null when nothing is left. */
export function textOrNull(text: unknown): string | null {
  const trimmed = typeof text === "string" ? text.trim() : "";
  return trimmed === "" ? null : trimmed;
}

/**
 * The HTTP credentials with a new user name, or null for no credentials. New credentials take
 * the first secret parameter as their password: `no_secret` when the test case has none.
 */
export function credentialsWith(
  current: Credentials | undefined,
  username: string | null,
  secrets: readonly string[],
): Credentials | null | "no_secret" {
  if (username === null) return null;
  if (current !== undefined) return { ...current, username };
  const [first] = secrets;
  return first === undefined ? "no_secret" : { username, password_parameter: first };
}

/** The credentials with another origin; null sends them to every site that asks. */
export function withOrigin(credentials: Credentials, origin: string | null): Credentials {
  const { username, password_parameter } = credentials;
  return origin === null
    ? { username, password_parameter }
    : { username, password_parameter, origin };
}
