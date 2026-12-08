// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { builtinNodeFiles } from "./generated/spec-data.js";
import type { Category, NodeDescriptor, NodeDescriptorFile } from "./generated/spec-types.js";

/** The node types the editor knows, by type id, each with the category of its file. */
export class NodeCatalog {
  /** Every descriptor, in the order of the files and of their lists. */
  readonly descriptors: readonly NodeDescriptor[];
  private readonly byType = new Map<string, { descriptor: NodeDescriptor; category: Category }>();

  constructor(readonly files: readonly NodeDescriptorFile[]) {
    for (const { category, nodes } of files) {
      for (const descriptor of nodes) {
        if (this.byType.has(descriptor.id)) {
          throw new Error(`The node type ${descriptor.id} is described twice.`);
        }
        this.byType.set(descriptor.id, { descriptor, category });
      }
    }
    this.descriptors = files.flatMap((file) => file.nodes);
  }

  get(type: string): NodeDescriptor | undefined {
    return this.byType.get(type)?.descriptor;
  }

  /** The category of a node type: it decides the color and the icon of its nodes. */
  category(type: string): Category | undefined {
    return this.byType.get(type)?.category;
  }
}

/** The descriptors of spec/nodes. */
export const builtinCatalog = new NodeCatalog(builtinNodeFiles);
