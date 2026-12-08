# Alyvix Studio

Alyvix Studio is the visual editor of Alyvix test cases: a canvas where a test case is a graph of
nodes, with a recorder, an inspector for locators, a drawing surface for computer vision, run and
debug, and a player that replays a run on the graph.

Studio does not execute test cases itself. It starts the Alyvix runtime (the Python package
`alyvix`, in its own repository) and talks to it.

> **Status:** early development. The repository holds the shared tooling (formatting, linting, type
> checking, tests, dependency checks), the interface between the editor and its host, the model of
> a test case (`graph-model`), the look of the editor (`theme`) and the desktop application: a
> window that starts the Alyvix runtime, opens and saves test cases through it, shows a graph on
> the canvas with the problems the runtime finds, and a small view of the settings of the user.
> The other packages below are added step by step.

## Architecture

```mermaid
flowchart LR
    subgraph packages ["packages/"]
        GM["graph-model: test case model, editing commands, undo"]
        UI["editor-ui: canvas, nodes, panels"]
        RP["report-player: replay of a run on the graph"]
        TH["theme: Carbon tokens, light and dark themes, fonts"]
        MCP["mcp-server: editing commands as tools"]
    end
    subgraph apps ["apps/"]
        DESK["desktop: Electron main process, preload script, window"]
    end
    RUNTIME["Alyvix runtime process (other repository)"]
    UI -->|"every edit is a command"| GM
    UI -->|"styles"| TH
    RP -->|"reads the model"| GM
    RP -->|"styles"| TH
    MCP -->|"runs commands"| GM
    DESK -->|"hosts, through the HostBridge interface"| UI
    DESK -->|"JSON-RPC on standard input and output"| RUNTIME
```

_The workspaces and how they depend on each other. Today `graph-model`, the host part, the canvas
adapter and the first components of `editor-ui`, `theme` and `desktop` exist;
`report-player` and `mcp-server` are planned. The editor talks to the outside only through
one interface, `HostBridge`, so the same editor can later run in a browser host. Every change to a
test case is a command of `graph-model`, which is the only place where a test case is
modified._

`HostBridge` and the pairing with the local companion are described, with their own diagrams, in
[docs/host-bridge.md](docs/host-bridge.md). The desktop application (its processes, what its
window may do, how it owns the runtime process) is described in
[docs/desktop.md](docs/desktop.md), and the settings file of the user in
[docs/settings.md](docs/settings.md).

### Look and language

`packages/theme` holds the look of the editor, the same as the Alyvix module for NetEye: Carbon 10
(`carbon-components`, with `@carbon/vue` for the components), its tokens with the `light` and
`dark` classes and the accent `#0A9D81`, and the IBM Plex fonts, which are files of the
application and never come from the network. Every sentence of the editor is a key of
`packages/editor-ui/src/i18n/en.json`, shown through `i18next` and `i18next-vue`; English is the
first language. A test fails when a component holds a sentence of its own or uses a key that the
English file does not have.

### The model of a test case

The format of a test case is defined once, in the folder `alyvix/spec/` of the runtime repository. Studio
has that repository as the Git submodule `alyvix-alpha`, pinned to one commit, and builds
`graph-model` from it.

```mermaid
flowchart LR
    subgraph submodule ["alyvix-alpha: submodule, pinned commit"]
        SCHEMAS["alyvix/spec/schemas/*.schema.json"]
        NODES["alyvix/spec/nodes/*.json: node descriptors"]
    end
    subgraph gm ["packages/graph-model"]
        GEN["scripts/generate.ts"]
        GENERATED["src/generated: spec-types.ts, spec-data.ts"]
        MODEL["TestcaseModel, GraphView"]
        COMPAT["checkConnection"]
    end
    RUNTIME["Alyvix runtime: session command load"]
    SERVER["Alyvix Server: graph of a test case"]
    UI["packages/editor-ui"]
    SCHEMAS -->|"read by"| GEN
    NODES -->|"read by"| GEN
    GEN -->|"writes types, schemas, descriptors"| GENERATED
    GENERATED -->|"types, schema validation, node catalog"| MODEL
    RUNTIME -->|"testcase.json and layout.json as JSON, through HostBridge"| UI
    SERVER -->|"testcase.json and layout.json as JSON, through HostBridge"| UI
    UI -->|"TestcaseModel.load, lookups"| MODEL
    UI -->|"may this edge be drawn?"| COMPAT
    COMPAT -->|"pins from descriptors, edges"| MODEL
```

_Where `graph-model` sits. The editor never opens an archive: the runtime or the server reads it
and sends the JSON documents. `TestcaseModel.load` checks them against the schemas of the pinned
specification and refuses a document that does not follow them, with the place of every error.
The model then answers the lookups of the editor (a node by id, the pins of a node from its
descriptor, the edges of a pin, the event graphs, functions and groups), and `checkConnection`
says whether an edge may be drawn from one pin to another, or why not._

The types, the schemas and the node descriptors in `src/generated` are written by
`scripts/generate.ts` and kept in Git, so a change of the pinned specification shows up as a diff
of the types in the same commit. A check fails when they differ from what the pinned
specification gives.

### Editing: commands, undo and redo

Nothing changes a test case except a **command**: plain data such as
`{ type: "connect", graph, from, to }`. The canvas, and later the recorder, the converter and the
assistant tools, all send the same commands, so no change can go around the checks.

```mermaid
flowchart LR
    subgraph ui ["packages/editor-ui"]
        CANVAS["Canvas library: @xyflow/vue"]
        ADAPTER["canvas/adapter.ts"]
    end
    subgraph gm ["packages/graph-model"]
        EDITOR["TestcaseEditor: execute, undo, redo"]
        APPLY["applyCommand"]
        CHECK["checkConnection, partIssues"]
        MODEL["TestcaseModel"]
    end
    CANVAS -->|"edge drawn, nodes dragged, selection deleted"| ADAPTER
    ADAPTER -->|"connectCommands, moveCommand, turnCommand, removeCommands"| EDITOR
    EDITOR -->|"each command of a step, in order"| APPLY
    APPLY -->|"may these pins be connected? is this node valid?"| CHECK
    APPLY -->|"a new model that shares what did not change"| EDITOR
    EDITOR -->|"onChange: the current model"| MODEL
    MODEL -->|"canvasNodes, canvasEdges"| ADAPTER
    ADAPTER -->|"nodes and edges to draw"| CANVAS
```

_One turn of an edit. The canvas never changes a test case by itself: what the user does becomes
commands, and what the canvas draws is always made from the model again._

| Command               | What it does                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `add_node`            | Adds a node of a known type at a place; without an id it gets the first free one                           |
| `remove_nodes`        | Takes nodes away with their edges, their places and their membership of groups; an empty group goes too    |
| `move_nodes`          | Changes where nodes are                                                                                    |
| `orient_nodes`        | Turns nodes alone, vertical or horizontal, or gives them the direction of their graph again                |
| `connect`             | Adds an edge from an output pin to an input pin, when `checkConnection` allows it                          |
| `disconnect`          | Takes an edge away                                                                                         |
| `set_input`           | Says where a data input takes its value from (a value, a parameter, a variable, an expression), or nothing |
| `update_node`         | Changes the title, the configuration, the measure, the time limit and the other settings of a node         |
| `add_group`           | Puts a box with a name around nodes of one graph that are in no group yet                                  |
| `remove_group`        | Takes the box away; its nodes stay                                                                         |
| `update_group`        | Changes the name, the nodes, the measure or the time budget of a group                                     |
| `collapse_group`      | Draws a group as one node, or as its nodes again (only `layout.json` changes)                              |
| `add_function`        | Adds a function with an entry node and a return node, connected                                            |
| `remove_function`     | Takes a function away; refused while a `Call function` node calls it                                       |
| `update_function`     | Changes the name, the description, the inputs, the outputs or the measure of a function                    |
| `function_from_nodes` | Moves nodes into a new function and puts a node that calls it in their place                               |
| `expand_function`     | Puts a copy of the nodes of a function in the place of a node that calls it                                |

- **A step is all or nothing.** `TestcaseEditor.execute` takes one command or several; they
  become one step of the undo list, and when one of them is refused nothing changes. A refusal
  is a code and a sentence that can be shown to the user.
- **Undo is a walk through models, not a list of opposite commands.** A command never changes
  the documents it starts from: it gives back new ones that share every part that did not
  change. The editor keeps the last 200 models; undo and redo move between them.
- **Checks.** A command checks what it changes: the node or the place against its part of the
  schema, an edge with `checkConnection`. It does not read the whole document again, so a
  command on a graph of 2 000 nodes takes a few milliseconds. The full validation of a test
  case stays with the runtime (`validate`).
- **Pins that go away.** When a change of a node takes pins away (fewer cases of a switch, a
  name less in a template), the edges of those pins go with them in the same step. The inputs
  and outputs of a function are the pins of its entry node, of its return nodes and of every
  node that calls it, in any graph: `update_function` does the same for all of them.
- **Nodes become a function, and a call becomes nodes again** (`functions.ts`). The data edges
  that cross the border of the moved nodes become the inputs and outputs of the function, named
  after the pins of the moved nodes; the execution must enter at one pin and leave towards one
  pin, or the command is refused. Expanding is refused when the copy would not do what the call
  does: the failure output of the call is connected, the function has several Return nodes
  whose outputs are used, or a group would have to hold another group. A measure or a time
  limit of the call lives on as a group around the copies.
- **A command is about one graph or about the test case.** The commands of nodes, edges and
  groups name their graph; the commands of functions do not.
- The commands for variables and parameters come with the parts of the editor that need them;
  each one is a function in `commands.ts`.

### The canvas

`GraphCanvas` shows one graph of a test case and lets the user change it with the mouse and the
keyboard. One component, `TestcaseNode`, draws every node type: what a node shows comes from its
descriptor, so a new node type needs no new component.

```mermaid
flowchart TB
    APP["EditorApp.vue (packages/editor-ui/src/app)"]
    EDITOR["TestcaseEditor (packages/graph-model)"]
    subgraph canvas ["packages/editor-ui/src/canvas"]
        GRAPH["GraphCanvas.vue"]
        ADAPTER["adapter.ts"]
        NODE["TestcaseNode.vue"]
        PINS["NodePins.vue"]
    end
    LIBRARY["VueFlow (@xyflow/vue)"]
    APP -->|"editor, graph of the chosen tab, rendering: canvasRendering of the advanced settings"| GRAPH
    GRAPH -->|"refused: why a change of the user was not accepted"| APP
    GRAPH -->|"viewport: place and zoom, kept for saving"| APP
    APP -->|"focusNode: the node of a chosen problem"| GRAPH
    EDITOR -->|"onChange: the model after every step"| GRAPH
    GRAPH -->|"execute: the commands of the user"| EDITOR
    GRAPH -->|"canvasNodes, canvasEdges, commands for what the user did"| ADAPTER
    GRAPH -->|"nodes and edges to draw"| LIBRARY
    LIBRARY -->|"drags, connections, deletions, zoom"| GRAPH
    LIBRARY -->|"draws each node with"| NODE
    GRAPH -->|"provide: far view or not, which pins take the dragged edge"| NODE
    NODE -->|"the pins of one side"| PINS
```

_The parts of the canvas. `EditorApp`, the layout of the window, gives the canvas the test case,
the graph of the chosen tab and the settings of the user. `GraphCanvas` is the only part of the
canvas that talks to the editor; the library draws and reports what the user does, and never
changes the lists it is given by itself._

| What             | How it is drawn (`canvas.css`)                                                      |
| ---------------- | ----------------------------------------------------------------------------------- |
| Node header      | The color of the category of the node (`web`, `vision`, `flow`, ...)                |
| Execution pin    | An arrow that points the way the execution goes                                     |
| Data pin         | A circle in the color of its type; a list or a map is a square                      |
| Pin with an edge | Filled; a pin without an edge is an outline                                         |
| Execution edge   | Thick, neutral, with an arrow head at its target                                    |
| Data edge        | Thin, in the color of the type it carries                                           |
| Vertical node    | Execution input on top, execution outputs at the bottom, data on the left and right |
| Horizontal node  | Every input on the left, every output on the right; the text is never turned        |

| The user                           | The canvas                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| drags a node or a selection        | sends `move_nodes` when it is dropped                                                                   |
| drags an edge from a pin           | lights up the pins that can take it and fades the others; on a drop it sends `connect`                  |
| drops the edge on a full pin       | sends `disconnect` and `connect` as one step: an execution output has one edge, a data input one source |
| presses Delete or Backspace        | sends `remove_nodes` and `disconnect` for the selection, as one step                                    |
| presses O                          | sends `orient_nodes`: the selected nodes take the direction the first of them does not have             |
| zooms out below the far view level | draws the nodes as plain boxes with their execution edges: no pins, no data edges                       |

A canvas opens at the place and zoom that `layout.json` remembers for its graph, or else on the
whole graph. Saving writes the place and zoom of each canvas into `layout.json`; moving the canvas
is not a step of the undo list and does not mark the test case as changed.

**Large graphs.** Four advanced settings of the user decide how much is in the page (see
[docs/settings.md](docs/settings.md)); the defaults keep a graph of 2 000 nodes usable on a
machine without a graphics processor:

- At a working zoom only the nodes on screen are in the page.
- Below the far view level (zoom 0.35) every node is in the page, as a plain box. The nodes that
  were not on screen come in 50 per frame, so the change of view does not stop the page: with
  2 000 nodes its longest frame is about 0.25 s, against 2 s when they all come at once.
- A node that did not change stays the same object from one model to the next, so the library
  does not draw it again.

### Opening, saving and checking a test case

The editor never reads or writes an archive. `useTestcaseFile` (`packages/editor-ui/src/app/testcase-file.ts`)
asks the host to let the user choose a file, and the runtime session to `load`, `save` and
`validate` it (commands of `spec/session-protocol.md` in the runtime repository).

```mermaid
sequenceDiagram
    participant U as User
    participant F as useTestcaseFile
    participant H as HostBridge
    participant R as Runtime session
    U->>F: Open
    F->>H: confirmDiscard() when there are unsaved changes
    F->>H: testCases.pickToOpen()
    H-->>F: file location chosen in a dialog
    F->>R: load (path)
    R-->>F: testcase, layout, code, problems
    Note over F: TestcaseModel.load, then a new TestcaseEditor
    U->>F: a change on the canvas
    F->>H: setUnsavedChanges(true)
    F->>R: validate (testcase, code), 500 ms after the last change
    R-->>F: problems for the Problems panel
    U->>F: Save
    F->>R: save (path, testcase, layout with the viewports, code)
    F->>H: setUnsavedChanges(false)
```

_From opening a file to saving it. A report file, a file that is not an archive, or documents
that `TestcaseModel.load` refuses give a sentence in the status bar, and the test case that was
open stays. A new test case is saved with `new_identity`, so it gets an identity of its own and
not the one of the last file the runtime loaded._

- **New** starts `TestcaseModel.blank()`. **Open**, **Save** and **Save as** are offered only while
  a runtime is running; without one the top bar says so.
- Before unsaved changes are lost (New, Open, closing the window or quitting) the host asks the
  user.
- The runtime keeps the archive it loaded last and takes from it what the JSON documents do not
  hold, such as screenshots. A runtime started again (for example after its setting changed) gets
  the open file again, and so does the runtime after a file that the editor refused.
- The **Problems** panel at the bottom lists what `validate` found. A problem that names a node
  shows the graph of that node, selects the node and brings it to the middle of the canvas.

## Getting started

### Requirements

- Node.js 22.12 or newer in the 22 line
- npm 10
- Read access to the runtime repository `alyvix/alyvix-alpha`, which is private
- To start the application: a Python environment where the `alyvix` package is installed

### Installation

Clone with the submodule, then install the locked dependencies:

```sh
git clone --recurse-submodules https://github.com/alyvix/alyvix-studio.git
cd alyvix-studio
npm ci
```

In a clone made without `--recurse-submodules`, run `git submodule update --init` once.

Some Carbon and IBM Plex packages run a script at installation that sends a report of their use to
IBM, but only on a server of continuous integration. The workflow of this repository turns it off
with `IBM_TELEMETRY_DISABLED=true`; set the same variable on any other such server.

### Configuration

The settings of a user (theme, where the runtime is, rendering of large graphs) are in the file
`settings.json` in the user data folder of Studio, which can be changed in the window or by hand:
see [docs/settings.md](docs/settings.md).

| Environment variable   | Meaning                                                                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ALYVIX_STUDIO_PYTHON` | For development and tests: full path of the Python interpreter of an environment where the `alyvix` package is installed, when the setting `runtime.python` is empty. |

## Usage

```sh
npm start
```

builds the desktop application and starts it. The window opens on a new test case:

| Area       | Content                                                                                 |
| ---------- | --------------------------------------------------------------------------------------- |
| Top bar    | New, Open, Save, Save as; the name and save state; Undo, Redo; Settings                 |
| Tabs       | The three graphs of a test case: Main, Fail, Exit                                       |
| Canvas     | The graph of the chosen tab (see "The canvas" above for what the mouse and the keys do) |
| Problems   | What the runtime found in the test case; a problem that names a node leads to it        |
| Status bar | The version of the runtime, or where to set it; why a file or a change was refused      |

Nodes cannot be added yet: a new test case shows the start node of each graph.

### Moving to a newer specification

The submodule stays on its commit until it is moved on purpose. To take a newer specification,
check out the wanted commit of the runtime repository in the submodule, write the generated files
again, and commit both together:

```sh
git -C alyvix-alpha fetch
git -C alyvix-alpha checkout <commit>
npm run generate --workspace @alyvix/graph-model
npm run check
git add alyvix-alpha packages/graph-model/src/generated
```

## Project structure

```text
alyvix-alpha/               the runtime repository as a submodule; Studio reads only its alyvix/spec/
packages/graph-model/       the test case model: generated types, validation, lookups, pin compatibility,
                            editing commands with undo and redo (commands.ts, functions.ts, editor.ts)
  scripts/generate.ts       writes src/generated from alyvix-alpha/alyvix/spec; --check compares instead
  src/generated/            generated: types, schemas, node descriptors, the blank test case (do not edit)
packages/editor-ui/         the editor
  src/host/                 HostBridge, the companion messages, the list of settings
  src/app/                  mountEditor, the layout of the window (EditorApp), the settings view,
                            the first command to a runtime, opening and saving (testcase-file.ts),
                            the Problems panel
  src/canvas/               the graph canvas: GraphCanvas, the node component, the adapter to the canvas library
  e2e/                      the test page of the canvas and the tests that use it in the browser of Electron
  src/i18n/                 the translator and en.json, the sentences of the editor
packages/theme/             the look: Carbon 10 with the light and dark themes, IBM Plex fonts
  scss/                     styles.scss and the overrides of Carbon components
  src/                      applyTheme: the class of the chosen theme on an element
apps/desktop/               the desktop application (Electron)
  src/main/                 main process: window, its rules, requests of the window, runtime processes, settings file
  src/preload/              the object that the window gets from the main process
  src/renderer/             the page: HostBridge of the desktop application, mounts the editor
  src/shared/               the channels between the window and the main process
  e2e/                      tests that start the built application
docs/host-bridge.md         the interface between the editor and its host, the companion pairing
docs/desktop.md             the desktop application: processes, rules of the window, runtime process
docs/settings.md            the settings file of the user: where it is, its sections, wrong values
tests/                      repository checks: SPDX headers, licenses of the dependencies
eslint.config.js            lint rules
tsconfig.json               strict TypeScript settings for the whole repository
vitest.config.ts            unit tests; vitest.e2e.config.ts: the tests of apps/desktop/e2e and packages/editor-ui/e2e
package.json                workspaces, scripts, tool versions
.github/workflows/ci.yml    checks on Windows and Linux
```

## Testing

| Check                                                     | Command                  |
| --------------------------------------------------------- | ------------------------ |
| Format                                                    | `npm run format:check`   |
| Lint                                                      | `npm run lint`           |
| Types                                                     | `npm run typecheck`      |
| Generated files match the pinned specification            | `npm run generate:check` |
| Tests (including SPDX headers and dependency licenses)    | `npm test`               |
| Advisories                                                | `npm audit`              |
| All of the first five                                     | `npm run check`          |
| The built desktop application and the canvas, in a window | `npm run test:e2e`       |

The tests of `graph-model` read the fixtures and descriptors of `alyvix-alpha/alyvix/spec`, so they need
the submodule. `npm run test:e2e` builds the desktop application, starts it and checks from inside
its window the rules of [docs/desktop.md](docs/desktop.md), the new test case on the canvas with
undo and redo, the theme and the settings (each start with a user data folder of its own); with
`ALYVIX_STUDIO_PYTHON` set it also starts a real runtime, and opens, changes, saves and opens
again a fixture of `alyvix-alpha/alyvix/spec/fixtures/archives`, in a temporary folder.

A native file dialog cannot be driven by a test. The tests replace the functions of Electron that
show the dialogs (`dialog.showOpenDialog`, `showSaveDialog`, `showMessageBox`) from inside the
main process, through the test driver (`answerDialogs` in `apps/desktop/e2e/application.test.ts`).
Nothing in the application lets its window do the same.

The same command builds the test page of the canvas (`packages/editor-ui/e2e/canvas`) and opens it
in the browser of Electron, under the content security policy of the application. The tests use
the mouse and the keyboard as a user does (drag a node, draw an edge, delete, turn, zoom out), then
read the test case to see what changed; one of them opens a graph of 2 000 nodes. To look at the
canvas by hand:

```sh
npm run build:e2e --workspace @alyvix/editor-ui
npx electron packages/editor-ui/e2e/canvas/window.mjs
```

Set `CANVAS_TEST_QUERY=nodes=2000` before the second command for the large graph.

The licenses allowed for dependencies are listed in `tests/dependency-licenses.test.ts`. The IBM
Plex fonts are under the SIL Open Font License, which that test allows for the two font packages
only: the fonts are shipped as files of their own, never linked into the program.

### Continuous integration

The continuous integration runs the same commands on Windows and Linux, and then the tests of the
built desktop application (on Linux inside a virtual display). The token of a workflow
can read only this repository, so the submodule is checked out with a deploy key of the runtime
repository, at the commit this repository pins. The key is set up once:

1. Create an SSH key pair without a passphrase, for example
   `ssh-keygen -t ed25519 -N "" -C "alyvix-studio CI" -f studio-ci`.
2. In `alyvix/alyvix-alpha`, Settings, Deploy keys: add the public key `studio-ci.pub`, read-only.
3. In `alyvix/alyvix-studio`, Settings, Secrets and variables, Actions: add the private key
   `studio-ci` as the repository secret `ALYVIX_ALPHA_DEPLOY_KEY`.
4. Delete both files of the key pair.

Without the secret the workflow stops at its first step and says which secret is missing.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE). Every source file starts with its SPDX lines; a test
checks this.
