// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { builtinCatalog, type NodeCatalog } from "@alyvix/graph-model";
import { generatedTools } from "./generated/tool-schemas.js";

/** A JSON Schema of a tool input: draft 07, with no reference to another schema. */
export type InputSchema = Readonly<Record<string, unknown>>;

/** A tool as scripts/generate.ts writes it. */
export interface GeneratedTool {
  readonly name: string;
  /** `command`: the tool is a command of the editor, with the same name. */
  readonly kind: "command" | "other";
  readonly description: string;
  readonly inputSchema: InputSchema;
}

/** A tool as an assistant gets it: the three members that every tool protocol asks for. */
export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: InputSchema;
}

/**
 * Every tool, for an assistant that works with the node types of a catalog. The description of
 * `add_node` names each node type, so the assistant knows which nodes exist with no text kept by
 * hand; `get_node_type` tells the rest of one type.
 */
export function toolDefinitions(catalog: NodeCatalog = builtinCatalog): ToolDefinition[] {
  const types = catalog.descriptors
    .filter((descriptor) => descriptor.editor_only !== true)
    .map((descriptor) => `${descriptor.id} (${descriptor.title})`)
    .join(", ");
  return generatedTools.map(({ name, description, inputSchema }) => ({
    name,
    description: name === "add_node" ? `${description} The node types: ${types}.` : description,
    inputSchema,
  }));
}
