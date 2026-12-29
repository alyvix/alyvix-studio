// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Generated from alyvix-alpha/alyvix/spec by packages/graph-model/scripts/generate.ts. Do not edit:
// run `npm run generate --workspace @alyvix/graph-model` after the specification changes.

import type { Schema } from "@cfworker/json-schema";
import type { Layout, NodeDescriptorFile, Testcase } from "./spec-types.js";

/** The schemas that validate the documents the model reads. */
export const specSchemas: readonly Schema[] = [
  {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://alyvix.com/spec/1/common.schema.json",
    title: "Definitions shared by the Alyvix schemas",
    $defs: {
      identifier: {
        description: "Id of a node, pin, group, function, variable, parameter or screenshot.",
        type: "string",
        pattern: "^[A-Za-z_][A-Za-z0-9_]*$",
        maxLength: 64,
      },
      uuid: {
        type: "string",
        pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
      },
      sha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
      formatVersion: {
        description: "Version of the file format. A reader refuses a number higher than its own.",
        type: "integer",
        minimum: 1,
      },
      utcDateTime: {
        description: "ISO 8601 in UTC, with milliseconds, for example 2026-12-03T08:15:30.250Z.",
        type: "string",
        pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,6})?Z$",
      },
      capability: {
        description: "What a node needs from the host that runs it.",
        enum: ["browser", "desktop", "network", "filesystem"],
      },
      dataType: {
        description:
          "A type of the type system. A list or a map holds one scalar type; a map is written map<string,T> without spaces.",
        type: "string",
        pattern:
          "^(?:(?:boolean|integer|float|string|duration|datetime|image|rect|point|locator|measure|secret|any)|list<(?:boolean|integer|float|string|duration|datetime|image|rect|point|locator|measure|secret|any)>|map<string,(?:boolean|integer|float|string|duration|datetime|image|rect|point|locator|measure|secret|any)>)$",
      },
      parameterType: {
        description:
          "Types a parameter of the test case can have: the ones that can be typed by a person or sent by a server. A file is a file that the one who starts the run gives; a node reads it as a string, the path of the copy that the run keeps.",
        enum: ["boolean", "integer", "float", "string", "duration", "datetime", "secret", "file"],
      },
      milliseconds: { type: "number", minimum: 0 },
      detailLevel: {
        description: "How much is collected inside a measured node.",
        enum: ["none", "basic", "web_vitals", "network", "full"],
      },
      timingSource: { enum: ["browser", "wall"] },
      rect: {
        description: "A rectangle in device pixels of an image.",
        type: "object",
        properties: {
          x: { type: "integer" },
          y: { type: "integer" },
          width: { type: "integer", minimum: 0 },
          height: { type: "integer", minimum: 0 },
        },
        required: ["x", "y", "width", "height"],
        additionalProperties: false,
      },
      measureSettings: {
        description:
          "Measure of a node, group, function or event graph. Missing limits come from the test case settings.",
        type: "object",
        properties: {
          enabled: { type: "boolean" },
          name: {
            description:
              "Name of the measure. Without it: the name of the node (its title, or its automatic name), of the group, of the function or of the graph.",
            type: "string",
            minLength: 1,
            maxLength: 200,
          },
          warning_ms: { $ref: "#/$defs/milliseconds" },
          critical_ms: { $ref: "#/$defs/milliseconds" },
          detail: { $ref: "#/$defs/detailLevel" },
          rollup: {
            description:
              "For a scope with children: first child start to last child end, or the sum of the children.",
            enum: ["wall_clock", "sum_of_children"],
          },
          children: {
            description: "False on a scope: measure the scope and not its single nodes.",
            type: "boolean",
          },
          always_reported: {
            description: "The measure belongs to the stable set that the Nagios output prints.",
            type: "boolean",
          },
        },
        required: ["enabled"],
        additionalProperties: false,
      },
      textMatch: {
        description: "A text to match: a plain string or a regular expression.",
        oneOf: [
          { type: "string" },
          {
            type: "object",
            properties: {
              pattern: { type: "string" },
              flags: { type: "string", pattern: "^[ims]*$" },
            },
            required: ["pattern"],
            additionalProperties: false,
          },
        ],
      },
      locator: {
        description:
          "How an element of a page is found. The field names are the ones of Alyvix 3, with one name per meaning.",
        type: "object",
        properties: {
          strategy: {
            enum: [
              "role",
              "text",
              "label",
              "placeholder",
              "alt",
              "title",
              "test_id",
              "css",
              "xpath",
              "frame",
            ],
          },
          role: { type: "string", minLength: 1 },
          name: {
            description:
              "Accessible name for role; the text itself for text, label, placeholder, alt and title.",
            $ref: "#/$defs/textMatch",
          },
          value: {
            description: "The selector for css, xpath and frame; the id for test_id.",
            type: "string",
            minLength: 1,
          },
          description: { $ref: "#/$defs/textMatch" },
          exact: { type: "boolean" },
          checked: { type: "boolean" },
          disabled: { type: "boolean" },
          selected: { type: "boolean" },
          expanded: { type: "boolean" },
          pressed: { type: "boolean" },
          include_hidden: { type: "boolean" },
          level: { type: "integer", minimum: 1 },
          visible: { type: "boolean" },
          has_text: { $ref: "#/$defs/textMatch" },
          has_not_text: { $ref: "#/$defs/textMatch" },
          has: { $ref: "#/$defs/locator" },
          has_not: { $ref: "#/$defs/locator" },
          and: { $ref: "#/$defs/locator" },
          or: { $ref: "#/$defs/locator" },
          nth: {
            description: "Index among the matches; a negative number counts from the end.",
            type: "integer",
          },
          frame: {
            description:
              "True when the matched element is a frame and the child locator is searched inside it.",
            type: "boolean",
          },
          locator: {
            description: "Child locator, searched inside this one.",
            $ref: "#/$defs/locator",
          },
          candidates: {
            description: "Other locators found for the same element, best first.",
            type: "array",
            items: {
              type: "object",
              properties: {
                locator: { $ref: "#/$defs/locator" },
                score: { type: "number", minimum: 0, maximum: 1 },
              },
              required: ["locator", "score"],
              additionalProperties: false,
            },
          },
        },
        required: ["strategy"],
        additionalProperties: false,
        allOf: [
          { if: { properties: { strategy: { const: "role" } } }, then: { required: ["role"] } },
          {
            if: {
              properties: { strategy: { enum: ["text", "label", "placeholder", "alt", "title"] } },
            },
            then: { required: ["name"] },
          },
          {
            if: { properties: { strategy: { enum: ["test_id", "css", "xpath", "frame"] } } },
            then: { required: ["value"] },
          },
          { if: { properties: { strategy: { const: "frame" } } }, then: { required: ["locator"] } },
        ],
      },
    },
  },
  {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://alyvix.com/spec/1/report.schema.json",
    title: "Files of an Alyvix report archive",
    description:
      "run is the content of run.json. span, step, value and log are one line of spans.jsonl, flow.jsonl, values.jsonl and log.jsonl. Times inside a run are microseconds from the start of the run, on the monotonic clock of the runtime.",
    $defs: {
      status: {
        description: "Result of a span, from best to worst, then the two that are not a result.",
        enum: ["ok", "warning", "critical", "failed", "timed_out", "not_executed"],
      },
      exit: {
        description: "Result of the whole run.",
        enum: ["ok", "warning", "critical", "failed"],
      },
      microseconds: { type: "integer", minimum: 0 },
      errorCode: {
        description: "A stable code, for example locator_not_found.",
        type: "string",
        pattern: "^[a-z][a-z0-9_]*$",
      },
      spanReference: {
        description:
          "The item of the definition a span belongs to. Stable across runs of the same definition.",
        type: "object",
        properties: {
          graph: {
            description: "main, fail, exit, or the id of a function.",
            $ref: "common.schema.json#/$defs/identifier",
          },
          node: { $ref: "common.schema.json#/$defs/identifier" },
          group: { $ref: "common.schema.json#/$defs/identifier" },
          detail: {
            description:
              "Name of a detail inside a node, for example a watched request or a measure declared in code.",
            type: "string",
            minLength: 1,
          },
        },
        additionalProperties: false,
      },
      run: {
        type: "object",
        properties: {
          testcase_name: {
            description:
              "Name of the test case when it ran: the file name without its extension, or the name stored by the server.",
            type: "string",
            minLength: 1,
            maxLength: 100,
          },
          hostname: { type: "string" },
          user: { description: "Operating system account that ran the test case.", type: "string" },
          runtime_version: { type: "string" },
          platform: { enum: ["windows", "linux", "macos"] },
          trigger: { description: "Who started the run.", enum: ["manual", "schedule", "editor"] },
          arguments: {
            description:
              'Parameters of the run by name. The value of a secret is never here: it is the string "***".',
            type: "object",
            propertyNames: { $ref: "common.schema.json#/$defs/identifier" },
          },
          started_at: { $ref: "common.schema.json#/$defs/utcDateTime" },
          utc_offset_minutes: {
            description: "Offset of the local time of the host from UTC when the run started.",
            type: "integer",
            minimum: -840,
            maximum: 840,
          },
          duration_us: { $ref: "#/$defs/microseconds" },
          exit: { $ref: "#/$defs/exit" },
          state: {
            description: "Nagios state derived from exit: 0 ok, 1 warning, 2 critical, 3 failed.",
            enum: [0, 1, 2, 3],
          },
          error_code: { $ref: "#/$defs/errorCode" },
          error_message: {
            description: "A message that is safe to show to a user.",
            type: "string",
          },
          browser: {
            type: "object",
            properties: {
              engine: { enum: ["chromium", "firefox", "webkit"] },
              version: { type: "string" },
              headless: { type: "boolean" },
              viewport: {
                type: "object",
                properties: {
                  width: { type: "integer", minimum: 1 },
                  height: { type: "integer", minimum: 1 },
                },
                required: ["width", "height"],
                additionalProperties: false,
              },
              device_scale_factor: { type: "number", exclusiveMinimum: 0 },
            },
            required: ["engine", "version", "headless", "viewport", "device_scale_factor"],
            additionalProperties: false,
          },
          videos: {
            description:
              "The videos that the report holds under artifacts/, in the order their pages opened, and when each began. Missing in a report without videos, and in a report of a runtime that does not write it.",
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              properties: {
                file: {
                  description: "The name of the file under artifacts/.",
                  type: "string",
                  pattern: "^video(-[0-9]{1,2})?\\.webm$",
                },
                start_us: {
                  description:
                    "When the video began, which is when the first picture of its page was taken, on the clock of the machine: microseconds from the start of the run.",
                  $ref: "#/$defs/microseconds",
                },
              },
              required: ["file", "start_us"],
              additionalProperties: false,
            },
          },
        },
        required: [
          "testcase_name",
          "hostname",
          "runtime_version",
          "platform",
          "trigger",
          "arguments",
          "started_at",
          "utc_offset_minutes",
          "duration_us",
          "exit",
          "state",
        ],
        additionalProperties: false,
      },
      span: {
        description:
          "One measured thing. Spans form a tree: run, event graphs, function calls and groups, nodes, details.",
        type: "object",
        properties: {
          span_id: {
            description: "Number of the span inside the run, in creation order, from 1.",
            type: "integer",
            minimum: 1,
          },
          parent_span_id: {
            description: "Null only for the run span.",
            type: ["integer", "null"],
            minimum: 1,
          },
          kind: { enum: ["run", "graph", "function_call", "group", "node", "detail"] },
          ref: { $ref: "#/$defs/spanReference" },
          name: { type: "string", minLength: 1 },
          iteration: {
            description: "Loop keys from the outermost loop inwards; empty outside loops.",
            type: "array",
            items: { type: ["integer", "string"] },
          },
          start_offset_us: { $ref: "#/$defs/microseconds" },
          wall_us: { $ref: "#/$defs/microseconds" },
          duration_us: {
            description: "The measure, on the clock named by timing_source.",
            $ref: "#/$defs/microseconds",
          },
          timing_source: { $ref: "common.schema.json#/$defs/timingSource" },
          status: { $ref: "#/$defs/status" },
          warning_ms: { $ref: "common.schema.json#/$defs/milliseconds" },
          critical_ms: { $ref: "common.schema.json#/$defs/milliseconds" },
          timeout_ms: { $ref: "common.schema.json#/$defs/milliseconds" },
          error_code: { $ref: "#/$defs/errorCode" },
          error_message: { type: "string" },
          attributes: {
            description:
              "Small typed extras: URL, locator text, metrics of a detail level. A vision search that ended writes found, true or false: a search of a given picture ends well also with nothing found. It also writes the best match score of its last look, from 0 to 1 and also when nothing was found: score and threshold for vision.find_image, score_<component id> for each image component of vision.object that was searched.",
            type: "object",
            additionalProperties: { type: ["string", "number", "boolean", "null"] },
          },
          screenshots: {
            description: "Frames of screenshots/run.axs taken for this span.",
            type: "object",
            properties: {
              on_success: { type: "integer", minimum: 0 },
              on_failure: { type: "integer", minimum: 0 },
              annotation: { type: "integer", minimum: 0 },
            },
            additionalProperties: false,
          },
        },
        required: ["span_id", "parent_span_id", "kind", "ref", "name", "iteration", "status"],
        additionalProperties: false,
        if: { properties: { status: { const: "not_executed" } } },
        else: {
          description: "A span that ran has its times.",
          required: ["start_offset_us", "wall_us", "duration_us", "timing_source"],
        },
      },
      step: {
        description:
          "One node that the flow of the run reached, measured or not. The steps are in the order they began: a replay of the run on the graph follows them.",
        type: "object",
        properties: {
          ref: {
            description: "The node: its graph and its id.",
            type: "object",
            properties: {
              graph: { $ref: "common.schema.json#/$defs/identifier" },
              node: { $ref: "common.schema.json#/$defs/identifier" },
            },
            required: ["graph", "node"],
            additionalProperties: false,
          },
          call_stack: {
            description:
              "The nodes that called the functions that lead here, outermost first. Missing for a node of an event graph.",
            type: "array",
            items: { $ref: "#/$defs/step/properties/ref" },
            minItems: 1,
          },
          iteration: {
            description: "Loop keys from the outermost loop inwards; empty outside loops.",
            type: "array",
            items: { type: ["integer", "string"] },
          },
          start_offset_us: { $ref: "#/$defs/microseconds" },
          unmeasured_us: {
            description:
              "For how long, in total, the clock of the run had stood still when the node began: the start of the browser, the screenshots, a run that a host held. start_offset_us + unmeasured_us is the start of the node on the clock of the machine, which is the clock of the videos of the run. Missing in a report of a runtime that does not write it.",
            $ref: "#/$defs/microseconds",
          },
          wall_us: {
            description:
              "How long the node ran, with the nodes it runs itself (the body of a loop, a called function). Missing when the run ended before the node did.",
            $ref: "#/$defs/microseconds",
          },
          status: {
            description:
              "How the node ended. The span of a measured node also knows the limits: its status is the last word.",
            enum: ["ok", "failed", "timed_out"],
          },
          span_id: {
            description: "The span of the node, when it is measured.",
            type: "integer",
            minimum: 1,
          },
        },
        required: ["ref", "iteration", "start_offset_us"],
        additionalProperties: false,
      },
      value: {
        description:
          "A value that changed during the run: a variable, an output shown in reports, a text that was read.",
        type: "object",
        properties: {
          offset_us: { $ref: "#/$defs/microseconds" },
          span_id: { type: "integer", minimum: 1 },
          kind: { enum: ["variable", "output", "text"] },
          name: { type: "string", minLength: 1 },
          type: { $ref: "common.schema.json#/$defs/dataType" },
          value: { description: 'The value. A secret is "***"; an image is never stored here.' },
          truncated: {
            description: "True when the value was cut at the size limit.",
            type: "boolean",
          },
        },
        required: ["offset_us", "span_id", "kind", "name", "type", "value"],
        additionalProperties: false,
      },
      log: {
        type: "object",
        properties: {
          offset_us: { $ref: "#/$defs/microseconds" },
          source: { enum: ["runtime", "browser_console", "user"] },
          level: { enum: ["debug", "info", "warning", "error"] },
          message: { type: "string" },
          span_id: { type: "integer", minimum: 1 },
        },
        required: ["offset_us", "source", "level", "message"],
        additionalProperties: false,
      },
    },
  },
  {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://alyvix.com/spec/1/testcase.schema.json",
    title: "testcase.json: the logic of an Alyvix test case",
    description:
      "Graphs, nodes, edges, variables, parameters and settings. Nothing in this file is about drawing: positions are in layout.json. What a node type accepts in inputs and config is said by its descriptor, not by this schema.",
    type: "object",
    properties: {
      format: {
        description: "The same number as in manifest.json.",
        $ref: "common.schema.json#/$defs/formatVersion",
      },
      settings: { $ref: "#/$defs/settings" },
      parameters: { type: "array", items: { $ref: "#/$defs/parameter" } },
      variables: { type: "array", items: { $ref: "#/$defs/variable" } },
      graphs: {
        description:
          "The three event graphs. main runs first, fail after an unhandled failure, exit always.",
        type: "object",
        properties: {
          main: { $ref: "#/$defs/graph" },
          fail: { $ref: "#/$defs/graph" },
          exit: { $ref: "#/$defs/graph" },
        },
        required: ["main", "fail", "exit"],
        additionalProperties: false,
      },
      functions: {
        description: "Reusable graphs, by id.",
        type: "object",
        propertyNames: { $ref: "common.schema.json#/$defs/identifier" },
        additionalProperties: { $ref: "#/$defs/function" },
      },
    },
    required: ["format", "settings", "parameters", "variables", "graphs", "functions"],
    additionalProperties: false,
    $defs: {
      artifactPolicy: { enum: ["off", "on_failure", "always"] },
      settings: {
        type: "object",
        properties: {
          browser: {
            type: "object",
            properties: {
              engine: { enum: ["chromium", "firefox", "webkit"] },
              viewport: {
                type: "object",
                properties: {
                  width: { type: "integer", minimum: 1 },
                  height: { type: "integer", minimum: 1 },
                },
                required: ["width", "height"],
                additionalProperties: false,
              },
              device_scale_factor: { type: "number", exclusiveMinimum: 0 },
              locale: { type: "string", minLength: 2 },
              timezone: { type: "string", minLength: 1 },
              color_scheme: { enum: ["light", "dark"] },
              ignore_certificate_errors: {
                description:
                  "True: the certificates of the sites are not checked, for sites with a private authority. Missing: false.",
                type: "boolean",
              },
              user_agent: {
                description:
                  "The user agent the browser sends. Missing: the one of the browser, or of the device that web.emulate chooses.",
                type: "string",
                minLength: 1,
              },
              http_credentials: {
                description:
                  "A user name and a password for the sites that ask for HTTP authentication. The password is the value of a secret parameter of the test case, never written here.",
                type: "object",
                properties: {
                  username: { type: "string", minLength: 1 },
                  password_parameter: {
                    description: "The name of a parameter of type secret.",
                    $ref: "common.schema.json#/$defs/identifier",
                  },
                  origin: {
                    description:
                      "Only this origin (scheme, host and port) gets the credentials. Missing: every site that asks.",
                    type: "string",
                    minLength: 1,
                  },
                },
                required: ["username", "password_parameter"],
                additionalProperties: false,
              },
              log_page_messages: {
                description:
                  "True: the console messages and the errors of the pages are lines of the log of the run, up to a limit. Missing: false.",
                type: "boolean",
              },
            },
            required: ["engine", "viewport", "device_scale_factor", "locale"],
            additionalProperties: false,
          },
          screenshots: {
            type: "object",
            properties: {
              on_success: { type: "boolean" },
              on_failure: { type: "boolean" },
              definition: { type: "boolean" },
            },
            required: ["on_success", "on_failure", "definition"],
            additionalProperties: false,
          },
          artifacts: {
            type: "object",
            properties: {
              video: { $ref: "#/$defs/artifactPolicy" },
              network_log: { $ref: "#/$defs/artifactPolicy" },
              diagnostic_trace: { $ref: "#/$defs/artifactPolicy" },
            },
            required: ["video", "network_log", "diagnostic_trace"],
            additionalProperties: false,
          },
          measures: {
            type: "object",
            properties: {
              default_detail: { $ref: "common.schema.json#/$defs/detailLevel" },
              timing_source: { $ref: "common.schema.json#/$defs/timingSource" },
              declared_from_code: {
                description:
                  "Read the measures declared in code nodes, so that the ones not reached are reported as not executed.",
                type: "boolean",
              },
              warning_ms: { $ref: "common.schema.json#/$defs/milliseconds" },
              critical_ms: { $ref: "common.schema.json#/$defs/milliseconds" },
            },
            required: ["default_detail", "timing_source", "declared_from_code"],
            additionalProperties: false,
          },
        },
        required: ["browser", "screenshots", "artifacts", "measures"],
        additionalProperties: false,
      },
      parameter: {
        description:
          "A typed input of the whole test case. A secret has no default: its value is never in the file. A file has none either: it is given when the run starts.",
        type: "object",
        properties: {
          name: { $ref: "common.schema.json#/$defs/identifier" },
          type: { $ref: "common.schema.json#/$defs/parameterType" },
          default: {},
          description: { type: "string" },
        },
        required: ["name", "type"],
        additionalProperties: false,
        if: { properties: { type: { enum: ["secret", "file"] } } },
        then: { properties: { default: false } },
      },
      variable: {
        type: "object",
        properties: {
          name: { $ref: "common.schema.json#/$defs/identifier" },
          type: { $ref: "common.schema.json#/$defs/dataType" },
          default: {},
          description: { type: "string" },
        },
        required: ["name", "type"],
        additionalProperties: false,
      },
      pinDefinition: {
        description: "A typed input or output of a function.",
        type: "object",
        properties: {
          id: { $ref: "common.schema.json#/$defs/identifier" },
          type: { $ref: "common.schema.json#/$defs/dataType" },
          description: { type: "string" },
        },
        required: ["id", "type"],
        additionalProperties: false,
      },
      inputSource: {
        description: "Where a data input takes its value when no data edge feeds it.",
        oneOf: [
          {
            description: "A literal.",
            type: "object",
            properties: { value: {} },
            required: ["value"],
            additionalProperties: false,
          },
          {
            description: "A parameter of the test case.",
            type: "object",
            properties: { param: { $ref: "common.schema.json#/$defs/identifier" } },
            required: ["param"],
            additionalProperties: false,
          },
          {
            description: "A variable.",
            type: "object",
            properties: { var: { $ref: "common.schema.json#/$defs/identifier" } },
            required: ["var"],
            additionalProperties: false,
          },
          {
            description:
              "A string template with ${name} places. Only text: logic belongs to nodes.",
            type: "object",
            properties: { expr: { type: "string" } },
            required: ["expr"],
            additionalProperties: false,
          },
        ],
      },
      node: {
        type: "object",
        properties: {
          id: { $ref: "common.schema.json#/$defs/identifier" },
          type: {
            description: "Id of the node descriptor, for example web.click.",
            type: "string",
            pattern: "^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$",
          },
          version: {
            description: "Version of the descriptor the node was saved with. Missing means 1.",
            type: "integer",
            minimum: 1,
          },
          title: {
            description:
              'Name chosen by the user. Without it the node has an automatic name: the name of the function it calls, or the title of its type, then the number of its id (n7 gives "Click 7"; an id of another form is taken whole).',
            type: "string",
            maxLength: 200,
          },
          inputs: {
            description: "Data inputs that are not fed by an edge, by pin id.",
            type: "object",
            propertyNames: { $ref: "common.schema.json#/$defs/identifier" },
            additionalProperties: { $ref: "#/$defs/inputSource" },
          },
          config: {
            description:
              "Fixed settings of the node that are not pins. Their names and types are in the descriptor of the node type.",
            type: "object",
          },
          measure: { $ref: "common.schema.json#/$defs/measureSettings" },
          timeout_ms: {
            description:
              "Longest wait of the node. On a flow.call_function node it is the time budget of the whole call.",
            type: "integer",
            minimum: 0,
          },
          on_failure: {
            description:
              'What happens on a failure when the "on failure" output is not connected. Missing means break.',
            enum: ["break", "continue"],
          },
          screenshot_id: {
            description:
              "Definition screenshot of the node, an id of assets/screenshots/index.json.",
            $ref: "common.schema.json#/$defs/identifier",
          },
          screenshots: {
            description:
              "Run screenshots of this node, when they differ from the test case settings.",
            type: "object",
            properties: { on_success: { type: "boolean" }, on_failure: { type: "boolean" } },
            additionalProperties: false,
          },
        },
        required: ["id", "type"],
        additionalProperties: false,
      },
      pinReference: {
        description: "A pin of a node: [node id, pin id].",
        type: "array",
        prefixItems: [
          { $ref: "common.schema.json#/$defs/identifier" },
          { $ref: "common.schema.json#/$defs/identifier" },
        ],
        items: false,
        minItems: 2,
      },
      edge: {
        description:
          "From an output pin to an input pin. An execution output has one edge; a data input has one source.",
        type: "object",
        properties: {
          kind: { enum: ["exec", "data"] },
          from: { $ref: "#/$defs/pinReference" },
          to: { $ref: "#/$defs/pinReference" },
        },
        required: ["kind", "from", "to"],
        additionalProperties: false,
      },
      group: {
        description:
          "A named box around nodes and other groups of one graph. It does not change the execution.",
        type: "object",
        properties: {
          id: { $ref: "common.schema.json#/$defs/identifier" },
          name: { type: "string", minLength: 1, maxLength: 200 },
          parent: {
            description:
              "The group of the same graph that this group lies in. Missing: the group lies in no other group.",
            $ref: "common.schema.json#/$defs/identifier",
          },
          nodes: {
            description:
              "The nodes that lie in the group itself, not those of the groups inside it. It may be empty.",
            type: "array",
            items: { $ref: "common.schema.json#/$defs/identifier" },
            uniqueItems: true,
          },
          measure: { $ref: "common.schema.json#/$defs/measureSettings" },
          budget_ms: {
            description:
              "Time budget of the whole group; each node inside, also in a group inside it, gets what is left of it.",
            type: "integer",
            minimum: 0,
          },
        },
        required: ["id", "name", "nodes"],
        additionalProperties: false,
      },
      graph: {
        type: "object",
        properties: {
          nodes: { type: "array", items: { $ref: "#/$defs/node" } },
          edges: { type: "array", items: { $ref: "#/$defs/edge" } },
          groups: { type: "array", items: { $ref: "#/$defs/group" } },
          measure: { $ref: "common.schema.json#/$defs/measureSettings" },
        },
        required: ["nodes", "edges"],
        additionalProperties: false,
      },
      function: {
        description:
          "A graph with typed inputs and outputs. The outputs of its flow.function_entry node are the inputs; the inputs of its flow.return nodes are the outputs.",
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 200 },
          description: { type: "string" },
          inputs: { type: "array", items: { $ref: "#/$defs/pinDefinition" } },
          outputs: { type: "array", items: { $ref: "#/$defs/pinDefinition" } },
          variables: {
            description: "Variables with function scope.",
            type: "array",
            items: { $ref: "#/$defs/variable" },
          },
          nodes: { type: "array", items: { $ref: "#/$defs/node" } },
          edges: { type: "array", items: { $ref: "#/$defs/edge" } },
          groups: { type: "array", items: { $ref: "#/$defs/group" } },
          measure: { $ref: "common.schema.json#/$defs/measureSettings" },
        },
        required: ["name", "inputs", "outputs", "nodes", "edges"],
        additionalProperties: false,
      },
    },
  },
  {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://alyvix.com/spec/1/layout.schema.json",
    title: "layout.json: how the editor draws a test case",
    description:
      "Only for the editor. The runtime never reads this file, and a change here never changes what runs. A node or group without an entry is placed by the automatic layout.",
    type: "object",
    properties: {
      format: { $ref: "common.schema.json#/$defs/formatVersion" },
      graphs: {
        description: "Layout of the event graphs, by graph id.",
        type: "object",
        properties: {
          main: { $ref: "#/$defs/graphLayout" },
          fail: { $ref: "#/$defs/graphLayout" },
          exit: { $ref: "#/$defs/graphLayout" },
        },
        additionalProperties: false,
      },
      functions: {
        description: "Layout of the function graphs, by function id.",
        type: "object",
        propertyNames: { $ref: "common.schema.json#/$defs/identifier" },
        additionalProperties: { $ref: "#/$defs/graphLayout" },
      },
    },
    required: ["format", "graphs", "functions"],
    additionalProperties: false,
    $defs: {
      orientation: {
        description: "Direction of the execution flow: top to bottom, or left to right.",
        enum: ["vertical", "horizontal"],
      },
      held: {
        description: "Pixels for each side of a group. A side without a number has none.",
        type: "object",
        properties: {
          left: { type: "number", exclusiveMinimum: 0 },
          top: { type: "number", exclusiveMinimum: 0 },
          right: { type: "number", exclusiveMinimum: 0 },
          bottom: { type: "number", exclusiveMinimum: 0 },
        },
        additionalProperties: false,
      },
      graphLayout: {
        type: "object",
        properties: {
          orientation: { $ref: "#/$defs/orientation" },
          viewport: {
            description: "Last position and zoom of the canvas.",
            type: "object",
            properties: {
              x: { type: "number" },
              y: { type: "number" },
              zoom: { type: "number", exclusiveMinimum: 0 },
            },
            required: ["x", "y", "zoom"],
            additionalProperties: false,
          },
          nodes: {
            type: "object",
            propertyNames: { $ref: "common.schema.json#/$defs/identifier" },
            additionalProperties: {
              type: "object",
              properties: {
                x: { type: "number" },
                y: { type: "number" },
                orientation: {
                  description: "Only when the node differs from its graph.",
                  $ref: "#/$defs/orientation",
                },
                width: {
                  description: "For nodes the user can resize, such as comment boxes.",
                  type: "number",
                  exclusiveMinimum: 0,
                },
                height: { type: "number", exclusiveMinimum: 0 },
              },
              required: ["x", "y"],
              additionalProperties: false,
            },
          },
          groups: {
            type: "object",
            propertyNames: { $ref: "common.schema.json#/$defs/identifier" },
            additionalProperties: {
              type: "object",
              properties: {
                collapsed: { type: "boolean" },
                color: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
                held: {
                  description:
                    "Only while the group is collapsed. When it closed, the boxes on a side of it came closer; where a box that did not move was in their way, they stayed behind by this many pixels. Opening the group pushes them that much less far, so they end where they were.",
                  $ref: "#/$defs/held",
                },
                held_around: {
                  description:
                    "Only while the group is collapsed. What held is for the group itself, each item is for one group around it, from the nearest one outwards: how far the boxes on each side of that group stayed behind when this group closed.",
                  type: "array",
                  items: { $ref: "#/$defs/held" },
                },
              },
              required: ["collapsed"],
              additionalProperties: false,
            },
          },
        },
        required: ["orientation", "nodes"],
        additionalProperties: false,
      },
    },
  },
  {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://alyvix.com/spec/1/node-descriptor.schema.json",
    title: "Descriptors of Alyvix node types",
    description:
      "A file of alyvix/spec/nodes holds the descriptors of one category. The editor palette and property panel, the dispatch table of the runtime, the graph validation, the script converter and the assistant tools all read these descriptors, so a new node type needs no new editor code.",
    type: "object",
    properties: {
      category: { $ref: "#/$defs/category" },
      nodes: { type: "array", items: { $ref: "#/$defs/descriptor" }, minItems: 1 },
    },
    required: ["category", "nodes"],
    additionalProperties: false,
    $defs: {
      category: {
        description: "Decides the color and the icon of a node.",
        enum: ["web", "vision", "flow", "data", "perf", "code", "util"],
      },
      pinType: {
        description:
          "A type of the type system, or a type variable (one capital letter) that the editor resolves from the connected pins: T, list<T>, map<string,T>.",
        type: "string",
        pattern:
          "^(?:[A-Z]|list<[A-Z]>|map<string,[A-Z]>|(?:boolean|integer|float|string|duration|datetime|image|rect|point|locator|measure|secret|any)|list<(?:boolean|integer|float|string|duration|datetime|image|rect|point|locator|measure|secret|any)>|map<string,(?:boolean|integer|float|string|duration|datetime|image|rect|point|locator|measure|secret|any)>)$",
      },
      widget: {
        description:
          "Editor shown for the literal value of an input that is not connected. Missing: the default editor of the type.",
        enum: [
          "text",
          "multiline",
          "enum",
          "url",
          "key",
          "key_modifiers",
          "locator",
          "pattern",
          "javascript",
          "json",
          "file",
          "duration",
        ],
      },
      dataPin: {
        type: "object",
        properties: {
          id: { $ref: "common.schema.json#/$defs/identifier" },
          type: { $ref: "#/$defs/pinType" },
          title: { type: "string", minLength: 1 },
          description: { type: "string" },
          widget: { $ref: "#/$defs/widget" },
          values: {
            description: "The allowed values, for the enum widget.",
            type: "array",
            items: { type: "string" },
            minItems: 1,
            uniqueItems: true,
          },
          default: {
            description:
              "Literal used when the input has no edge and no source. An input without a default must be given.",
          },
          optional: {
            description: "True when the input may stay empty although it has no default.",
            type: "boolean",
          },
          advanced: {
            description: "Hidden in the node body until the user opens the advanced part.",
            type: "boolean",
          },
        },
        required: ["id", "type"],
        additionalProperties: false,
        if: { properties: { widget: { const: "enum" } }, required: ["widget"] },
        then: { required: ["values"] },
        else: { properties: { values: false } },
      },
      typeBinding: {
        type: "object",
        properties: {
          from: {
            description:
              "variable: the type of the variable whose name is in the config property (a variable of the function that holds the node, else of the test case). parameter: the type of the parameter of the test case whose name is in the config property. config: the config property holds the type itself.",
            enum: ["variable", "parameter", "config"],
          },
          config: { description: "Name of a property of the node config.", type: "string" },
        },
        required: ["from", "config"],
        additionalProperties: false,
      },
      dynamicPinRule: {
        description:
          "Pins of a node that come from the test case. A rule that finds nothing (a missing config property, a function that does not exist) gives no pin. A pin of a rule must not have the id of another pin of the same side.",
        type: "object",
        properties: {
          as: {
            description: "The side of the node that gets the pins.",
            enum: ["data_inputs", "data_outputs", "exec_outputs"],
          },
          from: {
            description:
              "config_count: the config property is a whole number N; one pin for each index from 0 to N - 1. config_items: the config property is a list; one pin for each item after the first `skip` items, or with `where` for each of those items that holds its values. config_pins: the config property is a list of pin definitions (id, type, optional description and optional flag); the pins are those. function_inputs, function_outputs: the inputs or outputs declared by a function: the one whose id is in the config property, or without `config` the function whose graph holds the node. template_names: one pin for each different ${name} in the literal value of the data input `input`, in the order of their first place; the id of the pin is the name. The input has no such pins when its value is not a literal.",
            enum: [
              "config_count",
              "config_items",
              "config_pins",
              "function_inputs",
              "function_outputs",
              "template_names",
            ],
          },
          config: { description: "Name of a property of the node config.", type: "string" },
          input: { $ref: "common.schema.json#/$defs/identifier" },
          skip: { type: "integer", minimum: 1 },
          where: {
            description:
              "Only the items that hold these values give a pin: an item that is an object and has every property written here with the same value. A value is a text, a boolean, or an object of texts and booleans that is compared in the same way, property by property.",
            type: "object",
            minProperties: 1,
            additionalProperties: {
              anyOf: [
                { type: ["string", "boolean"] },
                {
                  type: "object",
                  minProperties: 1,
                  additionalProperties: { type: ["string", "boolean"] },
                },
              ],
            },
          },
          id: {
            description:
              "Id of each pin. {index} is the position from 0 (in the whole list, for config_items); {item} is the item of a list of strings; {name of a property} is that property of an item that is an object.",
            type: "string",
            pattern: "^[A-Za-z_{][A-Za-z0-9_{}]*$",
          },
          title: {
            description: "Label of each pin, with the same places as `id`. Missing: the id.",
            type: "string",
            minLength: 1,
          },
          type: { $ref: "#/$defs/pinType" },
        },
        required: ["as", "from"],
        additionalProperties: false,
        allOf: [
          {
            if: { properties: { from: { enum: ["config_count", "config_items"] } } },
            then: { required: ["config", "id"] },
            else: { properties: { id: false, title: false } },
          },
          {
            if: { properties: { from: { const: "config_items" } } },
            else: { properties: { skip: false, where: false } },
          },
          {
            if: { properties: { from: { const: "config_pins" } } },
            then: { required: ["config"] },
          },
          {
            if: { properties: { from: { const: "template_names" } } },
            then: { required: ["input"], properties: { as: { const: "data_inputs" } } },
            else: { properties: { input: false } },
          },
          {
            if: {
              properties: {
                from: { enum: ["config_pins", "function_inputs", "function_outputs"] },
              },
            },
            then: { properties: { type: false, as: { enum: ["data_inputs", "data_outputs"] } } },
          },
          {
            if: {
              properties: {
                from: { enum: ["config_count", "config_items", "template_names"] },
                as: { enum: ["data_inputs", "data_outputs"] },
              },
            },
            then: { required: ["type"] },
          },
          {
            if: { properties: { as: { const: "exec_outputs" } } },
            then: { properties: { type: false } },
          },
        ],
      },
      descriptor: {
        type: "object",
        properties: {
          id: {
            description: "The type written in the node of a test case, for example web.click.",
            type: "string",
            pattern: "^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$",
          },
          version: {
            description:
              "Raised when the pins or the config of the type change. The runtime keeps a migration for each step.",
            type: "integer",
            minimum: 1,
          },
          title: { type: "string", minLength: 1 },
          description: {
            description: "One sentence, shown in the palette and given to the assistant.",
            type: "string",
            minLength: 1,
          },
          capabilities: {
            description: "What the node needs from the host that runs it.",
            type: "array",
            items: { $ref: "common.schema.json#/$defs/capability" },
            uniqueItems: true,
          },
          exec: {
            description:
              "Execution pins. A node without this property is pure: it runs when a node that needs its outputs runs.",
            type: "object",
            properties: {
              inputs: {
                type: "array",
                items: { $ref: "common.schema.json#/$defs/identifier" },
                uniqueItems: true,
              },
              outputs: {
                description:
                  "An output named on_failure means the node can fail and the failure can be handled there.",
                type: "array",
                items: { $ref: "common.schema.json#/$defs/identifier" },
                uniqueItems: true,
              },
            },
            required: ["inputs", "outputs"],
            additionalProperties: false,
          },
          data_inputs: { type: "array", items: { $ref: "#/$defs/dataPin" } },
          data_outputs: { type: "array", items: { $ref: "#/$defs/dataPin" } },
          type_variables: {
            description:
              "Limits a type variable of the pins to some types. A variable that is not listed takes any type.",
            type: "object",
            propertyNames: { pattern: "^[A-Z]$" },
            additionalProperties: {
              type: "array",
              items: { $ref: "common.schema.json#/$defs/dataType" },
              minItems: 1,
              uniqueItems: true,
            },
          },
          type_bindings: {
            description: "A type variable that the test case decides, not the connected pins.",
            type: "object",
            propertyNames: { pattern: "^[A-Z]$" },
            additionalProperties: { $ref: "#/$defs/typeBinding" },
          },
          dynamic_pins: {
            description:
              "Pins that are not listed above because they depend on the test case. Each rule gives pins of one side; the pins follow the listed ones, in the order of the rules.",
            type: "array",
            items: { $ref: "#/$defs/dynamicPinRule" },
            minItems: 1,
          },
          config_schema: {
            description:
              "JSON Schema of the config object of the node: fixed settings that are not pins. Missing: the node has no config.",
            type: "object",
            properties: {
              type: { const: "object" },
              properties: { type: "object" },
              required: { type: "array", items: { type: "string" } },
              additionalProperties: { const: false },
            },
            required: ["type", "properties", "additionalProperties"],
          },
          measurable: {
            description: "The node can be a measure and has a measure data output.",
            type: "boolean",
          },
          screenshot: {
            description: "The node can have a definition screenshot and run screenshots.",
            type: "boolean",
          },
          timeout: { description: "The node waits and takes timeout_ms.", type: "boolean" },
          editor_only: { description: "The runtime ignores the node.", type: "boolean" },
        },
        required: [
          "id",
          "version",
          "title",
          "description",
          "capabilities",
          "data_inputs",
          "data_outputs",
        ],
        additionalProperties: false,
      },
    },
  },
  {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://alyvix.com/spec/1/screenshots-index.schema.json",
    title: "assets/screenshots/index.json: the definition screenshots of a test case",
    description:
      "A node names its screenshot with screenshot_id. This file says in which store and frame the picture is, and how it was captured.",
    type: "object",
    properties: {
      format: { $ref: "common.schema.json#/$defs/formatVersion" },
      screenshots: { type: "array", items: { $ref: "#/$defs/screenshot" } },
    },
    required: ["format", "screenshots"],
    additionalProperties: false,
    $defs: {
      screenshot: {
        type: "object",
        properties: {
          id: { $ref: "common.schema.json#/$defs/identifier" },
          store: {
            description: "File name of the screenshot store, in the same folder.",
            type: "string",
            pattern: "^[A-Za-z0-9_-]+\\.axs$",
          },
          frame: { description: "Index of the frame in the store.", type: "integer", minimum: 0 },
          width: { type: "integer", minimum: 1 },
          height: { type: "integer", minimum: 1 },
          control_rect: {
            description:
              "Where the control of the node is in the picture, when the node acts on one element.",
            $ref: "common.schema.json#/$defs/rect",
          },
          captured_at: { $ref: "common.schema.json#/$defs/utcDateTime" },
          context: { $ref: "#/$defs/captureContext" },
        },
        required: ["id", "store", "frame", "width", "height", "context"],
        additionalProperties: false,
      },
      captureContext: {
        description:
          "What must be the same at run time for a vision node to find what was drawn on this picture.",
        type: "object",
        properties: {
          viewport: {
            type: "object",
            properties: {
              width: { type: "integer", minimum: 1 },
              height: { type: "integer", minimum: 1 },
            },
            required: ["width", "height"],
            additionalProperties: false,
          },
          device_scale_factor: { type: "number", exclusiveMinimum: 0 },
          browser_engine: { enum: ["chromium", "firefox", "webkit"] },
          browser_version: { type: "string" },
          color_scheme: { enum: ["light", "dark"] },
          locale: { type: "string" },
          operating_system: { enum: ["windows", "linux", "macos"] },
          font_rendering: {
            description:
              "Family of text rasterisation, for example directwrite, freetype, coretext.",
            type: "string",
          },
        },
        required: [
          "viewport",
          "device_scale_factor",
          "browser_engine",
          "color_scheme",
          "locale",
          "operating_system",
          "font_rendering",
        ],
        additionalProperties: false,
      },
    },
  },
  {
    $id: "https://alyvix.com/spec/1/report-content.schema.json",
    description:
      "Only for a report: what the run did. The lists are the lines of the entries of the file, empty for an entry it does not have.",
    type: "object",
    properties: {
      run: { $ref: "report.schema.json#/$defs/run" },
      spans: { type: "array", items: { $ref: "report.schema.json#/$defs/span" } },
      flow: { type: "array", items: { $ref: "report.schema.json#/$defs/step" } },
      values: { type: "array", items: { $ref: "report.schema.json#/$defs/value" } },
      log: { type: "array", items: { $ref: "report.schema.json#/$defs/log" } },
      artifacts: {
        description: "The file names of the artifacts of the run, for example video.webm.",
        type: "array",
        items: { type: "string" },
      },
      pictures: {
        description: "True when the report holds the screenshots of the run.",
        type: "boolean",
      },
    },
    required: ["run", "spans", "flow", "values", "log", "artifacts", "pictures"],
    additionalProperties: false,
  },
];

/** The scalar types of the type system; lists and maps hold one of them. */
export const scalarTypes: readonly string[] = [
  "boolean",
  "integer",
  "float",
  "string",
  "duration",
  "datetime",
  "image",
  "rect",
  "point",
  "locator",
  "measure",
  "secret",
  "any",
];

/** The node types described in spec/nodes. */
export type BuiltinNodeType =
  | "code.python"
  | "code.script"
  | "data.get_variable"
  | "data.set_variable"
  | "data.get_parameter"
  | "data.literal"
  | "data.make_list"
  | "data.make_map"
  | "list.get"
  | "list.append"
  | "list.length"
  | "map.get"
  | "map.keys"
  | "string.format"
  | "string.concat"
  | "string.replace"
  | "string.split"
  | "string.regex_match"
  | "string.regex_extract"
  | "string.length"
  | "math.add"
  | "math.sub"
  | "math.mul"
  | "math.min"
  | "math.max"
  | "math.div"
  | "math.mod"
  | "math.round"
  | "compare.eq"
  | "compare.ne"
  | "compare.lt"
  | "compare.le"
  | "compare.gt"
  | "compare.ge"
  | "logic.and"
  | "logic.or"
  | "logic.not"
  | "convert.to_string"
  | "convert.to_integer"
  | "convert.to_float"
  | "convert.to_boolean"
  | "json.parse"
  | "json.get"
  | "time.now"
  | "time.format"
  | "random.integer"
  | "random.string"
  | "flow.start"
  | "flow.function_entry"
  | "flow.return"
  | "flow.call_function"
  | "flow.if"
  | "flow.switch"
  | "flow.sequence"
  | "flow.for_each"
  | "flow.for_range"
  | "flow.while"
  | "flow.break_loop"
  | "flow.try"
  | "flow.fail"
  | "flow.delay"
  | "flow.comment"
  | "flow.reroute"
  | "flow.reroute_exec"
  | "perf.scope_begin"
  | "perf.scope_end"
  | "perf.get_measure"
  | "perf.assert"
  | "perf.watch_request"
  | "util.log"
  | "util.set_output"
  | "util.reveal_secret"
  | "vision.object"
  | "vision.find_image"
  | "vision.find_rectangles"
  | "vision.read_text"
  | "vision.click_at"
  | "vision.move_to"
  | "vision.drag"
  | "vision.type_keys"
  | "web.goto"
  | "web.expect_url"
  | "web.click"
  | "web.dblclick"
  | "web.hover"
  | "web.fill"
  | "web.type"
  | "web.press"
  | "web.check"
  | "web.uncheck"
  | "web.select"
  | "web.wait_for"
  | "web.assert_visible"
  | "web.assert_text"
  | "web.assert_value"
  | "web.assert_checked"
  | "web.assert_snapshot"
  | "web.reload"
  | "web.back"
  | "web.forward"
  | "web.get_text"
  | "web.get_value"
  | "web.get_attribute"
  | "web.count"
  | "web.screenshot"
  | "web.upload_file"
  | "web.download"
  | "web.evaluate"
  | "web.new_page"
  | "web.switch_page"
  | "web.close_page"
  | "web.close_browser"
  | "web.set_viewport"
  | "web.emulate"
  | "web.dialog"
  | "web.drag_and_drop"
  | "web.scroll"
  | "web.focus"
  | "web.request"
  | "web.totp"
  | "web.assert_state"
  | "web.assert_count"
  | "web.assert_property"
  | "web.assert_js_property"
  | "web.assert_values"
  | "web.assert_page"
  | "web.get_state"
  | "web.get_html"
  | "web.get_page"
  | "web.get_box"
  | "web.get_texts"
  | "web.tap"
  | "web.clear"
  | "web.blur"
  | "web.select_text"
  | "web.dispatch_event"
  | "web.set_checked"
  | "web.drop"
  | "web.key"
  | "web.insert_text"
  | "web.mouse"
  | "web.wait_for_load"
  | "web.wait_for_function"
  | "web.wait_for_request"
  | "web.wait_for_message"
  | "web.wait_for_event"
  | "web.get_cookies"
  | "web.add_cookie"
  | "web.clear_cookies"
  | "web.save_storage_state"
  | "web.load_storage_state"
  | "web.get_storage"
  | "web.set_storage"
  | "web.clear_storage"
  | "web.set_geolocation"
  | "web.set_permissions"
  | "web.set_offline"
  | "web.set_headers"
  | "web.emulate_media"
  | "web.route"
  | "web.unroute"
  | "web.route_from_har"
  | "web.route_web_socket"
  | "web.add_script"
  | "web.add_style"
  | "web.set_content"
  | "web.pdf"
  | "web.clock"
  | "web.handle_overlay";

/** The files of spec/nodes, in the order of their names: each holds the descriptors of one category. */
export const builtinNodeFiles: readonly NodeDescriptorFile[] = [
  {
    category: "code",
    nodes: [
      {
        id: "code.python",
        version: 1,
        title: "Python code",
        description:
          "A custom node written in Python, in code/<node id>.py. Its data pins are those of the signature of the function, which the config repeats.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [],
        data_outputs: [{ id: "measure", type: "measure" }],
        dynamic_pins: [
          { as: "data_inputs", from: "config_pins", config: "inputs" },
          { as: "data_outputs", from: "config_pins", config: "outputs" },
        ],
        config_schema: {
          type: "object",
          properties: {
            inputs: {
              description:
                "The parameters of the function after ctx, as the editor read them from the file. The validation refuses a test case where they differ from the file.",
              type: "array",
              maxItems: 256,
              items: {
                type: "object",
                properties: {
                  id: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$", maxLength: 64 },
                  type: { type: "string", description: "A type of the type system." },
                  description: { type: "string" },
                  optional: {
                    type: "boolean",
                    description: "True when the parameter has a default in the file.",
                  },
                },
                required: ["id", "type"],
                additionalProperties: false,
              },
            },
            outputs: {
              description: "The names and types of the return annotation of the function.",
              type: "array",
              maxItems: 256,
              items: {
                type: "object",
                properties: {
                  id: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$", maxLength: 64 },
                  type: { type: "string", description: "A type of the type system." },
                  description: { type: "string" },
                },
                required: ["id", "type"],
                additionalProperties: false,
              },
            },
          },
          required: ["inputs", "outputs"],
          additionalProperties: false,
        },
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "code.script",
        version: 1,
        title: "Script",
        description: "A whole Python script or test file as one node, in code/<node id>.py.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
    ],
  },
  {
    category: "data",
    nodes: [
      {
        id: "data.get_variable",
        version: 1,
        title: "Get variable",
        description: "Reads a variable. The output has the type of the variable.",
        capabilities: [],
        type_bindings: { T: { from: "variable", config: "variable" } },
        data_inputs: [],
        data_outputs: [{ id: "value", type: "T" }],
        config_schema: {
          type: "object",
          properties: { variable: { type: "string", description: "Name of the variable." } },
          required: ["variable"],
          additionalProperties: false,
        },
      },
      {
        id: "data.set_variable",
        version: 1,
        title: "Set variable",
        description: "Writes a variable and gives the new value on its output.",
        capabilities: [],
        type_bindings: { T: { from: "variable", config: "variable" } },
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [{ id: "value", type: "T" }],
        data_outputs: [{ id: "value", type: "T" }],
        config_schema: {
          type: "object",
          properties: { variable: { type: "string", description: "Name of the variable." } },
          required: ["variable"],
          additionalProperties: false,
        },
      },
      {
        id: "data.get_parameter",
        version: 1,
        title: "Get parameter",
        description:
          "Reads a parameter of the test case. The output has the type of the parameter.",
        capabilities: [],
        type_bindings: { T: { from: "parameter", config: "parameter" } },
        data_inputs: [],
        data_outputs: [{ id: "value", type: "T" }],
        config_schema: {
          type: "object",
          properties: { parameter: { type: "string", description: "Name of the parameter." } },
          required: ["parameter"],
          additionalProperties: false,
        },
      },
      {
        id: "data.literal",
        version: 1,
        title: "Literal",
        description: "A fixed value of a chosen type.",
        capabilities: [],
        type_bindings: { T: { from: "config", config: "type" } },
        data_inputs: [],
        data_outputs: [{ id: "value", type: "T" }],
        config_schema: {
          type: "object",
          properties: { type: { type: "string", description: "Type of the value." }, value: {} },
          required: ["type", "value"],
          additionalProperties: false,
        },
      },
      {
        id: "data.make_list",
        version: 1,
        title: "Make list",
        description: "Builds a list from its inputs, named item_0, item_1 and so on.",
        capabilities: [],
        data_inputs: [],
        data_outputs: [{ id: "list", type: "list<T>" }],
        dynamic_pins: [
          {
            as: "data_inputs",
            from: "config_count",
            config: "count",
            id: "item_{index}",
            type: "T",
          },
        ],
        config_schema: {
          type: "object",
          properties: { count: { type: "integer", minimum: 0, maximum: 256 } },
          required: ["count"],
          additionalProperties: false,
        },
      },
      {
        id: "data.make_map",
        version: 1,
        title: "Make map",
        description: "Builds a map with one input for each key, named value_0, value_1 and so on.",
        capabilities: [],
        data_inputs: [],
        data_outputs: [{ id: "map", type: "map<string,T>" }],
        dynamic_pins: [
          {
            as: "data_inputs",
            from: "config_items",
            config: "keys",
            id: "value_{index}",
            title: "{item}",
            type: "T",
          },
        ],
        config_schema: {
          type: "object",
          properties: {
            keys: { type: "array", items: { type: "string" }, maxItems: 256, uniqueItems: true },
          },
          required: ["keys"],
          additionalProperties: false,
        },
      },
      {
        id: "list.get",
        version: 1,
        title: "List item",
        description: "Gives the item at an index. A negative index counts from the end.",
        capabilities: [],
        data_inputs: [
          { id: "list", type: "list<T>" },
          { id: "index", type: "integer" },
        ],
        data_outputs: [{ id: "item", type: "T" }],
      },
      {
        id: "list.append",
        version: 1,
        title: "Append to list",
        description: "Gives a new list with one more item at the end.",
        capabilities: [],
        data_inputs: [
          { id: "list", type: "list<T>" },
          { id: "item", type: "T" },
        ],
        data_outputs: [{ id: "list", type: "list<T>" }],
      },
      {
        id: "list.length",
        version: 1,
        title: "List length",
        description: "Gives the number of items of a list.",
        capabilities: [],
        data_inputs: [{ id: "list", type: "list<T>" }],
        data_outputs: [{ id: "length", type: "integer" }],
      },
      {
        id: "map.get",
        version: 1,
        title: "Map value",
        description:
          "Gives the value of a key, or the default when the key is missing. Without a default, the value of a missing key has no value and a node that reads it fails; found can always be read.",
        capabilities: [],
        data_inputs: [
          { id: "map", type: "map<string,T>" },
          { id: "key", type: "string" },
          { id: "default", type: "T", optional: true },
        ],
        data_outputs: [
          { id: "value", type: "T" },
          { id: "found", type: "boolean" },
        ],
      },
      {
        id: "map.keys",
        version: 1,
        title: "Map keys",
        description: "Gives the keys of a map, in their order.",
        capabilities: [],
        data_inputs: [{ id: "map", type: "map<string,T>" }],
        data_outputs: [{ id: "keys", type: "list<string>" }],
      },
      {
        id: "string.format",
        version: 1,
        title: "Format",
        description:
          "Fills a template: each ${name} of the template is an input with that name. Any type is written as text. A name without an input stays in the text as it is written.",
        capabilities: [],
        data_inputs: [{ id: "template", type: "string", widget: "multiline" }],
        data_outputs: [{ id: "text", type: "string" }],
        dynamic_pins: [
          { as: "data_inputs", from: "template_names", input: "template", type: "any" },
        ],
      },
      {
        id: "string.concat",
        version: 1,
        title: "Concatenate",
        description: "Joins its inputs, named text_0, text_1 and so on, with a separator.",
        capabilities: [],
        data_inputs: [{ id: "separator", type: "string", default: "" }],
        data_outputs: [{ id: "text", type: "string" }],
        dynamic_pins: [
          {
            as: "data_inputs",
            from: "config_count",
            config: "count",
            id: "text_{index}",
            type: "string",
          },
        ],
        config_schema: {
          type: "object",
          properties: { count: { type: "integer", minimum: 2, maximum: 256 } },
          required: ["count"],
          additionalProperties: false,
        },
      },
      {
        id: "string.replace",
        version: 1,
        title: "Replace",
        description:
          "Replaces every match of a text, or of a regular expression, with another text. An empty search text replaces nothing. With a regular expression, the replacement can name its groups as Python does.",
        capabilities: [],
        data_inputs: [
          { id: "text", type: "string" },
          { id: "search", type: "string" },
          { id: "replacement", type: "string", default: "" },
          { id: "regex", type: "boolean", default: false, advanced: true },
        ],
        data_outputs: [{ id: "text", type: "string" }],
      },
      {
        id: "string.split",
        version: 1,
        title: "Split",
        description:
          "Cuts a text at every separator. An empty separator cuts between every two characters.",
        capabilities: [],
        data_inputs: [
          { id: "text", type: "string" },
          { id: "separator", type: "string" },
        ],
        data_outputs: [{ id: "parts", type: "list<string>" }],
      },
      {
        id: "string.regex_match",
        version: 1,
        title: "Matches pattern",
        description: "Says whether a regular expression is found in a text.",
        capabilities: [],
        data_inputs: [
          { id: "text", type: "string" },
          { id: "pattern", type: "string", widget: "pattern" },
          { id: "ignore_case", type: "boolean", default: false, advanced: true },
        ],
        data_outputs: [{ id: "matched", type: "boolean" }],
      },
      {
        id: "string.regex_extract",
        version: 1,
        title: "Extract by pattern",
        description:
          "Gives the first match of a regular expression, or one of its groups. When nothing is found, or the group took no part in the match, the value is an empty text and found is false.",
        capabilities: [],
        data_inputs: [
          { id: "text", type: "string" },
          { id: "pattern", type: "string", widget: "pattern" },
          { id: "group", type: "integer", default: 0 },
          { id: "ignore_case", type: "boolean", default: false, advanced: true },
        ],
        data_outputs: [
          { id: "value", type: "string" },
          { id: "found", type: "boolean" },
        ],
      },
      {
        id: "string.length",
        version: 1,
        title: "Text length",
        description: "Gives the number of characters (Unicode code points) of a text.",
        capabilities: [],
        data_inputs: [{ id: "text", type: "string" }],
        data_outputs: [{ id: "length", type: "integer" }],
      },
      {
        id: "math.add",
        version: 1,
        title: "Add",
        description:
          "Adds two numbers. Two whole numbers give a whole number, otherwise the result is a float.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "T" }],
        type_variables: { T: ["integer", "float", "duration"] },
      },
      {
        id: "math.sub",
        version: 1,
        title: "Subtract",
        description:
          "Subtracts the second number from the first. Two whole numbers give a whole number, otherwise the result is a float.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "T" }],
        type_variables: { T: ["integer", "float", "duration"] },
      },
      {
        id: "math.mul",
        version: 1,
        title: "Multiply",
        description:
          "Multiplies two numbers. Two whole numbers give a whole number, otherwise the result is a float.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "T" }],
        type_variables: { T: ["integer", "float", "duration"] },
      },
      {
        id: "math.min",
        version: 1,
        title: "Minimum",
        description:
          "Gives the smaller of two numbers. Two whole numbers give a whole number, otherwise the result is a float.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "T" }],
        type_variables: { T: ["integer", "float", "duration"] },
      },
      {
        id: "math.max",
        version: 1,
        title: "Maximum",
        description:
          "Gives the larger of two numbers. Two whole numbers give a whole number, otherwise the result is a float.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "T" }],
        type_variables: { T: ["integer", "float", "duration"] },
      },
      {
        id: "math.div",
        version: 1,
        title: "Divide",
        description:
          "Divides the first number by the second. The consumer fails on a division by zero.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "float" },
          { id: "b", type: "float" },
        ],
        data_outputs: [{ id: "result", type: "float" }],
      },
      {
        id: "math.mod",
        version: 1,
        title: "Remainder",
        description:
          "Gives the remainder of a whole division. It has the sign of the divisor: -7 mod 3 is 2. The consumer fails on a division by zero.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "integer" },
          { id: "b", type: "integer" },
        ],
        data_outputs: [{ id: "result", type: "integer" }],
      },
      {
        id: "math.round",
        version: 1,
        title: "Round",
        description:
          "Rounds a number to a number of decimal digits, half away from zero: 2.5 gives 3. Negative digits round to tens, hundreds and so on.",
        capabilities: [],
        data_inputs: [
          { id: "value", type: "float" },
          { id: "digits", type: "integer", default: 0 },
        ],
        data_outputs: [{ id: "result", type: "float" }],
      },
      {
        id: "compare.eq",
        version: 1,
        title: "Equal",
        description:
          "True when the two values are equal. Values of different types are not equal, except a whole number and a float.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "boolean" }],
      },
      {
        id: "compare.ne",
        version: 1,
        title: "Not equal",
        description:
          "True when the two values differ. Values of different types differ, except a whole number and a float.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "boolean" }],
      },
      {
        id: "compare.lt",
        version: 1,
        title: "Less than",
        description: "True when the first value is smaller.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "boolean" }],
        type_variables: { T: ["integer", "float", "duration", "string", "datetime"] },
      },
      {
        id: "compare.le",
        version: 1,
        title: "Less or equal",
        description: "True when the first value is smaller or equal.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "boolean" }],
        type_variables: { T: ["integer", "float", "duration", "string", "datetime"] },
      },
      {
        id: "compare.gt",
        version: 1,
        title: "Greater than",
        description: "True when the first value is larger.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "boolean" }],
        type_variables: { T: ["integer", "float", "duration", "string", "datetime"] },
      },
      {
        id: "compare.ge",
        version: 1,
        title: "Greater or equal",
        description: "True when the first value is larger or equal.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "T" },
          { id: "b", type: "T" },
        ],
        data_outputs: [{ id: "result", type: "boolean" }],
        type_variables: { T: ["integer", "float", "duration", "string", "datetime"] },
      },
      {
        id: "logic.and",
        version: 1,
        title: "And",
        description:
          "True when both inputs are true. When the first is false, the second is not read.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "boolean" },
          { id: "b", type: "boolean" },
        ],
        data_outputs: [{ id: "result", type: "boolean" }],
      },
      {
        id: "logic.or",
        version: 1,
        title: "Or",
        description:
          "True when at least one input is true. When the first is true, the second is not read.",
        capabilities: [],
        data_inputs: [
          { id: "a", type: "boolean" },
          { id: "b", type: "boolean" },
        ],
        data_outputs: [{ id: "result", type: "boolean" }],
      },
      {
        id: "logic.not",
        version: 1,
        title: "Not",
        description: "True when the input is false.",
        capabilities: [],
        data_inputs: [{ id: "value", type: "boolean" }],
        data_outputs: [{ id: "result", type: "boolean" }],
      },
      {
        id: "convert.to_string",
        version: 1,
        title: "To string",
        description: "Writes a value as text. A secret is not accepted: use Reveal secret.",
        capabilities: [],
        data_inputs: [{ id: "value", type: "T" }],
        data_outputs: [{ id: "text", type: "string" }],
        type_variables: { T: ["boolean", "integer", "float", "duration", "datetime", "string"] },
      },
      {
        id: "convert.to_integer",
        version: 1,
        title: "To integer",
        description:
          "Reads a whole number from a text, or cuts the decimals of a number: 2.9 gives 2, -2.9 gives -2. The consumer fails on a text that is not a whole number.",
        capabilities: [],
        data_inputs: [{ id: "value", type: "T" }],
        data_outputs: [{ id: "result", type: "integer" }],
        type_variables: { T: ["string", "float", "boolean", "duration"] },
      },
      {
        id: "convert.to_float",
        version: 1,
        title: "To float",
        description:
          "Reads a number from a text. The consumer fails on a text that is not a number.",
        capabilities: [],
        data_inputs: [{ id: "value", type: "T" }],
        data_outputs: [{ id: "result", type: "float" }],
        type_variables: { T: ["string", "integer", "duration"] },
      },
      {
        id: "convert.to_boolean",
        version: 1,
        title: "To boolean",
        description:
          "Reads true or false from a text, in any case, or tests a number against zero. The consumer fails on another text.",
        capabilities: [],
        data_inputs: [{ id: "value", type: "T" }],
        data_outputs: [{ id: "result", type: "boolean" }],
        type_variables: { T: ["string", "integer", "float"] },
      },
      {
        id: "json.parse",
        version: 1,
        title: "Parse JSON",
        description: "Reads a JSON text. The consumer fails on a text that is not JSON.",
        capabilities: [],
        data_inputs: [{ id: "text", type: "string", widget: "json" }],
        data_outputs: [{ id: "value", type: "any" }],
      },
      {
        id: "json.get",
        version: 1,
        title: "JSON value",
        description:
          "Gives the value at a path such as items[0].name. A negative index counts from the end; an empty path gives the whole value. When the path leads nowhere, found is false and the value is null. The consumer fails on a path that is not valid.",
        capabilities: [],
        data_inputs: [
          { id: "value", type: "any" },
          { id: "path", type: "string" },
        ],
        data_outputs: [
          { id: "value", type: "any" },
          { id: "found", type: "boolean" },
        ],
      },
      {
        id: "time.now",
        version: 1,
        title: "Now",
        description: "Gives the current date and time in UTC.",
        capabilities: [],
        data_inputs: [],
        data_outputs: [{ id: "value", type: "datetime" }],
      },
      {
        id: "time.format",
        version: 1,
        title: "Format time",
        description:
          "Writes a date and time as text, in a time zone of the IANA database such as Europe/Rome, with the directives of Python strftime. The consumer fails on an unknown time zone.",
        capabilities: [],
        data_inputs: [
          { id: "value", type: "datetime" },
          { id: "format", type: "string", default: "%Y-%m-%d %H:%M:%S" },
          { id: "timezone", type: "string", default: "UTC", advanced: true },
        ],
        data_outputs: [{ id: "text", type: "string" }],
      },
      {
        id: "random.integer",
        version: 1,
        title: "Random integer",
        description:
          "Gives a random whole number between two limits, both included. The consumer fails when the minimum is larger than the maximum.",
        capabilities: [],
        data_inputs: [
          { id: "min", type: "integer", default: 0 },
          { id: "max", type: "integer" },
        ],
        data_outputs: [{ id: "value", type: "integer" }],
      },
      {
        id: "random.string",
        version: 1,
        title: "Random string",
        description:
          "Gives a random text of a length, made of the characters of an alphabet. The length is at most 100000.",
        capabilities: [],
        data_inputs: [
          { id: "length", type: "integer", default: 8 },
          {
            id: "alphabet",
            type: "string",
            default: "abcdefghijklmnopqrstuvwxyz0123456789",
            advanced: true,
          },
        ],
        data_outputs: [{ id: "value", type: "string" }],
      },
    ],
  },
  {
    category: "flow",
    nodes: [
      {
        id: "flow.start",
        version: 1,
        title: "Start",
        description: "Where an event graph begins. Each event graph has exactly one.",
        capabilities: [],
        exec: { inputs: [], outputs: ["then"] },
        data_inputs: [],
        data_outputs: [],
      },
      {
        id: "flow.function_entry",
        version: 1,
        title: "Function entry",
        description: "Where a function begins. Its data outputs are the inputs of the function.",
        capabilities: [],
        exec: { inputs: [], outputs: ["then"] },
        data_inputs: [],
        data_outputs: [],
        dynamic_pins: [{ as: "data_outputs", from: "function_inputs" }],
      },
      {
        id: "flow.return",
        version: 1,
        title: "Return",
        description: "Ends a function. Its data inputs are the outputs of the function.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: [] },
        data_inputs: [],
        data_outputs: [],
        dynamic_pins: [{ as: "data_inputs", from: "function_outputs" }],
      },
      {
        id: "flow.call_function",
        version: 1,
        title: "Call function",
        description:
          "Runs a function of the test case. Its pins are the inputs and outputs of that function; timeout_ms is the time budget of the whole call.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [],
        data_outputs: [{ id: "measure", type: "measure" }],
        dynamic_pins: [
          { as: "data_inputs", from: "function_inputs", config: "function" },
          { as: "data_outputs", from: "function_outputs", config: "function" },
        ],
        config_schema: {
          type: "object",
          properties: { function: { type: "string", description: "Id of the function." } },
          required: ["function"],
          additionalProperties: false,
        },
        measurable: true,
        timeout: true,
      },
      {
        id: "flow.if",
        version: 1,
        title: "If",
        description: "Continues on one of two outputs, depending on a condition.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["true", "false"] },
        data_inputs: [{ id: "condition", type: "boolean" }],
        data_outputs: [],
      },
      {
        id: "flow.switch",
        version: 1,
        title: "Switch",
        description: "Continues on the output whose case is equal to the value, or on default.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["default"] },
        data_inputs: [{ id: "value", type: "string" }],
        data_outputs: [],
        dynamic_pins: [
          {
            as: "exec_outputs",
            from: "config_items",
            config: "cases",
            id: "case_{index}",
            title: "{item}",
          },
        ],
        config_schema: {
          type: "object",
          properties: {
            cases: {
              description: "One execution output for each case, named case_0, case_1 and so on.",
              type: "array",
              items: { type: "string" },
              minItems: 1,
              maxItems: 256,
              uniqueItems: true,
            },
          },
          required: ["cases"],
          additionalProperties: false,
        },
      },
      {
        id: "flow.sequence",
        version: 1,
        title: "Sequence",
        description: "Runs its outputs one after the other, named then_0, then_1 and so on.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: [] },
        data_inputs: [],
        data_outputs: [],
        dynamic_pins: [
          { as: "exec_outputs", from: "config_count", config: "count", id: "then_{index}" },
        ],
        config_schema: {
          type: "object",
          properties: { count: { type: "integer", minimum: 2, maximum: 256 } },
          required: ["count"],
          additionalProperties: false,
        },
      },
      {
        id: "flow.for_each",
        version: 1,
        title: "For each",
        description:
          "Runs the body once for each item of a list. The index is the iteration key of the measures inside.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["body", "completed"] },
        data_inputs: [{ id: "items", type: "list<T>" }],
        data_outputs: [
          { id: "item", type: "T" },
          { id: "index", type: "integer" },
        ],
      },
      {
        id: "flow.for_range",
        version: 1,
        title: "For range",
        description:
          "Runs the body for each whole number from start up to, but not including, end.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["body", "completed"] },
        data_inputs: [
          { id: "start", type: "integer", default: 0 },
          { id: "end", type: "integer" },
          { id: "step", type: "integer", default: 1, advanced: true },
        ],
        data_outputs: [{ id: "index", type: "integer" }],
      },
      {
        id: "flow.while",
        version: 1,
        title: "While",
        description:
          "Runs the body while the condition is true. It fails when the highest number of iterations is passed.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["body", "completed", "on_failure"] },
        data_inputs: [
          { id: "condition", type: "boolean" },
          { id: "max_iterations", type: "integer", default: 1000, advanced: true },
        ],
        data_outputs: [{ id: "index", type: "integer" }],
      },
      {
        id: "flow.break_loop",
        version: 1,
        title: "Break loop",
        description: "Leaves the nearest loop; the flow continues on its completed output.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: [] },
        data_inputs: [],
        data_outputs: [],
      },
      {
        id: "flow.try",
        version: 1,
        title: "Try",
        description:
          "Runs the body; on a failure inside it runs on_error; in both cases it then runs finally.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["body", "on_error", "finally"] },
        data_inputs: [],
        data_outputs: [
          { id: "error_code", type: "string" },
          { id: "error_message", type: "string" },
        ],
      },
      {
        id: "flow.fail",
        version: 1,
        title: "Fail",
        description: "Stops the graph with a failure and a message.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: [] },
        data_inputs: [
          { id: "message", type: "string" },
          { id: "code", type: "string", default: "user_failure", advanced: true },
        ],
        data_outputs: [],
      },
      {
        id: "flow.delay",
        version: 1,
        title: "Delay",
        description: "Waits for a fixed time.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [{ id: "duration", type: "duration", widget: "duration" }],
        data_outputs: [],
      },
      {
        id: "flow.comment",
        version: 1,
        title: "Comment",
        description: "A text box on the canvas.",
        capabilities: [],
        data_inputs: [],
        data_outputs: [],
        config_schema: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
          additionalProperties: false,
        },
        editor_only: true,
      },
      {
        id: "flow.reroute",
        version: 1,
        title: "Reroute",
        description: "A point that a data edge passes through, to keep a large graph readable.",
        capabilities: [],
        data_inputs: [{ id: "value", type: "T" }],
        data_outputs: [{ id: "value", type: "T" }],
        editor_only: true,
      },
      {
        id: "flow.reroute_exec",
        version: 1,
        title: "Reroute (execution)",
        description:
          "A point that an execution edge passes through, to keep a large graph readable.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [],
        data_outputs: [],
        editor_only: true,
      },
    ],
  },
  {
    category: "perf",
    nodes: [
      {
        id: "perf.scope_begin",
        version: 1,
        title: "Measure begin",
        description:
          "Starts a custom measure around any nodes. The name and the limits are the measure settings of this node.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [],
        data_outputs: [],
        measurable: true,
      },
      {
        id: "perf.scope_end",
        version: 1,
        title: "Measure end",
        description: "Ends the custom measure started by a Measure begin node of the same graph.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [],
        data_outputs: [{ id: "measure", type: "measure" }],
        config_schema: {
          type: "object",
          properties: { scope: { type: "string", description: "Id of the Measure begin node." } },
          required: ["scope"],
          additionalProperties: false,
        },
      },
      {
        id: "perf.get_measure",
        version: 1,
        title: "Get measure",
        description: "Reads the measure of another node, group, function or event graph.",
        capabilities: [],
        data_inputs: [],
        data_outputs: [{ id: "measure", type: "measure" }],
        config_schema: {
          type: "object",
          properties: {
            graph: { type: "string", description: "main, fail, exit or a function id." },
            node: { type: "string" },
            group: { type: "string" },
          },
          required: ["graph"],
          additionalProperties: false,
        },
      },
      {
        id: "perf.assert",
        version: 1,
        title: "Assert measure",
        description:
          "Compares a measure with limits. It sets the status of the measure and, when asked, fails over the critical limit.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "measure", type: "measure" },
          { id: "warning_ms", type: "float", optional: true },
          { id: "critical_ms", type: "float", optional: true },
          { id: "fail_on_critical", type: "boolean", default: true },
        ],
        data_outputs: [{ id: "status", type: "string" }],
      },
      {
        id: "perf.watch_request",
        version: 1,
        title: "Watch request",
        description:
          "From here on, gives a name to the response time of the requests that match a URL pattern, as a detail of the node that causes them.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [
          { id: "name", type: "string" },
          { id: "url_pattern", type: "string", widget: "pattern" },
          {
            id: "method",
            type: "string",
            widget: "enum",
            values: ["any", "GET", "POST", "PUT", "PATCH", "DELETE"],
            default: "any",
          },
          { id: "warning_ms", type: "float", optional: true },
          { id: "critical_ms", type: "float", optional: true },
        ],
        data_outputs: [],
      },
    ],
  },
  {
    category: "util",
    nodes: [
      {
        id: "util.log",
        version: 1,
        title: "Log",
        description: "Writes a line to the log of the run.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [
          { id: "message", type: "string" },
          {
            id: "level",
            type: "string",
            widget: "enum",
            values: ["debug", "info", "warning", "error"],
            default: "info",
          },
        ],
        data_outputs: [],
      },
      {
        id: "util.set_output",
        version: 1,
        title: "Set output",
        description: "Stores a named value that is shown in the report of the run.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [
          { id: "name", type: "string" },
          { id: "value", type: "T" },
        ],
        data_outputs: [],
      },
      {
        id: "util.reveal_secret",
        version: 1,
        title: "Reveal secret",
        description:
          "Turns a secret into a plain string. From then on the value is not masked; a server can forbid this node.",
        capabilities: [],
        data_inputs: [{ id: "secret", type: "secret" }],
        data_outputs: [{ id: "text", type: "string" }],
      },
    ],
  },
  {
    category: "vision",
    nodes: [
      {
        id: "vision.object",
        version: 2,
        title: "Vision object",
        description:
          "Finds a group drawn on a screenshot: one main and any number of subs, each an image, a rectangle or a text. It measures the time until the group appears, disappears, or both.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "image",
            type: "image",
            optional: true,
            description:
              "The picture to search. Missing: the current page, watched until the time limit.",
          },
          {
            id: "detection",
            type: "string",
            widget: "enum",
            values: ["appear", "disappear", "appear_disappear"],
            default: "appear",
          },
        ],
        data_outputs: [
          { id: "found", type: "boolean" },
          {
            id: "main_area",
            type: "rect",
            description: "The area of the picture where the main was found, whatever its type is.",
          },
          { id: "main_point", type: "point", description: "The interaction point of the main." },
          {
            id: "sub_areas",
            type: "list<rect>",
            description: "The area where each sub was found, in the order of the subs.",
          },
          {
            id: "sub_points",
            type: "list<point>",
            description: "The interaction point of each sub, in the order of the subs.",
          },
          {
            id: "sub_scraped",
            type: "list<string>",
            description:
              "The text read in each sub, in the order of the subs, so that a position is the same sub in the three lists. A sub that is not a text has an empty entry.",
          },
          { id: "measure", type: "measure" },
        ],
        dynamic_pins: [
          {
            as: "data_outputs",
            from: "config_items",
            config: "components",
            skip: 1,
            id: "{id}_area",
            type: "rect",
          },
          {
            as: "data_outputs",
            from: "config_items",
            config: "components",
            skip: 1,
            id: "{id}_point",
            type: "point",
          },
          {
            as: "data_outputs",
            from: "config_items",
            config: "components",
            skip: 1,
            where: { type: "text" },
            id: "{id}_scraped",
            type: "string",
          },
          {
            as: "data_outputs",
            from: "config_items",
            config: "components",
            skip: 1,
            where: { type: "text", text: { mode: "extract" } },
            id: "{id}_extracted",
            type: "string",
          },
        ],
        config_schema: {
          type: "object",
          properties: {
            components: {
              type: "array",
              items: {
                description:
                  "One thing to find. The first component of the list is the main, the others are subs.",
                type: "object",
                properties: {
                  id: {
                    type: "string",
                    pattern: "^[A-Za-z_][A-Za-z0-9_]*$",
                    maxLength: 48,
                    description:
                      "Stable id, different for each component. A sub has the outputs <id>_area and <id>_point; a text sub also has <id>_scraped, the text that was read, and in the mode extract <id>_extracted, the value taken from it.",
                  },
                  name: { type: "string" },
                  type: { enum: ["image", "rectangle", "text"] },
                  rect: {
                    type: "object",
                    properties: {
                      x: { type: "integer" },
                      y: { type: "integer" },
                      width: { type: "integer", minimum: 4 },
                      height: { type: "integer", minimum: 4 },
                    },
                    required: ["x", "y", "width", "height"],
                    additionalProperties: false,
                  },
                  point: {
                    description:
                      "Interaction point, relative to the top left corner of the rectangle. Missing: the center.",
                    type: "object",
                    properties: { dx: { type: "integer" }, dy: { type: "integer" } },
                    required: ["dx", "dy"],
                    additionalProperties: false,
                  },
                  region: {
                    description:
                      "Region of interest of a sub: a rectangle of the picture the object was drawn on, as the rectangle of a component is. At run time it moves with the main. An unlimited side reaches the edge of the picture.",
                    type: "object",
                    properties: {
                      rect: {
                        type: "object",
                        properties: {
                          x: { type: "integer" },
                          y: { type: "integer" },
                          width: { type: "integer", minimum: 4 },
                          height: { type: "integer", minimum: 4 },
                        },
                        required: ["x", "y", "width", "height"],
                        additionalProperties: false,
                      },
                      unlimited: {
                        type: "object",
                        properties: {
                          left: { type: "boolean" },
                          up: { type: "boolean" },
                          right: { type: "boolean" },
                          down: { type: "boolean" },
                        },
                        required: ["left", "up", "right", "down"],
                        additionalProperties: false,
                      },
                    },
                    required: ["rect", "unlimited"],
                    additionalProperties: false,
                  },
                  image: {
                    type: "object",
                    properties: {
                      template: { type: "string", description: "File name in assets/templates." },
                      threshold: { type: "number", minimum: 0, maximum: 1 },
                      colors: {
                        type: "boolean",
                        description: "Also compare the colors, not only the shapes.",
                      },
                    },
                    required: ["template", "threshold", "colors"],
                    additionalProperties: false,
                  },
                  rectangle: {
                    type: "object",
                    properties: {
                      width: {
                        type: "object",
                        properties: {
                          min: { type: "integer", minimum: 0 },
                          max: { type: "integer", minimum: 0 },
                        },
                        required: ["min", "max"],
                        additionalProperties: false,
                      },
                      height: {
                        type: "object",
                        properties: {
                          min: { type: "integer", minimum: 0 },
                          max: { type: "integer", minimum: 0 },
                        },
                        required: ["min", "max"],
                        additionalProperties: false,
                      },
                      preset: { enum: ["button", "box", "window"] },
                    },
                    required: ["width", "height"],
                    additionalProperties: false,
                  },
                  text: {
                    type: "object",
                    properties: {
                      mode: { enum: ["read", "check", "extract"] },
                      language: { enum: ["eng", "deu", "fra", "ita"] },
                      pattern: { type: "string" },
                      extract: { enum: ["number", "date", "time", "pattern_group"] },
                    },
                    required: ["mode", "language"],
                    additionalProperties: false,
                  },
                  expose_pins: {
                    type: "boolean",
                    description: "Show this sub as its own output pins.",
                  },
                },
                required: ["id", "type", "rect"],
                additionalProperties: false,
              },
              minItems: 1,
              maxItems: 257,
            },
          },
          required: ["components"],
          additionalProperties: false,
        },
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "vision.find_image",
        version: 1,
        title: "Find image",
        description: "Finds every place where a template matches a picture.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "image",
            type: "image",
            optional: true,
            description:
              "The picture to search. Missing: the current page, watched until the time limit.",
          },
          { id: "template", type: "image" },
          {
            id: "region",
            type: "rect",
            optional: true,
            description: "Region of interest. Missing: the whole picture.",
          },
          { id: "threshold", type: "float", default: 0.7 },
          { id: "colors", type: "boolean", default: true, advanced: true },
        ],
        data_outputs: [
          { id: "found", type: "boolean" },
          { id: "rects", type: "list<rect>" },
          { id: "scores", type: "list<float>" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "vision.find_rectangles",
        version: 1,
        title: "Find rectangles",
        description: "Finds the rectangles of a size range in a picture.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "image",
            type: "image",
            optional: true,
            description:
              "The picture to search. Missing: the current page, watched until the time limit.",
          },
          {
            id: "region",
            type: "rect",
            optional: true,
            description: "Region of interest. Missing: the whole picture.",
          },
          { id: "min_width", type: "integer" },
          { id: "max_width", type: "integer" },
          { id: "min_height", type: "integer" },
          { id: "max_height", type: "integer" },
        ],
        data_outputs: [
          { id: "found", type: "boolean" },
          { id: "rects", type: "list<rect>" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "vision.read_text",
        version: 1,
        title: "Read text",
        description:
          "Reads the text of a region of a picture, checks it against a pattern, or extracts a value from it.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "image",
            type: "image",
            optional: true,
            description:
              "The picture to search. Missing: the current page, watched until the time limit.",
          },
          {
            id: "region",
            type: "rect",
            optional: true,
            description: "Region of interest. Missing: the whole picture.",
          },
          {
            id: "mode",
            type: "string",
            widget: "enum",
            values: ["read", "check", "extract"],
            default: "read",
          },
          {
            id: "language",
            type: "string",
            widget: "enum",
            values: ["eng", "deu", "fra", "ita"],
            default: "eng",
            description: "The language of the text: English, German, French or Italian.",
          },
          { id: "pattern", type: "string", widget: "pattern", optional: true },
          {
            id: "extract",
            type: "string",
            widget: "enum",
            values: ["number", "date", "time", "pattern_group"],
            optional: true,
          },
        ],
        data_outputs: [
          { id: "text", type: "string" },
          { id: "matched", type: "boolean" },
          { id: "value", type: "string" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "vision.click_at",
        version: 1,
        title: "Click at",
        description: "Clicks at a point of the page, or at the center of a rectangle.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "point",
            type: "point",
            optional: true,
            description: "Where to act. Missing: the center of the rectangle.",
          },
          { id: "rect", type: "rect", optional: true },
          {
            id: "button",
            type: "string",
            widget: "enum",
            values: ["left", "middle", "right"],
            default: "left",
          },
          { id: "count", type: "integer", default: 1 },
          {
            id: "modifiers",
            type: "list<string>",
            widget: "key_modifiers",
            default: [],
            advanced: true,
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        timeout: false,
        measurable: true,
        screenshot: true,
      },
      {
        id: "vision.move_to",
        version: 1,
        title: "Move to",
        description: "Moves the pointer to a point of the page, or to the center of a rectangle.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "point",
            type: "point",
            optional: true,
            description: "Where to act. Missing: the center of the rectangle.",
          },
          { id: "rect", type: "rect", optional: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        timeout: false,
        measurable: true,
        screenshot: true,
      },
      {
        id: "vision.drag",
        version: 1,
        title: "Drag",
        description: "Presses the pointer at one point, moves it to another and releases it.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "from_point", type: "point" },
          { id: "to_point", type: "point" },
          {
            id: "button",
            type: "string",
            widget: "enum",
            values: ["left", "middle", "right"],
            default: "left",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        timeout: false,
        measurable: true,
        screenshot: true,
      },
      {
        id: "vision.type_keys",
        version: 1,
        title: "Type keys",
        description: "Types a text or presses keys where the keyboard focus is.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "text", type: "T", optional: true },
          { id: "key", type: "string", widget: "key", optional: true },
          { id: "delay_ms", type: "integer", default: 0, advanced: true },
          {
            id: "sensitive",
            type: "boolean",
            default: false,
            description:
              "Mask the text in logs, reports and screenshots. A secret is always masked.",
          },
        ],
        type_variables: { T: ["string", "secret"] },
        data_outputs: [{ id: "measure", type: "measure" }],
        timeout: false,
        measurable: true,
        screenshot: true,
      },
    ],
  },
  {
    category: "web",
    nodes: [
      {
        id: "web.goto",
        version: 1,
        title: "Go to",
        description: "Opens a URL in the current page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "url", type: "string", widget: "url" },
          {
            id: "wait_until",
            type: "string",
            widget: "enum",
            values: ["domcontentloaded", "load", "networkidle"],
            default: "domcontentloaded",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.expect_url",
        version: 1,
        title: "Expect URL",
        description:
          "Waits until the page is at a URL or at a URL pattern. The hash and a final slash are ignored.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "url", type: "string", widget: "url" }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.click",
        version: 1,
        title: "Click",
        description: "Clicks an element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          {
            id: "button",
            type: "string",
            widget: "enum",
            values: ["left", "middle", "right"],
            default: "left",
          },
          {
            id: "modifiers",
            type: "list<string>",
            widget: "key_modifiers",
            default: [],
            advanced: true,
          },
          { id: "position", type: "point", optional: true, advanced: true },
          {
            id: "follow_href",
            type: "boolean",
            default: false,
            advanced: true,
            description:
              "When the click of a link starts no navigation (it opens a menu), go to the address of the link.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.dblclick",
        version: 1,
        title: "Double click",
        description: "Clicks an element two times.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          {
            id: "button",
            type: "string",
            widget: "enum",
            values: ["left", "middle", "right"],
            default: "left",
          },
          {
            id: "modifiers",
            type: "list<string>",
            widget: "key_modifiers",
            default: [],
            advanced: true,
          },
          { id: "position", type: "point", optional: true, advanced: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.hover",
        version: 1,
        title: "Hover",
        description: "Moves the pointer over an element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          {
            id: "modifiers",
            type: "list<string>",
            widget: "key_modifiers",
            default: [],
            advanced: true,
          },
          { id: "position", type: "point", optional: true, advanced: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.fill",
        version: 1,
        title: "Fill",
        description: "Replaces the content of a field with a value.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "value", type: "T" },
          {
            id: "sensitive",
            type: "boolean",
            default: false,
            description:
              "Mask the value in logs, reports and screenshots. A secret is always masked.",
          },
        ],
        type_variables: { T: ["string", "secret"] },
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.type",
        version: 1,
        title: "Type",
        description: "Types a text key by key into an element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "value", type: "T" },
          { id: "delay_ms", type: "integer", default: 0 },
          {
            id: "sensitive",
            type: "boolean",
            default: false,
            description:
              "Mask the value in logs, reports and screenshots. A secret is always masked.",
          },
        ],
        type_variables: { T: ["string", "secret"] },
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.press",
        version: 1,
        title: "Press key",
        description: "Presses a key or a key combination, on an element or on the page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator", optional: true },
          { id: "key", type: "string", widget: "key" },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.check",
        version: 1,
        title: "Check",
        description: "Checks a checkbox or a radio button.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.uncheck",
        version: 1,
        title: "Uncheck",
        description: "Removes the check of a checkbox.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.select",
        version: 1,
        title: "Select option",
        description: "Chooses options of a drop-down list by value or by label.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "values", type: "list<string>" },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.wait_for",
        version: 1,
        title: "Wait for",
        description: "Waits until an element is in a state.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          {
            id: "state",
            type: "string",
            widget: "enum",
            values: ["visible", "hidden", "attached", "detached"],
            default: "visible",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.assert_visible",
        version: 1,
        title: "Assert visible",
        description: "Fails unless an element becomes visible.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "visible", type: "boolean", default: true, advanced: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.assert_text",
        version: 1,
        title: "Assert text",
        description: "Fails unless the text of an element matches.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "expected", type: "string" },
          {
            id: "match",
            type: "string",
            widget: "enum",
            values: ["contains", "equals", "pattern"],
            default: "contains",
          },
          { id: "ignore_case", type: "boolean", default: false, advanced: true },
          {
            id: "negate",
            type: "boolean",
            default: false,
            advanced: true,
            description: "Assert the opposite: fail when it is as the inputs say.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.assert_value",
        version: 1,
        title: "Assert value",
        description: "Fails unless the value of a field is the expected one.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "expected", type: "string" },
          {
            id: "negate",
            type: "boolean",
            default: false,
            advanced: true,
            description: "Assert the opposite: fail when it is as the inputs say.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.assert_checked",
        version: 1,
        title: "Assert checked",
        description: "Fails unless a checkbox or a radio button is in the expected state.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "checked", type: "boolean", default: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.assert_snapshot",
        version: 1,
        title: "Assert snapshot",
        description: "Fails unless the accessibility tree of an element matches a stored snapshot.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "expected", type: "string", widget: "multiline" },
          {
            id: "negate",
            type: "boolean",
            default: false,
            advanced: true,
            description: "Assert the opposite: fail when it is as the inputs say.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.reload",
        version: 1,
        title: "Reload",
        description: "Loads the current page again.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "wait_until",
            type: "string",
            widget: "enum",
            values: ["domcontentloaded", "load", "networkidle"],
            default: "domcontentloaded",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.back",
        version: 1,
        title: "Back",
        description: "Goes to the previous page of the history.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "wait_until",
            type: "string",
            widget: "enum",
            values: ["domcontentloaded", "load", "networkidle"],
            default: "domcontentloaded",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.forward",
        version: 1,
        title: "Forward",
        description: "Goes to the next page of the history.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "wait_until",
            type: "string",
            widget: "enum",
            values: ["domcontentloaded", "load", "networkidle"],
            default: "domcontentloaded",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.get_text",
        version: 1,
        title: "Get text",
        description: "Reads the text of an element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [
          { id: "text", type: "string" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.get_value",
        version: 1,
        title: "Get value",
        description: "Reads the value of a field.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [
          { id: "value", type: "string" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.get_attribute",
        version: 1,
        title: "Get attribute",
        description: "Reads an attribute of an element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "name", type: "string" },
        ],
        data_outputs: [
          { id: "value", type: "string" },
          { id: "found", type: "boolean" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.count",
        version: 1,
        title: "Count",
        description:
          "Counts the elements that match a locator. It does not wait and does not fail when there is none.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [
          { id: "count", type: "integer" },
          { id: "measure", type: "measure" },
        ],
        timeout: false,
        measurable: true,
        screenshot: true,
      },
      {
        id: "web.screenshot",
        version: 1,
        title: "Screenshot",
        description: "Takes a picture of the page, of the full page or of one element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "scope",
            type: "string",
            widget: "enum",
            values: ["viewport", "full_page", "element"],
            default: "viewport",
          },
          { id: "locator", type: "locator", widget: "locator", optional: true },
          {
            id: "mask",
            type: "list<locator>",
            default: [],
            advanced: true,
            description: "Elements covered by a box in the picture.",
          },
        ],
        data_outputs: [
          { id: "image", type: "image" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.upload_file",
        version: 1,
        title: "Upload file",
        description:
          "Gives a file to a file input: a file of the test case, by its name, the file of a file parameter, or a file that a step of this run wrote.",
        capabilities: ["browser", "filesystem"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "file", type: "string", widget: "file" },
          {
            id: "chooser",
            type: "boolean",
            default: false,
            advanced: true,
            description:
              "The element opens a file chooser: click it and give the file to the chooser.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.download",
        version: 1,
        title: "Download",
        description:
          "Clicks an element and waits for the download it starts. The file stays in a folder of the run until the browser closes.",
        capabilities: ["browser", "filesystem"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [
          { id: "path", type: "string" },
          { id: "file_name", type: "string" },
          { id: "size_bytes", type: "integer" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.evaluate",
        version: 1,
        title: "Evaluate JavaScript",
        description: "Runs a JavaScript expression in the page and gives its result.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "expression", type: "string", widget: "javascript" },
          { id: "argument", type: "any", optional: true },
        ],
        data_outputs: [
          { id: "result", type: "any" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.new_page",
        version: 1,
        title: "New page",
        description: "Opens a new page (tab) and makes it the current one.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "url", type: "string", widget: "url", optional: true }],
        data_outputs: [
          { id: "page_index", type: "integer" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.switch_page",
        version: 1,
        title: "Switch page",
        description:
          "Makes another open page the current one, by index or by a part of its URL or title.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "page_index", type: "integer", optional: true },
          { id: "url_or_title", type: "string", optional: true },
        ],
        data_outputs: [
          { id: "page_index", type: "integer" },
          { id: "measure", type: "measure" },
        ],
        screenshot: false,
        measurable: true,
        timeout: true,
      },
      {
        id: "web.close_page",
        version: 1,
        title: "Close page",
        description: "Closes the current page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [],
        data_outputs: [{ id: "measure", type: "measure" }],
        timeout: false,
        screenshot: false,
        measurable: true,
      },
      {
        id: "web.close_browser",
        version: 1,
        title: "Close browser",
        description: "Closes the browser and every page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [],
        data_outputs: [{ id: "measure", type: "measure" }],
        timeout: false,
        screenshot: false,
        measurable: true,
      },
      {
        id: "web.set_viewport",
        version: 1,
        title: "Set viewport",
        description: "Changes the size of the page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [
          { id: "width", type: "integer" },
          { id: "height", type: "integer" },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        timeout: false,
        measurable: false,
        screenshot: false,
      },
      {
        id: "web.emulate",
        version: 1,
        title: "Emulate",
        description:
          "Changes device, locale, time zone, color scheme, user agent or HTTP credentials of the browser context, before the first step in the browser.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "device", type: "string", optional: true },
          { id: "locale", type: "string", optional: true },
          { id: "timezone", type: "string", optional: true },
          {
            id: "color_scheme",
            type: "string",
            widget: "enum",
            values: ["light", "dark"],
            optional: true,
          },
          { id: "user_agent", type: "string", optional: true, advanced: true },
          { id: "http_username", type: "string", optional: true, advanced: true },
          { id: "http_password", type: "secret", optional: true, advanced: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        timeout: false,
        measurable: false,
        screenshot: false,
      },
      {
        id: "web.dialog",
        version: 1,
        title: "Dialog",
        description: "Says what to do with the next dialog of the page: accept it or dismiss it.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then"] },
        data_inputs: [
          {
            id: "action",
            type: "string",
            widget: "enum",
            values: ["accept", "dismiss"],
            default: "accept",
          },
          { id: "prompt_text", type: "string", optional: true },
        ],
        data_outputs: [
          { id: "message", type: "string" },
          { id: "measure", type: "measure" },
        ],
        timeout: false,
        measurable: false,
        screenshot: false,
      },
      {
        id: "web.drag_and_drop",
        version: 1,
        title: "Drag and drop",
        description: "Drags an element onto another element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "source", type: "locator", widget: "locator" },
          { id: "target", type: "locator", widget: "locator" },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.scroll",
        version: 1,
        title: "Scroll",
        description: "Scrolls an element into view, or scrolls the page by a distance.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator", optional: true },
          { id: "delta_x", type: "integer", default: 0 },
          { id: "delta_y", type: "integer", default: 0 },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.focus",
        version: 1,
        title: "Focus",
        description: "Gives the keyboard focus to an element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.request",
        version: 1,
        title: "HTTP request",
        description: "Makes an HTTP call outside the page, with its own cookies.",
        capabilities: ["network"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "method",
            type: "string",
            widget: "enum",
            values: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"],
            default: "GET",
          },
          { id: "url", type: "string", widget: "url" },
          { id: "headers", type: "map<string,string>", default: {}, advanced: true },
          { id: "body", type: "string", widget: "multiline", optional: true },
          {
            id: "expected_status",
            type: "integer",
            optional: true,
            description: "When set, another status is a failure.",
          },
        ],
        data_outputs: [
          { id: "status", type: "integer" },
          { id: "body", type: "string" },
          { id: "headers", type: "map<string,string>" },
          { id: "measure", type: "measure" },
        ],
        screenshot: false,
        measurable: true,
        timeout: true,
      },
      {
        id: "web.totp",
        version: 1,
        title: "One-time code",
        description: "Computes the current time-based one-time password of a secret.",
        capabilities: [],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "secret", type: "secret" },
          { id: "digits", type: "integer", default: 6, advanced: true },
          { id: "period_s", type: "integer", default: 30, advanced: true },
        ],
        data_outputs: [
          { id: "code", type: "secret" },
          { id: "measure", type: "measure" },
        ],
        timeout: false,
        measurable: false,
        screenshot: false,
      },
      {
        id: "web.assert_state",
        version: 1,
        title: "Assert state",
        description:
          "Fails unless an element becomes enabled, disabled, editable, hidden, focused, empty, attached or in the viewport.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          {
            id: "state",
            type: "string",
            widget: "enum",
            values: [
              "enabled",
              "disabled",
              "editable",
              "hidden",
              "focused",
              "empty",
              "attached",
              "in_viewport",
            ],
            default: "enabled",
          },
          {
            id: "negate",
            type: "boolean",
            default: false,
            advanced: true,
            description: "Assert the opposite: fail when it is as the inputs say.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.assert_count",
        version: 1,
        title: "Assert count",
        description: "Fails unless a locator finds a number of elements.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "expected", type: "integer" },
          {
            id: "negate",
            type: "boolean",
            default: false,
            advanced: true,
            description: "Assert the opposite: fail when it is as the inputs say.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.assert_property",
        version: 1,
        title: "Assert property",
        description:
          "Fails unless an attribute, a style, the class, the id, the role or an accessible text of an element has the expected value.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          {
            id: "property",
            type: "string",
            widget: "enum",
            values: [
              "attribute",
              "class",
              "contains_class",
              "css",
              "id",
              "role",
              "accessible_name",
              "accessible_description",
              "accessible_error_message",
            ],
            default: "attribute",
          },
          {
            id: "name",
            type: "string",
            optional: true,
            description: "The name of the attribute, or of the CSS property.",
          },
          {
            id: "expected",
            type: "string",
            optional: true,
            description: "Missing for an attribute: the attribute must only be there.",
          },
          {
            id: "negate",
            type: "boolean",
            default: false,
            advanced: true,
            description: "Assert the opposite: fail when it is as the inputs say.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.assert_js_property",
        version: 1,
        title: "Assert JavaScript property",
        description: "Fails unless a JavaScript property of an element has the expected value.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "name", type: "string" },
          { id: "expected", type: "any" },
          {
            id: "negate",
            type: "boolean",
            default: false,
            advanced: true,
            description: "Assert the opposite: fail when it is as the inputs say.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.assert_values",
        version: 1,
        title: "Assert selected values",
        description:
          "Fails unless a drop-down list with more than one choice has the expected options selected.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "expected", type: "list<string>" },
          {
            id: "negate",
            type: "boolean",
            default: false,
            advanced: true,
            description: "Assert the opposite: fail when it is as the inputs say.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.assert_page",
        version: 1,
        title: "Assert page",
        description: "Fails unless the title or the URL of the page is the expected text.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "property",
            type: "string",
            widget: "enum",
            values: ["title", "url"],
            default: "title",
          },
          { id: "expected", type: "string" },
          {
            id: "match",
            type: "string",
            widget: "enum",
            values: ["equals", "pattern"],
            default: "equals",
          },
          {
            id: "negate",
            type: "boolean",
            default: false,
            advanced: true,
            description: "Assert the opposite: fail when it is as the inputs say.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.get_state",
        version: 1,
        title: "Get state",
        description:
          "Tells whether an element is visible, hidden, enabled, disabled, editable or checked.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          {
            id: "state",
            type: "string",
            widget: "enum",
            values: ["visible", "hidden", "enabled", "disabled", "editable", "checked"],
            default: "visible",
          },
        ],
        data_outputs: [
          { id: "value", type: "boolean" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.get_html",
        version: 1,
        title: "Get HTML",
        description: "Reads the HTML inside an element, or of the whole page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator", optional: true }],
        data_outputs: [
          { id: "html", type: "string" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.get_page",
        version: 1,
        title: "Get page",
        description: "Reads the title and the URL of the page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [],
        data_outputs: [
          { id: "title", type: "string" },
          { id: "url", type: "string" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: false,
      },
      {
        id: "web.get_box",
        version: 1,
        title: "Get position",
        description: "Reads where an element is in the viewport and its size, in CSS pixels.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [
          { id: "box", type: "map<string,float>" },
          { id: "found", type: "boolean" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.get_texts",
        version: 1,
        title: "Get texts",
        description: "Reads the text of every element that a locator finds. It does not wait.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [
          { id: "texts", type: "list<string>" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: false,
      },
      {
        id: "web.tap",
        version: 1,
        title: "Tap",
        description:
          "Touches an element, or the page at a position. The page needs a touch screen.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator", optional: true },
          {
            id: "modifiers",
            type: "list<string>",
            widget: "key_modifiers",
            default: [],
            advanced: true,
          },
          { id: "position", type: "point", optional: true, advanced: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.clear",
        version: 1,
        title: "Clear",
        description: "Empties a field.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.blur",
        version: 1,
        title: "Blur",
        description: "Takes the keyboard focus away from an element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.select_text",
        version: 1,
        title: "Select text",
        description: "Selects the whole text of an element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "locator", type: "locator", widget: "locator" }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.dispatch_event",
        version: 1,
        title: "Dispatch event",
        description: "Sends a DOM event to an element.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          {
            id: "event",
            type: "string",
            description: "The type of the event, for example click or input.",
          },
          {
            id: "event_init",
            type: "any",
            optional: true,
            advanced: true,
            description: "The properties of the event, as an object.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.set_checked",
        version: 1,
        title: "Set checked",
        description: "Checks or unchecks a checkbox or a radio button, as an input says.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          { id: "checked", type: "boolean", default: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.drop",
        version: 1,
        title: "Drop",
        description:
          "Drops files or data on an element, as when they are dragged from outside the page.",
        capabilities: ["browser", "filesystem"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          {
            id: "files",
            type: "list<string>",
            default: [],
            description: "Files of the test case by name, or files that this run wrote.",
          },
          {
            id: "data",
            type: "map<string,string>",
            default: {},
            advanced: true,
            description: "Data by its media type, for example text/plain.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.key",
        version: 1,
        title: "Key down or up",
        description: "Holds a key down, or lets it go up, on the page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "key", type: "string", widget: "key" },
          { id: "action", type: "string", widget: "enum", values: ["down", "up"], default: "down" },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: false,
      },
      {
        id: "web.insert_text",
        version: 1,
        title: "Insert text",
        description:
          "Gives a text to the element that has the focus, as one input, without key events. It takes no secret: use Fill or Type for one.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "value", type: "string" }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: false,
      },
      {
        id: "web.mouse",
        version: 1,
        title: "Mouse",
        description:
          "Moves the mouse of the page, presses or releases one of its buttons, or clicks at a position of the page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "action",
            type: "string",
            widget: "enum",
            values: ["move", "down", "up", "click"],
            default: "click",
          },
          {
            id: "position",
            type: "point",
            optional: true,
            description: "CSS pixels from the top left corner of the viewport.",
          },
          {
            id: "button",
            type: "string",
            widget: "enum",
            values: ["left", "middle", "right"],
            default: "left",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: false,
      },
      {
        id: "web.wait_for_load",
        version: 1,
        title: "Wait for load",
        description: "Waits until the page reaches a state of its loading.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "state",
            type: "string",
            widget: "enum",
            values: ["domcontentloaded", "load", "networkidle"],
            default: "load",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.wait_for_function",
        version: 1,
        title: "Wait for function",
        description: "Waits until a JavaScript expression of the page gives a true value.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "expression", type: "string", widget: "javascript" },
          { id: "argument", type: "any", optional: true },
          {
            id: "polling_ms",
            type: "integer",
            optional: true,
            advanced: true,
            description: "The time between two checks. Missing: at every frame.",
          },
        ],
        data_outputs: [
          { id: "result", type: "any" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.wait_for_request",
        version: 1,
        title: "Wait for request",
        description:
          "Waits until the page sends a request to a URL, or gets its answer. A request of the step before counts.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "url", type: "string", widget: "url" },
          {
            id: "method",
            type: "string",
            widget: "enum",
            values: ["any", "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"],
            default: "any",
          },
          {
            id: "answered",
            type: "boolean",
            default: true,
            description: "Wait for the answer, not only for the request.",
          },
        ],
        data_outputs: [
          { id: "url", type: "string" },
          { id: "status", type: "integer" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.wait_for_message",
        version: 1,
        title: "Wait for message",
        description:
          "Waits until a page writes a console message, or fails with an error, that holds a text. A message of the step before counts.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "text", type: "string", default: "", description: "Empty: any message." },
          {
            id: "error",
            type: "boolean",
            default: false,
            description: "Wait for an error of a script of the page.",
          },
        ],
        data_outputs: [
          { id: "message", type: "string" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.wait_for_event",
        version: 1,
        title: "Wait for event",
        description: "Waits for the next event of the page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "event",
            type: "string",
            widget: "enum",
            values: [
              "close",
              "crash",
              "domcontentloaded",
              "download",
              "filechooser",
              "frameattached",
              "framedetached",
              "framenavigated",
              "load",
              "popup",
              "websocket",
              "worker",
            ],
            default: "load",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.get_cookies",
        version: 1,
        title: "Get cookies",
        description:
          "Reads the cookies that the browser sends to a URL or to the page, by name. Their values are secrets.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "url", type: "string", widget: "url", optional: true }],
        data_outputs: [
          { id: "cookies", type: "map<string,secret>" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.add_cookie",
        version: 1,
        title: "Add cookie",
        description: "Gives the browser a cookie, for a URL, for a domain, or for the page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "name", type: "string" },
          { id: "value", type: "T" },
          { id: "url", type: "string", widget: "url", optional: true },
          { id: "domain", type: "string", optional: true, advanced: true },
          { id: "path", type: "string", default: "/", advanced: true },
          { id: "expires", type: "datetime", optional: true, advanced: true },
          { id: "http_only", type: "boolean", default: false, advanced: true },
          { id: "secure", type: "boolean", default: false, advanced: true },
          {
            id: "same_site",
            type: "string",
            widget: "enum",
            values: ["Strict", "Lax", "None"],
            optional: true,
            advanced: true,
          },
        ],
        type_variables: { T: ["string", "secret"] },
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.clear_cookies",
        version: 1,
        title: "Clear cookies",
        description:
          "Removes the cookies of the browser: all of them, or those with a name, a domain or a path.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "name", type: "string", optional: true },
          { id: "domain", type: "string", optional: true },
          { id: "path", type: "string", optional: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.save_storage_state",
        version: 1,
        title: "Save storage state",
        description:
          "Writes the cookies and the local storage of the browser into a file of the run, for Load storage state.",
        capabilities: ["browser", "filesystem"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "name", type: "string", default: "storage-state.json", advanced: true },
        ],
        data_outputs: [
          { id: "path", type: "string" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.load_storage_state",
        version: 1,
        title: "Load storage state",
        description:
          "Gives the browser the cookies and the local storage of a file that Save storage state wrote, or of a file of the test case.",
        capabilities: ["browser", "filesystem"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "file", type: "string", widget: "file" }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.get_storage",
        version: 1,
        title: "Get storage",
        description:
          "Reads the items of the local or of the session storage of the page. Their values are secrets.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "kind",
            type: "string",
            widget: "enum",
            values: ["local", "session"],
            default: "local",
          },
        ],
        data_outputs: [
          { id: "items", type: "map<string,secret>" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.set_storage",
        version: 1,
        title: "Set storage item",
        description: "Writes an item of the local or of the session storage of the page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "kind",
            type: "string",
            widget: "enum",
            values: ["local", "session"],
            default: "local",
          },
          { id: "name", type: "string" },
          { id: "value", type: "T" },
        ],
        type_variables: { T: ["string", "secret"] },
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.clear_storage",
        version: 1,
        title: "Clear storage",
        description:
          "Removes an item, or every item, of the local or of the session storage of the page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "kind",
            type: "string",
            widget: "enum",
            values: ["local", "session"],
            default: "local",
          },
          { id: "name", type: "string", optional: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.set_geolocation",
        version: 1,
        title: "Set geolocation",
        description: "Sets the position that the pages get from the browser, or takes it away.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "latitude", type: "float", optional: true },
          { id: "longitude", type: "float", optional: true },
          {
            id: "accuracy",
            type: "float",
            optional: true,
            advanced: true,
            description: "In metres.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.set_permissions",
        version: 1,
        title: "Set permissions",
        description: "Sets the permissions that the pages have, in place of those given before.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "permissions",
            type: "list<string>",
            default: [],
            description: "For example geolocation, notifications, camera. Empty: none.",
          },
          {
            id: "origin",
            type: "string",
            optional: true,
            advanced: true,
            description: "Only for this site. Missing: for every site.",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.set_offline",
        version: 1,
        title: "Set offline",
        description: "Cuts the pages off the network, or connects them again.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "offline", type: "boolean", default: true }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.set_headers",
        version: 1,
        title: "Set headers",
        description:
          "Sets the headers that every request of the pages carries, in place of those given before.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "headers", type: "map<string,T>", default: {} }],
        type_variables: { T: ["string", "secret"] },
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.emulate_media",
        version: 1,
        title: "Emulate media",
        description:
          "Changes the media features of CSS that the page sees: print, colour scheme, reduced motion, forced colours, contrast.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "media",
            type: "string",
            widget: "enum",
            values: ["screen", "print"],
            optional: true,
          },
          {
            id: "color_scheme",
            type: "string",
            widget: "enum",
            values: ["light", "dark", "no-preference"],
            optional: true,
          },
          {
            id: "reduced_motion",
            type: "string",
            widget: "enum",
            values: ["reduce", "no-preference"],
            optional: true,
          },
          {
            id: "forced_colors",
            type: "string",
            widget: "enum",
            values: ["active", "none"],
            optional: true,
          },
          {
            id: "contrast",
            type: "string",
            widget: "enum",
            values: ["more", "no-preference"],
            optional: true,
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.route",
        version: 1,
        title: "Route",
        description:
          "Answers the requests to a URL in place of the server, aborts them, or sends them on with more headers.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "url", type: "string", widget: "url" },
          {
            id: "action",
            type: "string",
            widget: "enum",
            values: ["fulfill", "abort", "continue"],
            default: "fulfill",
          },
          { id: "status", type: "integer", default: 200 },
          { id: "body", type: "T", optional: true },
          { id: "content_type", type: "string", optional: true },
          {
            id: "headers",
            type: "map<string,string>",
            default: {},
            advanced: true,
            description: "Of the answer; with continue, added to the request.",
          },
          {
            id: "error",
            type: "string",
            widget: "enum",
            values: [
              "aborted",
              "accessdenied",
              "addressunreachable",
              "blockedbyclient",
              "blockedbyresponse",
              "connectionaborted",
              "connectionclosed",
              "connectionfailed",
              "connectionrefused",
              "connectionreset",
              "internetdisconnected",
              "namenotresolved",
              "timedout",
              "failed",
            ],
            default: "failed",
            advanced: true,
          },
        ],
        type_variables: { T: ["string", "secret"] },
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.unroute",
        version: 1,
        title: "Remove route",
        description: "Removes the route of a URL, or every route.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "url", type: "string", widget: "url", optional: true }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.route_from_har",
        version: 1,
        title: "Route from network log",
        description: "Answers the requests of the pages from a network log (HAR) of the test case.",
        capabilities: ["browser", "filesystem"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "file", type: "string", widget: "file" },
          {
            id: "not_found",
            type: "string",
            widget: "enum",
            values: ["abort", "fallback"],
            default: "abort",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.route_web_socket",
        version: 1,
        title: "Route web socket",
        description:
          "Keeps the web sockets to a URL away from the server: each message gets a reply, or the socket closes.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "url", type: "string", widget: "url" },
          { id: "reply", type: "string", optional: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.add_script",
        version: 1,
        title: "Add script",
        description:
          "Runs a script in the page, or in every document that the pages open from now on.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "script", type: "string", widget: "javascript" },
          { id: "every_document", type: "boolean", default: false },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: false,
      },
      {
        id: "web.add_style",
        version: 1,
        title: "Add style",
        description: "Adds a style sheet to the page.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [{ id: "css", type: "string", widget: "multiline" }],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: false,
      },
      {
        id: "web.set_content",
        version: 1,
        title: "Set content",
        description: "Replaces the document of the page with an HTML text.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "html", type: "string", widget: "multiline" },
          {
            id: "wait_until",
            type: "string",
            widget: "enum",
            values: ["domcontentloaded", "load", "networkidle"],
            default: "load",
          },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: true,
        screenshot: true,
        timeout: true,
      },
      {
        id: "web.pdf",
        version: 1,
        title: "Save as PDF",
        description:
          "Prints the page into a PDF file of the run. Only Chromium without a window can do it.",
        capabilities: ["browser", "filesystem"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "name", type: "string", default: "page.pdf", advanced: true },
          {
            id: "paper",
            type: "string",
            widget: "enum",
            values: [
              "Letter",
              "Legal",
              "Tabloid",
              "Ledger",
              "A0",
              "A1",
              "A2",
              "A3",
              "A4",
              "A5",
              "A6",
            ],
            default: "A4",
          },
          { id: "landscape", type: "boolean", default: false, advanced: true },
          { id: "background", type: "boolean", default: false, advanced: true },
        ],
        data_outputs: [
          { id: "path", type: "string" },
          { id: "size_bytes", type: "integer" },
          { id: "measure", type: "measure" },
        ],
        measurable: true,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.clock",
        version: 1,
        title: "Clock",
        description:
          "Drives the clock of the pages: installs it, moves it forward, pauses or resumes it, or fixes the time.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          {
            id: "action",
            type: "string",
            widget: "enum",
            values: [
              "install",
              "fast_forward",
              "run_for",
              "pause_at",
              "resume",
              "set_fixed_time",
              "set_system_time",
            ],
            default: "install",
          },
          { id: "time", type: "datetime", optional: true },
          { id: "duration_ms", type: "integer", optional: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
      {
        id: "web.handle_overlay",
        version: 1,
        title: "Handle overlay",
        description:
          "When an element (a banner, a dialog of the site) shows up before an action, clicks it or another element, then goes on with the action.",
        capabilities: ["browser"],
        exec: { inputs: ["in"], outputs: ["then", "on_failure"] },
        data_inputs: [
          { id: "locator", type: "locator", widget: "locator" },
          {
            id: "action",
            type: "string",
            widget: "enum",
            values: ["add", "remove"],
            default: "add",
          },
          {
            id: "click",
            type: "locator",
            widget: "locator",
            optional: true,
            description: "The element to click. Missing: the element that showed up.",
          },
          { id: "times", type: "integer", optional: true, advanced: true },
        ],
        data_outputs: [{ id: "measure", type: "measure" }],
        measurable: false,
        screenshot: false,
        timeout: false,
      },
    ],
  },
];

/** The smallest valid test case (fixtures/testcases/minimal): a new test case starts as this. */
export const blankTestcase: Testcase = {
  format: 1,
  settings: {
    browser: {
      engine: "chromium",
      viewport: { width: 1280, height: 800 },
      device_scale_factor: 1,
      locale: "en-US",
    },
    screenshots: { on_success: false, on_failure: true, definition: true },
    artifacts: { video: "on_failure", network_log: "on_failure", diagnostic_trace: "off" },
    measures: { default_detail: "basic", timing_source: "browser", declared_from_code: true },
  },
  parameters: [],
  variables: [],
  graphs: {
    main: { nodes: [{ id: "n1", type: "flow.start" }], edges: [] },
    fail: { nodes: [{ id: "f1", type: "flow.start" }], edges: [] },
    exit: { nodes: [{ id: "e1", type: "flow.start" }], edges: [] },
  },
  functions: {},
};
export const blankLayout: Layout = {
  format: 1,
  graphs: {
    main: { orientation: "vertical", nodes: { n1: { x: 0, y: 0 } } },
    fail: { orientation: "vertical", nodes: { f1: { x: 0, y: 0 } } },
    exit: { orientation: "vertical", nodes: { e1: { x: 0, y: 0 } } },
  },
  functions: {},
};
