// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { builtinDescriptors } from "./generated/spec-data.js";
import type { NodeDescriptor } from "./generated/spec-types.js";

/** The node types the editor knows, by type id. */
export class NodeCatalog {
  private readonly byType = new Map<string, NodeDescriptor>();

  constructor(readonly descriptors: readonly NodeDescriptor[]) {
    for (const descriptor of descriptors) {
      if (this.byType.has(descriptor.id)) {
        throw new Error(`The node type ${descriptor.id} is described twice.`);
      }
      this.byType.set(descriptor.id, descriptor);
    }
  }

  get(type: string): NodeDescriptor | undefined {
    return this.byType.get(type);
  }
}

/** The descriptors of spec/nodes. */
export const builtinCatalog = new NodeCatalog(builtinDescriptors);
