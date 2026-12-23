# The tool server

`alyvix-studio --mcp` starts Alyvix Studio without a window, as a server of the Model Context
Protocol on standard input and output. A program that speaks the protocol (the **client**: the
program in which a user talks with an assistant) can then open, build, check, save, run and record
Alyvix test cases with the same tools as the assistant panel of Studio. The tools are described in
[assistant.md](assistant.md#the-tools-of-an-assistant); this document says how the tool server offers them.

The server is the package `packages/mcp-server`; the desktop application starts it with
`apps/desktop/src/main/tool-server.ts`. The tool server is a plain Node.js program, with no part
of Electron: the Studio program runs it as Node.js (the variable `ELECTRON_RUN_AS_NODE`), so no
browser engine starts for it.

## The parts

```mermaid
flowchart LR
    CLIENT["Client of an assistant"]
    subgraph process ["The tool server (the Studio program as Node.js, no window)"]
        TS["apps/desktop main/tool-server.ts: serveTools"]
        ST["main/settings.ts: SettingsStore"]
        RP["main/runtime/process.ts: RuntimeProcess"]
        subgraph mcp ["packages/mcp-server"]
            SRV["server.ts: serveOnStreams, createToolServer"]
            SES["tool-session.ts: ToolSession (AssistantHost)"]
        end
        AT["assistant-tools: AssistantTools"]
        ED["graph-model: TestcaseEditor"]
        SHARED["editor-ui/session: loadFile, agreeOnProtocol, runEvent, runResult, recordedAction, code pins"]
    end
    RT["Alyvix runtime: python -P -m alyvix session --stdio"]
    FILE[("settings.json")]
    CLIENT -->|"JSON-RPC, one message per line, on standard input"| SRV
    SRV -->|"results on standard output"| CLIENT
    TS -->|"starts with the streams of the process"| SRV
    TS -->|"where the runtime is"| ST
    ST -->|"reads"| FILE
    SRV -->|"call(name, input), after the schema check"| SES
    SES -->|"the tools of an assistant, autoApply"| AT
    AT -->|"commands, one at a time"| ED
    SES -->|"pure parts shared with the editor, the answer of get_run_result"| SHARED
    SES -->|"StartRuntime: start, request, close"| RP
    RP -->|"JSON-RPC with Content-Length, on standard input and output"| RT
```

_The parts of the tool server and what passes between them. The package knows nothing of
Electron: what it needs from outside is the function that starts a runtime (`StartRuntime`, in
`runtime.ts`), which the desktop application gives. The tests give a fake one._

- **The protocol** is served by the official TypeScript SDK (`@modelcontextprotocol/server`).
  Each tool is registered with its JSON Schema; the SDK checks the input of a call against it
  before the tool server gets it, and answers a wrong input with a tool error that names the
  member that is wrong.
- **The open test case** lives in a `TestcaseEditor`, as in a window. `ToolSession` is the host of
  `AssistantTools` (`AssistantHost`) without a window: there is nobody to show a proposal to, so
  `autoApply` is on and the proposal is settled after every call.
- **The runtime** starts when a tool first needs it, the way Studio starts it: the setting
  `runtime.python` of the user (the same `settings.json` as the window), else the variable
  `ALYVIX_STUDIO_PYTHON`; then `initialize` with the protocol version of the editor. A runtime that
  ends is started again by the next tool that needs it, and gets the file of the test case again.
- **Calls are done one after the other**, in the order they came, also when a client sends
  several at once.

## One tool call

```mermaid
sequenceDiagram
    participant C as Client
    participant S as McpServer (SDK)
    participant T as ToolSession
    participant A as AssistantTools
    participant E as TestcaseEditor
    participant R as RuntimeProcess
    participant P as Alyvix runtime
    C->>S: tools/call validate {}
    Note over S: the input is checked against the schema of validate
    S->>T: call("validate", {})
    T->>A: call("validate", {})
    A->>T: validate(the test case, its code)
    T->>R: request("validate", testcase, code, requirements)
    R->>P: validate (Content-Length frame)
    P-->>R: problems, code_pins
    R-->>T: the answer, or a HostError after the time limit
    T->>E: update_node, when the code of a node declares other pins
    T-->>A: the problems
    A-->>T: the result
    T->>A: settle()
    A-->>T: nothing to apply
    T-->>S: the result
    S-->>C: text content: the problems as JSON
```

_A call that reaches the runtime. A change (`add_node`, `connect`, ...) goes the same way until
`AssistantTools`, which applies it to a copy; `settle` then executes it on the editor. A refusal
comes back as a tool result with `isError` and a plain message: what is wrong and what to do._

## Start and end of the process

```mermaid
sequenceDiagram
    participant C as Client
    participant M as main.ts (Electron)
    participant T as tool-server-main.ts (Node.js)
    participant S as ToolSession
    participant P as Alyvix runtime
    alt the client starts alyvix-studio --mcp (the launcher of an installation)
        C->>T: the launcher starts the Studio program with ELECTRON_RUN_AS_NODE and tool-server.js
    else the client starts the Studio program with --mcp (the AppImage)
        C->>M: starts the Studio program with --mcp
        Note over M: no single-instance lock: a Studio window may be open
        M->>T: starts itself again as Node.js on tool-server.js, with its own streams and its user data folder
    end
    T->>T: serveTools: read settings.json, serve on standard input and output
    C->>T: initialize, tools/list, tools/call ...
    T->>S: the first call that needs the runtime
    S->>P: start, initialize
    alt the client closes standard input
        C->>T: end of the input
    else the process gets SIGTERM or SIGINT
        C->>T: signal
    end
    T->>S: close()
    S->>P: shutdown, the process tree is killed after 10 seconds
    P-->>S: the process has ended, with its browsers
    T->>M: the process ends with code 0, and main.ts ends with the same code
```

_The life of the process, in the two ways to start it. When the tool server is killed instead,
the runtime sees the end of its own standard input, ends its run and ends too, as the session
protocol says._

- **Standard output carries only messages of the protocol**, from its first byte: an end-to-end
  test reads it raw. Logs, and what the runtime writes on its standard error, go to standard
  error, and to the log file that the window writes too ([desktop.md](desktop.md), "The log
  file"). No tool gets the value of a secret, so no log holds one.
- **Why plain Node.js.** On Windows, the graphical start of Electron writes one empty line on
  standard output before any code of an application runs, and no option turns that off. Started
  as Node.js, the Studio program writes nothing of its own. With `--mcp` the graphical start
  comes first and only then starts the tool server, so on Windows that one line is still there.
  The command `alyvix-studio` of an installation always takes the Node.js way (see "Registering
  the server in a client").
- **Another Studio at the same time.** The tool server takes no single-instance lock, opens no
  window and keeps no recovery copy, so it works while a Studio window of the same user is open.
  It reads the same `settings.json` as the window: the one of the user data folder that Electron
  gives the window, or the one of the argument `--user-data-dir=<folder>`.
- **What the tool server starts** never gets the variable `ELECTRON_RUN_AS_NODE`: the tool server
  takes it out of its own environment first, so that the runtime, a browser or an application of
  the user start as they always do.

## The tools

The file tools exist only in the tool server: Studio has a window with an open test case, the tool
server has none until the client opens or starts one. Any other tool before that answers that no
test case is open, and names `open_testcase` and `new_testcase`.

The answer to `initialize` carries `instructions`: what a test case is and how to work with the
tools (`ASSISTANT_INSTRUCTIONS` of `packages/assistant-tools`), the same text that the panel of
Studio sends, without its sentence about the review, because here changes go in at once.

| Tool                   | What it does                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| `open_testcase`        | Opens a `.alyvix` file through the runtime (`load`); answers with its name and its problems     |
| `new_testcase`         | Starts a new test case with the event graphs main, fail and exit                                |
| `save_testcase`        | Saves through the runtime (`save`) into the file of the test case, or into a new `.alyvix` file |
| `get_testcase_outline` | The whole test case in short: parameters, variables, and per graph the nodes, edges and groups  |
| `get_node`             | One node with its inputs, config, measure, pins and edges                                       |
| `get_node_type`        | What a node type is: its pins and the JSON Schema of its config                                 |
| `read_guide`           | The user guide of Studio: the list of its chapters, or the text of one chapter                  |
| `read_code_node`       | The Python text of a code node                                                                  |
| `write_code_node`      | A new Python text for a code node                                                               |
| `validate`             | Full validation by the runtime; the pins of code nodes follow their code                        |
| `run`                  | Saves the test case into its file and starts a run                                              |
| `get_run_result`       | The state of the last run, or how it ended (also `stopped`): the failed nodes, the measures     |
| `start_recording`      | Opens a browser where the user records; each step becomes a node                                |
| `inspect_page`         | The accessibility tree of the page of the recording (only with `--allow-page-content`)          |
| `test_locator`         | Counts and highlights what a locator finds in that page (only with `--allow-page-content`)      |
| `add_node`             | Adds a node of a node type; the description names every node type                               |
| `remove_nodes`         | Takes nodes away, with their edges                                                              |
| `move_nodes`           | Puts nodes at new places                                                                        |
| `resize_node`          | Gives a node a size of its own                                                                  |
| `orient_nodes`         | Turns nodes, or gives them the direction of their graph again                                   |
| `connect`              | Adds an execution edge or a data edge                                                           |
| `disconnect`           | Takes an edge away                                                                              |
| `set_input`            | Says where a data input takes its value from                                                    |
| `update_node`          | Changes the title, the config, the measure of a node                                            |
| `add_group`            | Puts a named box around nodes                                                                   |
| `remove_group`         | Takes the box away; its nodes stay                                                              |
| `update_group`         | Changes the name, the nodes or the measure of a group                                           |
| `collapse_group`       | Draws a group as one node, or as its nodes again                                                |
| `add_function`         | Adds a function with its entry and return nodes                                                 |
| `remove_function`      | Takes a function away                                                                           |
| `update_function`      | Changes the name, the description, the pins or the measure of a function                        |
| `rename_function_pin`  | Gives a pin of a function another id                                                            |
| `function_from_nodes`  | Moves nodes into a new function and calls it in their place                                     |
| `expand_function`      | Puts a copy of the nodes of a function in the place of its call                                 |
| `add_variable`         | Adds a variable to the test case or to a function                                               |
| `update_variable`      | Changes a variable                                                                              |
| `remove_variable`      | Takes a variable away                                                                           |
| `add_parameter`        | Adds a parameter: a typed value that a run gets from outside                                    |
| `update_parameter`     | Changes a parameter                                                                             |
| `remove_parameter`     | Takes a parameter away                                                                          |
| `update_settings`      | Changes the settings of the test case: browser, screenshots, recordings, measures               |
| `remove_screenshot`    | Takes a screenshot away, and its id from the nodes that name it                                 |

The client gets the full description and the input schema of each tool with `tools/list`; a unit
test checks that the list is the one of `assistant-tools` plus the three file tools, and another
one that this table names every tool.

How the tools behave without a window:

- **Files.** Only full paths of files whose name ends with `.alyvix`. Opening and saving go through
  the runtime session, as in Studio: the tool server never reads an archive itself. A report of a
  run is refused by `open_testcase`. A new test case is saved as a new file with an identity of
  its own (`fresh`).
- **Changes** are applied at once: every call that changes the test case is settled before the
  answer goes back. Nothing is saved until `save_testcase` or `run`.
- **`run`** saves the test case into its file first, because the runtime runs the file it saved
  last; a new test case must be saved with a path before. The run gets the defaults of the
  parameters: the tool server has no form and no vault, so a test case whose secret or file
  parameters have no value is refused by the runtime, with its reason, and runs from Studio. The
  browser shows its window, as the default of the run form of Studio.
- **`start_recording`** answers as soon as the browser is open. The nodes come into the graph
  while the user records, after the node of `after`, each with the picture of its step; the user
  ends the recording with the button in the page. The address in `url` must start with `http://`
  or `https://`: the browser of a recording never opens a file of the computer or a page of the
  browser itself for an assistant.
- **`inspect_page` and `test_locator`** work on the page of a recording. The runs of the tool
  server never wait at a node, so there is no paused run to inspect. Both tell what the page
  holds (a locator can ask for a text, one question at a time), so both need
  `--allow-page-content`.
- **`open_testcase` and `save_testcase`** take the full path of a `.alyvix` file. On Windows the
  path must have a drive letter: a network share (`\\computer\share\...`) would make the
  system sign in at another computer, and a name with a colon is a stream hidden in another
  file. A share that the user connected as a drive works.
- **`validate`** writes the pins that the function of a `code.python` node declares into the
  config of the node, as "Update the pins" of Studio does, and names those nodes in
  `updated_pins`.

## Registering the server in a client

A client starts the server as a program with arguments and variables. The way to write it down
differs from one client to another; most take an entry like this one, on every system:

```json
{
  "servers": {
    "alyvix": {
      "command": "alyvix-studio",
      "args": ["--mcp"]
    }
  }
}
```

`alyvix-studio` is the command that the installers put on the path ([installers.md](installers.md));
on macOS the menu command **Install the Command Line Tool…** puts it there, or write its full path,
`/Applications/Alyvix Studio.app/Contents/Resources/bin/alyvix-studio`. The command runs the
Studio program as Node.js on the tool server, so its standard output carries only the protocol.

| Argument                   | Meaning                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `--mcp`                    | Start the tool server instead of a window                                                                          |
| `--allow-page-content`     | `inspect_page` and `test_locator` tell the client what pages hold; without it, they refuse and say how to allow it |
| `--user-data-dir=<folder>` | Read `settings.json` in this folder instead of the user data folder of Studio                                      |

The runtime is the one of the settings of Studio (**Settings, Runtime**); when the setting is
empty, the variable `ALYVIX_STUDIO_PYTHON`, and without it the private Python of the installation.

The AppImage of Linux puts no command on the path: its entry is the full path of the AppImage with
`--mcp`, which starts the tool server through the graphical start of the program. In a clone of
this repository, after `npm run build`, the entry names the Electron program of the repository
(the path that `node -e "console.log(require('electron'))"` prints in `apps/desktop`), with
`"args": ["<the full path of dist/main/tool-server.js in apps/desktop>"]` and
`"env": { "ELECTRON_RUN_AS_NODE": "1" }`.

## What leaves the machine

The tool server itself sends nothing to a network: it talks with the client on standard input and
output, and with the runtime process. But the client sends what it gets to the assistant, which
usually runs at a provider. That is:

- the documents of the test case: graphs, nodes and their inputs (also the values that a recording
  wrote into them, such as the text typed into a field), parameters with their defaults,
  variables, groups and functions;
- the code of code nodes;
- the problems of a validation and the results of runs: names of nodes, messages of failures,
  measures. The runtime masks the values of secrets in everything it reports;
- only with `--allow-page-content`: what a locator finds in the page of a recording (a count and
  rectangles), and the accessibility tree of that page, with its texts.

Never: the value of a secret parameter (no tool reads the vault, and the documents of a test case
never hold one; a recorded field that hides its text reads a secret parameter), the pictures of
the test case or of a run, the files themselves.

## What the calling program must ask its user

There is no review in the tool server: a change is applied as soon as it is called. The client is
the one that shows the user what the assistant wants to do, so it must:

- ask the user before every call of a tool that changes the test case (the editing tools,
  `write_code_node`) and show its input;
- ask before `save_testcase` (it writes a file, and may write over one), and before
  `open_testcase` and `new_testcase` (changes that were not saved are lost);
- ask before `run` (it saves the test case, opens a browser and runs the test case on this
  computer, its code nodes too, with the rights of the user) and before `start_recording` (it
  opens a browser);
- ask before it starts the server with `--allow-page-content`: from then on the content of the
  pages of a recording goes to the assistant.

The reading tools (`get_testcase_outline`, `get_node`, `get_node_type`, `read_guide`, `read_code_node`,
`validate`, `get_run_result`) change nothing but the pins of code nodes after `validate`, which
follow code that the user already accepted.

## Errors

- A tool that fails answers with a tool result marked `isError` and a plain message: what is wrong
  and what to do. Never a stack trace, an internal path of the program or a raw error of the
  runtime: the messages of the runtime are written to be shown, and anything else becomes "The
  tool server failed to do this", with the details on standard error.
- **A runtime that cannot start** says why and what to install: no interpreter set (set one in
  Studio, under Settings, Runtime), an interpreter that cannot be started (check the path), an
  interpreter without the `alyvix` package (install it there), a runtime of another release
  (install the one of the same release as Studio). The next call tries again.

## Tests

- `packages/mcp-server/src/tool-server.test.ts`: the server with a fake runtime, through the
  in-memory transport of the SDK: the list of the tools, the refusal before a test case is open,
  a test case built, validated, saved and opened by a second server, a run and its result, a
  recording, page content, wrong files and inputs, a runtime that cannot start, and the end of
  the runtime when the session closes.
- `apps/desktop/src/main/user-data.test.ts`: the user data folder on each system.
- `apps/desktop/e2e/tool-server.test.ts`: the built tool server, started as a client starts it.
  Without a runtime: the first byte of standard output belongs to the answer to `initialize`, and
  the process ends by itself when its input closes; the short form with `--mcp` lists the same
  tools and leaves no process behind. With a real runtime, while a Studio window of the same user
  is open: the client of the SDK builds a test case of two nodes and an edge, validates it, saves
  it, and a second server opens the file and finds the nodes. After each server, the test checks
  that the process ended by itself when its input closed, and that every process it started, the
  runtime included, is gone. The test also checks that the user data folder the tool server
  works out is the one Electron gives the window.
