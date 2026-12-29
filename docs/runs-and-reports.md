# Runs, reports and debugging

How Studio runs a test case through the runtime, shows the report of a run and debugs a run.

## Running a test case

**Run** in the top bar saves the test case when needed (the runtime runs the file it loaded or
saved last), asks for the values of its parameters, with their defaults, and for its secrets, in
password fields, then sends the `run` command through `RuntimeSession.start`. A secret can be kept
in the vault for the next runs of the same test case ([servers.md](servers.md#servers-and-the-vault)); a field left
empty then uses the kept value. `useTestcaseRun`
(`packages/editor-ui/src/app/testcase-run.ts`) follows the run from the events of the session;
`runEvent` (`run-record.ts`) builds from them, one event at a time, the record that the canvas and
the bottom panels show. How the request travels to the runtime, and where the report goes, is in
[desktop.md](desktop.md) ("A run").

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
case takes no change; the top bar offers Stop, and Pause while the run is running. An event that does not have the shape of the
protocol, that names an unknown node, or that comes after the end is left out._

- **On the canvas** each node the run reached shows its state with a word and an icon above it
  (Running, Passed, Warning, Critical, Failed, Stopped, Not run) and a coloured frame; a node the run has not
  reached yet has a dashed border, and the edge into the running node moves. Nodes of a function
  show their state in the tab of that function. The canvas reads the states through
  `RUN_STATUSES` (`canvas/view.ts`): a new state draws one node again, not the graph.
- **Run** (bottom panel) shows the state of the run, its exit state and duration, the sentence of
  the runtime when it failed, its steps with their durations, and its log. A step of a node leads
  to the node.
- **Measures** (bottom panel) lists the measured steps with their value, warning and critical
  limits, and state. The limits are changed in the properties panel, not here.
- A change of what the test case does takes the states of the nodes away; another test case
  forgets the run. Moving a node is no such change, and neither are the places that the editor
  gives to the nodes of a graph opened for the first time: the states stay.

### A run that was stopped

A run ends early when the user chooses Stop, when "Run and take the picture" reached its node, or
when a recording that began from a node ends. (When "Run and take the picture" meets a node with a
problem on the way, that node and the run are **Failed**.) Nothing failed then, so what the stop ended shows
**Stopped**, in a quiet gray, and not Failed. The runtime writes `failed` for both, and says the
code `stop_requested` only on the run and on the innermost measured node: a node without a
measure, and the calls, groups and graphs around the place of the stop, end without a code, as
they do around a real failure. Studio tells them apart by what came before and after:

```mermaid
flowchart TD
    END["a node, a call, a group or a graph ended as failed"]
    CODE{"does it say why (error_code)?"}
    LATER{"did a node of the same event graph begin after it?"}
    RUN{"what ended the event graph?"}
    STOPPED["Stopped"]
    FAILED["Failed"]
    END --> CODE
    CODE -->|"stop_requested"| STOPPED
    CODE -->|"another code, or it ran out of time"| FAILED
    CODE -->|"no code"| LATER
    LATER -->|"yes: its failure was handled"| FAILED
    LATER -->|"no"| RUN
    RUN -->|"a stop: exit begins and fail did not run, or run.finished says stop_requested"| STOPPED
    RUN -->|"a failure: fail begins, or run.finished says another code"| FAILED
```

_How a `failed` of the runtime is shown. During a run `run-record.ts` keeps what ended without a
code since the last node that began (`ended`) and decides when `exit` begins or the run ends. For a
report `stoppedIn` (`report-player`, `stop.ts`) finds the same from the times. What still was
running at the end of a stopped run is Stopped too._

- A node that failed before the stop stays Failed, also when its failure was handled. When the node
  that was running fails on its own while Stop waits for it, the runtime says that failure and the
  run is Failed.
- The report of a stopped run says Stopped next to its name and opens at its end. It has no line
  "Failed at", because no step failed the run.
- The answer of `get_run_result` (`run-result.ts`) says `exit` `stopped`, and a node that the stop
  ended is not in `failed_nodes`.
- The list of the runs of a server shows the result that the server keeps, which has no word for a
  stop: a stopped run is Failed there.

## The report of a run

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
        SI["stoppedIn (stop.ts)"]
        TL["Timeline (timeline.ts)"]
        MO["valuesAt, logUntil, transactionsOf (moment.ts)"]
    end
    FILE -->|"load (path)"| RUNTIME
    RUNTIME -->|"testcase, layout, code, report"| TF
    TF -->|"checks the report against its schema"| RC
    TF -->|"OpenedReport: model and content"| RV
    RV -->|"the content of the report"| UR
    UR -->|"the steps of the run"| ST
    ST -->|"what the stop of the run ended"| SI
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
  opens the report of the last run of the window. That report has **Save the report as…** and a
  line that says Studio keeps it only until the next run of the window: the host asks where with
  the save dialog of the system, proposes the name of the file, and copies it there whole or not at
  all (`saveReportAs`, `copyReport` in `files.ts`); a report that is gone, a folder that takes
  no file and a full disk are said each with what to do. A report opened from a file or from a
  server has no such button. A report of a run that failed opens where it
  failed, as "Show where it failed" does (`replay.toFailure` in `ReportView.vue`): a line under the
  title says at which node and why, the node is in the middle of the canvas with the reason under
  it, the Step tab has the step with its picture, and "Show where it failed" comes back to it at
  any time. Any other report opens at its end, so the result is there at once.
- **The graphs.** Main, Fail and Exit have a tab each, and so has every function the run went
  into. The view follows the replay into the graph of the step that runs, and brings its node to
  the middle when it is outside the window. Nodes of a file that says nothing about where they
  are get a place first, as in the editor.
- **No change.** The canvas of a report refuses every change of the test case, and the view
  says why (`replay` of `GraphCanvas`). Only how the graph is drawn can change, on the copy that
  the report holds: a double click closes and opens a group, and a closed group shows the state
  of its nodes.
- **Groups that open by themselves.** With "Open groups" (on at first) a closed group opens
  when the replay reaches one of its nodes and closes again when the replay leaves it (`unfold`
  in `ReportView.vue`). For a node in groups in groups, every closed group around it opens, from
  the outermost one inwards, and the ones that the replay leaves close from the innermost one
  outwards. The view remembers which groups the replay opened, by graph, and closes
  only those: a group that the user opened stays open. The canvas does the change as one
  movement (`unfold`, with `fold` and `glide` of `GraphCanvas.vue`): the group opens or closes
  around its middle as in the editor, then the boxes around it are drawn on their way to their
  new places, the nodes of a group that opens come out of the middle of its closed box, and a
  box that was not there fades in. The movement takes as long as the marker travels (`TRAVEL_MS` by the speed, at
  most 600 ms), so the group is open when the marker arrives. Only the drawing moves: the copy
  of the test case has the last places at once, and a new change first puts every box down
  (`land`). The view takes one step at a time and, of those asked while a group moves, only the
  last (`follow`). Over 300 moving boxes they go to their places at once. The sequence is in the
  diagram below.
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
  inside a function are left out and its call is one step. The steps inside a group have a
  bracket over their blocks, with the name of the group as tooltip (`groupRuns` in
  `report/group-runs.ts`); a step inside a function belongs to the group of the node that
  called the function. Of groups in groups the line shows the outermost one only (`outermostOf`
  in `ReportView.vue`): brackets in brackets would not be read on so small a line.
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
  run side by side, each name at 30° above its box, with the room for a whole angled name
  above the list: at the default height of the bottom panel the names and the boxes fit, and only
  a long list scrolls, from left to right; a name longer than its line ends with an
  ellipsis and its button keeps the whole name, as tooltip and for a screen reader; a click takes
  the replay to one. The measure of the moment has its whole name and its box marked, and the
  list keeps it in view: it comes to the middle when it is at a border of the list or outside
  it. The measures made inside a group (of a node of the group, of the group itself, or of
  what a node of the group calls) stand on a bracket with the name of the group, in the room
  under the boxes, so the list is no higher. A group in a group has a bracket of its own, named
  with the groups around it from the outermost one, as "Shop › Login" (`groupChain` and
  `chainName` in `app/names.ts`); the lists of the tabs Run and Measures name the groups of a
  span in the same way (`groupNamesOf`). **Vision** (`VisionList`,
  `report/vision-report.ts`): each vision node that looks for something and that the run
  reached, in its order, found or not by how its span ended and by its attribute `found` (a
  search of a given picture ends well also with nothing found; never by the score, which the
  runtime takes before it compares the colors), with the best score of each template next to its
  threshold (one line for each image component of a vision object) and its time; a click takes
  the replay to one. How the pictures, the video and the network log reach the window is in
  [desktop.md](desktop.md), "The panels of a report".
- **A picture of the run as the screenshot of a node.** On the step of a vision object with a
  picture of the page, **Use as the screenshot of this node** asks the runtime for that picture
  (`capture.report`) and makes it the picture of the node with the same id in the test case open
  under the report; the report closes and the drawing opens on it, the components with their
  boxes. When the report does not tell all of how the picture was taken (`missing`),
  `CaptureQuestion` asks for exactly those members, proposed from the browser settings of the
  open test case, and checks them. When the open test case is another one, or has no such node
  any more, the step says so and what to do instead of a button. The flow is in
  [desktop.md](desktop.md), "A picture of a run as the screenshot of a node".

### A closed group in a replay

```mermaid
sequenceDiagram
    participant RP as useReplay (report-player)
    participant RV as ReportView.vue
    participant GC as GraphCanvas.vue
    participant ED as TestcaseEditor (copy of the report)
    RP->>RV: the marker starts for the next step (travel.to)
    RV->>RV: follow(step): one step at a time, the last one asked
    RV->>RV: unfold(step): the groups around the node, the groups opened before
    RV->>GC: unfold(left, entered, TRAVEL_MS / speed)
    GC->>GC: fold(changes) starts with land(): boxes still on their way are put down
    loop each group to close, then each one to open
        GC->>ED: adjust(collapse_group, move_nodes) by toggle
        ED-->>GC: the graph with the last places
    end
    GC->>GC: glide(from): each frame draws the boxes nearer to their places
    RV->>GC: revealNode(node): to where the node ends, in the time it still moves
    GC->>GC: land() after the last frame: drawn as the copy has it
```

The replay asks for a step when the marker starts towards it. The view closes the groups that
the replay opened and has left, and opens the closed groups around the node, in one call of
the canvas. The canvas changes the copy of the test case at once and then only draws the movement,
so a step that comes during the movement finds the last places.

## Debugging a test case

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
  over, Step into, Step out and Stop. Pause is offered while a run is running and does not wait.
- **Variables** (bottom panel) shows the variables of the run, the parameters sent (a secret as
  "Hidden") and the values of the pins of the node; a variable can be changed in its field.
  `useRunVariables` (`run-variables.ts`) asks the runtime. The flow is in
  [desktop.md](desktop.md) ("Debugging").
- **A breakpoint in the code.** A debug run gets a folder for the code of the test case
  (`workspaces/<testcase_id>` in the user data folder). When the code stops on a marked line,
  the main process (`apps/desktop/src/main/ide.ts`) opens the file there in the IDE of the
  setting `debug.ide`, writes the attach configuration for Visual Studio Code and Cursor into
  the folder, and the Run tab shows the port to attach to. The steps are in
  [desktop.md](desktop.md) ("A breakpoint in the code"). The lines are marked in the
  code view.
