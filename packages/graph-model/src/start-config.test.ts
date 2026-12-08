// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { builtinCatalog } from "./catalog.js";
import { configIssues } from "./documents.js";
import { startConfig } from "./start-config.js";

test("every node type starts with settings that its schema takes", () => {
  // A Vision object needs a component drawn on a picture: only the user can give it one.
  const needing = builtinCatalog.descriptors.filter(
    (type) => type.config_schema !== undefined && type.id !== "vision.object",
  );
  expect(needing.length).toBeGreaterThan(10);
  for (const { id, config_schema: schema } of needing) {
    const config = startConfig(id, schema) ?? {};
    expect(configIssues(schema ?? {}, config), id).toEqual([]);
  }
});

test("a Literal starts as an empty text, a Python code node without pins", () => {
  const schemaOf = (id: string) => builtinCatalog.get(id)?.config_schema;
  expect(startConfig("data.literal", schemaOf("data.literal"))).toEqual({
    type: "string",
    value: "",
  });
  expect(startConfig("code.python", schemaOf("code.python"))).toEqual({ inputs: [], outputs: [] });
  expect(startConfig("web.goto", schemaOf("web.goto"))).toBeUndefined();
});
