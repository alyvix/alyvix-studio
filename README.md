# Alyvix Studio

Alyvix Studio is the visual editor of Alyvix test cases: a canvas where a test case is a graph of
nodes, with a recorder, an inspector for locators, a drawing surface for computer vision, run and
debug, and a player that replays a run on the graph.

Studio does not execute test cases itself. It starts the Alyvix runtime (the Python package
`alyvix`, in its own repository) and talks to it.

> **Status:** early development. The repository holds the shared tooling (formatting, linting, type
> checking, tests, dependency checks), the interface between the editor and its host, the model of
> a test case (`graph-model`), the look of the editor (`theme`) and the desktop application: a
> window that starts the Alyvix runtime, opens and saves test cases through it, and shows a graph
> on the canvas with the palette of node types, the outline of the test case, the properties of
> the selected node and the problems the runtime finds; runs a test case through the runtime and
> shows the run live on the canvas, with its steps, log and measures; records browser actions as
> nodes, with a picture of each action on its node and in the Screenshots tab; inspects the page
> of a browser for the locators of an element; edits the code of code nodes, in its own view or in
> the IDE of the user, and installs the Python packages that the code imports, after it asked the
> user; a panel in which an assistant changes the test case, after the user reviewed each change;
> and a small view of the settings of the user. Started with `--mcp`, the same application
> opens no window and gives the tools of an assistant to other programs. Installers for Windows,
> Linux and macOS bring all of it with a Python of their own. The other packages below are added
> step by step.

## Architecture

```mermaid
flowchart LR
    subgraph packages ["packages/"]
        GM["graph-model: test case model, editing commands, undo"]
        UI["editor-ui: canvas, nodes, panels"]
        RP["report-player: the replay of a run, without drawing"]
        TH["theme: Carbon tokens, light and dark themes, fonts"]
        AT["assistant-tools: the tools of an assistant, the review of its changes"]
        MCP["mcp-server: the tools for other programs"]
    end
    subgraph apps ["apps/"]
        DESK["desktop: Electron main process, preload script, window"]
    end
    RUNTIME["Alyvix runtime process (other repository)"]
    UI -->|"every edit is a command"| GM
    UI -->|"styles"| TH
    UI -->|"plays the report of a run"| RP
    UI -->|"the panel of the assistant calls the tools"| AT
    RP -->|"types of a report"| GM
    AT -->|"applies commands"| GM
    MCP -->|"offers the tools"| AT
    MCP -->|"session parts without Vue: load, runs, recordings"| UI
    DESK -->|"hosts, through the HostBridge interface"| UI
    DESK -->|"serves it with --mcp, on standard input and output"| MCP
    DESK -->|"JSON-RPC on standard input and output"| RUNTIME
```

_The workspaces and how they depend on each other. Today `graph-model`, the host part, the canvas
adapter and the first components of `editor-ui`, `theme`, `desktop`, the replay of
`report-player`, `assistant-tools`, `mcp-server` and the panel of the assistant exist; the desktop
application cannot set up an assistant yet, so its panel says so. `mcp-server` takes from `editor-ui` only `@alyvix/editor-ui/host` and `@alyvix/editor-ui/session`,
which import no Vue. The editor talks to the outside only through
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
says whether an edge may be drawn from one pin to another, or why not. The node catalog keeps the
files of `spec/nodes` as they are, so each node type has the category of its file (`web`,
`vision`, `flow`, `data`, `perf`, `code`, `util`), which the palette groups by._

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
    CANVAS -->|"edge drawn, nodes dragged, selection deleted, node type dropped or chosen"| ADAPTER
    ADAPTER -->|"connectCommands, moveCommand, turnCommand, removeCommands, dropCommands, addConnectedCommands"| EDITOR
    EDITOR -->|"each command of a step, in order"| APPLY
    APPLY -->|"may these pins be connected? is this node valid?"| CHECK
    APPLY -->|"a new model that shares what did not change"| EDITOR
    EDITOR -->|"onChange: the current model"| MODEL
    MODEL -->|"canvasNodes, canvasEdges"| ADAPTER
    ADAPTER -->|"nodes and edges to draw"| CANVAS
```

_One turn of an edit. The canvas never changes a test case by itself: what the user does becomes
commands, and what the canvas draws is always made from the model again._

| Command               | What it does                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------- |
| `add_node`            | Adds a node of a known type at a place (with its size, for a comment); without an id it gets the first free one |
| `remove_nodes`        | Takes nodes away with their edges, their places and their membership of groups; an empty group goes too         |
| `move_nodes`          | Changes where nodes are                                                                                         |
| `resize_node`         | Changes the place and the size of a node that the user can resize, such as a comment box                        |
| `orient_nodes`        | Turns nodes alone, vertical or horizontal, or gives them the direction of their graph again                     |
| `connect`             | Adds an edge from an output pin to an input pin, when `checkConnection` allows it                               |
| `disconnect`          | Takes an edge away                                                                                              |
| `set_input`           | Says where a data input takes its value from (a value, a parameter, a variable, an expression), or nothing      |
| `update_node`         | Changes the title, the configuration, the measure, the time limit and the other settings of a node              |
| `add_group`           | Puts a box with a name around nodes of one graph that are in no group yet                                       |
| `remove_group`        | Takes the box away; its nodes stay                                                                              |
| `update_group`        | Changes the name, the nodes, the measure or the time budget of a group                                          |
| `collapse_group`      | Draws a group as one node, or as its nodes again (only `layout.json` changes)                                   |
| `add_function`        | Adds a function with an entry node and a return node, connected                                                 |
| `remove_function`     | Takes a function away; refused while a `Call function` node calls it                                            |
| `update_function`     | Changes the name, the description, the inputs, the outputs or the measure of a function                         |
| `rename_function_pin` | Gives an input or an output of a function another id; its edges and values follow it in every graph             |
| `function_from_nodes` | Moves nodes into a new function and puts a node that calls it in their place                                    |
| `expand_function`     | Puts a copy of the nodes of a function in the place of a node that calls it                                     |
| `add_variable`        | Adds a variable to the test case, or to a function                                                              |
| `update_variable`     | Changes the name, the type, the default or the description of a variable; a new name follows into its uses      |
| `remove_variable`     | Takes a variable away; refused while a node uses it                                                             |
| `add_parameter`       | Adds a parameter to the test case                                                                               |
| `update_parameter`    | Changes the name, the type, the default or the description of a parameter, as `update_variable` does            |
| `remove_parameter`    | Takes a parameter away; refused while a node or the settings use it                                             |
| `update_settings`     | Changes the settings of the test case (browser, screenshots, recordings, measures); a refused value says why    |

- **A step is all or nothing.** `TestcaseEditor.execute` takes one command or several; they
  become one step of the undo list, and when one of them is refused nothing changes. A refusal
  is a code and a sentence that can be shown to the user.
- **What the user did not do is no step.** `TestcaseEditor.adjust` applies commands without a
  step of the undo list, and a test case that was saved stays saved. The canvas uses it for the
  places it gives to nodes that a file gave none.
- **Undo is a walk through models, not a list of opposite commands.** A command never changes
  the documents it starts from: it gives back new ones that share every part that did not
  change. The editor keeps the last 200 models; undo and redo move between them.
- **Checks.** A command checks what it changes: the node or the place against its part of the
  schema, an edge with `checkConnection`. It does not read the whole document again, so a
  command on a graph of 2 000 nodes takes a few milliseconds. The full validation of a test
  case stays with the runtime (`validate`).
- **Values.** `set_input` refuses a literal that does not have the type of its input, the same
  check the runtime makes (`literalProblem` in `values.ts`), a value that the descriptor does not
  list, and any literal for a secret: a secret only comes from a parameter. A parameter of type
  `file` has no default, and an input reads it as a `string` (`parameterReadType` in
  `data-types.ts`): the path of the copy that the run keeps of the file. `update_node` checks
  a new config against the `config_schema` of the node type.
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
- **Copy and paste** (`clipboard.ts`). `copyNodes` writes the selected nodes as JSON text: the
  nodes, their places, the edges between them and the groups whose nodes are all copied. Start and
  Function entry are never copied, so a cut never takes them away. `pasteCommands` reads such a
  text back, checks every node, place, edge and group against its part of the schema, and gives
  the commands of one step: new ids, the top left corner of the nodes at the place of the paste,
  the edges, and the groups with a new id. A Return node is pasted only into a function. A text
  that is not such a copy, or that does not pass the checks, gives no command at all.
- **A command is about one graph or about the test case.** The commands of nodes, edges and
  groups name their graph; the commands of functions do not.
- **Names of variables and parameters** (`references.ts`). A node names a variable or a
  parameter in an input (`{ var }`, `{ param }`), in a `${name}` of a template, and in the config
  that a type binding reads (Get variable, Set variable, Get parameter); the HTTP credentials of
  the settings name a parameter. A name means what the runtime finds: the variable of the
  function first, then the one of the test case, then (in a template) the parameter. A new name
  is written into every use in the same step. A command is refused when a name would mean
  something else afterwards: a removal while something uses the name (`variable_in_use`,
  `parameter_in_use`), or a new or renamed variable that would hide what a node reads now
  (`name_conflict`). A default must be a value of the type, and a secret has none.

### The canvas

`GraphCanvas` shows one graph of a test case and lets the user change it with the mouse and the
keyboard. One component, `TestcaseNode`, draws every node type: what a node shows comes from its
descriptor, so a new node type needs no new component. Nodes are added from the palette of the
left panel (`NodePalette`) or from the search menu of the canvas (`NodeSearchMenu`); both list the
node types of the catalog with `NodeList`.

A group is drawn in one of two ways. Open, it is a frame with its name around its nodes
(`GroupFrames`), which follows them while they are dragged. Collapsed, it is one node
(`collapsedGroups` of the model, drawn by `TestcaseNode` too): its nodes are not on the canvas,
and it has a pin for each pin inside that an edge from outside ends at. An edge drawn to such a
pin is an edge to the node inside. A function has a graph of its own, which the window shows in a
tab.

```mermaid
flowchart TB
    APP["EditorApp.vue (packages/editor-ui/src/app)"]
    LEFT["LeftPanel.vue (packages/editor-ui/src/app)"]
    EDITOR["TestcaseEditor (packages/graph-model)"]
    subgraph palette ["packages/editor-ui/src/palette"]
        PALETTE["NodePalette.vue"]
        LIST["NodeList.vue"]
        GROUPS["palette.ts: nodeGroups"]
    end
    subgraph canvas ["packages/editor-ui/src/canvas"]
        GRAPH["GraphCanvas.vue"]
        ADAPTER["adapter.ts"]
        NODE["TestcaseNode.vue"]
        PINS["NodePins.vue"]
        SEARCH["NodeSearchMenu.vue"]
        MENU["NodeMenu.vue"]
        FRAMES["GroupFrames.vue"]
    end
    LIBRARY["VueFlow (@xyflow/vue)"]
    APP -->|"editor, graph of the chosen tab"| LEFT
    LEFT -->|"catalog"| PALETTE
    PALETTE -->|"add: Enter on a node type"| APP
    APP -->|"addNode: in the middle of the canvas"| GRAPH
    PALETTE -->|"node types by category, found by the search"| GROUPS
    PALETTE -->|"draws the list with"| LIST
    LIST -->|"HTML drag and drop: the node type"| GRAPH
    APP -->|"editor, graph of the chosen tab, rendering: canvasRendering of the advanced settings"| GRAPH
    GRAPH -->|"refused: why a change of the user was not accepted"| APP
    GRAPH -->|"right click, Tab, an edge dropped on the empty canvas"| SEARCH
    SEARCH -->|"choose: a node type"| GRAPH
    SEARCH -->|"draws the list with"| LIST
    GRAPH -->|"right click on a node or on the name of a group: the actions of actionsOf"| MENU
    MENU -->|"choose: one of the actions"| GRAPH
    GRAPH -->|"the groups that are not collapsed"| FRAMES
    FRAMES -->|"select, collapse, menu: what the user did with the name of a group"| GRAPH
    GRAPH -->|"openFunction: the function of the node that calls it"| APP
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

_The parts of the canvas and of the palette. `EditorApp`, the layout of the window, gives the
canvas the test case, the graph of the chosen tab and the settings of the user, and the left panel
the catalog of node types. `GraphCanvas` is the only part that talks to the editor: a node type
dragged from the palette, chosen in the search menu or added with the keyboard becomes commands
there, and so does an action of the context menu. The library draws and reports what the user
does, and never changes the lists it is given by itself. `EditorApp` opens a tab for a function
when the canvas asks for it._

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
| Open group       | A dashed frame around its nodes, with its name on top; it lies under the nodes      |
| Collapsed group  | One node with the name of the group and a pin for each edge across its border       |
| Calling node     | Has the name of its function, unless the user gave it a title                       |
| Comment          | A box with its text and no pins, in the size the user gave it                       |
| Reroute point    | A small dot with one input and one output, without a title                          |

| The user                                                     | The canvas                                                                                                                                     |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| drags a node or a selection                                  | sends `move_nodes` when it is dropped                                                                                                          |
| drags an edge from a pin                                     | lights up the pins that can take it and fades the others; on a drop it sends `connect`                                                         |
| drops the edge on a full pin                                 | sends `disconnect` and `connect` as one step: an execution output has one edge, a data input one source                                        |
| presses Delete or Backspace                                  | sends `remove_nodes` and `disconnect` for the selection, as one step                                                                           |
| presses O                                                    | sends `orient_nodes`: the selected nodes take the direction the first of them does not have                                                    |
| types in the editor of an input                              | sends `set_input`; keys and drags in that editor never reach the canvas                                                                        |
| zooms out below the far view level                           | draws the nodes as plain boxes with their execution edges: no pins, no data edges                                                              |
| drops a node type of the palette                             | sends `add_node` at the place of the drop                                                                                                      |
| drops a variable, a parameter or a function of the outline   | sends `add_node` of Get variable (Set variable with Alt), Get parameter or Call function at that place                                         |
| drops it on an execution edge                                | sends `add_node`, `disconnect` and two `connect` as one step: the node goes between the two ends                                               |
| right-clicks the empty canvas                                | opens the search menu there; the chosen node type is added at that place                                                                       |
| presses Tab or Shift+F10                                     | opens the search menu at the mouse, or in the middle of the canvas                                                                             |
| drops an edge on the empty canvas                            | opens the search menu with only the node types that have a pin for the edge; adds and connects in one step                                     |
| right-clicks a node, or Shift+F10                            | opens the context menu of the node, for the node or the selection it is in                                                                     |
| chooses Turn                                                 | sends the same command as O                                                                                                                    |
| chooses Group, or presses Control+G                          | sends `add_group` for the selected nodes; the menu leaves Group out when one of them is in a group                                             |
| chooses Create a function                                    | sends `function_from_nodes`: a node that calls the new function takes the place of the nodes                                                   |
| chooses Expand the function here                             | sends `expand_function` for a node that calls a function                                                                                       |
| chooses Open the function, or double-clicks the calling node | asks the window to show the graph of the function, in a tab                                                                                    |
| clicks the name of a group                                   | selects the nodes of the group                                                                                                                 |
| double-clicks the name of a group                            | sends `collapse_group`; a double click on the collapsed group opens it again                                                                   |
| right-clicks the name of a group or a collapsed group        | opens its menu: Collapse or Expand the group, Ungroup (`remove_group`)                                                                         |
| drags or deletes a collapsed group                           | sends `move_nodes` or `remove_nodes` for the nodes of the group                                                                                |
| presses Control+C, Control+X                                 | copies the selection to the clipboard of the system; a cut also sends `remove_nodes`                                                           |
| presses Control+V                                            | sends the commands of `pasteCommands`, at the mouse or in the middle; the pasted nodes are selected                                            |
| chooses an Align or Spread action, or presses Shift+A ...    | sends one `move_nodes` for the selected nodes (align: two or more; spread: three or more)                                                      |
| chooses Tidy up (button, menu of several nodes, Shift+T)     | lays out the selected nodes, or the whole graph when fewer than two are selected, in layers along the direction of the graph: one `move_nodes` |
| double-clicks an edge                                        | puts a reroute point on it where the click was: `add_node`, `disconnect` and two `connect` as one step                                         |
| drags the corner of a selected comment                       | sends `resize_node` when the corner is dropped                                                                                                 |
| presses Home or F, or uses the buttons at the top right      | shows the whole graph, or the selected nodes                                                                                                   |
| drags or clicks in the minimap at the bottom left            | moves the canvas to that part of the graph; the wheel zooms (no map in the far view, or with the setting `editor.minimap` off)                 |

The keys of the canvas and of the window are in one table, `DEFAULT_SHORTCUTS` in
`packages/editor-ui/src/app/shortcuts.ts`, and the user changes them in the settings view (setting
`editor.shortcuts`, see [docs/settings.md](docs/settings.md)). The Delete key belongs to the canvas
library and the arrow keys to the lists, so they are not in the table. On macOS every Control of
this document is Command, for the keys and for the clicks (`platform.ts`), redo is
Shift+Command+Z, and the context menus open with the mouse only.

The automatic layout (`packages/editor-ui/src/canvas/tidy.ts`) gives the layout engine ELK the
measured sizes of the boxes and the edges between them. The engine puts the boxes in layers, so
that an edge goes from one layer to the next, and the box around them keeps its top left corner.
The engine is a large file, so it is loaded when the first layout is asked for. The same layout
places the nodes that `layout.json` says nothing about (a test case written by hand, or by another
program) when their graph is shown: next to the nodes that have a place. The user did not ask for
that, so it is no step of the undo list and no change to save (`TestcaseEditor.adjust`).

```mermaid
flowchart LR
    KEY["a key pressed"]
    subgraph app ["packages/editor-ui/src/app"]
        APP["EditorApp.vue: keyPressed on the window"]
        TABLE["shortcuts.ts: shortcutsOf, actionOf"]
        FINDER["NodeFinder.vue"]
        FIND["find.ts: findNodes"]
        FILE["testcase-file.ts: useTestcaseFile"]
        NOTICE["RecoveryNotice.vue"]
    end
    subgraph canvas ["packages/editor-ui/src/canvas"]
        GRAPH["GraphCanvas.vue: keyPressed"]
        ARRANGE["arrange.ts: arranged"]
        TIDY["tidy.ts: tidied"]
    end
    subgraph gm ["packages/graph-model"]
        CLIP["clipboard.ts: copyNodes, pasteCommands"]
        EDITOR["TestcaseEditor"]
    end
    HOST["HostBridge: clipboard, recovery"]
    KEY -->|"keyOf, then the action of the table"| TABLE
    TABLE -->|"find, undo, redo"| APP
    TABLE -->|"copy, cut, paste, align, spread, tidy up, zoom"| GRAPH
    APP -->|"focus"| FINDER
    FINDER -->|"the query"| FIND
    FINDER -->|"choose: graph and node"| APP
    APP -->|"showNode: the tab of the graph, focusNode"| GRAPH
    GRAPH -->|"the selected nodes"| CLIP
    CLIP -->|"text"| HOST
    HOST -->|"text of the clipboard"| CLIP
    CLIP -->|"commands of one step"| EDITOR
    GRAPH -->|"sizes of the selected nodes"| ARRANGE
    ARRANGE -->|"new places: one move_nodes"| EDITOR
    GRAPH -->|"sizes of the nodes and the edges between them"| TIDY
    TIDY -->|"places in layers: one move_nodes"| EDITOR
    EDITOR -->|"onChange"| FILE
    FILE -->|"keep: a copy one second after the last change"| HOST
    HOST -->|"find: the copy that a crash left"| NOTICE
    NOTICE -->|"Restore or Discard"| FILE
```

_The keys of the window, the search, the clipboard and the recovery copy. The window listens for
the keys of the whole editor (find, undo, redo), the canvas for its own ones; both look the key up
in the same table. The search goes through every graph of the test case, by title, type, measure
name and the text of a locator, and shows the node it leads to as the Problems panel does._

The palette, the search menu and the context menu work with the keyboard: the arrows, Home and End
move in a list, Enter chooses, Escape closes a menu and gives the focus back to the canvas. In the
palette, Enter adds the active node type in the middle of the canvas, and the down arrow goes from
the search box to the list. The search finds every word typed in the title or the type of a node
(`get var` finds Get variable, `web.goto` finds Go to). A node type that is dropped on an execution
edge needs an execution input and output to go between its ends; otherwise it is only added. The
menus are part of the canvas and do not use Carbon components, so that the canvas can be used
alone (the test page does this); the palette uses the Carbon search box.

### The outline

The second tab of the left panel (`OutlinePanel`) lists the event graphs, the functions, the
variables of the test case, the variables of the function on the canvas (only while its graph is
shown: no other graph can read them) and the parameters. A click shows an event graph or opens a
function in its tab. The fields under the list change the chosen item: the name of a function;
the name, the type and the default of a variable or a parameter, with the editors of the
properties panel (`ValueEditor`). A secret parameter has no default, so it never shows a value.

```mermaid
flowchart LR
    subgraph outline ["packages/editor-ui/src/outline"]
        PANEL["OutlinePanel.vue"]
        RULES["outline.ts: outlineSections, dropOf, droppedNode, typeChanges"]
    end
    LEFT["LeftPanel.vue: tabs Nodes, Outline and Screenshots"]
    APP["EditorApp.vue"]
    CANVAS["GraphCanvas.vue"]
    ADAPTER["canvas/adapter.ts: dropCommands"]
    EDITOR["TestcaseEditor (packages/graph-model)"]
    LEFT -->|"editor, graph of the chosen tab"| PANEL
    PANEL -->|"sections and items, the node of each item"| RULES
    PANEL -->|"execute: add, update, remove a function, a variable, a parameter"| EDITOR
    PANEL -->|"HTML drag and drop: OUTLINE_DRAG_TYPE, the node and the Alt node"| CANVAS
    PANEL -->|"show, openFunction: a click; add: Enter or Alt+Enter"| APP
    APP -->|"addNode: in the middle of the canvas"| CANVAS
    CANVAS -->|"droppedNode: the node for the drop, with or without Alt"| RULES
    CANVAS -->|"dropCommands: add_node, or inserted on an execution edge"| ADAPTER
    CANVAS -->|"execute: one step"| EDITOR
```

_How an item of the outline gets to the canvas. A dragged item carries the node it adds (Get
variable, Get parameter, Call function) and, for a variable, the node that Alt adds instead (Set
variable). The canvas adds it like a node type of the palette: at the drop, or between the two
ends of an execution edge, as one undo step. With the keyboard the outline asks the window to add
the node in the middle of the canvas._

| Key in the outline | What it does                                                                    |
| ------------------ | ------------------------------------------------------------------------------- |
| Arrows, Home, End  | Move in the list                                                                |
| Enter              | Adds the node of a variable, a parameter or a function; shows an event graph    |
| Alt+Enter          | Adds Set variable for a variable                                                |
| Space              | Shows an event graph or opens a function, as a click                            |
| F2                 | Moves to the name field                                                         |
| Delete             | Removes the item; a refusal (a variable still in use) is shown under its fields |

A new variable or parameter is called `variable1` or `parameter1` (the first free number) and its
name field takes the focus. A name that is not an identifier is not written, and the field says
why; so does a refused command.

A canvas opens at the place and zoom that `layout.json` remembers for its graph, or else on the
whole graph. Saving writes the place and zoom of each canvas into `layout.json`; moving the canvas
is not a step of the undo list and does not mark the test case as changed. The same holds for
nodes that a file gave no place (a converted script, a file written by hand): the canvas lays
them out and shows the whole graph; there is nothing to undo, and a file that was just opened
still counts as saved.

**Large graphs.** Four advanced settings of the user decide how much is in the page (see
[docs/settings.md](docs/settings.md)); the defaults keep a graph of 2 000 nodes usable on a
machine without a graphics processor:

- At a working zoom only the nodes on screen are in the page.
- Below the far view level (zoom 0.35) every node is in the page, as a plain box. The nodes that
  were not on screen come in 50 per frame, so the change of view does not stop the page: with
  2 000 nodes its longest frame is about 0.25 s, against 2 s when they all come at once.
  A graph that has nodes without a place is the exception: its nodes all come at once, because
  the canvas lays them out when the library has measured every one of them.
- A node that did not change stays the same object from one model to the next, so the library
  does not draw it again.

### The properties panel

The panel on the right shows the selected node: its title, its data
inputs, its config, its time limit and failure policy, its measure and its screenshots. Like the
canvas, it changes the test case only through commands (`set_input`, `update_node`), so Undo takes
back every change.

With nothing selected on an event graph, the panel shows the settings of the whole test case
(`TestcaseSettings`, see "The settings of a test case" below).

The panel shows a group instead (`GroupProperties`: name, time budget, measure) when the group is
collapsed and selected, or when all its nodes are selected and they are more than one: a click on
the name of a group does that. On the graph of a function, with nothing selected, it shows the
function (`FunctionProperties`: name, description, inputs, outputs, measure). An input or an
output of a function has an id and a type; it is added and removed here, and it is at once a pin
of the entry node, of the return nodes and of every node that calls the function. A new id of a
pin (`rename_function_pin`) is followed by its edges and values; removing a pin removes its edges.

A node is never born as a problem. `add_node` gives a new node the settings its type needs
(`packages/graph-model/src/start-config.ts`: a Literal is an empty text, a Python code node has no
pins), and a code node without a file gets a starter file when the test case is checked or saved
(`withStarterCode` in `testcase-file.ts`). A setting that names a variable or a parameter is a list
of the ones the outline has, the type of a Literal is a list of types and its value has the editor
of that type. On the canvas the title of such a node shows the name or the value ("Set variable:
retries"), and every pin has a hint with its type and where it can be connected.

```mermaid
flowchart TB
    APP["EditorApp.vue"]
    EDITOR["TestcaseEditor (packages/graph-model)"]
    CANVAS["GraphCanvas.vue"]
    subgraph properties ["packages/editor-ui/src/properties"]
        PANEL["PropertiesPanel.vue"]
        INPUT["InputField.vue"]
        GROUP["GroupProperties.vue"]
        FUNCTION["FunctionProperties.vue"]
        SETTINGS["TestcaseSettings.vue"]
        MEASURE["MeasureFields.vue"]
        VALUE["ValueEditor.vue"]
        LOCATOR["LocatorEditor.vue"]
        KEYS["KeyEditor.vue, ModifiersEditor.vue"]
        RULES["editors.ts, locator.ts, keys.ts"]
    end
    INLINE["canvas/InlineLiteral.vue"]
    CANVAS -->|"selected: ids of the selected nodes"| APP
    APP -->|"editor, graph, selected nodes"| PANEL
    EDITOR -->|"onChange: the model after every step"| PANEL
    PANEL -->|"execute: update_node"| EDITOR
    PANEL -->|"one data input"| INPUT
    INPUT -->|"execute: set_input"| EDITOR
    PANEL -->|"title, config, time limit"| VALUE
    PANEL -->|"the group the selection stands for"| GROUP
    PANEL -->|"the function of the graph, with nothing selected"| FUNCTION
    GROUP -->|"execute: update_group"| EDITOR
    FUNCTION -->|"execute: update_function"| EDITOR
    PANEL -->|"the test case, with nothing selected on an event graph"| SETTINGS
    SETTINGS -->|"execute: update_settings"| EDITOR
    PANEL -->|"the measure of a node"| MEASURE
    GROUP -->|"the measure of a scope"| MEASURE
    FUNCTION -->|"the measure of a scope"| MEASURE
    MEASURE -->|"name and limits"| VALUE
    INPUT -->|"the literal of the input"| VALUE
    VALUE -->|"a locator"| LOCATOR
    VALUE -->|"a key, modifier keys"| KEYS
    VALUE -->|"which editor, text to value"| RULES
    INLINE -->|"inlineLiteral, parseText"| RULES
    INLINE -->|"provide of the canvas: setInput, refuse"| CANVAS
```

_The parts of the panel. `GraphCanvas` tells which nodes are selected, and `EditorApp` gives them
to the panel. `MeasureFields` only says what the user chose; the part that shows it writes the
command. Each field writes one command when the user leaves it; a value the field cannot
read (a number that is not one, JSON that is not valid) or that does not fit the input is not
written, and the field says why. The small editors inside the nodes follow the same rules and
write through the canvas._

| Part of the panel | Shown when                                              | What it changes                                                               |
| ----------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Title             | always                                                  | `title` (empty: the title of the node type)                                   |
| Inputs            | the node has data inputs                                | the source of each input: value, parameter, variable, template, or from a pin |
| Settings          | the descriptor has a `config_schema`                    | one field for each property of the schema                                     |
| Run               | the descriptor has `timeout`, or an `on_failure` output | `timeout_ms`, `on_failure`                                                    |
| Measure           | the descriptor is `measurable`                          | `measure`: on or off, name, warning, critical, detail level, always reported  |
| Screenshots       | the descriptor has `screenshot`                         | `screenshots`: after success, after a failure, each as the test case or not   |

The choices that a node takes from the test case say what the test case has now, and follow a
change of the settings at once: a screenshot is "As in the test case (yes)" or "(no)", the detail
level of a measure "As in the settings of the test case (Basic)".

While a run goes on (without a recording that takes changes), or while the changes of the
assistant wait for the review, the panel takes no change. A line at its top says why and when it
ends; it is a `role="status"` region outside the inert part, so a screen reader announces it, and
the focus does not move.

| Value                                                      | Editor                                                                 |
| ---------------------------------------------------------- | ---------------------------------------------------------------------- |
| `string`, and the widgets `text`, `url`, `pattern`, `file` | text field                                                             |
| widgets `multiline`, `javascript`, `json`                  | text area                                                              |
| `integer`, `float`, `duration` (milliseconds)              | text field that takes only a number, with the limits of the schema     |
| `boolean`                                                  | switch                                                                 |
| widget `enum`, a config property with `enum`               | drop-down with the listed values                                       |
| `datetime`                                                 | text field, ISO 8601 with a time zone                                  |
| `locator`                                                  | strategy, then the fields of that strategy; written only when complete |
| widget `key`                                               | modifier keys and the key: `Control+Shift+A`                           |
| widget `key_modifiers`                                     | one check box for each modifier key the runtime knows                  |
| any other type (lists, maps, `point`, `any`, ...)          | JSON text area that refuses text that is not JSON                      |
| `secret`                                                   | no value: only a parameter of type secret                              |

- **An input with an edge** says where its value comes from and has no editor. An input without
  a source takes its edge or its default ("From a pin"). Choosing "Value" writes the default of
  the input when it has one; a parameter or a variable is written when it is chosen, and only
  those whose type fits the input are offered.
- **A type variable** that the descriptor limits takes the editor of its first type that can be
  written: the value of a Fill node is a text, or a secret parameter.
- **In the node.** An input without an edge whose literal is a text, a number, a switch or a
  drop-down shows that small editor under its name, except in the far view and for the inputs
  the descriptor marks as advanced.
- **A locator from the inspector** dropped on an input of type `locator` becomes its value.
- **Not built yet:** the locator candidates and "Test" inside the locator editor (the inspector
  of the bottom panel does both), the preview of the definition screenshot, the properties of
  groups and functions, the Measures view of the bottom panel. The locator editor shows the strategy fields and `nth`; other
  properties of a locator (filters such as `has_text`, `and`, `or`) are kept as they are.

#### The settings of a test case

These are the settings of `testcase.json` (`settings`), not the settings of Studio (those are in
[docs/settings.md](docs/settings.md)). With nothing selected on the graph Main, Fail or Exit, the
properties panel shows "Test case" with four sections that open and close: Browser (open at the
start), Screenshots, Recordings and Measures. Each field writes one `update_settings` command
when the user leaves it, so one Undo takes one change back.

| Section     | Field                                          | Setting                                                         |
| ----------- | ---------------------------------------------- | --------------------------------------------------------------- |
| Browser     | Browser engine                                 | `browser.engine`: Chromium, Firefox or WebKit                   |
| Browser     | Viewport width and height, device scale factor | `browser.viewport`, `browser.device_scale_factor`               |
| Browser     | Locale, time zone                              | `browser.locale`, `browser.timezone` (empty: the computer's)    |
| Browser     | Color scheme of the pages                      | `browser.color_scheme` (not set: as the browser chooses)        |
| Browser     | User agent                                     | `browser.user_agent` (empty: the one of the browser)            |
| Browser     | Accept sites whose certificate is not trusted  | `browser.ignore_certificate_errors`                             |
| Browser     | Write the messages of the pages into the log   | `browser.log_page_messages`                                     |
| Browser     | User name, password, only for the site         | `browser.http_credentials` (empty user name: no credentials)    |
| Screenshots | Screenshot when a node succeeds, fails         | `screenshots.on_success`, `screenshots.on_failure`              |
| Recordings  | Video, network log, diagnostic trace           | `artifacts.*`: off, when the run fails, always                  |
| Measures    | Detail level, duration of a step               | `measures.default_detail`, `measures.timing_source`             |
| Measures    | Read the measures declared in code             | `measures.declared_from_code`                                   |
| Measures    | Warning after, critical after                  | `measures.warning_ms`, `measures.critical_ms` (empty: no limit) |

- **An optional setting that is emptied** (time zone, user agent, color scheme, origin, limits)
  is taken out of the file, not written as an empty text.
- **A value that is not valid is never written.** The field says what is wrong and what is
  accepted: a viewport side under 1 or not whole, a scale factor that is not above 0, a locale
  that is not a language tag, a time zone that the browser does not know, an origin with a path.
  The command refuses the same values, so an assistant cannot write them either.
- **The password of the HTTP credentials** is a secret parameter of the test case, chosen in a
  list; a new user name takes the first one. Without a secret parameter the user name is refused
  with a sentence that says to add one in the Outline. The parameter follows a new name, and it
  cannot be removed while the credentials name it.
- **A new viewport or scale factor** makes the pictures of the vision nodes no longer fit: those
  nodes show their warning until their pictures are taken again.
- **Read-only** follows the properties of a node: the panel takes no change, and says why, while
  a run goes on or the changes of an assistant wait for the review. A report and a comparison
  have no panel.
- **Nothing keeps a copy.** A recording and the inspector read the browser settings from the
  model when they start, and a run saves the test case first, so a change counts at once.
- `screenshots.definition` is not shown: neither the runtime nor Studio reads it. Whether a
  recording takes definition screenshots is the setting `recorder.screenshots` of Studio.

```mermaid
flowchart LR
    FIELD["TestcaseSettings.vue: a field"]
    EDITOR["TestcaseEditor.execute"]
    COMMAND["commands.ts: updateSettings"]
    FILE[("testcase.json: settings")]
    RUN["Run, recording, inspector"]
    FIELD -->|"update_settings with the changed settings"| EDITOR
    EDITOR -->|"applyCommand"| COMMAND
    COMMAND -->|"refusal: a sentence for the field"| FIELD
    COMMAND -->|"new model, one step of undo"| EDITOR
    EDITOR -->|"onChange: the model, shown again"| FIELD
    EDITOR -->|"save"| FILE
    FILE -->|"a run reads the saved file"| RUN
    EDITOR -->|"browserSettings of the model, when a recording starts"| RUN
```

_From a field to a run. The command checks the change against the schema of the settings and
the rules above; a refused change leaves the model as it was. A run uses the saved file, which
Studio saves before it runs; a recording and the inspector take the browser settings of the
model in the editor._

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
    F->>H: askAboutChanges() when there are unsaved changes (Save, Discard, Cancel)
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

_From opening a file to saving it. A file that is not an archive, or documents that
`TestcaseModel.load` refuses, give a sentence in the status bar, and the test case that was
open stays. A report file opens the report of its run over the test case ("The report of a
run"). A new test case is saved with `fresh`, so it gets an identity of its own and nothing
of the last file the runtime loaded: no picture and no file that a step sends._

- **New** starts `TestcaseModel.blank()`. **Open**, **Save**, **Save as**, **Open from server**
  and **Save to server** are offered only while a runtime is running; without one the top bar says
  so. A test case of a server is described in "Test cases on a server" below.
- Before unsaved changes are lost (New, Open, closing the window or quitting) the host asks the
  user.
- The runtime keeps the archive it loaded last and takes from it what the JSON documents do not
  hold, such as screenshots. A runtime started again (for example after its setting changed) gets
  the open file again, and so does the runtime after a file that the editor refused.
- **Recovery copy.** While there are unsaved changes, a copy of them goes to the host one second
  after the last change (`host.recovery.keep`), or at once when the host asks for it before a
  restart on an update (`host.recovery.onKeepRequested`); the desktop application keeps it in its
  user data folder ([docs/desktop.md](docs/desktop.md)). A save, or changes given up, removes it.
  After a crash the next start offers the copy (`RecoveryNotice`): Restore makes it the unsaved
  changes of the window, which save to the file they came from; Discard deletes it.
- The **Problems** panel at the bottom lists what `validate` found, then the warnings of the
  capture context of the vision nodes, which Studio finds itself ("Drawing on the picture of a
  vision node"). A problem that names a node shows the graph of that node, selects the node and
  brings it to the middle of the canvas.

#### Importing a script

A script of the browser library becomes a new test case: the user drops it on the window, or
chooses **Import a script…** next to Open. The runtime converts it (`convert` of the session
protocol); the editor never reads the script.

```mermaid
sequenceDiagram
    participant U as User
    participant A as EditorApp.vue
    participant F as useTestcaseFile
    participant H as HostBridge
    participant R as Runtime session
    alt drop
        U->>A: drops a file on the window
        A->>H: testCases.droppedFile(file)
    else menu
        U->>A: Import a script…
        A->>H: testCases.pickScript()
    end
    H-->>A: file location
    Note over A: fileKind: .alyvix opens as Open does,<br/>another ending that is not a script is refused with a sentence
    opt a .py file
        A->>U: ScriptChoice: Convert into nodes, Run as it is, Cancel
    end
    A->>F: importScript(location, asScript)
    F->>R: convert (path, as_script when Run as it is)
    alt script_invalid, file_not_found, file_not_readable
        R-->>F: error with a sentence for the user
        Note over F: failure in the status bar, the open test case stays
    else converted
        R-->>F: testcase, layout without places, code, problems, notes
        F->>H: askAboutChanges() when the open test case has unsaved changes
        Note over F: a new TestcaseEditor, not saved, without a file
        F-->>A: conversion (the notes)
        Note over A: the canvas lays the nodes out,<br/>the Conversion tab comes to the front
    end
```

_From a dropped or chosen script to a new test case. The question about unsaved changes comes
only once the script could be converted, because `convert` changes nothing in the runtime: a
script that cannot become a test case leaves everything as it was._

- **The endings.** `.py` is Python; `.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`, `.tsx` and
  `.jsx` are TypeScript or JavaScript, as the runtime reads them (`fileKind` in
  `packages/editor-ui/src/app/conversion.ts`). A dropped `.alyvix` file is opened as Open does it.
- **A Python file** asks first (`ScriptChoice.vue`): "Convert into nodes" gives a node for each
  step that the converter knows, and keeps the rest as code; "Run as it is" gives one Script node
  that runs the file unchanged (`as_script`), and every action in the browser is still measured.
  A TypeScript or JavaScript file is always converted.
- **The new test case** has the name of the script, is not saved and has no file: Save asks
  where, and writes it with an identity of its own (`fresh`). The converter places no node; the
  canvas lays each graph out when it is first shown, as for any file without places.
- **The conversion report** (`ConversionPanel.vue`) is the tab Conversion of the bottom panel. It
  says how many notes there are of each kind, then lists them: what to look at first
  (`attention`), the lines kept as code (`code`), then what is for information (`info`), each
  with its line in the script. A note about a node selects the node and shows it. The tab stays
  while the test case on screen is the converted one, also after a save; another test case takes
  it away.
- **Refusals.** A script that cannot become a test case (`script_invalid`) shows the sentence of
  the runtime, which says what to do; a file that is gone or cannot be read adds what to check.
  The open test case stays as it was.

### Running a test case

**Run** in the top bar saves the test case when needed (the runtime runs the file it loaded or
saved last), asks for the values of its parameters, with their defaults, and for its secrets, in
password fields, then sends the `run` command through `RuntimeSession.start`. A secret can be kept
in the vault for the next runs of the same test case ("Servers and the vault" below); a field left
empty then uses the kept value. `useTestcaseRun`
(`packages/editor-ui/src/app/testcase-run.ts`) follows the run from the events of the session;
`runEvent` (`run-record.ts`) builds from them, one event at a time, the record that the canvas and
the bottom panels show. How the request travels to the runtime, and where the report goes, is in
[docs/desktop.md](docs/desktop.md) ("A run").

```mermaid
stateDiagram-v2
    [*] --> starting: Run
    starting --> running: the answer with run_id, or run.started
    starting --> refused: HostError (the sentence is shown)
    running --> stopping: Stop
    running --> finished: run.finished
    stopping --> finished: run.finished
    starting --> lost: the runtime went away
    running --> lost: the runtime went away
    stopping --> lost: the runtime went away
    finished --> [*]
    refused --> [*]
    lost --> [*]
```

_The phases of a run in `run-record.ts` (`RunPhase`). In starting, running and stopping the test
case takes no change and only Stop is offered. An event that does not have the shape of the
protocol, that names an unknown node, or that comes after the end is left out._

- **On the canvas** each node the run reached shows its state with a word and an icon above it
  (Running, Passed, Warning, Critical, Failed, Not run) and a coloured frame; a node the run has not
  reached yet has a dashed border, and the edge into the running node moves. Nodes of a function
  show their state in the tab of that function. The canvas reads the states through
  `RUN_STATUSES` (`canvas/view.ts`): a new state draws one node again, not the graph.
- **Run** (bottom panel) shows the state of the run, its exit state and duration, the sentence of
  the runtime when it failed, its steps with their durations, and its log. A step of a node leads
  to the node.
- **Measures** (bottom panel) lists the measured steps with their value, warning and critical
  limits, and state. The limits are changed in the properties panel, not here.
- A change of the test case takes the states of the nodes away; another test case forgets the run.

### The report of a run

A report file (`.report.alyvix`) holds what a run did and the test case as it was when it ran.
Studio shows it over the editor: the graph of that test case, which takes no change, and the
replay of the run on it. The test case that was open stays behind the report and is there again
when the report is closed.

```mermaid
flowchart LR
    FILE["a .report.alyvix file"]
    RUNTIME["Runtime session"]
    subgraph ui ["editor-ui"]
        TF["useTestcaseFile (app/testcase-file.ts)"]
        RV["ReportView (report/ReportView.vue)"]
        PB["PlayerBar (report/PlayerBar.vue)"]
        GC["GraphCanvas, read only"]
        EM["EdgeMarker (canvas/EdgeMarker.vue)"]
        PN["ReportPanels (report/ReportPanels.vue)"]
    end
    subgraph gm ["graph-model"]
        RC["reportContent (report.ts)"]
    end
    subgraph rp ["report-player"]
        UR["useReplay (replay.ts)"]
        ST["stepsOf, restOf (timeline.ts)"]
        TL["Timeline (timeline.ts)"]
        MO["valuesAt, logUntil, transactionsOf (moment.ts)"]
    end
    FILE -->|"load (path)"| RUNTIME
    RUNTIME -->|"testcase, layout, code, report"| TF
    TF -->|"checks the report against its schema"| RC
    TF -->|"OpenedReport: model and content"| RV
    RV -->|"the content of the report"| UR
    UR -->|"the steps of the run"| ST
    UR -->|"a position of the replay: moment and states"| TL
    PB -->|"play, pause, step, seek, speed"| UR
    RV -->|"RUN_STATUSES, RUN_NOTES"| GC
    RV -->|"the edge, and how far along it"| EM
    RV -->|"the replay and the content"| PN
    PN -->|"the moment of the replay"| MO
    PN -->|"report.picture, report.network, the address of a video"| RUNTIME
    RV -->|"capture.report: a picture of a step for the open test case"| RUNTIME
```

_From a report file to the replay on the graph. The runtime reads the file; its answer to `load`
has the test case of the run and, in `report`, the run record, the measured spans, the way of the
flow, the values and the log. `report-player` knows nothing of the canvas: it turns a position of
the replay into the step that runs and the state of each node, and `ReportView` gives those to the
same canvas the editor uses. The panels under the canvas follow the same replay; the pictures,
the video and the network log stay in the report file, and the runtime gives them on request._

- **Opening.** **Open** with a report file, or **Replay on the graph** in the Run panel, which
  opens the report of the last run of the window. A report opens at its end, so the result is
  there at once. When the run failed, a line under the title says at which node and why, the node
  is in the middle of the canvas with the reason under it, and "Show where it failed" comes back
  to it at any time.
- **The graphs.** Main, Fail and Exit have a tab each, and so has every function the run went
  into. The view follows the replay into the graph of the step that runs, and brings its node to
  the middle when it is outside the window. Nodes of a file that says nothing about where they
  are get a place first, as in the editor.
- **No change.** The canvas of a report refuses every change of the test case, and the view
  says why (`replay` of `GraphCanvas`). Only how the graph is drawn can change, on the copy that
  the report holds: a double click closes and opens a group, and a closed group shows the state
  of its nodes.
- **The replay.** The steps are the nodes the flow reached, in the order they began
  (`flow.jsonl` of the report). For each step a marker travels along the edge into the node
  (`TRAVEL_MS`, the time of the run stands still), then the node shows Running and then the state
  it ended with. At the end of the replay the nodes the run did not execute show Not run, and a
  measured group shows the state of its own span.
- **The controls** (`PlayerBar`): play and pause, one step forward or back, to the start and to
  the end, the speed (`SPEEDS`), a block for each step that leads to it, and a slider through the
  whole replay. With "Skip waits" the time in which a step did nothing that the report tells
  takes at most `MAX_DWELL_MS` of the replay, however long it took in the run, and a step never
  takes less than `MIN_DWELL_MS`. The time in which the report tells what the step did inside
  itself, one thing after the other (the calls of a script or of a code node, the watched
  requests: `busyUntil` of a step), is always played as long as it took, so that the video of a
  script is not rushed through. Without "Go into functions" the steps
  inside a function are left out and its call is one step.
- **An older report** has no `flow.jsonl`. The replay then goes through its measured nodes only,
  and the view says so.
- Over 3000 steps the line shows no blocks, only the slider.
- **The panels** (`ReportPanels`, between the canvas and the controls, with a border to resize
  or hide them) show the moment of the replay. **Step** (`StepDetails`): the pictures of the step
  (the definition, the run, at the failure, the annotation, and "Compare", the definition over
  the run with a slider) and its measure with its clock, limits, state, reason and details.
  **Values**: each variable, output and text read as it was at that moment (`valuesAt`). **Log**:
  the lines written until then (`logUntil`). **Video** (`VideoPanel`): the video of each page,
  moved to the picture of the moment (`machineTime`: the report says when the video began and
  for how long the clock of the run stood still). **Network** (`NetworkTable`): the requests of the network
  log with a filter and a waterfall. **Transactions** (`TransactionList`): the measures of the
  run side by side; a click takes the replay to one. **Vision** (`VisionList`,
  `report/vision-report.ts`): each vision node that looks for something and that the run
  reached, in its order, found or not by how its span ended and by its attribute `found` (a
  search of a given picture ends well also with nothing found; never by the score, which the
  runtime takes before it compares the colors), with the best score of each template next to its
  threshold (one line for each image component of a vision object) and its time; a click takes
  the replay to one. How the pictures, the video and the network log reach the window is in
  [docs/desktop.md](docs/desktop.md), "The panels of a report".
- **A picture of the run as the screenshot of a node.** On the step of a vision object with a
  picture of the page, **Use as the screenshot of this node** asks the runtime for that picture
  (`capture.report`) and makes it the picture of the node with the same id in the test case open
  under the report; the report closes and the drawing opens on it, the components with their
  boxes. When the report does not tell all of how the picture was taken (`missing`),
  `CaptureQuestion` asks for exactly those members, proposed from the browser settings of the
  open test case, and checks them. When the open test case is another one, or has no such node
  any more, the step says so and what to do instead of a button. The flow is in
  [docs/desktop.md](docs/desktop.md), "A picture of a run as the screenshot of a node".

### Debugging a test case

**Debug**, next to Run, starts the same run with the `debug` command; "Wait before the first node"
in its form stops the run before the first node. A breakpoint is set with the dot at the left edge
of a node header or of a group frame (a button: the mouse, or Enter and Space). It works on a
node, a function call, a group (the nodes the flow enters) and an event graph or a function (its
Start or entry node). `useBreakpoints` (`packages/editor-ui/src/app/breakpoints.ts`) keeps them
for the open test case only: they are not saved and are no step of undo.

```mermaid
stateDiagram-v2
    state running {
        [*] --> going
        going --> waiting: paused (entry, breakpoint, step, until, or pause after Pause)
        going --> in_ide: paused (code_breakpoint)
        waiting --> resuming: Continue, Step over, Step into, Step out
        resuming --> going: resumed
        resuming --> waiting: the runtime refused the command
    }
    running --> stopping: Stop
    running --> finished: run.finished
```

_The states of a run that waits, inside the phase `running` of `run-record.ts` (`paused` and
`resuming` of `RunState`; `isWaiting` is the state "waiting"). In "in_ide" the run waits on a
line of code: the node says "Waiting in the IDE" and only Stop is offered._

- **While the run waits** the node shows Next, the canvas goes to it (also into the tab of a
  function, with the calls of `call_stack` in the Run tab), and the top bar offers Continue, Step
  over, Step into, Step out and Stop. Pause is offered while any run goes on.
- **Variables** (bottom panel) shows the variables of the run, the parameters sent (a secret as
  "Hidden") and the values of the pins of the node; a variable can be changed in its field.
  `useRunVariables` (`run-variables.ts`) asks the runtime. The flow is in
  [docs/desktop.md](docs/desktop.md) ("Debugging").
- **A breakpoint in the code.** A debug run gets a folder for the code of the test case
  (`workspaces/<testcase_id>` in the user data folder). When the code stops on a marked line,
  the main process (`apps/desktop/src/main/ide.ts`) opens the file there in the IDE of the
  setting `debug.ide`, writes the attach configuration for Visual Studio Code and Cursor into
  the folder, and the Run tab shows the port to attach to. The steps are in
  [docs/desktop.md](docs/desktop.md) ("A breakpoint in the code"). The lines are marked in the
  code view.

### Editing code

"Edit code" in the properties panel of a code node opens its Python file as a tab next to the
graph tabs (`CodeView.vue`, with CodeMirror 6). A change there makes the test case unsaved, goes
into the recovery copy and is saved with the test case; undo and redo of the text stay in the
view, and during a run the view is read-only.

- **Pins.** When the inputs and outputs that the code declares differ from the ones of the node,
  the view and the properties panel offer "Update the pins" (`code-pins.ts`): one step of undo,
  which also removes the edges of the pins that are gone.
- **Line breakpoints.** A click in the gutter, or `Control+F8` on the line of the cursor, marks a
  line (`code-editor.ts`). A mark follows its line while the text changes and goes to the runtime
  with the breakpoints of the nodes; marks are not saved.
- **Open in the IDE** (a saved test case only) writes the code into the workspace folder of the
  test case and opens the IDE of the settings at the line of the cursor. From then on, a file
  saved in the IDE comes back into the test case as if it were typed. The view and the IDE do
  not merge: **the last writer wins**. The rules are in [docs/desktop.md](docs/desktop.md) ("The
  code view, and the code that comes back").
- **The settings of pytest.** The code of a Script node that is a test file for pytest (a
  `test_…` function or a `Test…` class at its top) offers "pytest settings". It opens
  `code/pytest.ini` as a text tab (no Python colours, no breakpoints); a test case without the
  file gets `[pytest]` and one comment line first, as a change that is not saved. A sentence
  under the bar says what the run decides by itself: the browser, the video, the trace and the
  pictures come from the settings of the test case. "Remove the settings" asks first, naming the
  file. The file is a code file like the others: saved, opened, sent to a server, written into
  the workspace of the IDE and taken back from there (`pytest-settings.ts`, `workspace.ts`).
  When a run fails because pytest refuses the settings (`tests_invalid`, `tests_missing` with
  the file named), the Run tab shows the sentence of the runtime under the node and offers "Open
  the pytest settings".

```mermaid
flowchart LR
    CODE["code view of a test file<br/>(CodeView.vue)"] -->|"pytest settings"| TAB["tab code/pytest.ini<br/>made with [pytest] on first use"]
    RUN["Run tab: node failed with<br/>tests_invalid / tests_missing"] -->|"Open the pytest settings"| TAB
    TAB -->|"typed text: changeCode"| FILE[("code of the test case<br/>(useTestcaseFile)")]
    TAB -->|"Remove the settings, then Remove: removeCode"| FILE
    FILE -->|"save, open, save to a server"| ARCHIVE[(".alyvix file")]
    FILE -->|"Open in the IDE: checkOut writes or removes it"| WS[("workspace/code/pytest.ini")]
    WS -->|"saved in the IDE: CodeWatcher"| FILE
```

_Where the settings of pytest are opened, and where they go. The runtime reads them when a test
file runs; Studio only keeps them with the code._

- **Python packages.** The properties panel of a code node has the field "Python packages": the
  `requirements.txt` of the test case, one package on a line with its exact version
  (`name==1.2.3`). It is saved, checked and kept in the recovery copy with the test case; a line
  that cannot be used is a problem. "Install packages", or a run that is refused because the
  packages are missing, saves the test case, and the main process asks the user before it starts
  `python -P -m alyvix packages install` of the runtime (`apps/desktop/src/main/packages.ts`). After
  the install the run starts; when the runtime still holds the packages of an older list, Studio
  starts a new runtime and runs again. The steps are in [docs/desktop.md](docs/desktop.md) ("The
  Python packages of the code").

### Recording

**Record** in the top bar asks for a start address (the one of the first Go to node, when it is
written in) and opens a browser; "Prepare the page before recording" lets the user bring the page to
the right place first ("record at URL"). The browser has the settings of the test case in the
editor (`browserSettings`), also when the test case is new or was never saved, so the pictures
of the recording have the size that a run gives. **Record from here** in the menu of a node runs the test
case up to that node and records in the same browser; "and replace the rest" leaves the nodes
after it unplugged. `useTestcaseRecorder` (`packages/editor-ui/src/app/testcase-record.ts`)
follows the recording from the events of the session, and `recordedAction` (`record-nodes.ts`)
turns each recorded action into commands: the node goes on the canvas at once, after the last
recorded node and below the whole of it, by the size that the canvas measured. **Add vision step** in the top bar, while the browser records, takes a picture of
the page and puts a `vision.object` node with it after the last recorded node, wired as a
recorded action is; its picture opens at once so the user draws the components, and the
recording goes on (see "Drawing on the picture of a vision node"). The user can change the test
case while recording; one undo takes the whole recording back. The flows and the rules are in [docs/desktop.md](docs/desktop.md) ("A
recording"); the settings of the recorder in [docs/settings.md](docs/settings.md).

### Screenshots

With the setting `recorder.screenshots`, each recorded action brings a picture of the page. A web
node shows the part of its picture around the control as a thumbnail, the properties panel shows
the whole picture with the control drawn on it (**Preview**), and the **Screenshots** tab of the
left panel lists the pictures of the test case with their size and the nodes that use them. A
picture is saved in the file with the test case and stays there until the user deletes it in that
tab; one undo brings it back with the nodes that used it. The list is part of the model
(`packages/graph-model/src/screenshots.ts`, commands `add_screenshot` and `remove_screenshot`);
`useTestcaseScreenshots` (`packages/editor-ui/src/screenshots/screenshots.ts`) gets the pictures
from the host. The flow and the rules are in [docs/desktop.md](docs/desktop.md) ("A picture,
from the recording to the file and back").

### Drawing on the picture of a vision node

"Draw on the picture" in the properties panel of a `vision.object` node opens the definition
screenshot of the node as a tab next to the graph tabs, one picture at a time. The user draws the
**components** the node looks for on it: the first rectangle is the main, each next one a sub
with a region of interest around it. A node that has no picture yet asks in the tab where the
picture comes from (see "The picture of the node" below). On the
canvas a vision node shows its main component, cut out of its picture as the control of a web
node is (`pictureView` of `screenshots.ts`, with the box of the main in the place of the
control), and the number of its subs; the far view shows neither.

```mermaid
flowchart LR
  subgraph ui["packages/editor-ui/src"]
    panel["properties/PropertiesPanel.vue"]
    app["app/EditorApp.vue"]
    wrapper["vision/VisionEditor.vue"]
    surface["vision/VisionSurface.vue"]
    geometry["vision/surface.ts"]
    list["vision/ComponentList.vue"]
    settings["vision/ComponentSettings.vue"]
    sources["vision/PictureSources.vue"]
    rules["vision/component-list.ts"]
    shots["screenshots/screenshots.ts"]
  end
  model["graph-model: TestcaseEditor"]
  panel -- "event edit-picture: the id of the node" --> app
  app -- "props editor, graph, node, readOnly" --> wrapper
  shots -- "pictureOf: the picture of screenshot_id" --> wrapper
  wrapper -- "props src, size, components, create" --> surface
  surface -- "pointer and keys: hitTest, withDrawn, moved, resized" --> geometry
  geometry -- "the new list of components" --> surface
  surface -- "event change: the components" --> wrapper
  surface -- "event picture: the loaded image" --> wrapper
  wrapper -- "props components, selected, image" --> list
  list -- "events select, act, move" --> wrapper
  wrapper -- "props components, index, picture, write" --> settings
  settings -- "write: the changed components" --> wrapper
  settings -- "withPreset, withPins" --> rules
  wrapper -- "reordered, duplicated, asMain, withType, withPresetsAgain" --> rules
  wrapper -- "props model, current, pageOpen, ready, address" --> sources
  sources -- "events page, run, open-page, close-page, reuse, back" --> wrapper
  wrapper -- "command update_node: config.components, or screenshot_id of a reused picture" --> model
  model -- "onChange: the new model" --> wrapper
  wrapper -- "event close" --> app
```

_From the button to the test case: the surface, the list and the settings have no rule of their
own and write nothing; each finished gesture, each action of the list and each setting is one
command of the editor, so one undo takes it back._

- **`surface.ts`** is the geometry, in plain TypeScript without a canvas: what lies under the
  pointer (`hitTest`, with zones that keep their size on the screen at any zoom), one function
  for each gesture (`withDrawn`, `moved`, `resized`, `regionResized`, `withUnlimited`,
  `withDefaultRegion`, `without`, `withPoint`) and the limits (a component stays inside the
  picture and inside its region, and is never smaller than 4 × 4 pixels). The eight handles of a
  box are data (`HANDLES`: which sides a handle moves).
- **`VisionSurface.vue`** draws the picture and the components on a canvas at the pixel ratio of
  the display, and turns the pointer and the keys into calls of the geometry. The colors are
  values of the theme (`--vision-*` in `packages/theme/scss/styles.scss`); the opacities are
  constants of the surface (main 50 %, sub 30 %, region 20 %). The canvas is as large as the
  room of the surface and lies in a box that scrolls (`vision-surface__scroller`), whose
  content has the size of the picture at the zoom: the scroll bars of the box are the place of
  the picture, so a picture larger than its room is moved as any long page is. The zoom
  changes only when the user asks, or when the node gets a picture of another size. Below
  400 % the picture is drawn smooth; from 400 % on, each pixel is a square.
- **`VisionEditor.vue`** joins the surface to a node: it reads the components from the config of
  the node (`components.ts`), gives a new component its type (an image, with a template named by
  the node and the component), and sends every change as `update_node`.

| On the picture                              | What it does                                                        |
| ------------------------------------------- | ------------------------------------------------------------------- |
| Drag on free space                          | Draws a component (at least 4 pixels on each axis)                  |
| Drag inside a component                     | Moves it, with its region                                           |
| Drag a border or a corner                   | Resizes the component, or the region of a sub                       |
| Right click on a border of a region         | That side has no limit: it reaches the edge of the picture          |
| Arrow keys                                  | The same, for the selected component                                |
| `Alt` + arrow keys                          | Move the selected component by one pixel                            |
| `Ctrl` + click inside a component           | The default region again                                            |
| `Ctrl` + right click inside a component     | Deletes it (the main only when it is alone)                         |
| `Space`                                     | Shows or hides the proposed boxes; a right click takes one          |
| Wheel, `+`, `-`, `0`, `Home`                | Zoom at the pointer, zoom in and out, real size, fit                |
| `Shift` + wheel, middle button, scroll bars | Move a picture that is larger than its room                         |
| The buttons at the bottom right             | Zoom out and in, the zoom now, 100 %, fit                           |
| `Enter`, `Escape`                           | Back to the graph (`Escape` during a drag only gives the drag up)   |
| `Ctrl+Z`, `Ctrl+Y`                          | Undo and redo of the editor: they cover every change on the picture |

During a run the picture is shown and not changed. The line of help lies on the bottom of the
surface and goes away while the pointer is on the picture, so it never covers what the user
draws on.

Next to the picture, the **component list** (`ComponentList.vue`, which a button hides and
shows) has one row for each component: the main first, then the subs in the order the engine
looks for them. A row shows the icon of the type, a thumbnail cut in the window from the picture
the surface loaded (nothing is stored), and the name or the id. The list and the picture share
the selection. The rules are plain functions in `component-list.ts` (`reordered`, `duplicated`,
`asMain`, `withType`, `withPins`, `rectangleSettings`), so the list, like the surface, only says
what the user wants. The list is as high as its rows, up to sixteen of them, and the settings
of the selected component are shown whole under it: the column scrolls as one when the window
is lower than that. Only the rows on screen are in the page, so a node with hundreds of subs
scrolls as fast as one with three; over twenty rows a filter by name or id appears.

| In the list                        | What it does                                                          |
| ---------------------------------- | --------------------------------------------------------------------- |
| Click, arrow keys, `Home`, `End`   | Select a component, on the picture too                                |
| Drag a row, `Alt` + up or down     | Change the order of the subs; the main stays first                    |
| Right click, `Shift+F10`, menu key | The menu of the row, which has every action below                     |
| `Ctrl+N`                           | New component: the picture gets the keyboard and draws on free space  |
| `Ctrl+X`                           | Remove (the main only when it is alone); "Remove all" in the menu     |
| `Ctrl+D`                           | Duplicate: a copy right after it, with a new id and template file     |
| `Ctrl+I`, `Ctrl+R`, `Ctrl+T`       | Detect as image, rectangle (with the preset of its shape), text       |
| `Ctrl+M`                           | Set as main: the sub and the main change places                       |
| Menu: Set point                    | The next click on the picture sets the point; `Escape` gives it up    |
| Menu: Show as pins                 | The outputs of the sub become pins of the node on the canvas          |
| Menu: Add click here               | A Click at node wired to the point of the component, in one step      |
| Menu: Add typing here              | The same click, then a Type keys node: typing goes where the focus is |

The keys of the list work while the picture or the list has the keyboard, and they do not reach
the editor behind (`Ctrl+X` is "cut" on the canvas). Every sub has the outputs `<id>_rect`,
`<id>_point` and `<id>_text`; the node on the canvas shows them when the sub is shown as pins
(`expose_pins`), and any of them that has an edge (`hiddenPins` in `components.ts`, used by the
adapter of the canvas). When a sub is removed, the edges of its pins go away in the same step.

Under the list, the **settings** of the selected component (`ComponentSettings.vue`). Each
change is one `update_node`; a value that the config schema of the node refuses (a threshold
of 1.5, for example) is not written, and its field says so.

| Component | Settings                                                                          |
| --------- | --------------------------------------------------------------------------------- |
| Any       | The name shown in the list (empty: the id)                                        |
| Image     | The match threshold (0 to 1) and "compare the colors too"                         |
| Rectangle | The smallest and largest width and height, and the presets Button, Box and Window |
| Text      | The mode (read, check, extract), the language, the pattern, and what is extracted |
| A sub     | The four sides of its region with no limit, and "show as pins"                    |

A preset sets the four sizes from the box (`rectangleSettings`): a button a little smaller and
larger than the box, a box of any width up to its region, a window of any size from half the box
up to its region (the picture for the main). The rectangle keeps the name of its preset, so a
gesture that changes the box sets the sizes of the preset again in the same undo step
(`withPresetsAgain`); a size typed by hand takes the preset away. While the settings are open,
the picture shows the size range of a rectangle.

**With the runtime.** The picture also talks to the runtime of the session, through the main
process, which checks every command (see `docs/desktop.md`).

```mermaid
flowchart LR
  subgraph ui["packages/editor-ui/src"]
    app["app/EditorApp.vue"]
    wrapper["vision/VisionEditor.vue"]
    checks["vision/vision-session.ts"]
    shots["screenshots/screenshots.ts"]
    recorder["app/testcase-record.ts"]
  end
  model["graph-model: TestcaseEditor"]
  host["apps/desktop: main/host.ts"]
  runtime["runtime: alyvix session"]
  wrapper -- "fileOf: the file of the picture" --> shots
  wrapper -- "RuntimeSession.request: vision.suggest, vision.test" --> host
  host -- "the same commands, when their pictures are files the runtime named" --> runtime
  runtime -- "boxes, or found and matches" --> host
  host -- "the answers" --> wrapper
  wrapper -- "boxesOf, testOutcomeOf: answers checked" --> checks
  wrapper -- "events take-picture (page or run), open-page, close-page" --> app
  app -- "capture.screenshot; run with until and until_before: the node; record.start for a page at an address" --> host
  app -- "capturedOf, pictureCommands" --> checks
  app -- "add_screenshot, update_node, remove_screenshot" --> model
  app -- "Add vision step: addVisionStep with the captured picture" --> recorder
  recorder -- "recordedAction: add_screenshot, add_node, connect" --> model
```

_The node editor asks for proposals and tests; the application takes pictures, because a picture
may need a run. `vision-session.ts` checks every answer before it is used and builds the
commands of a new picture; a vision step of a recording goes through the recorder, which places
it as it places a recorded action._

- **Proposals.** When the tab opens, `vision.suggest` gets the picture with its device scale
  factor, and the boxes it proposes are drawn on the picture (`Space` shows or hides them, a
  right click takes one). Without a runtime, or when the runtime refuses, there are no proposals
  and the status bar has one quiet line.
- **Test now.** "Test on the picture" sends `vision.test` with the config of the node as the
  editor has it, not saved, and with the picture of the node as `definition_path`, from which
  the runtime cuts the templates, and as `image_path`. When a browser is open (a recording, a
  run that waits, Inspect at URL), "Test on the page" tries the components on its page, without
  `image_path`. The rows of the list say Found, Not found, or the text that was read; a test on
  the picture also draws what was found on it. No score is shown. The next change of the node
  clears the result, and there is no test while a run runs.
- **The picture of the node.** A node without a picture, and "Change picture" on one that has
  it, ask where the picture comes from (`PictureSources.vue`). There are three ways, each with
  a line that says what it does:
  - **The page of a browser.** When a recording or the inspector has a browser open, "Take
    picture" takes its page with `capture.screenshot`. When none is open, the user gives an
    address (the one the test case starts at is proposed) and "Open the page" opens the
    browser of "Inspect at URL" there; "Close the browser" ends it.
  - **A run up to the node.** The test case is saved and runs without a window, with `until`
    the vision node and `until_before`: the run waits before the node, the picture is taken
    and the run ends. The node never starts, so the runtime does not refuse the run for what
    is wrong with that node: a new node, which has nothing to look for yet, gets its first
    picture this way. Problems of other nodes still refuse the run, and the tab then says to
    correct them or to open the page by hand.
  - **A screenshot of the test case.** Every other screenshot is shown with its size and the
    nodes that use it; a click makes it the picture of the node (`update_node` with its
    `screenshot_id`). Nodes can share one picture. The old picture stays in the Screenshots
    tab.

  A picture of a run comes from the report player: "Use as the screenshot of this node" on a
  step of the node (see "The report of a run").

  A picture that was taken is one undo step: `add_screenshot`, `update_node` with the new
  `screenshot_id`, and `remove_screenshot` when no other node uses the old picture. The
  components keep their boxes; a box that is not whole on the new picture is marked "Not
  whole" in the list, because no template can be cut for it.

- **Add vision step.** While the browser records, the button of the top bar sends
  `capture.screenshot` and gives the picture to `addVisionStep` of the recorder: a new
  `vision.object` node with that picture goes after the last recorded node, the next recorded
  actions go after it, and its picture tab opens. The node and its picture are one undo step of
  their own while the recording goes on; at the end, the whole recording is one step as always.

**Warnings of the capture context.** A vision node finds what was drawn only on a page that looks
like its picture. `capture-context.ts` compares the capture context of the picture of each
`vision.object` node with what a run will have, by the rule of the runtime (`_same_context` and
`_same_size` in `alyvix/nodes/vision.py`), so Studio names a difference exactly where a run finds
one.

```mermaid
flowchart LR
  subgraph ui["packages/editor-ui/src"]
    app["app/EditorApp.vue"]
    rules["vision/capture-context.ts"]
    runtimeTs["app/runtime.ts"]
    node["canvas/TestcaseNode.vue"]
    problems["app/ProblemsPanel.vue"]
    wrapper["vision/VisionEditor.vue"]
  end
  model["graph-model: TestcaseModel"]
  runtime["runtime: alyvix session"]
  runtimeTs -- "initialize" --> runtime
  runtime -- "platform: windows, linux or macos" --> runtimeTs
  runtimeTs -- "OpenRuntime.platform" --> app
  model -- "settings.browser, screenshots, vision nodes" --> app
  app -- "captureWarnings(model, platform)" --> rules
  rules -- "the differences of each node" --> app
  app -- "provide CAPTURE_WARNINGS: sentences by node" --> node
  app -- "prop warnings: Problem items" --> problems
  app -- "prop warnings: sentences of its node" --> wrapper
```

_The window keeps the operating system that `initialize` named, compares every vision node after
each change of the test case, and gives the sentences to the three places that show them._

| Compared (picture, run)                                         | Difference                                                                 |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `device_scale_factor`, the scale factor of the test case        | The only one named when it differs: the node fails on it at run time first |
| `browser_engine`, the engine of the test case                   | The page may look different                                                |
| `operating_system`, the platform of the runtime of the session  | Text may be drawn differently; not compared without a runtime              |
| `color_scheme`, the color scheme of the test case (none: light) | The page may look different                                                |
| `locale`, the locale of the test case                           | The page may show other words or formats                                   |
| the size of the picture, the viewport times the scale factor    | The node fails at run time                                                 |

- The version of the browser and the font rendering are not compared, as the runtime does not
  compare them. A node whose `image` input has an edge or a value looks at that picture, not at
  the page, and gets no warning.
- Each difference is one sentence that says what to do: retake the picture, or change the
  setting in the browser settings of the test case. A node on the canvas shows "Warnings of the
  picture" with an icon and their number (its title holds the sentences; the far view hides it),
  the picture tab lists the sentences, and the Problems panel has one line for each, which leads
  to the node.
- The warnings are not problems of the validation: they never stop a save or a run, and they are
  shown also without a runtime.

### Inspecting

The **Inspector** tab of the bottom panel works on the page of an open browser: of a recording,
of a run that waits at a node, or of **Inspect at URL**, which opens a browser at an address and
records nothing. **Pick in the page** lets the user click an element in the browser; a row of
**Read the page outline** (a tree with a search) does the same from Studio. The panel shows the
properties of the element and its locators, best first, with their matches, score and reason.
The chosen locator is tried in the page (the browser highlights the matches) and can be refined
with a text it must have, another locator it is inside, and an index among the matches. It is
used by dragging it onto a node or onto a locator field, with "Set on the selected node", or as
code of a code node with "Copy as code". `useTestcaseInspector`
(`packages/editor-ui/src/app/testcase-inspector.ts`) speaks with the runtime, `inspector.ts`
checks its answers and holds the rules; the flow is in [docs/desktop.md](docs/desktop.md)
("Inspecting").

### The tools of an assistant

`packages/assistant-tools` is what an assistant gets to work on a test case: a list of tools,
each with a name, a description and the JSON Schema of its input, and the object that does a
tool call. No tool is written by hand twice:

- **The edit tools are the commands of `graph-model`.** `scripts/generate.ts` reads the type
  `Command` (`packages/graph-model/src/commands.ts`) and makes one tool of each command, with
  the same name: the comment above a command is the description of the tool, and the members
  of the command are its input. A new command is a new tool after `npm run generate --workspace
@alyvix/assistant-tools`; a command without a comment stops the generator. `add_screenshot` is
  left out: a screenshot comes with a picture, which only a capture makes.
- **The other tools** are the members of the interface `ToolInputs` (`src/inputs.ts`), read the
  same way: `get_testcase_outline`, `get_node`, `get_node_type`, `read_code_node`,
  `write_code_node`, `validate`, `run`, `get_run_result`, `start_recording`, `inspect_page`,
  `test_locator`.
- **The node types come from the descriptors.** `toolDefinitions` writes the id and the title of
  every node type of the catalog into the description of `add_node`, and `get_node_type` answers
  with the whole descriptor of one type, so no text about the nodes is kept by hand.

The result, `src/generated/tool-schemas.ts`, is kept in Git and checked by `npm run
generate:check`. The three members of a tool definition (`name`, `description`, `inputSchema`)
are the ones that the tool protocols of the assistants ask for.

```mermaid
sequenceDiagram
    participant A as Assistant
    participant T as AssistantTools
    participant H as Host (AssistantHost)
    participant E as TestcaseEditor
    A->>T: call("add_node", input)
    Note over T: the input is checked against the schema of the tool
    T->>T: applyCommand on the test case of the proposal
    T-->>A: the ids it made, or the refusal with its reason
    A->>T: call("get_testcase_outline")
    T-->>A: the test case with the changes that wait
    A->>T: call("validate")
    T->>H: validate(the test case with the changes, its code)
    H-->>T: the problems the runtime finds
    T-->>A: the problems
    Note over A,H: the turn of the assistant is over
    H->>T: settle()
    T->>H: review(proposal)
    H-->>T: the answer of the user, accept or reject
    T->>E: execute(the commands), when accepted
    T->>H: writeCode(the new code files, the texts they replace), when accepted
    T-->>H: accepted, rejected, testcase_changed or nothing
```

_One turn of an assistant. Nothing reaches the test case of the editor before the user accepts._

- **A change waits in a proposal** (`AssistantTools`, `src/assistant.ts`). A command is applied
  to a copy that shares everything unchanged with the test case of the editor, so a refused
  command answers at once with its reason, and the reading tools and `validate` see the changes
  made so far. The new text of a code file waits in the same proposal.
- **The user accepts or rejects the whole proposal.** `settle` asks the host to show it
  (`review`): `before` and `after` are two test cases, which the view that compares two
  revisions can draw. Accepted, the commands become one step of the undo list. With `autoApply`,
  which the user sets for a conversation, nobody is asked.
- **`run` and `start_recording` work on the test case of the editor**, so they settle the
  proposal first, and start nothing when the user rejects it.
- **When the user changes the test case meanwhile**, the proposal no longer fits: it is dropped,
  and the next tool call tells the assistant to read the test case again.
- **Privacy.** The documents of a test case never hold the value of a secret. `inspect_page`
  gives the content of a page, and `test_locator` tells whether a page holds what a locator asks
  for, so both answer only when `pageContentAllowed` is set, which the user does for a
  conversation. `start_recording` opens only an address that starts with `http://` or `https://`.

The host gives what the package cannot do alone (`AssistantHost`): the code files, the review,
the validation by the runtime and the tools of the session. The package knows nothing of
Electron, of Vue or of a provider of assistants: the panel of Studio and the tool server for
other programs are two hosts of the same tools.

### The panel of the assistant

The button **Assistant** of the top bar, or Control+Shift+A (Shift+Command+A on macOS), opens a
panel at the right of the canvas (`packages/editor-ui/src/assistant`). Its border changes its width,
which the setting `editor.panels` keeps, and closes it. The user writes what to change, and the
assistant changes the test case with the tools above; the panel shows its text as it comes and
what each tool does, in plain words (`assistant.tools` of the translations), never its name.
A tool that refuses tells the assistant why, in words written for the assistant; the panel says
that the tool was not done, and shows those words only to who opens _What the assistant was told_.

- **What leaves the computer** is said in the panel at all times, with the name of the assistant:
  the test case and what the tools answer, never the value of a secret, never a picture.
- **Two switches**, off at the start of each conversation: _Apply changes without asking_
  (`autoApply`: no review) and _Let the assistant read the page of the browser_
  (`pageContentAllowed`: the outline of a page and what a locator finds on it). They sit in a
  section that starts closed, so the conversation keeps the room; closed, one sentence says how
  both are ("Changes wait for your review. The assistant cannot read the page.") beside
  _Change permissions_.
- **The input** starts at two lines and grows with its text up to ten, then scrolls.
- **The review lies over the canvas.** A sentence for each change, such as
  `Add the node “Click” to “Main”`; the graph as it is and as it would be, side by side with the
  changed nodes marked (the view that compares two revisions); and the old and the new text of
  each code file. The test case takes no other change until the user accepts or rejects; one undo
  takes the accepted commands back. The answer goes to the assistant with the next request.
- **Old code can come back.** Undo does not change code, so the entry of a turn that gave
  existing code files a new text keeps their old texts and offers _Put the old code back_, which
  writes them as typing does. When a file was edited after the assistant wrote it, the panel asks
  first: put the old code back and lose those edits, or keep the code. The assistant hears it with
  the next message. A new conversation drops the kept texts, and the entry says so. When the
  code nodes of the files were deleted in the meantime, the panel says that there is no code to
  put back.
- **A turn has an end.** Stop cancels the request at once; after 25 tool calls the turn waits for
  Continue; a request that fails says why (no network, a key that the provider refused, a model
  that is gone, too many requests) and Try again sends it once more, without losing the message.
- **Long texts have limits, said before they hurt.** The panel does not send a message over 50,000
  characters and says so under the input; a tool result over 200,000 characters is cut, and the
  assistant is told how to ask for less; a conversation that the assistant or the host cannot
  take any more ends with _New conversation_ in the place of Try again.
- **Another test case starts another conversation**, because the tools work on one test case.

```mermaid
sequenceDiagram
    actor U as User
    participant P as AssistantPanel (Conversation)
    participant B as HostBridge.assistant
    participant T as AssistantTools
    participant W as EditorApp (window host)
    U->>P: a message
    P->>B: request(instructions, messages, tools)
    B-->>P: events: text, tool_call, end
    P->>T: call(name, input) for each tool call
    T-->>P: the result, or the refusal with its sentence
    P->>B: request(the messages with the results)
    B-->>P: events: text, end
    P->>T: settle()
    T->>W: review(proposal)
    W->>U: the sentences, the two canvases, the old and the new code
    U->>W: Accept or Reject
    W-->>T: the answer
    T-->>P: accepted, rejected or testcase_changed
    Note over P,B: the answer goes with the next request
```

_One turn in the panel. The panel asks the host for the answer of the assistant; the host
chooses the provider, so the panel knows none. `Conversation` (`conversation.ts`) holds the
turn without the page and is tested alone; the window gives the tools its test case, its run and
its recorder (`assistant-host.ts`)._

The desktop application has no assistant to set up yet: it answers an empty list, and the panel
says so with a button to the settings. A host that offers no assistant at all sets
`capabilities.assistant` to false, and the editor shows neither the button nor the key.

### The tool server

`alyvix-studio --mcp` serves the same tools through the Model Context Protocol on standard input
and output, with no window (`packages/mcp-server`, `apps/desktop/src/main/tool-server.ts`). The
tool server is a plain Node.js program that the Studio program runs as Node.js, so that its
standard output carries only messages of the protocol; the command `alyvix-studio` of an
installation starts it that way. A program in which a user talks with an assistant (the client) starts it and calls the tools; three
more tools open, start and save a test case, because there is no window with an open one. The
server starts the runtime as Studio does, applies a change as soon as it is called (the client
asks its user before each call), and ends with its runtime when the client closes its input.
`--allow-page-content` lets `inspect_page` and `test_locator` tell what pages hold. The parts, one tool call,
the start and the end, the list of the tools, how to register the server in a client, what leaves
the machine and what the client must ask its user are in [docs/tool-server.md](docs/tool-server.md).

### Servers and the vault

**Settings, Servers** keeps the profiles of the Alyvix Servers the user works with: a name, the
address (`https://`; plain `http://` only for this computer), the tenant and the way to sign in:

- **With a personal access token**: the user makes the token on the server (`axp_` followed by 64
  hexadecimal digits) and pastes it. Studio tries it on the testcases of the tenant before it keeps
  it, so the token needs at least the role viewer there.
- **At the identity provider of the server**: Studio asks the server which provider it uses
  (`GET /alpha/v1/sign-in`, the one route of the server that needs no token), then signs the user
  in with the authorisation code flow and PKCE, in the browser of the system, with the redirect to
  a port of this computer that the system chose at random.

The profiles are in `servers.json` in the user data folder; the tokens are only in the vault and in
the main process, never in the window, a file in clear, a log or a message. A certificate that the
system does not trust is shown to the user with its SHA-256 fingerprint before anything is sent;
the user can trust it for that one profile, and take this back later (**Stop trusting it**). Every
other problem of a certificate is refused.

```mermaid
sequenceDiagram
    participant W as Window (ServerSettings)
    participant M as Main process (ServerProfiles)
    participant S as Alyvix Server
    participant B as Browser of the system
    participant P as Identity provider
    W->>M: servers.sign_in (the name of a profile)
    M->>S: GET /alpha/v1/sign-in (no token)
    S-->>M: issuer and client id
    M->>P: GET /.well-known/openid-configuration
    M->>M: listen on 127.0.0.1 (random port), make state and PKCE verifier
    M->>B: open the authorisation address (state, S256 challenge)
    B->>P: the user signs in
    P-->>B: redirect to 127.0.0.1:port/callback with code and state
    B->>M: the code (a wrong state is refused)
    M->>P: POST token endpoint (code and verifier)
    P-->>M: ID token
    M->>S: GET /alpha/v1/{tenant}/testcases with the token
    S-->>M: 200
    M->>M: keep the token in the vault
    M-->>W: signed in (never the token)
```

_A sign-in through the identity provider (`apps/desktop/src/main/sign-in.ts`). A personal access
token skips the provider: the window sends the typed token once, and the main process tries it on
the server and keeps it. The server checks the ID token as a bearer token, so Studio needs no
secret of a client._

The **vault** (`apps/desktop/src/main/vault.ts`) keeps the server tokens and the secret parameters
that the user chose to keep, in one encrypted file, `vault.json`. The operating system protects it
where it can (Electron `safeStorage`: the credential store of Windows, the Keychain of macOS, the
secret service of Linux). On Linux without a secret service Electron would only hide the data with
a fixed key, so Studio refuses that and asks for a passphrase instead (**Settings, Vault**): its key
is made with Argon2id (64 MiB, 3 passes, 4 lanes) and the data is encrypted and authenticated with
AES-256-GCM. The passphrase is typed once in each session; when it is forgotten, the vault is
deleted and the secrets are kept again.

```mermaid
flowchart LR
    subgraph window ["Window (no secret stays here)"]
        RF["RunForm: a secret typed, or 'Keep this value in the vault'"]
        SS["ServerSettings: a token typed once"]
        VS["VaultSettings: the passphrase"]
    end
    subgraph main ["Main process"]
        H["host.ts: checks every request"]
        V["Vault"]
        SP["ServerProfiles"]
        R["runtime process: the run"]
    end
    subgraph disk ["User data folder"]
        VF["vault.json (encrypted)"]
        SF["servers.json (no token)"]
    end
    OS["safeStorage of the system"]
    RF -->|"secrets.store, or the key of a kept secret"| H
    SS -->|"servers.sign_in"| H
    VS -->|"secrets.unlock"| H
    H --> V
    H --> SP
    SP -->|"the token of a profile"| V
    H -->|"the value of a kept secret, at the start of a run"| R
    V -->|"system protection"| OS
    V -->|"writes"| VF
    SP -->|"writes"| SF
```

_Where the vault sits. The window can name a kept secret of a test case only by its key
(`parameter:<testcase id>`, the name of the parameter); it can never name a server token, and it
never gets a value back. The main process puts the value into the run request itself._

#### Test cases on a server

**Open from server** lists the test cases of the tenant of a profile: the name, when and by whom
the last revision was saved, who is editing it ("Being edited by ..."), and whether the server runs
it. **Open** takes the editing lease, which Studio renews while the test case is open and releases
when another test case opens or the window closes. When another user holds the lease, Studio says
who and offers **Open read-only**: the test case can be looked at and run here, and changes are
kept with Save as.

**Save to server** asks for the name the first time and sends the test case as a new test case;
from then on **Save** sends a new revision, based on the one that was opened. The same dialog has
the switch **Enabled for execution** and its interval (every 5 minutes by default). When somebody
else saved a newer revision in the meantime, Studio says who and when, and offers plain choices:
**Compare**, **Save mine on top**, **Open theirs**, **Save mine on this computer**, or **Decide
later**. **Compare** shows their revision next to yours, both read-only, one graph at a time (Main,
Fail, Exit and each function), with the nodes that differ marked as added, removed or changed;
**Back to the choices** (or Escape) returns to the question.

When the file is already on the server under another name (it was saved there before, then
renamed here), **Save to server** says under which name and who saved its newest revision, and
offers three choices, each with one line that says what happens: **Rename it on the server**,
**Save as a new test case**, or **Keep the name of the server**. Renaming and keeping take the
editing lease first (when somebody else holds it, Studio says who and saves nothing) and save
the file on top of the newest revision of the server.

A server older than Studio may not take a file that has parts it does not know yet (a server
answers `archive_invalid`). Every save to a server then says that the server did not take the
file, with the reason of the server, and that the server is probably older than Studio: its
administrator updates it, and the save is done again.

```mermaid
sequenceDiagram
    participant U as User
    participant W as Window (editor)
    participant M as Main process (ServerCopies)
    participant S as Alyvix Server
    U->>W: Open from server, Open
    W->>M: servers.open_testcase (profile, id, edit)
    M->>S: take the lease, download the head revision
    M-->>W: a copy that the runtime may load
    U->>W: changes, then Save
    W->>M: servers.save_testcase
    M->>S: PUT head, If-Match: the revision it is based on
    S-->>M: 412: somebody else saved
    M-->>W: head_changed (who, when)
    W->>U: Compare, Save mine on top, Open theirs, Save mine on this computer, Decide later
    U->>W: Compare
    W->>M: servers.newer_graph
    M->>S: GET the graph of their revision
    M-->>W: their graph, shown next to mine with the differences marked
    U->>W: Back to the choices, Save mine on top
    W->>M: servers.save_testcase (on top)
    M->>S: PUT head, If-Match: their revision
    S-->>M: 200: the new revision
```

_Open, save, and a conflict with its compare. The window names a profile and a test case only;
the main process adds the token, and the revision check of the server, not the lease, is what
keeps two saves from losing each other's work. The details, also of the three choices for a name,
are in [docs/desktop.md](docs/desktop.md) ("The test cases of a server")._

**Runs on the server**, next to the name of the server, lists the runs of the test case that the
server stored, the newest first: when each started, how it ended, who started it (its schedule,
Run once, or an upload) and how long it took. **Open** shows a run in the report player, as if
its report file had been opened from disk; Studio downloads the file and removes it when the
report closes. **Run once on the server** asks the server to run its revision now. When the
tenant has more than one place, Studio asks where; when the test case has changes that are not
on the server yet, Studio says so and offers **Save to the server and run** or **Run the revision
of the server**. The dialog then says where the run is (waiting, running, stored, or why it did
not start or was not stored) and offers **Open the run** at the end of a stored run. A run that
could not start has no report: the dialog and its row in the list say so, and what to fix on the
server before running again, instead of offering to open it. **Verify on the server**
runs it once in the same way, with the same questions (**Save to the server and verify**); when
the run is stored, it opens by itself in the report player with the list Vision in front.

```mermaid
sequenceDiagram
    participant U as User
    participant W as Window (ServerRunsDialog)
    participant M as Main process (ServerCopies)
    participant S as Alyvix Server
    U->>W: Run once on the server
    W->>M: servers.locations
    M->>S: GET locations
    S-->>M: two places
    W->>U: where should it run?
    U->>W: rome, Run here
    W->>M: servers.run_once (rome)
    M->>S: POST testcases/{id}/run-now { location: rome }
    S-->>M: 202: the id of the request
    loop every 3 seconds while it waits or runs
        W->>M: servers.run_request (its id)
        M->>S: GET run-requests/{id}
        S-->>M: queued, running, then finished with the run id
    end
    U->>W: Open the run (Verify does it by itself)
    W->>M: servers.open_run (the run id)
    M->>S: GET runs/{run id}/report
    S-->>M: the report file (at most 64 MiB)
    M-->>W: a temporary file that the runtime may load
    W->>U: the report player (Verify: with the list Vision in front)
```

_Run once in a tenant with two places, then the report of that run. The window never talks to the
server; closing the dialog stops the questions, not the run. The details are in
[docs/desktop.md](docs/desktop.md) ("The runs of a test case of a server")._

## Getting started

### Installing a release

The releases of this repository have an installer for each system: Windows x64 (`.exe`), Linux
x64 (`.deb`, `.rpm`, `.AppImage`) and macOS (`.dmg`, for Apple silicon and Intel), each also as
an offline installer with the browser inside. An installer brings the program, a Python of its
own with the runtime, the command `alyvix-studio` and the association of `.alyvix` files; nothing
else is needed. What goes where, the first start, signatures and removal are in
[docs/installers.md](docs/installers.md).

### Requirements for working on Studio

- Node.js 22.12 or newer in the 22 line
- npm 10
- To start the application from a clone: a Python environment where the `alyvix` package is
  installed

### Installation from the sources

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
see [docs/settings.md](docs/settings.md). The server profiles are in `servers.json` and the vault
in `vault.json`, next to it; both are changed in the window only ("Servers and the vault" above).
The log file is in the folder `logs` next to them (on macOS in `~/Library/Logs/Alyvix Studio`);
**Settings, Log, Open the log folder** shows it. It stays on this computer and can hold the
addresses and texts of the pages that test cases visit: see
[docs/desktop.md](docs/desktop.md), "The log file".

| Environment variable   | Meaning                                                                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ALYVIX_STUDIO_PYTHON` | For development and tests: full path of the Python interpreter of an environment where the `alyvix` package is installed, when the setting `runtime.python` is empty. |

## Usage

```sh
npm start
```

builds the desktop application and starts it. The window opens on a new test case:

| Area       | Content                                                                                                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top bar    | New, Open, Save, Save as, Open from server, Save to server; the name, the server with Runs on the server, and the save state; Undo, Redo; Run and Debug, or Pause or the steps, and Stop; Settings. A narrow window shows it on two lines |
| Left panel | Nodes: the palette of node types; Outline: graphs, functions, variables, parameters (see "The outline" above); Screenshots: the pictures of the test case                                                                                 |
| Tabs       | The three graphs of a test case: Main, Fail, Exit; then a tab that can be closed for each function and each code file the user opened                                                                                                     |
| Canvas     | The graph of the chosen tab (see "The canvas" above for what the mouse and the keys do)                                                                                                                                                   |
| Properties | The properties of the selected node (see "The properties panel" above)                                                                                                                                                                    |
| Problems   | What the runtime found in the test case, and the warnings of the pictures of vision nodes; a problem that names a node leads to it                                                                                                        |
| Run        | The run going on or the last one: its state, steps with durations, log; a step of a node leads to it                                                                                                                                      |
| Measures   | The measures of the run: value, warning and critical limits, state                                                                                                                                                                        |
| Variables  | While a run waits: its variables (they can be changed), the parameters sent, the values of the pins of the node                                                                                                                           |
| Status bar | The version of the runtime, or where to set it; why a file or a change was refused                                                                                                                                                        |

Nodes are added from the palette or from the search menu of the canvas (right click or Tab). A new
group is called Group and a new function Function, until the user gives them a name in the
properties panel (a function also in the outline).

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
                            editing commands with undo and redo (commands.ts, functions.ts, editor.ts),
                            the names of variables and parameters in nodes (references.ts), the screenshots
                            of a test case (screenshots.ts)
  scripts/generate.ts       writes src/generated from alyvix-alpha/alyvix/spec; --check compares instead
  src/generated/            generated: types, schemas, node descriptors, the blank test case (do not edit)
packages/editor-ui/         the editor
  src/host/                 HostBridge, the companion messages, the list of settings
  src/session/              @alyvix/editor-ui/session: the parts of src/app that a runtime session without
                            a window uses too (the tool server), none of them with Vue
  src/app/                  mountEditor, the layout of the window (EditorApp), the left panel, the settings
                            view, the first command to a runtime, opening and saving (testcase-file.ts;
                            what load, save and validate carry, without state: testcase-documents.ts),
                            importing a script (conversion.ts, ScriptChoice, ConversionPanel),
                            the bottom panel with Problems, Run, Measures and Inspector, running a test
                            case (testcase-run.ts, run-record.ts, RunForm), recording (testcase-record.ts,
                            record-nodes.ts, RecordForm), the inspector (testcase-inspector.ts,
                            inspector.ts, InspectorPanel), the search for a node,
                            the recovery notice, the keys, the borders that resize and hide the three
                            panels (PanelBorder, panel-size.ts; setting `editor.panels`), the code view
                            (CodeView.vue, code-view.css), its line breakpoints (code-editor.ts), the
                            pins that the code declares (code-pins.ts), the settings of pytest
                            (pytest-settings.ts), the Python packages of the test
                            case and their install (PackagesField, PackagesInstall, packages.ts), the
                            server profiles and the vault in the settings (ServerSettings, VaultSettings),
                            the test cases of a server (ServerOpenDialog, ServerSaveDialog,
                            ServerConflictNotice, ServerRunsDialog) and the compare with a newer revision (ServerCompare,
                            CompareCanvas, revision-compare.ts), the answer of get_run_result (run-result.ts)
  src/assistant/            the panel of the assistant (AssistantPanel), one conversation without the
                            page (conversation.ts), the host of the tools in the window (assistant-host.ts),
                            the review of the changes (ProposalReview) and their sentences (changes.ts)
  src/canvas/               the graph canvas: GraphCanvas, the node component, the adapter to the canvas library,
                            the frames of groups, the search menu and the context menu of a node or a group,
                            the states of a run on the nodes (run-status.ts), alignment and spreading (arrange.ts),
                            the automatic layout (tidy.ts), the marker of a replay on an edge (EdgeMarker)
  src/report/               the report of a run over the editor: the graph of the run with its replay
                            (ReportView), the controls of the replay (PlayerBar), what `load` answers
                            for a report file (report.ts)
  src/palette/              the palette of node types, the list it shares with the search menu, the search
  src/outline/              the outline of the left panel: its sections, what its items add to the canvas
  src/properties/           the properties panel, the editors of values (locator, keys, JSON), their rules
  src/screenshots/          the pictures of a test case: reading them from the host, the crop of a thumbnail,
                            the picture with its control (ScreenshotPicture), the Screenshots tab
  src/vision/               drawing the components of a vision node on its picture: the geometry
                            (surface.ts), the canvas (VisionSurface), the node it changes (VisionEditor,
                            components.ts), the component list (ComponentList, ComponentThumbnail) and
                            its rules (component-list.ts), the warnings of the capture context
                            (capture-context.ts)
  e2e/                      the test pages (the left panel, the canvas and the properties panel; the
                            drawing surface alone; the node editor of a vision node) and the tests that
                            use them in the browser of Electron
  src/i18n/                 the translator and en.json, the sentences of the editor
packages/report-player/     the replay of a run, without drawing: the steps of a report and the timeline
                            of the replay (timeline.ts), the player that a view binds to (replay.ts)
packages/assistant-tools/   the tools of an assistant: the tool definitions (definitions.ts), the inputs
                            of the tools that are not commands (inputs.ts), what the reading tools
                            answer (read.ts), the tool calls and the proposal (assistant.ts), the
                            instructions that go with every request of the panel (instructions.ts)
  scripts/generate.ts       writes src/generated from the commands of graph-model and from inputs.ts;
                            --check compares instead
  src/generated/            generated: every tool with its description and input schema (do not edit)
packages/mcp-server/        the tool server: the protocol on standard input and output (server.ts), the
                            file tools (file-tools.ts), the host of the tools without a window and its
                            runtime session (tool-session.ts), the start of a runtime that its
                            program gives (runtime.ts)
packages/theme/             the look: Carbon 10 with the light and dark themes, IBM Plex fonts
  scss/                     styles.scss and the overrides of Carbon components
  src/                      applyTheme: the class of the chosen theme on an element
apps/desktop/               the desktop application (Electron)
  src/main/                 main process: window, its rules, requests of the window, runtime processes, settings file,
                            recovery copies, atomic writes (files.ts), the pictures the runtime wrote (pictures.ts),
                            the IDE of the user at a breakpoint in the code (ide.ts), the code written for
                            the IDE and watched for changes (workspace.ts), the install of the Python
                            packages of a test case (packages.ts), the vault (vault.ts), the server
                            profiles (servers.ts), the sign-in to a server (sign-in.ts) and the
                            test cases of a server with their leases, runs and reports (server-testcases.ts),
                            the tool server of --mcp (tool-server.ts, its program
                            tool-server-main.ts, its user data folder user-data.ts), the log file
                            of both (log-file.ts)
  src/preload/              the object that the window gets from the main process
  src/renderer/             the page: HostBridge of the desktop application, mounts the editor
  src/shared/               the channels between the window and the main process
  e2e/                      tests that start the built application; fake-ide.mjs stands in for an IDE,
                            certificate.ts makes a self-signed certificate for a test server
  electron-builder.ts       how the installers are made: contents, fuses, file association, signing
  launcher/                 the command alyvix-studio of Windows (Rust): a window, or --mcp as Node.js
  packaging/                the command of Linux and macOS, the scripts of the Linux packages and of the
                            Windows installer, the hashed list of the packages of the private Python
  scripts/                  private-python.ts makes the private Python; check-installed.ts checks an
                            installed Studio
docs/host-bridge.md         the interface between the editor and its host, the companion pairing
docs/desktop.md             the desktop application: processes, rules of the window, runtime process
docs/settings.md            the settings file of the user: where it is, its sections, wrong values
docs/tool-server.md         the tool server: parts, one tool call, start and end, the tools, privacy
docs/installers.md          the installers: contents, places, first start, signatures, removal, build
tests/                      repository checks: SPDX headers, licenses of the dependencies
eslint.config.js            lint rules
tsconfig.json               strict TypeScript settings for the whole repository
vitest.config.ts            unit tests; vitest.e2e.config.ts: the tests of apps/desktop/e2e and packages/editor-ui/e2e
package.json                workspaces, scripts, tool versions
.github/workflows/ci.yml    checks on Windows, Linux and macOS
.github/workflows/installers.yml  the installers: built, installed, checked and removed on each system
```

## Testing

| Check                                                     | Command                  |
| --------------------------------------------------------- | ------------------------ |
| Format                                                    | `npm run format:check`   |
| Lint                                                      | `npm run lint`           |
| Types                                                     | `npm run typecheck`      |
| Generated files match the specification and the commands  | `npm run generate:check` |
| Tests (including SPDX headers and dependency licenses)    | `npm test`               |
| Advisories                                                | `npm audit`              |
| All of the first five                                     | `npm run check`          |
| The built desktop application and the canvas, in a window | `npm run test:e2e`       |

The tests of `graph-model` read the fixtures and descriptors of `alyvix-alpha/alyvix/spec`, so they need
the submodule. `npm run test:e2e` builds the desktop application, starts it and checks from inside
its window the rules of [docs/desktop.md](docs/desktop.md), the new test case on the canvas with
undo and redo, the tab of a function, the outline, the search for a node, copy and paste through
the clipboard of the system, the keys in the settings, the recovery copy after a crash, the theme
and the settings (each start with a user data folder of its own); with
`ALYVIX_STUDIO_PYTHON` set (an environment with `alyvix-alpha[pytest]`: one test runs a test file) it
also starts a real runtime, and opens, changes, saves and opens again a fixture of `alyvix-alpha/alyvix/spec/fixtures/archives`, in a temporary folder. It also
runs that fixture against a login page served on this computer (never a site of the internet):
a run that passes, one that fails and one that is stopped, and checks that the window cannot
choose the report folder or the secrets of a run. The report of the failing run is replayed on
the graph from the Run panel, and a report fixture is opened as a file. One more test is a whole journey of a user: a
new test case, two nodes from the palette connected with the mouse, an address, a locator, a
measure and a new variable set in the panels, the two nodes grouped, the file saved, a run that
passes with its states and its measure, and the file opened again with all of it. The test of the
Python packages builds two versions of a small package in a temporary folder and gives the
application `PIP_NO_INDEX`, `PIP_FIND_LINKS`, `PIP_CONFIG_FILE` and `ALYVIX_DATA_DIR`: the
installer never uses the network, the settings of the installer of the machine or the data folder
of the user.

The tests of the servers start, inside the test, a small Alyvix Server over HTTPS with a
self-signed certificate made at each run (`apps/desktop/e2e/certificate.ts`) and a small OpenID
Connect provider on this computer; no real provider is used. They add a profile, refuse a token of
the wrong shape, check that the certificate question shows the right fingerprint, sign in with a
token and through the provider (with PKCE), sign out and take the trust back, and check that no
token reaches the window or a file in clear. The test of the vault with a passphrase tells the main
process that the system cannot protect secrets (`safeStorage.isEncryptionAvailable`), as on Linux
without a secret service. On such a Linux machine the other tests give the vault a passphrase
first. With a runtime, a run keeps its secret in the vault and the next run uses it untyped.

A native file dialog cannot be driven by a test. The tests replace the functions of Electron that
show the dialogs (`dialog.showOpenDialog`, `showSaveDialog`, `showMessageBox`) from inside the
main process, through the test driver (`answerDialogs` in `apps/desktop/e2e/studio.ts`).
Nothing in the application lets its window do the same.

The same command builds the test page of the canvas (`packages/editor-ui/e2e/canvas`: the left
panel, the canvas and the properties panel, as in the window) and opens it in the browser of Electron,
under the content security policy of the application. The tests use the mouse and the keyboard as
a user does (drag a node, draw an edge, delete, turn, zoom out, drag a node type from the palette
onto the canvas or onto an edge, use the search menu with a right click, Tab and a dropped edge,
turn a node from its context menu, group nodes, collapse and open a group, make a function of the
selected nodes and expand it again, change a property in the panel or in a node, add, rename and
remove a variable in the outline, drag a variable, a parameter and a function to the canvas, use
the outline with the keyboard, copy, cut and paste, align, spread and tidy up, the minimap and the zoom
buttons, resize a comment, put a reroute point on an edge), then read the test case to see what
changed and that one undo brings it back; others show the states of a run on the nodes and check
their contrast in both themes; one of them opens a graph of 2 000 nodes and walks a run through
it.

The acceptance test of the far view opens the graph of 2 000
nodes in a new window, so every setting has its default value, and counts the frames while the
canvas is panned, while it is zoomed and while a node is dragged, at three zoom levels: the whole
graph, about 400 nodes on screen, and a working zoom of 1. At each level it holds a limit for the
frame rate and one for the longest frame. The limits, the values they were set from and the
machine they were measured on are written next to them in `packages/editor-ui/e2e/canvas.test.ts`;
on a slower machine they may need new values, measured the same way. To look at the
canvas by hand:

```sh
npm run build:e2e --workspace @alyvix/editor-ui
npx electron packages/editor-ui/e2e/canvas/window.mjs
```

Set `CANVAS_TEST_QUERY=nodes=2000` before the second command for the large graph, or
`CANVAS_TEST_QUERY=theme=dark` for the dark theme, or `CANVAS_TEST_QUERY=unplaced` for a graph
whose layout has no places.

The drawing surface of a vision node has a test page of its own (`e2e/canvas/surface.html`): a
grey picture of 800 × 500 pixels at a known place of the window, so a test can press at a pixel of
the picture and read the color of a pixel of the canvas. `packages/editor-ui/e2e/surface.test.ts`
draws, moves and resizes with the mouse, uses the right button and the keys, checks the colors
and opacities of the main, the subs, the regions, the proposals and the size range, zooms and
pans, and measures the frames while a node with thirty subs is edited (the limits are written in
the test with the machine they were set on). The rules themselves are unit tests of the geometry
(`src/vision/surface.test.ts`). To look at the surface by hand, set `CANVAS_TEST_PAGE=surface.html`
before the second command above; `CANVAS_TEST_QUERY=subs=30` gives thirty subs,
`proposals=1` the proposed boxes, `type=rectangle` components of the rectangle type.

The component list has a test page too (`e2e/canvas/vision.html`): the node editor of a vision
node with a test case in memory, the same picture at the same place, and the list next to it.
`packages/editor-ui/e2e/vision.test.ts` changes the order with the mouse and the keys, uses every
item of the menu with the mouse and the keyboard, presses every key of the list on the picture
and on the list and checks that none of them reaches the window, checks that a run changes
nothing, and measures the frames while the list of a node with 200 subs is scrolled and a row is
dragged (the same limits as the test of thirty subs). The rules are unit tests of
`src/vision/component-list.test.ts`. Set `CANVAS_TEST_PAGE=vision.html` to look at it by hand;
`CANVAS_TEST_QUERY=subs=200` gives 200 subs.

The tool server has unit tests with a fake runtime, through the in-memory transport of the
protocol SDK (`packages/mcp-server/src/tool-server.test.ts`); one of them checks that
`docs/tool-server.md` lists every tool. Its end-to-end test (`apps/desktop/e2e/tool-server.test.ts`,
with `ALYVIX_STUDIO_PYTHON` set) starts the built tool server beside a Studio window, plays the
client with the SDK on standard input and output, builds, validates and saves a test case, opens
it again with a second server, and checks that no runtime process is left. Two more tests need no
runtime: the first byte of the standard output belongs to a message of the protocol, and the
short form with `--mcp` serves the same tools.

The licenses allowed for dependencies are listed in `tests/dependency-licenses.test.ts`. The IBM
Plex fonts are under the SIL Open Font License, which that test allows for the two font packages
only: the fonts are shipped as files of their own, never linked into the program.

### Continuous integration

The continuous integration runs the same commands on Windows and Linux, and then the tests of the
built desktop application (on Linux inside a virtual display). The submodule is checked out at the
commit this repository pins; the runtime repository is public, so the workflow needs no secret.

The workflow of the installers (`.github/workflows/installers.yml`) runs on demand, for a tag `v*`
and for a push to a branch `ci/installer…`. It builds both installers on each system, installs
them on clean machines (Windows, Debian, Ubuntu, AlmaLinux, the AppImage, macOS on Apple silicon
and on Intel), checks the private Python, the tool server with a run and the window, removes them
again, and for a tag makes a draft release; see [docs/installers.md](docs/installers.md).

## Security

[SECURITY.md](SECURITY.md) says what Studio protects, whom it trusts with what (the window, a
test case file, a web page, a server, an assistant), what stands against each threat, and which
limits are known. In short: opening and editing a test case runs none of its code; running it is
running a program of whoever wrote it.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE). Every source file starts with its SPDX lines; a test
checks this.

### Parts that come from others

A test (`tests/dependency-licenses.test.ts`) reads the license of every installed dependency and
allows only licenses that can be combined with GPL-3.0-or-later. These parts need a word more:

| Part                                                   | Where                                                                                                                                  | License                                                                            | Note                                                                                                                                                                                              |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The fonts IBM Plex Sans and IBM Plex Mono              | `@ibm/plex-sans`, `@ibm/plex-mono`                                                                                                     | SIL Open Font License 1.1 (OFL-1.1)                                                | Copyright © 2017 IBM Corp. with Reserved Font Name "Plex". Shipped unchanged, as font files next to the program and never linked into it; allowed for these two packages only                     |
| The theme: tokens, themes and overrides of components  | `packages/theme/scss`                                                                                                                  | GPL v3                                                                             | Copied from the Alyvix module for NetEye of Würth Phoenix (`src/alyvix-ui/src/styles/scss` of that module), whose authors keep the copyright of the copied parts. Each file says what was changed |
| The components Carbon 10                               | `carbon-components`, `@carbon/vue`                                                                                                     | Apache-2.0                                                                         |                                                                                                                                                                                                   |
| Starting the program of an IDE                         | `cross-spawn`                                                                                                                          | MIT                                                                                | On Windows the launcher of an IDE is often a command script (`code` is `code.cmd`), which Node.js does not start without a shell; this library starts it and escapes each argument                |
| Argon2id for the passphrase of the vault               | `@noble/hashes`                                                                                                                        | MIT                                                                                | Electron builds Node.js with BoringSSL, which has no Argon2, so `crypto.argon2` fails there; this library has no dependencies, and a test checks it with a vector of the reference code           |
| The canvas library Vue Flow                            | `@xyflow/vue`                                                                                                                          | MIT                                                                                | Its name is not drawn on the canvas (`hideAttribution`); it is named here                                                                                                                         |
| The layout engine ELK                                  | `elkjs`                                                                                                                                | EPL-2.0 OR GPL-3.0-or-later                                                        | Used under GPL-3.0-or-later, the second of the two licenses its authors offer                                                                                                                     |
| The text editor of the code view, CodeMirror 6         | `@codemirror/state`, `@codemirror/view`, `@codemirror/commands`, `@codemirror/language`, `@codemirror/lang-python`, `@lezer/highlight` | MIT                                                                                | It takes the nonce of the page for its style elements (`EditorView.cspNonce`), so the content security policy needs no `'unsafe-inline'`; Monaco makes style elements without a nonce             |
| The private Python of the installers                   | Python of python-build-standalone, release 20261215, in `resources/python`                                                             | PSF-2.0; `resources/python/LICENSE.txt` holds it with the notices of its libraries | Shipped unchanged, with the runtime and its dependencies of `apps/desktop/packaging/python-requirements.txt`, which come with their own license files                                             |
| The browser of the offline installers                  | Chromium of Playwright, in `resources/python/browsers`                                                                                 | BSD-3-Clause and the licenses of its parts                                         | Shipped unchanged, as the runtime downloads it                                                                                                                                                    |
| A part of electron-builder, which makes the installers | `truncate-utf8-bytes`                                                                                                                  | WTFPL                                                                              | A tool of the build only: nothing of it is in an installer                                                                                                                                        |
