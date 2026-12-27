# Recording, screenshots, vision nodes and the inspector

How Studio records the actions in a browser as nodes, keeps the pictures of a test case, lets the user draw the components of a vision node and inspects a page for locators.

## Recording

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
case while recording; one undo takes the whole recording back. The flows and the rules are in [desktop.md](desktop.md) ("A
recording"); the settings of the recorder in [settings.md](settings.md).

## Screenshots

With the setting `recorder.screenshots`, each recorded action brings a picture of the page. A web
node shows the part of its picture around the control as a thumbnail, the properties panel shows
the whole picture with the control drawn on it (**Preview**), and the **Screenshots** tab of the
left panel lists the pictures of the test case with their size and the nodes that use them. A
picture is saved in the file with the test case and stays there until the user deletes it in that
tab; one undo brings it back with the nodes that used it. The list is part of the model
(`packages/graph-model/src/screenshots.ts`, commands `add_screenshot` and `remove_screenshot`);
`useTestcaseScreenshots` (`packages/editor-ui/src/screenshots/screenshots.ts`) gets the pictures
from the host. The flow and the rules are in [desktop.md](desktop.md) ("A picture,
from the recording to the file and back").

## Drawing on the picture of a vision node

"Draw on the picture" in the properties panel of a `vision.object` node opens the definition
screenshot of the node as a tab next to the graph tabs, one picture at a time. The user draws the
**components** the node looks for on it: the first rectangle is the main, each next one a sub
with a region of interest around it. A node that has no picture yet asks in the tab where the
picture comes from (see "The picture of the node" below). On the
canvas a vision node shows its main component, cut out of its picture as the control of a web
node is (`pictureView` of `screenshots.ts`, with the box of the main in the place of the
control), and the number of its subs; the far view keeps their room and shows neither.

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
  wrapper -- "reordered, duplicated, asMain, withType, withPins, withPresetsAgain" --> rules
  wrapper -- "props model, current, pageOpen, pageClosable, ready, address" --> sources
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
  constants of the surface (main 50 %, sub 30 %, region 20 %); with more than five components
  and one of them chosen, the regions of the others are only outlined. The canvas is as large as the
  room of the surface and lies in a box that scrolls (`vision-surface__scroller`), whose
  content has the size of the picture at the zoom: the scroll bars of the box are the place of
  the picture, so a picture larger than its room is moved as any long page is. The zoom
  changes only when the user asks, also when the node gets a picture of another size; the picture
  then opens again where the user left it ([editor.md](editor.md#the-view-of-a-graph-and-of-a-picture)). Below
  400 % the picture is drawn smooth, except at 100 %; from 400 % on, each pixel is a square.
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
| The buttons at the top right                | Zoom out and in, the zoom now, 100 %, fit                           |
| `Enter`, `Escape`                           | Back to the graph (`Escape` during a drag only gives the drag up)   |
| `Ctrl+Z`, `Ctrl+Y`                          | Undo and redo of the editor: they cover every change on the picture |

During a run the picture is shown and not changed. The line of help is always there, under the
picture: it covers neither the picture nor its scroll bars. In a narrow window it takes more
lines, and the picture gets the room that is left.

The picture and the list share the tab by its width (`component-list.css`), not by the width of the
window: the panels around it take their part first. From 576 pixels on, the list is a column of
320 pixels next to the picture. In a narrower tab it is under the picture, and the tab scrolls when
it is too low for both; the picture keeps at least 160 pixels of height. A hidden list leaves only
its buttons, in a line under the picture, so the picture has the whole width of the tab. In the
narrowest window (800 pixels) the panels are drawn narrower than their size, so that the tab keeps
240 pixels.

With the picture, the **component list** (`ComponentList.vue`, which a button hides and
shows) has one row for each component: the main first, then the subs in the order the engine
looks for them. A row shows the icon of the type, a thumbnail cut in the window from the picture
the surface loaded (nothing is stored), and the name or the id. The list and the picture share
the selection. The rules are plain functions in `component-list.ts` (`reordered`, `duplicated`,
`asMain`, `withType`, `withPins`, `rectangleSettings`), so the list, like the surface, only says
what the user wants. The list is as high as its rows, up to sixteen of them, and the settings
of the selected component are shown whole under it: the column scrolls as one when the window
is lower than that. Only the rows on screen are in the page, so a node with hundreds of subs
scrolls as fast as one with three; over twenty rows a filter by name or id appears.

| In the list                        | What it does                                                                                                                 |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Click, arrow keys, `Home`, `End`   | Select a component, on the picture too                                                                                       |
| Drag a row, `Alt` + up or down     | Change the order of the subs; the main stays first                                                                           |
| Right click, `Shift+F10`, menu key | The menu of the row, which has every action below                                                                            |
| `Ctrl+N`                           | New component: the picture gets the keyboard and draws on free space                                                         |
| `Ctrl+X`                           | Remove (the main only when it is alone); "Remove all" in the menu                                                            |
| `Ctrl+D`                           | Duplicate: a copy right after it, with a new id (an image also with a template file of its own); a copy of the main is a sub |
| `Ctrl+I`, `Ctrl+R`, `Ctrl+T`       | Detect as image, rectangle (with the preset of its shape), text                                                              |
| `Ctrl+M`                           | Set as main: the sub and the main change places                                                                              |
| Menu: Set point                    | The next click on the picture sets the point; `Escape` gives it up                                                           |
| Menu: Show as pins                 | The outputs of the sub become pins of the node on the canvas                                                                 |
| Menu: Add click here               | A Click at node wired to the point of the component, in one step                                                             |
| Menu: Add typing here              | The same click, then a Type keys node: typing goes where the focus is                                                        |

The keys of the list work while the picture or the list has the keyboard, and they do not reach
the editor behind (`Ctrl+X` is "cut" on the canvas). Every sub has the outputs `<id>_area` and
`<id>_point`; a text sub also has `<id>_scraped` (the text read) and, in the mode extract,
`<id>_extracted` (the value taken out of it). An image or a rectangle has no text output. The
node on the canvas shows the outputs of a sub when the sub is shown as pins (`expose_pins`), and
any of them that has an edge (`hiddenPins` in `components.ts`, used by the adapter of the
canvas).

A change of the components can take an output away: a text that becomes an image, a text that
leaves the mode extract, a removed sub. The model removes the edges of such a pin in the same
step, so the editor asks first when one of them is connected: `lostConnections` in
`components.ts` compares the edges of the node before and after the change (applied with
`applyCommand`, without touching the document), and `VisionEditor.vue` lists each output with the
node it feeds. The user keeps everything as it is, or makes the change with the connections
removed, as one step of undo.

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

A preset sets the four sizes from the box (`rectangleSettings`): a button 9 pixels smaller and
larger than the box, a box from half its width up to its region and 10 pixels lower or higher
than it, a window of any size from half the box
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
  the picture also draws what was found on it. No score is shown. A refusal about one
  component names it and carries its id (`data.component_id`): the editor shows the message
  and selects that component, so its settings are open. The next change of the node
  clears the result, and there is no test while a run runs, unless it waits at a node with its
  browser open.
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
    picture this way. Problems of other nodes do not refuse the run either. When the flow comes
    to a node with a problem before the picture, the run ends there with `node_invalid`: a message
    gives the sentence of the runtime, which names the node, the Problems panel comes to the front
    and the canvas shows the node. Only a problem of the test case itself, such as two parameters
    with one name, refuses the run, and the Problems panel lists it.
  - **A screenshot of the test case.** Every other screenshot is shown with its size and the
    nodes that use it; a click makes it the picture of the node (`update_node` with its
    `screenshot_id`). Nodes can share one picture. The old picture stays in the Screenshots
    tab.

  A picture of a run comes from the report player: "Use as the screenshot of this node" on a
  step of the node (see [runs-and-reports.md](runs-and-reports.md#the-report-of-a-run)).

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

## Inspecting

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
checks its answers and holds the rules; the flow is in [desktop.md](desktop.md)
("Inspecting").
