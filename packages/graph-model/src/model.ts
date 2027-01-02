// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { builtinCatalog, type NodeCatalog } from "./catalog.js";
import { DocumentError, documentIssues, type DocumentIssue } from "./documents.js";
import {
  formatDataType,
  isKnownDataType,
  isTypeVariable,
  parameterReadType,
  parseDataType,
  type DataType,
} from "./data-types.js";
import { blankLayout, blankTestcase } from "./generated/spec-data.js";
import type {
  DynamicPinRule,
  Edge,
  Graph,
  GraphLayout,
  Group,
  Layout,
  Node,
  NodeDescriptor,
  Testcase,
  TestcaseFunction,
  TypeBinding,
} from "./generated/spec-types.js";
import type { DefinitionScreenshot } from "./screenshots.js";

export type EventGraphId = keyof Testcase["graphs"];

/** An event graph (main, fail, exit) or a function graph, by id. */
export type GraphRef =
  | { readonly kind: "event"; readonly id: EventGraphId }
  | { readonly kind: "function"; readonly id: string };

export type PinSide = "input" | "output";

/** A pin of a node as an edge or the editor names it. */
export interface PinAddress {
  readonly node: string;
  readonly pin: string;
  readonly side: PinSide;
}

/** `title` is the label a rule of the descriptor gives to a pin that depends on the test case. */
export type NodePin =
  | { readonly kind: "exec"; readonly side: PinSide; readonly id: string; readonly title?: string }
  | {
      readonly kind: "data";
      readonly side: PinSide;
      readonly id: string;
      readonly type: string;
      readonly title?: string;
    };

/**
 * The pins of a node, in the order of the specification: execution inputs, execution outputs,
 * data inputs, data outputs; on each side the pins the descriptor lists, then those of its rules.
 */
export type NodePins =
  | { readonly found: true; readonly descriptor: NodeDescriptor; readonly pins: readonly NodePin[] }
  | { readonly found: false; readonly reason: "unknown_node" | "unknown_type" | "unknown_version" };

/** A pin as a rule of `dynamic_pins` gives it, before it gets its side. */
interface RulePin {
  readonly id: string;
  readonly title?: string | undefined;
  readonly type?: string | undefined;
}

// A rule gives at most this many pins, whatever a config says: the specification allows no more,
// and a document with a count of a billion must not fill the memory.
const maxPinsOfRule = 256;
const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const place = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const templateName = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

const eventGraphIds = ["main", "fail", "exit"] as const satisfies readonly EventGraphId[];

function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Whether an item of a config list holds the values a rule asks for (`where`): every property at
 * the same value, an object compared property by property.
 */
function holds(item: unknown, wanted: unknown): boolean {
  if (!isRecord(wanted)) return item === wanted;
  return (
    isRecord(item) &&
    Object.entries(wanted).every(
      ([name, value]) => Object.hasOwn(item, name) && holds(item[name], value),
    )
  );
}

/** The text of `id` or `title` of a rule, with its places filled for one pin. */
function fill(text: string, index: number, item: unknown): string {
  return text.replace(place, (_match, name: string) => {
    if (name === "index") return String(index);
    const value = name === "item" ? item : isRecord(item) ? own(item, name) : undefined;
    return typeof value === "string" ? value : "";
  });
}

/** One event graph or function graph of a test case, with its lookups. */
export class GraphView {
  readonly nodes: readonly Node[];
  readonly edges: readonly Edge[];
  readonly groups: readonly Group[];
  private readonly nodesById = new Map<string, Node>();
  private readonly groupsById = new Map<string, Group>();
  private readonly groupsByNode = new Map<string, Group>();
  private readonly groupsByParent = new Map<string, Group[]>();
  private readonly edgesByNode = new Map<string, Edge[]>();
  // A view never changes, so the pins of a node are worked out once.
  private readonly pinsByNode = new Map<string, NodePins>();

  constructor(
    readonly ref: GraphRef,
    /** The graph as the document has it. */
    readonly content: Graph | TestcaseFunction,
    /** The function when this is a function graph. */
    readonly definition: TestcaseFunction | undefined,
    readonly layout: GraphLayout | undefined,
    private readonly model: TestcaseModel,
  ) {
    this.nodes = content.nodes;
    this.edges = content.edges;
    this.groups = content.groups ?? [];
    for (const node of this.nodes) this.nodesById.set(node.id, node);
    for (const group of this.groups) {
      this.groupsById.set(group.id, group);
      for (const node of group.nodes) this.groupsByNode.set(node, group);
      if (group.parent === undefined) continue;
      const inside = this.groupsByParent.get(group.parent);
      if (inside === undefined) this.groupsByParent.set(group.parent, [group]);
      else inside.push(group);
    }
    for (const edge of this.edges) {
      const ends = edge.from[0] === edge.to[0] ? [edge.from[0]] : [edge.from[0], edge.to[0]];
      for (const nodeId of ends) {
        const list = this.edgesByNode.get(nodeId);
        if (list === undefined) this.edgesByNode.set(nodeId, [edge]);
        else list.push(edge);
      }
    }
  }

  get catalog(): NodeCatalog {
    return this.model.catalog;
  }

  node(id: string): Node | undefined {
    return this.nodesById.get(id);
  }

  /** A function of the test case, which a node of this graph may call. */
  function(id: string): TestcaseFunction | undefined {
    return this.model.function(id);
  }

  /** Every function of the test case, by its id. */
  get functions(): Readonly<Record<string, TestcaseFunction>> {
    return this.model.testcase.functions;
  }

  group(id: string): Group | undefined {
    return this.groupsById.get(id);
  }

  /** The group that a node lies in itself: the innermost of the groups around it. */
  groupOfNode(node: string): Group | undefined {
    return this.groupsByNode.get(node);
  }

  /** The groups that lie in a group itself, not the ones inside those. */
  groupsIn(group: string): readonly Group[] {
    return this.groupsByParent.get(group) ?? [];
  }

  /** The groups around a group, from the nearest one outwards. */
  groupsAround(group: string): Group[] {
    const around: Group[] = [];
    let next = this.group(group)?.parent;
    while (next !== undefined) {
      const found = this.group(next);
      if (found === undefined) break;
      around.push(found);
      next = found.parent;
    }
    return around;
  }

  /** Every group inside a group, at any depth: a group comes before the groups inside it. */
  groupsInside(group: string): Group[] {
    return this.groupsIn(group).flatMap((inside) => [inside, ...this.groupsInside(inside.id)]);
  }

  /** Every node inside a group: its own nodes, and those of the groups inside it. */
  nodesIn(group: string): string[] {
    const own = this.group(group)?.nodes ?? [];
    return [...own, ...this.groupsInside(group).flatMap((inside) => inside.nodes)];
  }

  /** Every edge that touches a node, on any of its pins. */
  edgesOfNode(nodeId: string): readonly Edge[] {
    return this.edgesByNode.get(nodeId) ?? [];
  }

  /** The edges that start at an output pin or end at an input pin. */
  edgesOf(address: PinAddress): Edge[] {
    return this.edgesOfNode(address.node).filter((edge) => {
      const [node, pin] = address.side === "output" ? edge.from : edge.to;
      return node === address.node && pin === address.pin;
    });
  }

  /** The pins of a node: those its descriptor lists and those its rules give. */
  pins(nodeId: string): NodePins {
    let pins = this.pinsByNode.get(nodeId);
    if (pins === undefined) {
      pins = this.pinsOf(nodeId);
      this.pinsByNode.set(nodeId, pins);
    }
    return pins;
  }

  private pinsOf(nodeId: string): NodePins {
    const node = this.node(nodeId);
    if (node === undefined) return { found: false, reason: "unknown_node" };
    const descriptor = this.model.catalog.get(node.type);
    if (descriptor === undefined) return { found: false, reason: "unknown_type" };
    // The runtime migrates nodes to the version of their descriptor when it loads a test case.
    if ((node.version ?? 1) !== descriptor.version) {
      return { found: false, reason: "unknown_version" };
    }

    const bound = this.boundTypes(node, descriptor);
    const typed = (type: string): string => {
      const parsed = parseDataType(type);
      const binding = bound.get(parsed.element);
      if (binding === undefined) return type;
      if (parsed.container === undefined) return formatDataType(binding);
      return binding.container === undefined
        ? formatDataType({ container: parsed.container, element: binding.element })
        : type;
    };
    const sides = [
      ["exec", "input", descriptor.exec?.inputs.map((id) => ({ id })) ?? [], undefined],
      ["exec", "output", descriptor.exec?.outputs.map((id) => ({ id })) ?? [], "exec_outputs"],
      ["data", "input", descriptor.data_inputs, "data_inputs"],
      ["data", "output", descriptor.data_outputs, "data_outputs"],
    ] as const;
    const pins: NodePin[] = [];
    for (const [kind, side, listed, ruleSide] of sides) {
      const found: RulePin[] = [...listed];
      for (const rule of descriptor.dynamic_pins ?? []) {
        if (rule.as === ruleSide) found.push(...this.pinsOfRule(node, rule));
      }
      const seen = new Set<string>();
      for (const { id, title, type } of found) {
        // A pin without a valid id, or with the id of an earlier pin of its side, is left out:
        // the validation of the runtime reports such a node.
        if (!identifier.test(id) || seen.has(id)) continue;
        seen.add(id);
        const label = title === undefined || title === "" ? {} : { title };
        if (kind === "exec") pins.push({ kind, side, id, ...label });
        else if (type !== undefined) pins.push({ kind, side, id, type: typed(type), ...label });
      }
    }
    return { found: true, descriptor, pins };
  }

  /** The pin an address names, when the model knows it. */
  pin(address: PinAddress): NodePin | undefined {
    const pins = this.pins(address.node);
    if (!pins.found) return undefined;
    return pins.pins.find((pin) => pin.side === address.side && pin.id === address.pin);
  }

  /** The pins one rule of `dynamic_pins` gives for this node; none when the rule finds nothing. */
  private pinsOfRule(node: Node, rule: DynamicPinRule): RulePin[] {
    const config = rule.config === undefined ? undefined : own(node.config ?? {}, rule.config);
    switch (rule.from) {
      case "config_count": {
        if (typeof config !== "number" || !Number.isInteger(config) || rule.id === undefined) {
          return [];
        }
        const id = rule.id;
        const count = Math.min(Math.max(config, 0), maxPinsOfRule);
        return Array.from({ length: count }, (_unused, index) => ({
          id: fill(id, index, undefined),
          type: rule.type,
        }));
      }
      case "config_items": {
        if (!Array.isArray(config) || rule.id === undefined) return [];
        const id = rule.id;
        const skip = rule.skip ?? 0;
        const { where, title, type } = rule;
        return config
          .slice(skip, skip + maxPinsOfRule)
          .flatMap((item: unknown, position): RulePin[] =>
            where !== undefined && !holds(item, where)
              ? []
              : [
                  {
                    id: fill(id, skip + position, item),
                    title: title === undefined ? undefined : fill(title, skip + position, item),
                    type,
                  },
                ],
          );
      }
      case "config_pins": {
        if (!Array.isArray(config)) return [];
        return config.slice(0, maxPinsOfRule).flatMap((item: unknown): RulePin[] => {
          const id = isRecord(item) ? item["id"] : undefined;
          const type = isRecord(item) ? item["type"] : undefined;
          return typeof id === "string" && typeof type === "string" ? [{ id, type }] : [];
        });
      }
      case "function_inputs":
      case "function_outputs": {
        const definition =
          rule.config === undefined
            ? this.definition
            : typeof config === "string"
              ? this.model.function(config)
              : undefined;
        const side = rule.from === "function_inputs" ? definition?.inputs : definition?.outputs;
        return (side ?? []).map(({ id, type }) => ({ id, type }));
      }
      case "template_names": {
        const source = rule.input === undefined ? undefined : own(node.inputs ?? {}, rule.input);
        const template = source !== undefined && "value" in source ? source.value : undefined;
        if (typeof template !== "string") return [];
        const names = new Set<string>();
        for (const match of template.matchAll(templateName)) {
          if (match[1] !== undefined && names.size < maxPinsOfRule) names.add(match[1]);
        }
        return [...names].map((id) => ({ id, type: rule.type }));
      }
    }
  }

  /** The type variables of a node that the test case decides, with the type each one takes. */
  private boundTypes(node: Node, descriptor: NodeDescriptor): Map<string, DataType> {
    const bound = new Map<string, DataType>();
    for (const [variable, binding] of Object.entries(descriptor.type_bindings ?? {})) {
      const type = this.typeOfBinding(node, binding);
      if (type === undefined) continue;
      const parsed = parseDataType(type);
      if (isKnownDataType(parsed) && !isTypeVariable(parsed.element)) bound.set(variable, parsed);
    }
    return bound;
  }

  private typeOfBinding(node: Node, binding: TypeBinding): string | undefined {
    const value = own(node.config ?? {}, binding.config);
    if (typeof value !== "string") return undefined;
    switch (binding.from) {
      case "config":
        return value;
      case "parameter": {
        const type = this.model.testcase.parameters.find(({ name }) => name === value)?.type;
        return type === undefined ? undefined : parameterReadType(type);
      }
      case "variable": {
        // A variable of the function hides a variable of the test case with the same name.
        const scopes = [this.definition?.variables ?? [], this.model.testcase.variables];
        for (const variables of scopes) {
          const found = variables.find(({ name }) => name === value);
          if (found !== undefined) return found.type;
        }
        return undefined;
      }
    }
  }
}

/**
 * A test case as the editor reads it: testcase.json and layout.json, validated, and what the file
 * says about its definition screenshots.
 */
export class TestcaseModel {
  readonly graphs: readonly GraphView[];

  private constructor(
    readonly testcase: Testcase,
    readonly layout: Layout,
    readonly catalog: NodeCatalog,
    /** The pictures are in the file, not here; a node names one with `screenshot_id`. */
    readonly screenshots: readonly DefinitionScreenshot[],
  ) {
    this.graphs = [
      ...eventGraphIds.map(
        (id) =>
          new GraphView(
            { kind: "event", id },
            testcase.graphs[id],
            undefined,
            layout.graphs[id],
            this,
          ),
      ),
      ...Object.entries(testcase.functions).map(
        ([id, definition]) =>
          new GraphView(
            { kind: "function", id },
            definition,
            definition,
            own(layout.functions, id),
            this,
          ),
      ),
    ];
  }

  /**
   * Builds the model from the documents that the runtime (`load`) or the server (`graph`) sent.
   * Throws DocumentError, with every issue found, when a document is not valid.
   */
  static load(
    testcase: unknown,
    layout: unknown,
    catalog: NodeCatalog = builtinCatalog,
  ): TestcaseModel {
    const issues = [
      ...documentIssues("testcase.json", testcase),
      ...documentIssues("layout.json", layout),
    ];
    if (issues.length === 0) issues.push(...duplicateIds(testcase as Testcase));
    if (issues.length === 0) issues.push(...misplacedGroups(testcase as Testcase));
    if (issues.length > 0) throw new DocumentError(issues);
    return new TestcaseModel(testcase as Testcase, layout as Layout, catalog, []);
  }

  /** A new test case: three event graphs, each with its start node. */
  static blank(catalog: NodeCatalog = builtinCatalog): TestcaseModel {
    return new TestcaseModel(blankTestcase, blankLayout, catalog, []);
  }

  /**
   * The model of documents that a command made from the ones of this model. They are not
   * validated again: a command checks every part it changes (`applyCommand`).
   */
  changed(
    testcase: Testcase,
    layout: Layout,
    screenshots: readonly DefinitionScreenshot[] = this.screenshots,
  ): TestcaseModel {
    return new TestcaseModel(testcase, layout, this.catalog, screenshots);
  }

  /** The same documents with these screenshots, which `screenshotsOf` or a command checked. */
  withScreenshots(screenshots: readonly DefinitionScreenshot[]): TestcaseModel {
    return this.changed(this.testcase, this.layout, screenshots);
  }

  graph(ref: GraphRef): GraphView | undefined {
    return this.graphs.find((graph) => graph.ref.kind === ref.kind && graph.ref.id === ref.id);
  }

  function(id: string): TestcaseFunction | undefined {
    return own(this.testcase.functions, id);
  }
}

/** The graphs of a test case, each with its place in the document. */
function graphsOf(testcase: Testcase): [string, Graph | TestcaseFunction][] {
  return [
    ...eventGraphIds.map((id): [string, Graph] => [`/graphs/${id}`, testcase.graphs[id]]),
    ...Object.entries(testcase.functions).map(([id, definition]): [string, TestcaseFunction] => [
      `/functions/${id}`,
      definition,
    ]),
  ];
}

/**
 * A group lies in a group of its graph, and never in itself or in a group inside it: the
 * lookups follow `parent` outwards and must come to an end.
 */
function misplacedGroups(testcase: Testcase): DocumentIssue[] {
  const issues: DocumentIssue[] = [];
  for (const [path, graph] of graphsOf(testcase)) {
    const groups = new Map((graph.groups ?? []).map((group) => [group.id, group]));
    (graph.groups ?? []).forEach((group, index) => {
      const seen = new Set([group.id]);
      for (let next = group.parent; next !== undefined; next = groups.get(next)?.parent) {
        const known = groups.has(next);
        if (known && !seen.has(next)) {
          seen.add(next);
          continue;
        }
        // A group around a circle is not in it: the groups of the circle say so themselves.
        if (!known || next === group.id) {
          issues.push({
            document: "testcase.json",
            path: `${path}/groups/${index}/parent`,
            message: known
              ? `The group "${group.name}" lies in itself.`
              : `The group "${group.name}" lies in a group that this graph does not have.`,
          });
        }
        break;
      }
    });
  }
  return issues;
}

/** Node ids and group ids must be unique in their graph, or the lookups would be ambiguous. */
function duplicateIds(testcase: Testcase): DocumentIssue[] {
  const issues: DocumentIssue[] = [];
  for (const [path, graph] of graphsOf(testcase)) {
    for (const [list, items] of [
      ["nodes", graph.nodes],
      ["groups", graph.groups ?? []],
    ] as const) {
      const seen = new Set<string>();
      items.forEach((item, index) => {
        if (seen.has(item.id)) {
          issues.push({
            document: "testcase.json",
            path: `${path}/${list}/${index}/id`,
            message: `The id "${item.id}" is used twice in this graph.`,
          });
        }
        seen.add(item.id);
      });
    }
  }
  return issues;
}
