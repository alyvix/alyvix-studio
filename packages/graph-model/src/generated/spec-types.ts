// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Generated from alyvix-alpha/alyvix/spec by packages/graph-model/scripts/generate.ts. Do not edit:
// run `npm run generate --workspace @alyvix/graph-model` after the specification changes.
export type ArtifactPolicy = "off" | "on_failure" | "always";
/**
 * Where a data input takes its value when no data edge feeds it.
 */
export type InputSource =
  | {
      value: unknown;
    }
  | {
      /**
       * Id of a node, pin, group, function, variable, parameter or screenshot.
       */
      param: string;
    }
  | {
      /**
       * Id of a node, pin, group, function, variable, parameter or screenshot.
       */
      var: string;
    }
  | {
      expr: string;
    };
/**
 * A pin of a node: [node id, pin id].
 *
 * @minItems 2
 *
 * Items: Id of a node, pin, group, function, variable, parameter or screenshot.
 */
export type PinReference = [string, string];

/**
 * Graphs, nodes, edges, variables, parameters and settings. Nothing in this file is about drawing: positions are in layout.json. What a node type accepts in inputs and config is said by its descriptor, not by this schema.
 */
export interface Testcase {
  /**
   * The same number as in manifest.json.
   */
  format: number;
  settings: Settings;
  parameters: Parameter[];
  variables: Variable[];
  /**
   * The three event graphs. main runs first, fail after an unhandled failure, exit always.
   */
  graphs: {
    main: Graph;
    fail: Graph;
    exit: Graph;
  };
  /**
   * Reusable graphs, by id.
   */
  functions: {
    [k: string]: TestcaseFunction;
  };
}
export interface Settings {
  browser: {
    engine: "chromium" | "firefox" | "webkit";
    viewport: {
      width: number;
      height: number;
    };
    device_scale_factor: number;
    locale: string;
    timezone?: string;
    color_scheme?: "light" | "dark";
    /**
     * True: the certificates of the sites are not checked, for sites with a private authority. Missing: false.
     */
    ignore_certificate_errors?: boolean;
    /**
     * The user agent the browser sends. Missing: the one of the browser, or of the device that web.emulate chooses.
     */
    user_agent?: string;
    /**
     * A user name and a password for the sites that ask for HTTP authentication. The password is the value of a secret parameter of the test case, never written here.
     */
    http_credentials?: {
      username: string;
      /**
       * The name of a parameter of type secret.
       */
      password_parameter: string;
      /**
       * Only this origin (scheme, host and port) gets the credentials. Missing: every site that asks.
       */
      origin?: string;
    };
    /**
     * True: the console messages and the errors of the pages are lines of the log of the run, up to a limit. Missing: false.
     */
    log_page_messages?: boolean;
  };
  screenshots: {
    on_success: boolean;
    on_failure: boolean;
    definition: boolean;
  };
  artifacts: {
    video: ArtifactPolicy;
    network_log: ArtifactPolicy;
    diagnostic_trace: ArtifactPolicy;
  };
  measures: {
    /**
     * How much is collected inside a measured node.
     */
    default_detail: "none" | "basic" | "web_vitals" | "network" | "full";
    timing_source: "browser" | "wall";
    /**
     * Read the measures declared in code nodes, so that the ones not reached are reported as not executed.
     */
    declared_from_code: boolean;
    warning_ms?: number;
    critical_ms?: number;
  };
}
/**
 * A typed input of the whole test case. A secret has no default: its value is never in the file. A file has none either: it is given when the run starts.
 */
export interface Parameter {
  /**
   * Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  name: string;
  /**
   * Types a parameter of the test case can have: the ones that can be typed by a person or sent by a server. A file is a file that the one who starts the run gives; a node reads it as a string, the path of the copy that the run keeps.
   */
  type: "boolean" | "integer" | "float" | "string" | "duration" | "datetime" | "secret" | "file";
  default?: unknown;
  description?: string;
}
export interface Variable {
  /**
   * Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  name: string;
  /**
   * A type of the type system. A list or a map holds one scalar type; a map is written map<string,T> without spaces.
   */
  type: string;
  default?: unknown;
  description?: string;
}
export interface Graph {
  nodes: Node[];
  edges: Edge[];
  groups?: Group[];
  measure?: MeasureSettings;
}
export interface Node {
  /**
   * Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  id: string;
  /**
   * Id of the node descriptor, for example web.click.
   */
  type: string;
  /**
   * Version of the descriptor the node was saved with. Missing means 1.
   */
  version?: number;
  /**
   * Label chosen by the user, shown instead of the title of the node type.
   */
  title?: string;
  /**
   * Data inputs that are not fed by an edge, by pin id.
   */
  inputs?: {
    [k: string]: InputSource;
  };
  /**
   * Fixed settings of the node that are not pins. Their names and types are in the descriptor of the node type.
   */
  config?: {
    [k: string]: unknown;
  };
  measure?: MeasureSettings;
  /**
   * Longest wait of the node. On a flow.call_function node it is the time budget of the whole call.
   */
  timeout_ms?: number;
  /**
   * What happens on a failure when the "on failure" output is not connected. Missing means break.
   */
  on_failure?: "break" | "continue";
  /**
   * Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  screenshot_id?: string;
  /**
   * Run screenshots of this node, when they differ from the test case settings.
   */
  screenshots?: {
    on_success?: boolean;
    on_failure?: boolean;
  };
}
/**
 * Measure of a node, group, function or event graph. Missing limits come from the test case settings.
 */
export interface MeasureSettings {
  enabled: boolean;
  name?: string;
  warning_ms?: number;
  critical_ms?: number;
  /**
   * How much is collected inside a measured node.
   */
  detail?: "none" | "basic" | "web_vitals" | "network" | "full";
  /**
   * For a scope with children: first child start to last child end, or the sum of the children.
   */
  rollup?: "wall_clock" | "sum_of_children";
  /**
   * False on a scope: measure the scope and not its single nodes.
   */
  children?: boolean;
  /**
   * The measure belongs to the stable set that the Nagios output prints.
   */
  always_reported?: boolean;
}
/**
 * From an output pin to an input pin. An execution output has one edge; a data input has one source.
 */
export interface Edge {
  kind: "exec" | "data";
  from: PinReference;
  to: PinReference;
}
/**
 * A named box around nodes of one graph. It does not change the execution. Groups are not nested in format 1.
 */
export interface Group {
  /**
   * Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  id: string;
  name: string;
  /**
   * Items: Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  nodes: string[];
  measure?: MeasureSettings;
  /**
   * Time budget of the whole group; each node inside gets what is left of it.
   */
  budget_ms?: number;
}
/**
 * A graph with typed inputs and outputs. The outputs of its flow.function_entry node are the inputs; the inputs of its flow.return nodes are the outputs.
 */
export interface TestcaseFunction {
  name: string;
  description?: string;
  inputs: PinDefinition[];
  outputs: PinDefinition[];
  /**
   * Variables with function scope.
   */
  variables?: Variable[];
  nodes: Node[];
  edges: Edge[];
  groups?: Group[];
  measure?: MeasureSettings;
}
/**
 * A typed input or output of a function.
 */
export interface PinDefinition {
  /**
   * Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  id: string;
  /**
   * A type of the type system. A list or a map holds one scalar type; a map is written map<string,T> without spaces.
   */
  type: string;
  description?: string;
}

/**
 * Direction of the execution flow: top to bottom, or left to right.
 */
export type Orientation = "vertical" | "horizontal";

/**
 * Only for the editor. The runtime never reads this file, and a change here never changes what runs. A node or group without an entry is placed by the automatic layout.
 */
export interface Layout {
  /**
   * Version of the file format. A reader refuses a number higher than its own.
   */
  format: number;
  /**
   * Layout of the event graphs, by graph id.
   */
  graphs: {
    main?: GraphLayout;
    fail?: GraphLayout;
    exit?: GraphLayout;
  };
  /**
   * Layout of the function graphs, by function id.
   */
  functions: {
    [k: string]: GraphLayout;
  };
}
export interface GraphLayout {
  orientation: Orientation;
  /**
   * Last position and zoom of the canvas.
   */
  viewport?: {
    x: number;
    y: number;
    zoom: number;
  };
  nodes: {
    [k: string]: {
      x: number;
      y: number;
      /**
       * Direction of the execution flow: top to bottom, or left to right.
       */
      orientation?: "vertical" | "horizontal";
      /**
       * For nodes the user can resize, such as comment boxes.
       */
      width?: number;
      height?: number;
    };
  };
  groups?: {
    [k: string]: {
      collapsed: boolean;
      color?: string;
    };
  };
}

/**
 * Decides the color and the icon of a node.
 */
export type Category = "web" | "vision" | "flow" | "data" | "perf" | "code" | "util";
/**
 * A type of the type system, or a type variable (one capital letter) that the editor resolves from the connected pins: T, list<T>, map<string,T>.
 */
export type PinType = string;
/**
 * Editor shown for the literal value of an input that is not connected. Missing: the default editor of the type.
 */
export type Widget =
  | "text"
  | "multiline"
  | "enum"
  | "url"
  | "key"
  | "key_modifiers"
  | "locator"
  | "pattern"
  | "javascript"
  | "json"
  | "file"
  | "duration";
/**
 * Pins of a node that come from the test case. A rule that finds nothing (a missing config property, a function that does not exist) gives no pin. A pin of a rule must not have the id of another pin of the same side.
 */
export type DynamicPinRule = {
  /**
   * The side of the node that gets the pins.
   */
  as: "data_inputs" | "data_outputs" | "exec_outputs";
  /**
   * config_count: the config property is a whole number N; one pin for each index from 0 to N - 1. config_items: the config property is a list; one pin for each item after the first `skip` items. config_pins: the config property is a list of pin definitions (id, type, optional description and optional flag); the pins are those. function_inputs, function_outputs: the inputs or outputs declared by a function: the one whose id is in the config property, or without `config` the function whose graph holds the node. template_names: one pin for each different ${name} in the literal value of the data input `input`, in the order of their first place; the id of the pin is the name. The input has no such pins when its value is not a literal.
   */
  from:
    | "config_count"
    | "config_items"
    | "config_pins"
    | "function_inputs"
    | "function_outputs"
    | "template_names";
  /**
   * Name of a property of the node config.
   */
  config?: string;
  /**
   * Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  input?: string;
  skip?: number;
  /**
   * Id of each pin. {index} is the position from 0 (in the whole list, for config_items); {item} is the item of a list of strings; {name of a property} is that property of an item that is an object.
   */
  id?: string;
  /**
   * Label of each pin, with the same places as `id`. Missing: the id.
   */
  title?: string;
  type?: PinType;
} & {
  /**
   * The side of the node that gets the pins.
   */
  as: "data_inputs" | "data_outputs" | "exec_outputs";
  /**
   * config_count: the config property is a whole number N; one pin for each index from 0 to N - 1. config_items: the config property is a list; one pin for each item after the first `skip` items. config_pins: the config property is a list of pin definitions (id, type, optional description and optional flag); the pins are those. function_inputs, function_outputs: the inputs or outputs declared by a function: the one whose id is in the config property, or without `config` the function whose graph holds the node. template_names: one pin for each different ${name} in the literal value of the data input `input`, in the order of their first place; the id of the pin is the name. The input has no such pins when its value is not a literal.
   */
  from:
    | "config_count"
    | "config_items"
    | "config_pins"
    | "function_inputs"
    | "function_outputs"
    | "template_names";
  /**
   * Name of a property of the node config.
   */
  config?: string;
  /**
   * Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  input?: string;
  skip?: number;
  /**
   * Id of each pin. {index} is the position from 0 (in the whole list, for config_items); {item} is the item of a list of strings; {name of a property} is that property of an item that is an object.
   */
  id?: string;
  /**
   * Label of each pin, with the same places as `id`. Missing: the id.
   */
  title?: string;
  type?: PinType;
};

/**
 * A file of alyvix/spec/nodes holds the descriptors of one category. The editor palette and property panel, the dispatch table of the runtime, the graph validation, the script converter and the assistant tools all read these descriptors, so a new node type needs no new editor code.
 */
export interface NodeDescriptorFile {
  category: Category;
  /**
   * @minItems 1
   */
  nodes: [NodeDescriptor, ...NodeDescriptor[]];
}
export interface NodeDescriptor {
  /**
   * The type written in the node of a test case, for example web.click.
   */
  id: string;
  /**
   * Raised when the pins or the config of the type change. The runtime keeps a migration for each step.
   */
  version: number;
  title: string;
  /**
   * One sentence, shown in the palette and given to the assistant.
   */
  description: string;
  /**
   * What the node needs from the host that runs it.
   *
   * Items: What a node needs from the host that runs it.
   */
  capabilities: ("browser" | "desktop" | "network" | "filesystem")[];
  /**
   * Execution pins. A node without this property is pure: it runs when a node that needs its outputs runs.
   */
  exec?: {
    /**
     * Items: Id of a node, pin, group, function, variable, parameter or screenshot.
     */
    inputs: string[];
    /**
     * An output named on_failure means the node can fail and the failure can be handled there.
     *
     * Items: Id of a node, pin, group, function, variable, parameter or screenshot.
     */
    outputs: string[];
  };
  data_inputs: DataPin[];
  data_outputs: DataPin[];
  /**
   * Limits a type variable of the pins to some types. A variable that is not listed takes any type.
   */
  type_variables?: {
    /**
     * @minItems 1
     *
     * Items: A type of the type system. A list or a map holds one scalar type; a map is written map<string,T> without spaces.
     */
    [k: string]: [string, ...string[]];
  };
  /**
   * A type variable that the test case decides, not the connected pins.
   */
  type_bindings?: {
    [k: string]: TypeBinding;
  };
  /**
   * Pins that are not listed above because they depend on the test case. Each rule gives pins of one side; the pins follow the listed ones, in the order of the rules.
   *
   * @minItems 1
   */
  dynamic_pins?: [DynamicPinRule, ...DynamicPinRule[]];
  /**
   * JSON Schema of the config object of the node: fixed settings that are not pins. Missing: the node has no config.
   */
  config_schema?: {
    type: "object";
    properties: {
      [k: string]: unknown;
    };
    required?: string[];
    additionalProperties: false;
    [k: string]: unknown;
  };
  /**
   * The node can be a measure and has a measure data output.
   */
  measurable?: boolean;
  /**
   * The node can have a definition screenshot and run screenshots.
   */
  screenshot?: boolean;
  /**
   * The node waits and takes timeout_ms.
   */
  timeout?: boolean;
  /**
   * The runtime ignores the node.
   */
  editor_only?: boolean;
}
export interface DataPin {
  /**
   * Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  id: string;
  type: PinType;
  title?: string;
  description?: string;
  widget?: Widget;
  /**
   * The allowed values, for the enum widget.
   *
   * @minItems 1
   */
  values?: [string, ...string[]];
  /**
   * Literal used when the input has no edge and no source. An input without a default must be given.
   */
  default?: unknown;
  /**
   * True when the input may stay empty although it has no default.
   */
  optional?: boolean;
  /**
   * Hidden in the node body until the user opens the advanced part.
   */
  advanced?: boolean;
}
export interface TypeBinding {
  /**
   * variable: the type of the variable whose name is in the config property (a variable of the function that holds the node, else of the test case). parameter: the type of the parameter of the test case whose name is in the config property. config: the config property holds the type itself.
   */
  from: "variable" | "parameter" | "config";
  /**
   * Name of a property of the node config.
   */
  config: string;
}

/**
 * A node names its screenshot with screenshot_id. This file says in which store and frame the picture is, and how it was captured.
 */
export interface ScreenshotsIndex {
  /**
   * Version of the file format. A reader refuses a number higher than its own.
   */
  format: number;
  screenshots: Screenshot[];
}
export interface Screenshot {
  /**
   * Id of a node, pin, group, function, variable, parameter or screenshot.
   */
  id: string;
  /**
   * File name of the screenshot store, in the same folder.
   */
  store: string;
  /**
   * Index of the frame in the store.
   */
  frame: number;
  width: number;
  height: number;
  control_rect?: Rect;
  /**
   * ISO 8601 in UTC, with milliseconds, for example 2026-12-03T08:15:30.250Z.
   */
  captured_at?: string;
  context: CaptureContext;
}
/**
 * Where the control of the node is in the picture, when the node acts on one element.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/**
 * What must be the same at run time for a vision node to find what was drawn on this picture.
 */
export interface CaptureContext {
  viewport: {
    width: number;
    height: number;
  };
  device_scale_factor: number;
  browser_engine: "chromium" | "firefox" | "webkit";
  browser_version?: string;
  color_scheme: "light" | "dark";
  locale: string;
  operating_system: "windows" | "linux" | "macos";
  /**
   * Family of text rasterisation, for example directwrite, freetype, coretext.
   */
  font_rendering: string;
}
