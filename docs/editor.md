# The editor

How the editor of Studio is built: the model of a test case, the commands that change it, the canvas, the outline, the properties panel, opening, saving and importing, and the code of code nodes.

## Look and language

`packages/theme` holds the look of the editor, the same as the Alyvix module for NetEye: Carbon 10
(`carbon-components`, with `@carbon/vue` for the components), its tokens with the `light` and
`dark` classes and the accent `#0A9D81`, and the IBM Plex fonts, which are files of the
application and never come from the network. Every sentence that a component of the editor shows is a key of
`packages/editor-ui/src/i18n/en.json`, shown through `i18next` and `i18next-vue`; English is the
first language. The reasons of a refused command come from `graph-model`, in English. A test fails when a component holds a sentence of its own or uses a key that the
English file does not have.

## The model of a test case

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

## Editing: commands, undo and redo

Nothing changes a test case except a **command**: plain data such as
`{ type: "connect", graph, from, to }`. The canvas, the recorder and the
assistant tools all send the same commands, so no change can go around the checks. A converted
script comes back from the runtime as a whole new test case.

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
| `add_group`           | Puts a box with a name around nodes and groups of one graph that lie in no group, or all in the same group      |
| `remove_group`        | Takes the box away; its nodes and the groups in it stay, in the group around it                                 |
| `update_group`        | Changes the name, the nodes, the group it lies in (`parent`), the measure or the time budget of a group         |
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
| `add_screenshot`      | Adds a definition screenshot that nodes can name with `screenshot_id`                                           |
| `remove_screenshot`   | Takes a screenshot away, and `screenshot_id` from every node that names it                                      |
| `update_settings`     | Changes the settings of the test case (browser, screenshots, recordings, measures); a refused value says why    |

- **A step is all or nothing.** `TestcaseEditor.execute` takes one command or several; they
  become one step of the undo list, and when one of them is refused nothing changes. A refusal
  is a code and a sentence that can be shown to the user.
- **What the user did not do is no step.** `TestcaseEditor.adjust` applies commands without a
  step of the undo list, and a test case that was saved stays saved. The canvas uses it for the
  places it gives to nodes that a file gave none. A listener of `onChange` can tell it from a change
  of the user: the message of the window about what was refused stays.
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
  does: the failure output of the call is connected, another node uses the measure of the call,
  or the function has several Return nodes whose outputs are used. A measure or a time limit of
  the call lives on as a group around the copies, and the groups of the function lie in it. A
  new function takes a group along when everything inside the group moves, and its call lies in
  the innermost group that held all the moved nodes.
- **Groups in groups** (`model.ts`, `commands.ts`, `groups.ts`). A group names the group it lies
  in (`parent`), and `nodes` are only the nodes that lie in the group itself. `GraphView` answers
  the questions about the tree: `groupOfNode`, `groupsIn`, `groupsAround`, `groupsInside` and
  `nodesIn`. A group takes nodes and groups that lie in no group, in the group it lies in, or in
  a group around that; a node that leaves a group goes to the group around it; and no command
  leaves a group in itself (`group_in_itself`) or empty. `closedGroups` gives the groups that
  are drawn as one node, each with every node inside it, and `openGroups` the ones drawn as a
  frame, the outer before the inner. A file with a group in itself, or in a group that is not
  there, is not opened (`misplacedGroups`).
- **Copy and paste** (`clipboard.ts`). `copyNodes` writes the selected nodes as JSON text: the
  nodes, their places, the edges between them and the groups whose nodes are all copied. Start and
  Function entry are never copied, so a cut never takes them away. `pasteCommands` reads such a
  text back, checks every node, place, edge and group against its part of the schema, and gives
  the commands of one step: new ids, the top left corner of the nodes at the place of the paste,
  the edges, and the groups with a new id. A Return node is pasted only into a function. A text
  that is not such a copy, or that does not pass the checks, gives no command at all.
- **The id of a new node and the code of a copy** (`freeNodeId` in `command-support.ts`). A
  new node gets the first id that is free in its graph. The file of a code node is named after
  the id of the node alone (`code/n7.py`), so a new code node gets an id that no node of the
  whole test case has, in any graph: two code nodes never share a file. The editor of the
  window also gives the model the code files it keeps (`codeOf` of the options of
  `TestcaseEditor`): the file of a deleted code node stays for an undo, and no new code node
  takes its id, so a new code node never starts with the code of a deleted one. With the same
  function a copy takes its code along: `copyNodes` writes the code of the copied code nodes into the text, the
  `add_node` commands of a paste carry it, and `expand_function` reads the code of the nodes
  of the function. The model keeps no code: a change tells its listeners the code of the new
  nodes, and `useTestcaseFile` writes it as the files of the copies (the tool server does the
  same in `tool-session.ts`).
- **A command is about one graph or about the test case.** The commands of nodes, edges and
  groups name their graph, and so do `function_from_nodes` and `expand_function`; the other
  commands of functions do not.
- **Names of variables and parameters** (`references.ts`). A node names a variable or a
  parameter in an input (`{ var }`, `{ param }`), in a `${name}` of a template, and in the config
  that a type binding reads (Get variable, Set variable, Get parameter); the HTTP credentials of
  the settings name a parameter. A name means what the runtime finds: the variable of the
  function first, then the one of the test case, then (in a template) the parameter. A new name
  is written into every use in the same step. A command is refused when a name would mean
  something else afterwards: a removal while something uses the name (`variable_in_use`,
  `parameter_in_use`), or a new or renamed variable that would hide what a node reads now
  (`name_conflict`). A default must be a value of the type, and a secret has none.

## The canvas

`GraphCanvas` shows one graph of a test case and lets the user change it with the mouse and the
keyboard. One component, `TestcaseNode`, draws every node type: what a node shows comes from its
descriptor, so a new node type needs no new component. Nodes are added from the palette of the
left panel (`NodePalette`) or from the search menu of the canvas (`NodeSearchMenu`); both list the
node types of the catalog with `NodeList`.

A group is drawn in one of two ways. Open, it is a frame with its name around its nodes
(`GroupFrames`, with the box of `frameAround` in `group-box.ts`), which follows them while they
are dragged. The frame is only drawn, under the edges and the nodes: it takes no mouse, so the
empty part of a group is the canvas, and a drag there moves the canvas also when a large group
fills the window. The name is the handle of the group: a click selects the group, a drag moves
it, a double click collapses it and a right click opens its menu. Collapsed, it is one node (`collapsedGroups` of the model, drawn by
`TestcaseNode` too) at the top left corner of that frame: its nodes are not on the canvas, and it
has a pin for each pin inside that an edge from outside ends at. An edge drawn to such a pin is
an edge to the node inside. A group has no pin of its own. A function has a graph of its own,
which the window shows in a tab.

A group can lie in a group. The frame of the outer one is around the frames of the open groups
in it and around the nodes of the closed ones (`framesOf` with `frameContents`), and it is drawn
first, so an inner frame is seen where the two overlap. What the user can do with a
selection is decided in one place, `groupings` of `grouping.ts`: it reads the selection as
items (a group with every node inside it selected is one item) and gives the plans that fit, each
with its commands: `group`, `join_group`, `merge_groups`, and for a group in a group `subgroup`,
`nest_group` and `wrap_groups`. The menu shows the plans, and `planOfKey` says which one a key
does, so the menu and the keys never disagree. A new frame makes room for itself: the boxes
under its border move away (`makeRoom`, with `uncovered` of `group-box.ts`).

The wheel moves the canvas and Control (Command on macOS) with the wheel zooms, as a pinch does;
the middle button drags the canvas from anywhere (`pan-on-scroll` of the canvas library). The
name of a group stops only the left button, which moves the group.

Nodes and whole groups that lie in one group can leave it (`leaving` of `grouping.ts`, the entry
**Remove from the group** and its key): the nodes go to the group around with `update_group` of
the group they leave, a group gets the `parent` of that group. The canvas then moves what left
out of the frame as one block (`leave`, with `wayOut` of `group-box.ts`): to the nearest free
place on one side of the frame, past the boxes in its way. The groups around are larger then,
and their neighbours make room as when a group opens (`shiftsThrough`). All of it is one undo
step.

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
        BOX["group-box.ts"]
        GROUPING["grouping.ts"]
    end
    LIBRARY["VueFlow (@xyflow/vue)"]
    APP -->|"editor, graph of the chosen tab"| LEFT
    LEFT -->|"catalog"| PALETTE
    PALETTE -->|"add: Enter on a node type"| APP
    APP -->|"addNode: in the middle of the canvas"| GRAPH
    PALETTE -->|"node types by category, found by the search"| GROUPS
    PALETTE -->|"draws the list with"| LIST
    LIST -->|"HTML drag and drop: the node type"| GRAPH
    APP -->|"editor, graph of the chosen tab, rendering: canvasRendering of the settings (minimap, far view)"| GRAPH
    GRAPH -->|"refused: why a change of the user was not accepted"| APP
    GRAPH -->|"right click, Tab, an edge dropped on the empty canvas"| SEARCH
    SEARCH -->|"choose: a node type"| GRAPH
    SEARCH -->|"draws the list with"| LIST
    GRAPH -->|"right click on a node, on a group or on an edge: the actions of actionsOf, and Delete"| MENU
    MENU -->|"choose: one of the actions"| GRAPH
    GRAPH -->|"the groups that are not collapsed"| FRAMES
    FRAMES -->|"select, collapse, menu, drag, drop: what the user did with the name of a group"| GRAPH
    FRAMES -->|"framesOf: the frame around the nodes of a group and the frames inside it"| BOX
    GRAPH -->|"groupings, planOfKey: the ways to group the selection, and the one a key does"| GROUPING
    GRAPH -->|"shiftsThrough: how far the neighbours of a group move when it opens or closes, in each group around it"| BOX
    GRAPH -->|"openFunction: the function of the node that calls it"| APP
    GRAPH -->|"viewport: place and zoom, after every change"| APP
    APP -->|"viewportOf: where the user left the graph"| GRAPH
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

| What             | How it is drawn (`canvas.css`)                                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node header      | The color of the category of the node (`web`, `vision`, `flow`, ...), and its name                                                                   |
| Type line        | The last line of the text of the block: the type of the node; a group says "Group"                                                                   |
| Execution pin    | An arrow that points the way the execution goes                                                                                                      |
| Data pin         | A circle in the color of its type; a list or a map is a square                                                                                       |
| Pin with an edge | Filled; a pin without an edge is an outline                                                                                                          |
| Execution edge   | Thick, neutral, with an arrow head at its target                                                                                                     |
| Data edge        | Thin, in the color of the type it carries                                                                                                            |
| Vertical node    | Execution input on top, execution outputs at the bottom, data on the left and right                                                                  |
| Horizontal node  | Every input on the left, every output on the right; the text is never turned                                                                         |
| Open group       | A dashed frame around its nodes, with the same margin on every side and its name on top; it lies under the edges and the nodes                       |
| Collapsed group  | One node with the name of the group and a pin for each edge across its border, in the middle of the frame of the open group                          |
| Breakpoint       | A red dot at the left edge of the name of a node or of a group; an empty place shows it pale under the mouse, never as a ring, which is an empty pin |
| Calling node     | Its type line names its function: "Call function: Log in"                                                                                            |
| Comment          | A box with its text and no pins, in the size the user gave it                                                                                        |
| Reroute point    | A small dot with one input and one output, without a title                                                                                           |

**Room for a group that opens or closes.** A collapsed group is much smaller than its frame. It
opens and closes around its middle: the node of the collapsed group lies in the middle of the
frame of the open one (`centred` in `group-box.ts`). So that an open group covers nothing and a
collapsed one leaves no hole, the canvas moves the boxes on every side of it (`toggle`, with the
rule of `shifts`). The test case has the new places at once; the canvas then draws the boxes on
their way there for 300 ms (`fold`, `glide`), and the nodes of a group that opens come out of the
middle of its closed box. A box that comes to the canvas is not seen while the library measures
it, then it fades in. A key or a press of the mouse on the canvas, or another change of the test
case, puts every box down at once (`land`): what the user does next starts from the places of
the test case.

The boxes around a group that closes come closer to its middle, and that middle can be outside
the canvas when the user looked at one end of a large group. Then the canvas goes to the closed
group in the time of the movement (`showClosed`, with `revealNode`), so the user still sees the
group they closed. A closed group that is wholly in the canvas leaves the view as it is.

A group in a group moves the boxes of every level (`shiftsThrough`): first the other boxes of
the group it lies in, then, as that group is now larger or smaller, the boxes next to that one,
and so on up to the graph. A closed group keeps what its neighbours could not come closer for
each level (`held`, `held_around` of the layout). With Alt, a group closes with every group
inside it, from the innermost one outwards, and opens from the outermost one inwards, as one
step to undo (`collapse` with `deep`).

An undo or a redo that closes or opens a group is drawn with the same movement. The canvas made
no change there, so it has nothing to measure and move: when a change that is not its own
(`ours`) has a group closed that is drawn open, or the other way (`foldedElsewhere`), the canvas
keeps the boxes where they are drawn until the library has measured the new ones, then draws
them on their way to the places of the test case (`follow`).

```mermaid
sequenceDiagram
    participant F as GroupFrames.vue, TestcaseNode.vue
    participant G as GraphCanvas.vue
    participant E as TestcaseEditor
    participant L as VueFlow
    participant B as group-box.ts
    F->>G: collapse: a double click or the menu of a group
    G->>G: fold: land(), then the places of the boxes as they are drawn now
    G->>G: boxOfGroup: the box of the group before the change
    G->>E: execute: collapse_group, one undo step
    E->>G: onChange: the model with the group collapsed or open
    G->>L: the nodes to draw: one node for the group, or its nodes
    L->>G: nodes-change: the sizes of the new nodes (sizesChanged, settle)
    G->>B: centred(box before, size after)
    B->>G: the box after, around the same middle
    G->>B: shifts(box before, box after, the boxes around, held)
    B->>G: how far each box around moves, and how far a side stayed behind
    G->>E: adjust: move_nodes and the new held, inside the same undo step
    G->>G: glide: each frame draws the boxes nearer to their new places, for 300 ms
    G->>L: showClosed: setCenter on a closed group that is not wholly in the canvas, in the same time
    G->>G: land() after the last frame: drawn as the test case has it
```

_What happens when a group opens or closes. The canvas knows the size of the new box only when
the library has measured it, so it keeps the old box until then. The move of the group and of
its neighbours replaces the model of the step that opened or closed the group: one undo takes
both back._

```mermaid
sequenceDiagram
    participant A as EditorApp.vue
    participant E as TestcaseEditor
    participant G as GraphCanvas.vue
    participant L as VueFlow
    A->>E: undo() or redo()
    E->>G: onChange: the model of the other step, with its places
    G->>G: changed: not a change of the canvas, and foldedElsewhere names a group
    G->>G: follow: the places of the boxes as they are drawn now
    G->>L: the nodes to draw: the new ones unseen, the others where they were
    L->>G: nodes-change: the sizes of the new nodes (measuredInTime)
    G->>G: glide: from the drawn places to the places of the test case, for 300 ms
    G->>L: showClosed: setCenter on a closed group that is not wholly in the canvas
    G->>G: land() after the last frame: drawn as the test case has it
```

_An undo or a redo of a group that closed or opened. The test case has the places of that step
at once; the canvas only draws the way there, as it does for its own change._

The test case has no place for a collapsed group: its node is drawn at the top left corner of
the places of its nodes (`placeOf` in `adapter.ts`). So the canvas moves the nodes of the group
too, by the same distance each, when it opens or closes. All of it is counted in whole pixels,
so closing is the exact inverse of opening.

`shifts` works on one axis at a time, and on both sides of it. On a side, the boxes that begin
at or beyond that edge of the group and overlap it on the other axis are in its way, and so are
the boxes behind those: they all move as far as that edge moves. A group that grows handles
first the axis on which it grows more, and a group that shrinks goes through the same steps
backwards. An open group among the neighbours counts as one box, its frame, so its nodes keep
their places inside it.

Boxes that come closer stop 16 pixels before a box that stays. They are then farther from the
group than they were, and nothing on the canvas says by how much. So the group keeps that
distance for each side while it is collapsed: `held` in its part of `layout.json`, written by
`collapse_group`. When the group opens, the boxes of that side go that much less far and end
where they were. It does so only while they are still at least that far away; a collapsed group
that the user drags forgets it, because its neighbours are others then.

**A collapsed group that takes nodes in** (`takeIn`) stays collapsed where it is, and no box
around it moves. The new nodes need places inside the group, and the nodes of a collapsed group
are not drawn, so they have no size. The canvas opens the group only until the library has
measured it, gives the new nodes the places that they would have next to the open group, and
closes it again, all in one undo step. Opened later, the group has no node on another. While a
test case runs nothing opens: the change is refused with its message, as any other.

**The name of a node.** Every node has a name, and there is one rule for it: `nodeName` in
`packages/graph-model/src/names.ts`. The runtime names the steps of a run by the same rule, so
the canvas, the panels, a run and its report say the same.

```mermaid
flowchart LR
    NODE["a node: title, type, id"]
    RULE["graph-model: nodeName"]
    subgraph shown ["packages/editor-ui"]
        BLOCK["TestcaseNode.vue: name on top, type at the bottom"]
        PLACE["app/names.ts: placeName, 'Main › Click 3'"]
        PANELS["Problems, Run, conversion notes, tabs of code and pictures, Properties"]
    end
    CHANGES["review of the changes of the assistant, outline tool"]
    REFUSALS["refusals of the graph model"]
    NODE -->|"title, or type and number"| RULE
    RULE -->|"adapter.ts: title"| BLOCK
    RULE -->|"the node"| PLACE
    PLACE -->|"graph and node"| PANELS
    RULE -->|"the node"| CHANGES
    RULE -->|"the node"| REFUSALS
```

_One rule for the name of a node. A place that shows a node to the user asks `nodeName` or
`placeName` for it and never prints the id or the type id._

| The node                                | Its name                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------ |
| has a title                             | the title                                                                |
| has no title                            | the title of its type and the number of its id: `n7` of Click is Click 7 |
| has no title and its id is another word | the title of its type and the id                                         |
| is Start or the entry of a function     | the title of its type: a graph has one of them                           |
| calls a function, without a title       | the name of the function and the number                                  |

The id of a node never changes, so an automatic name does not change either when other nodes are
added or removed. The block shows the name on top and the type at the bottom, in smaller and
quieter text; a long name or type is cut, with the whole text in its hint. The far view paints
the name only, in a block of the same size.

| The user                                                                  | The canvas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| drags a node or a selection                                               | sends `move_nodes` when it is dropped                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| drags an edge from a pin                                                  | lights up the pins that can take it and fades the others; on a drop it sends `connect`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| drops the edge on a full pin                                              | sends `disconnect` and `connect` as one step: an execution output has one edge, a data input one source                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| presses Delete or Backspace                                               | sends `remove_nodes` and `disconnect` for the selection, as one step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| presses O                                                                 | sends `orient_nodes`: the selected nodes take the direction the first of them does not have                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| types in the editor of an input                                           | sends `set_input`; keys and drags in that editor never reach the canvas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| zooms out below the far view level, in a large graph                      | keeps the size of the nodes and leaves out their texts, pictures and data edges                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| drops a node type of the palette                                          | sends `add_node` at the place of the drop                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| drops a variable, a parameter or a function of the outline                | sends `add_node` of Get variable (Set variable with Alt), Get parameter or Call function at that place                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| drops it on an execution edge                                             | sends `add_node`, `disconnect` and two `connect` as one step: the node goes between the two ends                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| right-clicks the empty canvas                                             | opens the search menu there; the chosen node type is added at that place                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| presses Tab or Shift+F10                                                  | opens the search menu at the mouse, or in the middle of the canvas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| drops an edge on the empty canvas                                         | opens the search menu with only the node types that have a pin for the edge; adds and connects in one step                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| right-clicks a node, or Shift+F10                                         | opens the context menu of the node, for the node or the selection it is in                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| drags a rectangle with Shift                                              | selects every node that the rectangle touches (`SelectionMode.Partial`); the library lays a box over the selected nodes                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| right-clicks that box                                                     | opens the same menu for the selection (`selectionMenu`), on the node under the mouse or on the first selected one                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| chooses Turn                                                              | sends the same command as O                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| chooses Group, Add to the group or Merge the groups, or presses Control+G | sends the commands of `groupCommands` for the selected nodes: `add_group` when none is in a group; `update_group` of the one group among them, with the other nodes added; `remove_group` and `update_group` when they are in several groups, which become the first one, named after all of them, with the measure and the time budget of the first that has one. Nodes of one group alone have no such entry (`groupingOf`). A collapsed group that takes the others in stays collapsed where it is (`takeIn`); one that goes into another group opens first |
| chooses Create a function                                                 | sends `function_from_nodes`: a node that calls the new function takes the place of the nodes                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| chooses Expand the function here                                          | sends `expand_function` for a node that calls a function                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| chooses Open the function, or double-clicks the calling node              | asks the window to show the graph of the function, in a tab                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| clicks the name of a group                                                | selects the nodes of the group; with Control it adds them to the selection                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| clicks one of several selected nodes, without Control                     | leaves only that node selected (`nodeClicked`); a drag of it still moves them all                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| drags the name of a group                                                 | moves the nodes of the group while the mouse moves (`dragGroup`), and sends one `move_nodes` when it is released (`dropGroup`)                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| double-clicks the name of a group                                         | sends `collapse_group`; a double click on the collapsed group opens it again. The group keeps its middle, and its neighbours on every side move with one `move_nodes` (`toggle`), inside the same undo step                                                                                                                                                                                                                                                                                                                                                    |
| right-clicks the name of a group or a collapsed group                     | opens its menu: Collapse or Expand the group, Ungroup (`remove_group`), and the actions of its nodes                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| chooses Remove from the group, or presses its key                         | sends `update_group` for what leaves the group, then `move_nodes` for the way out of the frame and for the neighbours of the groups around (`leave`), inside the same undo step                                                                                                                                                                                                                                                                                                                                                                                |
| drags, clicks or right-clicks the empty area of the frame of a group      | does what the same does on the empty canvas: the frame takes no mouse                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| drags or deletes a collapsed group                                        | sends `move_nodes` or `remove_nodes` for the nodes of the group; a dragged group forgets what it kept for its neighbours (`held`)                                                                                                                                                                                                                                                                                                                                                                                                                              |
| presses Control+C, Control+X                                              | copies the selection to the clipboard of the system; a cut also sends `remove_nodes`; with only edges selected, a cut sends their `disconnect`                                                                                                                                                                                                                                                                                                                                                                                                                 |
| clicks, double-clicks or right-clicks where edges overlap                 | the canvas gives the event to the edge whose line is nearest to the mouse (`toNearestEdge`), not to the one the browser drew last                                                                                                                                                                                                                                                                                                                                                                                                                              |
| right-clicks an edge                                                      | selects it and opens its menu: Delete sends `disconnect` for the selected edges, as one step                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| chooses Delete in the menu of a node or a collapsed group                 | sends `remove_nodes` for the node or the selection it is in, as the Delete key does                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| presses Control+V                                                         | sends the commands of `pasteCommands`, at the mouse or in the middle; the pasted nodes are selected                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| chooses an Align or Spread action, or presses Shift+A ...                 | sends one `move_nodes` for the selected nodes (align: two or more; spread: three or more)                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| chooses Tidy up (button, menu of several nodes, Shift+T)                  | lays out the selected nodes, or the whole graph when fewer than two are selected, in layers along the direction of the graph: one `move_nodes`                                                                                                                                                                                                                                                                                                                                                                                                                 |
| double-clicks an edge                                                     | puts a reroute point on it where the click was: `add_node`, `disconnect` and two `connect` as one step                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| drags the corner of a selected comment                                    | sends `resize_node` when the corner is dropped                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| presses Home or F, or uses the buttons at the top right                   | shows the whole graph, or the selection: the selected nodes, and each selected edge with the two nodes it joins                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| drags or clicks in the minimap at the bottom left                         | moves the canvas to that part of the graph; the wheel zooms (no map in the far view, or with the setting `editor.minimap` off)                                                                                                                                                                                                                                                                                                                                                                                                                                 |

The keys of the canvas and of the window are in one table, `DEFAULT_SHORTCUTS` in
`packages/editor-ui/src/app/shortcuts.ts`, and the user changes them in the settings view (setting
`editor.shortcuts`, see [settings.md](settings.md)). The Delete key belongs to the canvas
library and the arrow keys to the lists, so they are not in the table. On macOS every Control of
this document is Command, for the keys and for the clicks (`platform.ts`), redo is
Shift+Command+Z, and the context menus open with the mouse only.

The automatic layout (`packages/editor-ui/src/canvas/tidy.ts`) gives the layout engine ELK the
measured sizes of the boxes and the edges between them. The engine puts the boxes in layers, so
that an edge goes from one layer to the next, and the box around them keeps its top left corner.
The engine is a large file, so it is loaded when the first layout is asked for. The same layout
places the nodes that `layout.json` says nothing about (a test case written by hand, or by another
program) when their graph is shown: next to the nodes that have a place. The user did not ask for
that, so it is no step of the undo list and no change to save (`TestcaseEditor.adjust`). A graph
that opens behind another tab, such as a picture, has no sizes to measure: its nodes get their
places when the canvas is shown.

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
    NOTICE -->|"Restore: the copy becomes the unsaved changes"| FILE
    NOTICE -->|"Discard: the copy is deleted"| HOST
```

_The keys of the window, the search, the clipboard and the recovery copy. The window listens for
the keys of the whole editor (find, undo, redo, the assistant, the steps of a debug run), the
canvas for its own ones (copy, paste, add a node, turn, group, align, tidy up, zoom); both look the key up
in the same table. The search goes through every graph of the test case, by name, type, measure
name and the text of a locator, and shows the node it leads to as the Problems panel does._

The palette, the search menu and the context menu work with the keyboard: the arrows, Home and End
move in a list, Enter chooses, Escape closes a menu and gives the focus back to the canvas. In the
palette, Enter adds the active node type in the middle of the canvas, and the down arrow goes from
the search box to the list. The search finds every word typed in the title or the type of a node
(`get var` finds Get variable, `web.goto` finds Go to). A node type that is dropped on an execution
edge needs an execution input and output to go between its ends; otherwise it is only added. The
menus are part of the canvas and do not use Carbon components, so that the canvas can be used
alone (the test page does this); the palette uses the Carbon search box.

## The outline

The second tab of the left panel (`OutlinePanel`) lists the event graphs, the functions, the
variables of the test case, the variables of the function on the canvas (only while its graph is
shown: no other graph can read them) and the parameters. A click shows an event graph or opens a
function in its tab. The fields under the list change the chosen item: the name of a function;
the name, the type and the default of a variable or a parameter, with the editors of the
properties panel (`ValueEditor`). A secret or file parameter has no default, so it never shows a value.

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

| Key in the outline | What it does                                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Arrows, Home, End  | Move in the list                                                                                                                                |
| Enter              | Adds the node of a variable, a parameter or a function; shows an event graph                                                                    |
| Alt+Enter          | Adds Set variable for a variable                                                                                                                |
| Space              | Shows an event graph or opens a function, as a click                                                                                            |
| F2                 | Moves to the name field                                                                                                                         |
| Delete, Backspace  | Removes the item; a refusal (a variable still in use) is shown under its fields; when code names the item, it asks first: Remove anyway or Keep |

A new variable or parameter is called `variable` or `parameter` with a number: one more than the
number of variables or parameters there are, or the next free number after it. Its name field
takes the focus. A name that is not an identifier is not written, and the field says
why; so does a refused command.

## The view of a graph and of a picture

A canvas opens at the place and zoom where the user
left its graph, and the picture of a vision node at the zoom and place where the user left it:
after another tab, after the test case was closed, and after Studio was closed, also without a
save. The first time, a graph opens where `layout.json` says, or else as a whole, and a picture
opens as a whole.

```mermaid
flowchart LR
    GRAPH["GraphCanvas.vue"]
    SURFACE["VisionSurface.vue, through VisionEditor.vue"]
    FILE["testcase-file.ts: viewportChanged, viewportOf"]
    VIEWS["views.ts: rememberedViews"]
    STORAGE[("localStorage of the page: alyvix.views")]
    LAYOUT[("layout.json in the file")]
    GRAPH -->|"viewport: every move and zoom"| FILE
    SURFACE -->|"viewport: every move and zoom"| FILE
    FILE -->|"remember, by graph or by graph and node"| VIEWS
    FILE -->|"viewportOf: at the start of a drawing"| GRAPH
    FILE -->|"viewportOf: at the start of a drawing"| SURFACE
    VIEWS -->|"0.3 s after the last change, and as the window goes"| STORAGE
    STORAGE -->|"recall: when a test case comes on screen"| VIEWS
    FILE -->|"only at a save: the views of the graphs"| LAYOUT
```

_Where the views are kept. The storage belongs to the origin of the page, so the desktop
application keeps it in the user data folder and a web page in the profile of the browser._

- The views are kept by the location of the test case: the path of its file, or the server and
  the id of a test case of a server. A test case that is not saved yet keeps them in the window,
  and takes them with it at its first save.
- The storage has the 200 test cases looked at last, and no view of a graph or a node that is
  gone. What is read is checked; a damaged value counts as no view.
- A view is no change: it is no step of the undo list, it does not mark the test case as changed,
  and it writes no file. A save writes the views of the graphs into `layout.json`, for another
  computer.
- The canvases of a report, of a compare and of the review of a proposal have no remembered view.

**Nodes without a place.** The canvas lays out the nodes that a file gave no place (a converted
script, a file written by hand). This is no change either: there is nothing to undo, and a file
that was just opened still counts as saved. A run has nothing to refuse either: a function that is
opened for the first time while a run goes on or waits gets its places too. Until they have their
places the nodes lie on each other, so the canvas hides the graph (`graph-canvas--placing`,
`aria-busy`) and puts every node in the page, for the library to measure them all. Then it shows the
graph where the user left it.
The first time it shows the whole graph, or, when the whole graph would be below the far view
level, its first three nodes along the direction of the graph, which start with Start (or the
entry of a function), at a zoom of at most 1. This holds for every way a graph reaches the
canvas: an import, an opened file or server copy, a recovery copy, a report.

**Large graphs.** Five advanced settings of the user decide how much is in the page (see
[settings.md](settings.md)); the defaults keep a graph of 2 000 nodes usable on a
machine without a graphics processor:

- At a working zoom only the nodes on screen are in the page.
- A graph of up to 200 boxes (nodes and collapsed groups) is always drawn in full, with its data
  edges and its minimap, at any zoom. The next points are for a larger one.
- Below the far view level (zoom 0.35) a larger graph is in the **far view**. A node has the same
  box as in the full view, so nothing moves when the view changes: every part that gives it its
  size stays in the page, with the same style rules. Painted are its border, its title bar with
  the name, its breakpoint, the state of a run or the difference of a compare, and its execution
  pins, where the execution edges end (not below zoom 1/12, where a pin is smaller than one
  pixel). The names of the pins, the small editors, the type line
  and the marks of a vision node are hidden, so they take no pointer and no focus; a screenshot
  is an empty box. The handles of the data pins, the data edges and the minimap are left out.
- A node may be measured only in the far view, and then stay off the screen at a working zoom. An
  edge to it is drawn all the same: in the far view the row of a data pin stands for its handle, with
  the class and the attributes that the library looks for (`NodePins.vue`), and `canvas.css` gives
  the row the side and the middle of the pin.
- The library reads where the pins of a node are when the size of the node changes. The size does
  not change between the two views, so the canvas asks the library to read the pins again when it
  leaves the far view: the nodes that stay in the page have their handles then, no longer the rows.
- A change can move the pins of a node (an input gets an edge and loses its small editor, a longer
  name, a new pin, a line of warnings) while the node is not in the page, or without a new size. The
  library then keeps the old places, and an edge would end beside its pin. So the canvas has it
  measure each node that shows something else (`measureStale` in `GraphCanvas.vue`): a node in the
  page at once; for another one the canvas takes away its measure, and the library puts it in the page,
  measures it before the page is drawn and takes it out again. This happens for 50 nodes per frame,
  first for the nodes on screen and at the ends of the edges on screen: a change of thousands of nodes
  does not stop the page. A node that only moved is not measured again.
- In the far view every node is in the page. The nodes that
  were not on screen come in 50 per frame, so the change of view does not stop the page: with
  2 000 nodes its longest frame is about 0.25 s, against 2 s when they all come at once.
  A graph that has nodes without a place is the exception: its nodes all come at once, hidden,
  because the canvas lays them out when the library has measured every one of them.
- In the far view the canvas is moved by a hundredth of a pixel (`translate` in `canvas.css`). A
  canvas at exactly 0, 0 is only scaled, and the browser of Electron then makes a layer for every
  node and edge: measured with 2 000 nodes, going into the far view took 15 s there, against 3.4 s
  one pixel away. With the rule it is 3.4 s everywhere.
- A node that did not change stays the same object from one model to the next, so the library
  does not draw it again.

## The properties panel

The panel on the right shows the selected node: its title (an empty field shows the automatic
name), its data inputs, its config, its time limit and failure policy, its measure, its screenshots and the
preview of its definition screenshot; a code node has the button Edit code, a vision node the
button Draw on the picture. Like the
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

A node is never born as a problem, except for a name that the user must choose. `add_node` gives a new node the settings its type needs
(`packages/graph-model/src/start-config.ts`: a Literal is an empty text, a Python code node has no
pins; a setting that names a variable or a function starts empty, and the validation says that it
is missing until the user chooses one), and a code node without a file gets a starter file when the test case is checked or saved
(`testcaseCode` in `testcase-documents.ts`). The same function leaves out the code file of a node
that was deleted: the editor keeps the text, so that an undo brings the node back with its code,
but the file is not saved, not run and not shown in the IDE. A setting that names a variable or a parameter is a list
of the ones the outline has, the type of a Literal is a list of types and its value has the editor
of that type. On the canvas the type line of such a node shows the name or the value ("Set variable:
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
    INLINE -->|"parseText, textOf"| RULES
    INLINE -->|"provide of the canvas: setInput, refuse"| CANVAS
```

_The parts of the panel. `GraphCanvas` tells which nodes are selected, and `EditorApp` gives them
to the panel. `MeasureFields` only says what the user chose; the part that shows it writes the
command. A text field writes one command when the user leaves it, a drop-down or a switch when
it changes; a value the field cannot
read (a number that is not one, JSON that is not valid) or that does not fit the input is not
written, and the field says why. The small editors inside the nodes follow the same rules and
write through the canvas._

| Part of the panel | Shown when                                              | What it changes                                                               |
| ----------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Title             | always                                                  | `title` (empty: the automatic name of the node)                               |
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
  of the bottom panel does both). The locator editor shows the strategy fields and `nth`; other
  properties of a locator (filters such as `has_text`, `and`, `or`) are kept as they are.

### The settings of a test case

These are the settings of `testcase.json` (`settings`), not the settings of Studio (those are in
[settings.md](settings.md)). With nothing selected on the graph Main, Fail or Exit, the
properties panel shows "Test case" with four sections that open and close: Browser (open at the
start), Screenshots, Recordings and Measures. Each field writes one `update_settings` command
(a text field when the user leaves it, a drop-down or a switch when it changes), so one Undo
takes one change back.

| Section     | Field                                          | Setting                                                                 |
| ----------- | ---------------------------------------------- | ----------------------------------------------------------------------- |
| Browser     | Browser engine                                 | `browser.engine`: Chromium, Firefox or WebKit                           |
| Browser     | Viewport width and height, device scale factor | `browser.viewport`, `browser.device_scale_factor`                       |
| Browser     | Locale, time zone                              | `browser.locale` (required), `browser.timezone` (empty: the computer's) |
| Browser     | Color scheme of the pages                      | `browser.color_scheme` (not set: as the browser chooses)                |
| Browser     | User agent                                     | `browser.user_agent` (empty: the one of the browser)                    |
| Browser     | Accept sites whose certificate is not trusted  | `browser.ignore_certificate_errors`                                     |
| Browser     | Write the messages of the pages into the log   | `browser.log_page_messages`                                             |
| Browser     | User name, password, only for the site         | `browser.http_credentials` (empty user name: no credentials)            |
| Screenshots | Screenshot when a node succeeds, fails         | `screenshots.on_success`, `screenshots.on_failure`                      |
| Recordings  | Video, network log, diagnostic trace           | `artifacts.*`: off, when the run fails, always                          |
| Measures    | Detail level, duration of a step               | `measures.default_detail`, `measures.timing_source`                     |
| Measures    | Read the measures declared in code             | `measures.declared_from_code`                                           |
| Measures    | Warning after, critical after                  | `measures.warning_ms`, `measures.critical_ms` (empty: no limit)         |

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

## Opening, saving and checking a test case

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
open stays. A report file opens the report of its run over the test case ([runs-and-reports.md](runs-and-reports.md#the-report-of-a-run)). A new test case is saved with `fresh`, so it gets an identity of its own and nothing
of the last file the runtime loaded: no picture and no file that a step sends._

- **New** starts `TestcaseModel.blank()`. **Open**, **Save**, **Save as**, **Open from server**
  and **Save to server** are offered only while a runtime is running; without one the top bar says
  so. A test case of a server is described in [servers.md](servers.md#test-cases-on-a-server).
- Before unsaved changes are lost (New, Open, closing the window or quitting) the host asks the
  user.
- The runtime keeps the archive it loaded last and takes from it what the JSON documents do not
  hold, such as screenshots. A runtime started again (for example after its setting changed) gets
  the open file again, and so does the runtime after a file that the editor refused.
- **Recovery copy.** While there are unsaved changes, a copy of them goes to the host one second
  after the last change (`host.recovery.keep`), or at once when the host asks for it before a
  restart on an update (`host.recovery.onKeepRequested`); the desktop application keeps it in its
  user data folder ([desktop.md](desktop.md)). A save, or changes given up, removes it.
  After a crash the next start offers the copy (`RecoveryNotice`): Restore makes it the unsaved
  changes of the window, which save to the file they came from; Discard deletes it.
- The **Problems** panel at the bottom lists what `validate` found, then the warnings of the
  capture context of the vision nodes, which Studio finds itself ([recording-and-vision.md](recording-and-vision.md#drawing-on-the-picture-of-a-vision-node)). Each line names the graph and the node ("Main › Fill 3"); a click shows that graph, selects the node and
  brings it to the middle of the canvas.

### Importing a script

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

## Editing code

"Edit code" in the properties panel of a code node opens its Python file as a tab next to the
graph tabs (`CodeView.vue`, with CodeMirror 6). A change there makes the test case unsaved, goes
into the recovery copy and is saved with the test case; undo and redo of the text stay in the
view, and during a run the view is read-only.

- **Pins.** When the inputs and outputs that the code declares differ from the ones of the node,
  the view and the properties panel offer "Update the pins" (`code-pins.ts`): one step of undo,
  which also removes the edges of the pins that are gone.
- **Line breakpoints.** A click in the gutter, or `Control+F8` on the line of the cursor (or the key
  set in the settings), marks a line (`code-editor.ts`). A mark follows its line while the text changes and goes to the runtime
  with the breakpoints of the nodes; marks are not saved.
- **Open in the IDE** (a saved test case only) writes the code into the workspace folder of the
  test case and opens the IDE of the settings at the line of the cursor. From then on, a file
  saved in the IDE comes back into the test case as if it were typed. The view and the IDE do
  not merge: **the last writer wins**. The rules are in [desktop.md](desktop.md) ("The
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
  starts a new runtime and runs again. The steps are in [desktop.md](desktop.md) ("The
  Python packages of the code").
