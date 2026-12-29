// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Generated from packages/graph-model/src/commands.ts and src/inputs.ts by
// packages/assistant-tools/scripts/generate.ts. Do not edit: run
// `npm run generate --workspace @alyvix/assistant-tools` after one of them changes.
import type { GeneratedTool } from "../definitions.js";

export const generatedTools: readonly GeneratedTool[] = [
  {
    name: "get_testcase_outline",
    kind: "other",
    description:
      "The whole test case in short: its settings, parameters and variables, and for each graph (the event graphs main, fail and exit, then the functions) the nodes with their types, the edges and the groups. Call it before any change.",
    inputSchema: { type: "object", additionalProperties: false },
  },
  {
    name: "get_node",
    kind: "other",
    description:
      "One node with everything the test case says of it: its inputs, its config, its measure. With it come the pins it has now and the edges that touch it.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        node: { type: "string" },
      },
      required: ["graph", "node"],
      additionalProperties: false,
    },
  },
  {
    name: "get_node_type",
    kind: "other",
    description:
      "What a node type is: what it does, its execution pins and data pins, and the JSON Schema of its config. Call it before adding a node of a type for the first time.",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", description: "The id of the node type, for example web.click." },
      },
      required: ["type"],
      additionalProperties: false,
    },
  },
  {
    name: "read_guide",
    kind: "other",
    description:
      "The user guide of Alyvix Studio: how to record, change, run and debug a test case, what the panels, menus and settings do. Without input: the chapters, each with its id, what it is about and the titles of its sections; a topic may be a section of a chapter with a broader title. With a chapter id: the whole text of that chapter. Read it before answering a question about how to do something in Studio.",
    inputSchema: {
      type: "object",
      properties: {
        chapter: {
          type: "string",
          description: "The id of a chapter of the list, for example 04-edit.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "read_code_node",
    kind: "other",
    description: "The Python text of the code file of a code node.",
    inputSchema: {
      type: "object",
      properties: { node: { type: "string", description: "The id of the code node." } },
      required: ["node"],
      additionalProperties: false,
    },
  },
  {
    name: "write_code_node",
    kind: "other",
    description:
      "Puts a new Python text in the place of the code file of a code node. Call validate next: it tells whether the inputs and outputs of the node follow the code, and what to change when they do not.",
    inputSchema: {
      type: "object",
      properties: {
        node: { type: "string", description: "The id of the code node." },
        code: { type: "string", description: "The whole new text of the file." },
      },
      required: ["node", "code"],
      additionalProperties: false,
    },
  },
  {
    name: "validate",
    kind: "other",
    description:
      "Full validation of the test case, with the changes made so far: lists the problems, each with its graph, node and pin. Call it after a set of changes and repair what it finds.",
    inputSchema: { type: "object", additionalProperties: false },
  },
  {
    name: "run",
    kind: "other",
    description:
      "Starts a run of the test case as the user would, with the parameter values of the user. It answers as soon as the run has started: get_run_result tells how it went. Changes that wait for the user are shown to the user first.",
    inputSchema: { type: "object", additionalProperties: false },
  },
  {
    name: "get_run_result",
    kind: "other",
    description:
      "The state of the last run: still running, or how it ended, with the node that failed, the message of the failure and the measures. Secret values are masked.",
    inputSchema: { type: "object", additionalProperties: false },
  },
  {
    name: "start_recording",
    kind: "other",
    description:
      "Opens a browser in which the user does the steps; each action becomes a node when the user ends the recording. Changes that wait for the user are shown to the user first.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description:
            "The address the browser opens: a web address that starts with http:// or https://.",
          pattern: "^https?://",
        },
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "The graph that gets the nodes. Without it: main.",
        },
        after: {
          type: "string",
          description:
            "The node the new nodes go after. Without it: the last node of the chain from the start.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "inspect_page",
    kind: "other",
    description:
      "The elements of the page that the browser of a paused run or of a recording shows, as rows of its accessibility tree. It works only when the user allowed page content for this conversation.",
    inputSchema: { type: "object", additionalProperties: false },
  },
  {
    name: "test_locator",
    kind: "other",
    description:
      "Counts the elements that a locator finds in the page of a paused run or of a recording, and highlights them for the user. It works only when the user allowed page content for this conversation.",
    inputSchema: {
      type: "object",
      properties: {
        locator: {
          type: "object",
          additionalProperties: {},
          description:
            'A locator as the web nodes keep it, for example {"strategy": "role", "role": "button", "name": "Save"}.',
        },
      },
      required: ["locator"],
      additionalProperties: false,
    },
  },
  {
    name: "add_node",
    kind: "command",
    description:
      "Adds a node of a node type to a graph. `created` is its id. The node is connected to nothing: its edges are commands of their own.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        node: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: {
              type: "string",
              description: "Id of a node, pin, group, function, variable, parameter or screenshot.",
            },
            title: {
              type: "string",
              description:
                'Name chosen by the user. Without it the node has an automatic name: the name of the function it calls, or the title of its type, then the number of its id (n7 gives "Click 7"; an id of another form is taken whole).',
            },
            inputs: {
              type: "object",
              additionalProperties: {
                anyOf: [
                  {
                    type: "object",
                    properties: { value: {} },
                    required: ["value"],
                    additionalProperties: false,
                  },
                  {
                    type: "object",
                    properties: {
                      param: {
                        type: "string",
                        description:
                          "Id of a node, pin, group, function, variable, parameter or screenshot.",
                      },
                    },
                    required: ["param"],
                    additionalProperties: false,
                  },
                  {
                    type: "object",
                    properties: {
                      var: {
                        type: "string",
                        description:
                          "Id of a node, pin, group, function, variable, parameter or screenshot.",
                      },
                    },
                    required: ["var"],
                    additionalProperties: false,
                  },
                  {
                    type: "object",
                    properties: { expr: { type: "string" } },
                    required: ["expr"],
                    additionalProperties: false,
                  },
                ],
                description: "Where a data input takes its value when no data edge feeds it.",
              },
              description: "Data inputs that are not fed by an edge, by pin id.",
            },
            config: {
              type: "object",
              additionalProperties: {},
              description:
                "Fixed settings of the node that are not pins. Their names and types are in the descriptor of the node type.",
            },
            measure: {
              type: "object",
              properties: {
                enabled: { type: "boolean" },
                name: {
                  type: "string",
                  description:
                    "Name of the measure. Without it: the name of the node (its title, or its automatic name), of the group, of the function or of the graph.",
                },
                warning_ms: { type: "number" },
                critical_ms: { type: "number" },
                detail: {
                  type: "string",
                  enum: ["none", "basic", "web_vitals", "network", "full"],
                  description: "How much is collected inside a measured node.",
                },
                rollup: {
                  type: "string",
                  enum: ["wall_clock", "sum_of_children"],
                  description:
                    "For a scope with children: first child start to last child end, or the sum of the children.",
                },
                children: {
                  type: "boolean",
                  description: "False on a scope: measure the scope and not its single nodes.",
                },
                always_reported: {
                  type: "boolean",
                  description:
                    "The measure belongs to the stable set that the Nagios output prints.",
                },
              },
              required: ["enabled"],
              additionalProperties: false,
              description:
                "Measure of a node, group, function or event graph. Missing limits come from the test case settings.",
            },
            timeout_ms: {
              type: "number",
              description:
                "Longest wait of the node. On a flow.call_function node it is the time budget of the whole call.",
            },
            on_failure: {
              type: "string",
              enum: ["break", "continue"],
              description:
                'What happens on a failure when the "on failure" output is not connected. Missing means break.',
            },
            screenshot_id: {
              type: "string",
              description: "Id of a node, pin, group, function, variable, parameter or screenshot.",
            },
            screenshots: {
              type: "object",
              properties: { on_success: { type: "boolean" }, on_failure: { type: "boolean" } },
              additionalProperties: false,
              description:
                "Run screenshots of this node, when they differ from the test case settings.",
            },
            type: {
              type: "string",
              description: "Id of the node descriptor, for example web.click.",
            },
          },
          required: ["type"],
          description:
            "Without an id the node gets the first free one of its graph; a code node, the first one that is free in the whole test case. The version is always the one of its node type.",
        },
        position: {
          type: "object",
          additionalProperties: false,
          properties: {
            orientation: {
              type: "string",
              enum: ["vertical", "horizontal"],
              description: "Direction of the execution flow: top to bottom, or left to right.",
            },
            width: {
              type: "number",
              description: "For nodes the user can resize, such as comment boxes.",
            },
            height: { type: "number" },
            x: { type: "number" },
            y: { type: "number" },
          },
          required: ["x", "y"],
          description: "Where a new node stands, with what else `layout.json` keeps of it.",
        },
        code: {
          type: "string",
          description:
            "The text of the code file of a new code node: a pasted code node takes its code along.",
        },
      },
      required: ["graph", "node", "position"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_nodes",
    kind: "command",
    description:
      "Takes the nodes away with their edges, their places and their membership of groups.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        nodes: { type: "array", items: { type: "string" } },
      },
      required: ["graph", "nodes"],
      additionalProperties: false,
    },
  },
  {
    name: "move_nodes",
    kind: "command",
    description: "Puts nodes at new places on the canvas, by node id. Only layout.json changes.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        positions: {
          type: "object",
          additionalProperties: {
            type: "object",
            properties: { x: { type: "number" }, y: { type: "number" } },
            required: ["x", "y"],
            additionalProperties: false,
          },
        },
      },
      required: ["graph", "positions"],
      additionalProperties: false,
    },
  },
  {
    name: "resize_node",
    kind: "command",
    description:
      "Gives a node a size of its own, such as a comment box; `position` is its new corner.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        node: { type: "string" },
        position: {
          type: "object",
          properties: { x: { type: "number" }, y: { type: "number" } },
          required: ["x", "y"],
          additionalProperties: false,
        },
        width: { type: "number" },
        height: { type: "number" },
      },
      required: ["graph", "node", "position", "width", "height"],
      additionalProperties: false,
    },
  },
  {
    name: "orient_nodes",
    kind: "command",
    description: "Turns nodes alone; null gives them the direction of their graph again.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        nodes: { type: "array", items: { type: "string" } },
        orientation: {
          anyOf: [
            {
              type: "string",
              enum: ["vertical", "horizontal"],
              description: "Direction of the execution flow: top to bottom, or left to right.",
            },
            { type: "null" },
          ],
        },
      },
      required: ["graph", "nodes", "orientation"],
      additionalProperties: false,
    },
  },
  {
    name: "connect",
    kind: "command",
    description:
      "Adds an edge from an output pin to an input pin: an execution edge between execution pins, a data edge between data pins. Refused, with the reason, when the pins do not fit (`checkConnection`).",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        from: {
          type: "array",
          minItems: 2,
          items: { type: "string" },
          maxItems: 2,
          description: "A node and one of its pins, as an edge names them.",
        },
        to: {
          type: "array",
          minItems: 2,
          items: { type: "string" },
          maxItems: 2,
          description: "A node and one of its pins, as an edge names them.",
        },
      },
      required: ["graph", "from", "to"],
      additionalProperties: false,
    },
  },
  {
    name: "disconnect",
    kind: "command",
    description: "Takes away the edge between an output pin and an input pin.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        from: {
          type: "array",
          minItems: 2,
          items: { type: "string" },
          maxItems: 2,
          description: "A node and one of its pins, as an edge names them.",
        },
        to: {
          type: "array",
          minItems: 2,
          items: { type: "string" },
          maxItems: 2,
          description: "A node and one of its pins, as an edge names them.",
        },
      },
      required: ["graph", "from", "to"],
      additionalProperties: false,
    },
  },
  {
    name: "set_input",
    kind: "command",
    description: "Says where a data input takes its value from; null leaves it to its default.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        node: { type: "string" },
        input: { type: "string" },
        source: {
          anyOf: [
            {
              anyOf: [
                {
                  type: "object",
                  properties: { value: {} },
                  required: ["value"],
                  additionalProperties: false,
                },
                {
                  type: "object",
                  properties: {
                    param: {
                      type: "string",
                      description:
                        "Id of a node, pin, group, function, variable, parameter or screenshot.",
                    },
                  },
                  required: ["param"],
                  additionalProperties: false,
                },
                {
                  type: "object",
                  properties: {
                    var: {
                      type: "string",
                      description:
                        "Id of a node, pin, group, function, variable, parameter or screenshot.",
                    },
                  },
                  required: ["var"],
                  additionalProperties: false,
                },
                {
                  type: "object",
                  properties: { expr: { type: "string" } },
                  required: ["expr"],
                  additionalProperties: false,
                },
              ],
              description: "Where a data input takes its value when no data edge feeds it.",
            },
            { type: "null" },
          ],
        },
      },
      required: ["graph", "node", "input", "source"],
      additionalProperties: false,
    },
  },
  {
    name: "update_node",
    kind: "command",
    description: "Changes properties of a node: its title, its config, its measure and the like.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        node: { type: "string" },
        changes: {
          type: "object",
          properties: {
            title: {
              anyOf: [
                {
                  type: "string",
                  description:
                    'Name chosen by the user. Without it the node has an automatic name: the name of the function it calls, or the title of its type, then the number of its id (n7 gives "Click 7"; an id of another form is taken whole).',
                },
                { type: "null" },
              ],
            },
            config: {
              anyOf: [
                {
                  type: "object",
                  additionalProperties: {},
                  description:
                    "Fixed settings of the node that are not pins. Their names and types are in the descriptor of the node type.",
                },
                { type: "null" },
              ],
            },
            measure: {
              anyOf: [
                {
                  type: "object",
                  properties: {
                    enabled: { type: "boolean" },
                    name: {
                      type: "string",
                      description:
                        "Name of the measure. Without it: the name of the node (its title, or its automatic name), of the group, of the function or of the graph.",
                    },
                    warning_ms: { type: "number" },
                    critical_ms: { type: "number" },
                    detail: {
                      type: "string",
                      enum: ["none", "basic", "web_vitals", "network", "full"],
                      description: "How much is collected inside a measured node.",
                    },
                    rollup: {
                      type: "string",
                      enum: ["wall_clock", "sum_of_children"],
                      description:
                        "For a scope with children: first child start to last child end, or the sum of the children.",
                    },
                    children: {
                      type: "boolean",
                      description: "False on a scope: measure the scope and not its single nodes.",
                    },
                    always_reported: {
                      type: "boolean",
                      description:
                        "The measure belongs to the stable set that the Nagios output prints.",
                    },
                  },
                  required: ["enabled"],
                  additionalProperties: false,
                  description:
                    "Measure of a node, group, function or event graph. Missing limits come from the test case settings.",
                },
                { type: "null" },
              ],
            },
            timeout_ms: {
              anyOf: [
                {
                  type: "number",
                  description:
                    "Longest wait of the node. On a flow.call_function node it is the time budget of the whole call.",
                },
                { type: "null" },
              ],
            },
            on_failure: {
              anyOf: [
                {
                  type: "string",
                  enum: ["break", "continue"],
                  description:
                    'What happens on a failure when the "on failure" output is not connected. Missing means break.',
                },
                { type: "null" },
              ],
            },
            screenshot_id: {
              anyOf: [
                {
                  type: "string",
                  description:
                    "Id of a node, pin, group, function, variable, parameter or screenshot.",
                },
                { type: "null" },
              ],
            },
            screenshots: {
              anyOf: [
                {
                  type: "object",
                  properties: { on_success: { type: "boolean" }, on_failure: { type: "boolean" } },
                  additionalProperties: false,
                  description:
                    "Run screenshots of this node, when they differ from the test case settings.",
                },
                { type: "null" },
              ],
            },
          },
          additionalProperties: false,
          description: "A new value for each property to change; null takes the property away.",
        },
      },
      required: ["graph", "node", "changes"],
      additionalProperties: false,
    },
  },
  {
    name: "add_group",
    kind: "command",
    description:
      "Puts a box with a name around nodes and groups. With `group.parent` the box lies in that group. It takes what lies in no group, in that group or in a group around it.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        group: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: {
              type: "string",
              description: "Id of a node, pin, group, function, variable, parameter or screenshot.",
            },
            parent: {
              type: "string",
              description: "Id of a node, pin, group, function, variable, parameter or screenshot.",
            },
            measure: {
              type: "object",
              properties: {
                enabled: { type: "boolean" },
                name: {
                  type: "string",
                  description:
                    "Name of the measure. Without it: the name of the node (its title, or its automatic name), of the group, of the function or of the graph.",
                },
                warning_ms: { type: "number" },
                critical_ms: { type: "number" },
                detail: {
                  type: "string",
                  enum: ["none", "basic", "web_vitals", "network", "full"],
                  description: "How much is collected inside a measured node.",
                },
                rollup: {
                  type: "string",
                  enum: ["wall_clock", "sum_of_children"],
                  description:
                    "For a scope with children: first child start to last child end, or the sum of the children.",
                },
                children: {
                  type: "boolean",
                  description: "False on a scope: measure the scope and not its single nodes.",
                },
                always_reported: {
                  type: "boolean",
                  description:
                    "The measure belongs to the stable set that the Nagios output prints.",
                },
              },
              required: ["enabled"],
              additionalProperties: false,
              description:
                "Measure of a node, group, function or event graph. Missing limits come from the test case settings.",
            },
            budget_ms: {
              type: "number",
              description:
                "Time budget of the whole group; each node inside, also in a group inside it, gets what is left of it.",
            },
            name: { type: "string" },
          },
          required: ["name"],
          description: "Without an id the group gets the first free one of its graph.",
        },
        nodes: { type: "array", items: { type: "string" } },
        groups: {
          type: "array",
          items: { type: "string" },
          description: "The groups that lie in the new group.",
        },
      },
      required: ["graph", "group", "nodes"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_group",
    kind: "command",
    description:
      "Takes the box away; its nodes and its groups stay, in the group that was around it.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        group: { type: "string" },
      },
      required: ["graph", "group"],
      additionalProperties: false,
    },
  },
  {
    name: "update_group",
    kind: "command",
    description: "Changes the name, the place, the nodes or the measure of a group.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        group: { type: "string" },
        changes: {
          type: "object",
          properties: {
            name: { type: "string" },
            parent: {
              type: ["string", "null"],
              description: "The group that this group lies in from now on; null: in no group.",
            },
            nodes: {
              type: "array",
              items: { type: "string" },
              description:
                "The nodes of the group itself from now on. A node it gets comes from no group or from a group around this one; a node it loses goes to the group around this one.",
            },
            measure: {
              anyOf: [
                {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    enabled: { type: "boolean" },
                    name: {
                      type: "string",
                      description:
                        "Name of the measure. Without it: the name of the node (its title, or its automatic name), of the group, of the function or of the graph.",
                    },
                    warning_ms: { type: "number" },
                    critical_ms: { type: "number" },
                    detail: {
                      type: "string",
                      enum: ["none", "basic", "web_vitals", "network", "full"],
                      description: "How much is collected inside a measured node.",
                    },
                    rollup: {
                      type: "string",
                      enum: ["wall_clock", "sum_of_children"],
                      description:
                        "For a scope with children: first child start to last child end, or the sum of the children.",
                    },
                    children: {
                      type: "boolean",
                      description: "False on a scope: measure the scope and not its single nodes.",
                    },
                    always_reported: {
                      type: "boolean",
                      description:
                        "The measure belongs to the stable set that the Nagios output prints.",
                    },
                  },
                  required: ["enabled"],
                },
                { type: "null" },
              ],
            },
            budget_ms: { type: ["number", "null"] },
          },
          additionalProperties: false,
          description:
            "A new value for each property to change; null takes an optional property away.",
        },
      },
      required: ["graph", "group", "changes"],
      additionalProperties: false,
    },
  },
  {
    name: "collapse_group",
    kind: "command",
    description: "Draws a group as one node, or as its nodes again. Only layout.json changes.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        group: { type: "string" },
        collapsed: { type: "boolean" },
        held: {
          type: "object",
          properties: {
            left: { type: "number" },
            top: { type: "number" },
            right: { type: "number" },
            bottom: { type: "number" },
          },
          additionalProperties: false,
          description:
            "Only the canvas gives it, with a group it collapses: how far the boxes on each side of the group stayed behind when it closed. Without it the group keeps none.",
        },
        heldAround: {
          type: "array",
          items: {
            type: "object",
            properties: {
              left: { type: "number" },
              top: { type: "number" },
              right: { type: "number" },
              bottom: { type: "number" },
            },
            additionalProperties: false,
            description: "Pixels for each side of a group. A side without a number has none.",
          },
          description: "The same for each group around it, from the nearest one outwards.",
        },
      },
      required: ["graph", "group", "collapsed"],
      additionalProperties: false,
    },
  },
  {
    name: "add_function",
    kind: "command",
    description:
      "Adds a function: an entry node and a return node, connected. `created` is its id.",
    inputSchema: {
      type: "object",
      properties: {
        function: {
          type: "object",
          properties: { id: { type: "string" }, name: { type: "string" } },
          required: ["name"],
          additionalProperties: false,
          description: "Without an id the function gets the first free one of the test case.",
        },
      },
      required: ["function"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_function",
    kind: "command",
    description:
      "Takes a function away. Refused while a Call function node of the test case calls it.",
    inputSchema: {
      type: "object",
      properties: { function: { type: "string" } },
      required: ["function"],
      additionalProperties: false,
    },
  },
  {
    name: "update_function",
    kind: "command",
    description: "Changes the name, the description, the pins or the measure of a function.",
    inputSchema: {
      type: "object",
      properties: {
        function: { type: "string" },
        changes: {
          type: "object",
          properties: {
            name: { type: "string" },
            description: { type: ["string", "null"] },
            inputs: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  id: {
                    type: "string",
                    description:
                      "Id of a node, pin, group, function, variable, parameter or screenshot.",
                  },
                  type: {
                    type: "string",
                    description:
                      "A type of the type system. A list or a map holds one scalar type; a map is written map<string,T> without spaces.",
                  },
                  description: { type: "string" },
                },
                required: ["id", "type"],
                additionalProperties: false,
                description: "A typed input or output of a function.",
              },
              description:
                "The inputs and outputs are the pins of the entry node, of the return nodes and of every call of the function. An edge to a pin that is gone goes with it.",
            },
            outputs: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  id: {
                    type: "string",
                    description:
                      "Id of a node, pin, group, function, variable, parameter or screenshot.",
                  },
                  type: {
                    type: "string",
                    description:
                      "A type of the type system. A list or a map holds one scalar type; a map is written map<string,T> without spaces.",
                  },
                  description: { type: "string" },
                },
                required: ["id", "type"],
                additionalProperties: false,
                description: "A typed input or output of a function.",
              },
            },
            measure: {
              anyOf: [
                {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    enabled: { type: "boolean" },
                    name: {
                      type: "string",
                      description:
                        "Name of the measure. Without it: the name of the node (its title, or its automatic name), of the group, of the function or of the graph.",
                    },
                    warning_ms: { type: "number" },
                    critical_ms: { type: "number" },
                    detail: {
                      type: "string",
                      enum: ["none", "basic", "web_vitals", "network", "full"],
                      description: "How much is collected inside a measured node.",
                    },
                    rollup: {
                      type: "string",
                      enum: ["wall_clock", "sum_of_children"],
                      description:
                        "For a scope with children: first child start to last child end, or the sum of the children.",
                    },
                    children: {
                      type: "boolean",
                      description: "False on a scope: measure the scope and not its single nodes.",
                    },
                    always_reported: {
                      type: "boolean",
                      description:
                        "The measure belongs to the stable set that the Nagios output prints.",
                    },
                  },
                  required: ["enabled"],
                },
                { type: "null" },
              ],
            },
          },
          additionalProperties: false,
          description:
            "A new value for each property to change; null takes an optional property away.",
        },
      },
      required: ["function", "changes"],
      additionalProperties: false,
    },
  },
  {
    name: "rename_function_pin",
    kind: "command",
    description:
      "Gives an input or an output of a function another id. The edges and the values of the pin follow it: on the entry node, on the return nodes and on every node that calls the function.",
    inputSchema: {
      type: "object",
      properties: {
        function: { type: "string" },
        side: { type: "string", enum: ["inputs", "outputs"] },
        pin: { type: "string", description: "The id the pin has now." },
        id: { type: "string" },
      },
      required: ["function", "side", "pin", "id"],
      additionalProperties: false,
    },
  },
  {
    name: "function_from_nodes",
    kind: "command",
    description:
      "Moves nodes into a new function and puts a node that calls it in their place. The edges that crossed the border of the nodes become the pins of the function. `created` is the id of the function, then the id of the calling node.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        nodes: { type: "array", items: { type: "string" } },
        function: {
          type: "object",
          properties: { id: { type: "string" }, name: { type: "string" } },
          required: ["name"],
          additionalProperties: false,
        },
      },
      required: ["graph", "nodes", "function"],
      additionalProperties: false,
    },
  },
  {
    name: "expand_function",
    kind: "command",
    description: "Puts a copy of the nodes of a function in the place of a node that calls it.",
    inputSchema: {
      type: "object",
      properties: {
        graph: {
          anyOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "event" },
                id: { type: "string", enum: ["main", "fail", "exit"] },
              },
              required: ["kind", "id"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { kind: { type: "string", const: "function" }, id: { type: "string" } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          ],
          description: "An event graph (main, fail, exit) or a function graph, by id.",
        },
        node: { type: "string" },
      },
      required: ["graph", "node"],
      additionalProperties: false,
    },
  },
  {
    name: "add_variable",
    kind: "command",
    description: "Adds a variable to the test case, or to the function that `function` names.",
    inputSchema: {
      type: "object",
      properties: {
        function: { type: "string" },
        variable: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description: "Id of a node, pin, group, function, variable, parameter or screenshot.",
            },
            type: {
              type: "string",
              description:
                "A type of the type system. A list or a map holds one scalar type; a map is written map<string,T> without spaces.",
            },
            default: {},
            description: { type: "string" },
          },
          required: ["name", "type"],
          additionalProperties: false,
        },
      },
      required: ["variable"],
      additionalProperties: false,
    },
  },
  {
    name: "update_variable",
    kind: "command",
    description: "Changes a variable of the test case, or of the function `function` names.",
    inputSchema: {
      type: "object",
      properties: {
        function: { type: "string" },
        variable: { type: "string", description: "The name of the variable." },
        changes: {
          type: "object",
          properties: {
            name: { type: "string" },
            type: { type: "string" },
            default: {},
            description: { type: ["string", "null"] },
          },
          additionalProperties: false,
          description:
            "A new value for each property to change; null takes `default` or `description` away (so a default of an `any` variable cannot be null). A new name follows into every node that uses it.",
        },
      },
      required: ["variable", "changes"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_variable",
    kind: "command",
    description: "Takes a variable away. Refused while a node uses it.",
    inputSchema: {
      type: "object",
      properties: { function: { type: "string" }, variable: { type: "string" } },
      required: ["variable"],
      additionalProperties: false,
    },
  },
  {
    name: "add_parameter",
    kind: "command",
    description: "Adds a parameter to the test case: a typed value that a run gets from outside.",
    inputSchema: {
      type: "object",
      properties: {
        parameter: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description: "Id of a node, pin, group, function, variable, parameter or screenshot.",
            },
            type: {
              type: "string",
              enum: [
                "boolean",
                "integer",
                "float",
                "string",
                "duration",
                "datetime",
                "secret",
                "file",
              ],
              description:
                "Types a parameter of the test case can have: the ones that can be typed by a person or sent by a server. A file is a file that the one who starts the run gives; a node reads it as a string, the path of the copy that the run keeps.",
            },
            default: {},
            description: { type: "string" },
          },
          required: ["name", "type"],
          additionalProperties: false,
          description:
            "A typed input of the whole test case. A secret has no default: its value is never in the file. A file has none either: it is given when the run starts.",
        },
      },
      required: ["parameter"],
      additionalProperties: false,
    },
  },
  {
    name: "update_parameter",
    kind: "command",
    description: "Changes a parameter of the test case.",
    inputSchema: {
      type: "object",
      properties: {
        parameter: { type: "string", description: "The name of the parameter." },
        changes: {
          type: "object",
          additionalProperties: false,
          properties: {
            type: {
              type: "string",
              enum: [
                "boolean",
                "integer",
                "float",
                "string",
                "duration",
                "datetime",
                "secret",
                "file",
              ],
              description:
                "Types a parameter of the test case can have: the ones that can be typed by a person or sent by a server. A file is a file that the one who starts the run gives; a node reads it as a string, the path of the copy that the run keeps.",
            },
            name: { type: "string" },
            default: {},
            description: { type: ["string", "null"] },
          },
        },
      },
      required: ["parameter", "changes"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_parameter",
    kind: "command",
    description: "Takes a parameter away. Refused while a node or the settings use it.",
    inputSchema: {
      type: "object",
      properties: { parameter: { type: "string" } },
      required: ["parameter"],
      additionalProperties: false,
    },
  },
  {
    name: "update_settings",
    kind: "command",
    description:
      "Changes the settings of the test case: the browser of a run (engine, viewport, device scale factor, locale, time zone, color scheme, certificate errors, user agent, HTTP credentials, page messages in the log), the run screenshots, the recordings of a run (video, network log, diagnostic trace: off, on_failure or always) and the defaults of the measures. Only the named settings change. The password of the HTTP credentials is the name of a secret parameter, never a value.",
    inputSchema: {
      type: "object",
      properties: {
        changes: {
          type: "object",
          properties: {
            browser: {
              type: "object",
              properties: {
                engine: { type: "string", enum: ["chromium", "firefox", "webkit"] },
                viewport: {
                  type: "object",
                  properties: { width: { type: "number" }, height: { type: "number" } },
                  required: ["width", "height"],
                  additionalProperties: false,
                },
                device_scale_factor: { type: "number" },
                locale: { type: "string" },
                timezone: { type: ["string", "null"] },
                color_scheme: { type: ["string", "null"], enum: ["light", "dark", null] },
                ignore_certificate_errors: {
                  anyOf: [
                    {
                      type: "boolean",
                      description:
                        "True: the certificates of the sites are not checked, for sites with a private authority. Missing: false.",
                    },
                    { type: "null" },
                  ],
                },
                user_agent: {
                  anyOf: [
                    {
                      type: "string",
                      description:
                        "The user agent the browser sends. Missing: the one of the browser, or of the device that web.emulate chooses.",
                    },
                    { type: "null" },
                  ],
                },
                http_credentials: {
                  anyOf: [
                    {
                      type: "object",
                      properties: {
                        username: { type: "string" },
                        password_parameter: {
                          type: "string",
                          description: "The name of a parameter of type secret.",
                        },
                        origin: {
                          type: "string",
                          description:
                            "Only this origin (scheme, host and port) gets the credentials. Missing: every site that asks.",
                        },
                      },
                      required: ["username", "password_parameter"],
                      additionalProperties: false,
                      description:
                        "A user name and a password for the sites that ask for HTTP authentication. The password is the value of a secret parameter of the test case, never written here.",
                    },
                    { type: "null" },
                  ],
                },
                log_page_messages: {
                  anyOf: [
                    {
                      type: "boolean",
                      description:
                        "True: the console messages and the errors of the pages are lines of the log of the run, up to a limit. Missing: false.",
                    },
                    { type: "null" },
                  ],
                },
              },
              additionalProperties: false,
              description:
                "New values for some settings of one part; null takes an optional setting away.",
            },
            screenshots: {
              type: "object",
              properties: {
                on_success: { type: "boolean" },
                on_failure: { type: "boolean" },
                definition: { type: "boolean" },
              },
              additionalProperties: false,
              description:
                "New values for some settings of one part; null takes an optional setting away.",
            },
            artifacts: {
              type: "object",
              properties: {
                video: { type: "string", enum: ["off", "on_failure", "always"] },
                network_log: { type: "string", enum: ["off", "on_failure", "always"] },
                diagnostic_trace: { type: "string", enum: ["off", "on_failure", "always"] },
              },
              additionalProperties: false,
              description:
                "New values for some settings of one part; null takes an optional setting away.",
            },
            measures: {
              type: "object",
              properties: {
                default_detail: {
                  type: "string",
                  enum: ["none", "basic", "web_vitals", "network", "full"],
                  description: "How much is collected inside a measured node.",
                },
                timing_source: { type: "string", enum: ["browser", "wall"] },
                declared_from_code: {
                  type: "boolean",
                  description:
                    "Read the measures declared in code nodes, so that the ones not reached are reported as not executed.",
                },
                warning_ms: { anyOf: [{ type: "number" }, { type: "null" }] },
                critical_ms: { anyOf: [{ type: "number" }, { type: "null" }] },
              },
              additionalProperties: false,
              description:
                "New values for some settings of one part; null takes an optional setting away.",
            },
          },
          additionalProperties: false,
          description:
            "The settings to change, by part. A part or a setting that is not named stays as it is.",
        },
      },
      required: ["changes"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_screenshot",
    kind: "command",
    description: "Takes the screenshot away, and `screenshot_id` from every node that names it.",
    inputSchema: {
      type: "object",
      properties: { screenshot: { type: "string" } },
      required: ["screenshot"],
      additionalProperties: false,
    },
  },
];
