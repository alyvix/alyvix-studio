// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The names of variables and parameters that a test case holds, and what each one means. A node
// names a variable or a parameter in three places: an input source (`{ var }`, `{ param }`), a
// `${name}` of a template, and the config value that a type binding of its descriptor reads (Get
// variable, Set variable, Get parameter). The settings name one parameter: the password of the
// HTTP credentials.

import type { NodeCatalog } from "./catalog.js";
import { Refused, withGraph } from "./command-support.js";
import type { InputSource, Node, Testcase } from "./generated/spec-types.js";
import type { GraphView, TestcaseModel } from "./model.js";
import { nodeName } from "./names.js";

/** How a name is used: as a variable, as a parameter, or in a template, which takes both. */
type NameUse = "variable" | "parameter" | "template";

/**
 * A variable or a parameter as the runtime finds it: `variable:<function>:<name>` (no function
 * for the test case) or `parameter::<name>`. Identifiers have no colon, so two never meet.
 */
export type Target = string;

export function variableTarget(scope: string | undefined, name: string): Target {
  return `variable:${scope ?? ""}:${name}`;
}

export function parameterTarget(name: string): Target {
  return `parameter::${name}`;
}

const templateName = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * What a name means in a graph (`scope`: the id of its function, if it is one), as the runtime
 * looks it up. Undefined when nothing has the name.
 */
function targetOf(
  testcase: Testcase,
  scope: string | undefined,
  use: NameUse,
  name: string,
): Target | undefined {
  const has = (list: readonly { name: string }[] | undefined): boolean =>
    list?.some((item) => item.name === name) === true;
  const definition =
    scope !== undefined && Object.hasOwn(testcase.functions, scope)
      ? testcase.functions[scope]
      : undefined;
  // A variable of the function hides a variable of the test case with the same name.
  const variable = (): Target | undefined =>
    has(definition?.variables)
      ? variableTarget(scope, name)
      : has(testcase.variables)
        ? variableTarget(undefined, name)
        : undefined;
  const parameter = (): Target | undefined =>
    has(testcase.parameters) ? parameterTarget(name) : undefined;
  switch (use) {
    case "variable":
      return variable();
    case "parameter":
      return parameter();
    case "template":
      return variable() ?? parameter();
  }
}

type Rename = (use: NameUse, name: string) => string;

/** The source with each name passed through `rename`; the same object when none changes. */
function renamedSource(source: InputSource, rename: Rename): InputSource {
  if ("var" in source) {
    const name = rename("variable", source.var);
    return name === source.var ? source : { var: name };
  }
  if ("param" in source) {
    const name = rename("parameter", source.param);
    return name === source.param ? source : { param: name };
  }
  if ("expr" in source) {
    const expr = source.expr.replace(
      templateName,
      (_match, name: string) => `\${${rename("template", name)}}`,
    );
    return expr === source.expr ? source : { expr };
  }
  return source;
}

/** The node with each name it holds passed through `rename`; the same object when none changes. */
function renamedNode(node: Node, catalog: NodeCatalog, rename: Rename): Node {
  let changed = false;
  let inputs = node.inputs;
  if (inputs !== undefined) {
    const entries = Object.entries(inputs).map(([pin, source]) => {
      const next = renamedSource(source, rename);
      if (next !== source) changed = true;
      return [pin, next] as const;
    });
    if (changed) inputs = Object.fromEntries(entries);
  }
  let config = node.config;
  for (const binding of Object.values(catalog.get(node.type)?.type_bindings ?? {})) {
    const name = config?.[binding.config];
    if (binding.from === "config" || typeof name !== "string") continue;
    const next = rename(binding.from, name);
    if (next === name) continue;
    changed = true;
    config = { ...config, [binding.config]: next };
  }
  if (!changed) return node;
  return {
    ...node,
    ...(inputs === undefined ? {} : { inputs }),
    ...(config === undefined ? {} : { config }),
  };
}

/**
 * What a command does to the name of one variable or parameter. `keep`: no name goes away (a new
 * one, or another type or default), so every name keeps its meaning.
 */
export type NameChange =
  | { readonly kind: "keep" }
  | { readonly kind: "rename"; readonly from: Target; readonly to: Target; readonly name: string }
  | {
      readonly kind: "remove";
      readonly target: Target;
      readonly what: "variable" | "parameter";
      readonly name: string;
    };

function graphLabel(model: TestcaseModel, graph: GraphView): string {
  if (graph.ref.kind === "function") return model.function(graph.ref.id)?.name ?? graph.ref.id;
  return graph.ref.id.charAt(0).toUpperCase() + graph.ref.id.slice(1);
}

/**
 * The model `after`, whose variables or parameters `change` made different from those of
 * `before`, with every node and setting that named the renamed one following the new name, in
 * the same step. Refused when a name would mean something else than before: a variable or a
 * parameter that is still used is removed, or a node already uses the new name for another
 * variable or a parameter. A name that meant nothing before (the runtime reports it) may mean
 * something afterwards.
 */
export function withNamesKept(
  before: TestcaseModel,
  after: TestcaseModel,
  change: NameChange,
): TestcaseModel {
  const kept = (scope: string | undefined, use: NameUse, name: string, where: string): string => {
    const was = targetOf(before.testcase, scope, use, name);
    if (was === undefined) return name;
    const renamed = change.kind === "rename" && was === change.from;
    const next = renamed ? change.name : name;
    if (targetOf(after.testcase, scope, use, next) === (renamed ? change.to : was)) return next;
    if (change.kind === "remove" && was === change.target) {
      throw new Refused(
        change.what === "variable" ? "variable_in_use" : "parameter_in_use",
        `The ${change.what} ${change.name} is still used by ${where}. Remove that use first.`,
      );
    }
    throw new Refused(
      "name_conflict",
      `After this change, ${where} would read another variable or parameter named ${next}.`,
    );
  };

  let next = after;
  for (const graph of after.graphs) {
    const scope = graph.ref.kind === "function" ? graph.ref.id : undefined;
    let changed = false;
    const nodes = graph.nodes.map((node) => {
      const where = `the node “${nodeName(graph, node)}” of ${graphLabel(before, graph)}`;
      const renamed = renamedNode(node, after.catalog, (use, name) =>
        kept(scope, use, name, where),
      );
      if (renamed !== node) changed = true;
      return renamed;
    });
    if (changed) next = withGraph(next, graph, { content: { ...graph.content, nodes } });
  }

  const { testcase } = next;
  const credentials = testcase.settings.browser.http_credentials;
  if (credentials === undefined) return next;
  const password = kept(
    undefined,
    "parameter",
    credentials.password_parameter,
    "the HTTP credentials of the settings",
  );
  if (password === credentials.password_parameter) return next;
  const browser = {
    ...testcase.settings.browser,
    http_credentials: { ...credentials, password_parameter: password },
  };
  return next.changed({ ...testcase, settings: { ...testcase.settings, browser } }, next.layout);
}
