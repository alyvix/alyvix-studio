// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

/** A value that can be written as JSON. */
export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;

/** An object that can be written as JSON. */
export interface JsonObject {
  [key: string]: JsonValue;
}
