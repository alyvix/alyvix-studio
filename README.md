# Alyvix Studio

Alyvix Studio is the visual editor of Alyvix test cases: a canvas where a test case is a graph of
nodes, with a recorder, an inspector for locators, a drawing surface for computer vision, run and
debug, and a player that replays a run on the graph.

Studio does not execute test cases itself. It starts the Alyvix runtime (the Python package
`alyvix`, in its own repository) and talks to it.

> **Status:** early development. The desktop application opens, edits, checks and saves test cases
> through the runtime; imports scripts of the browser library; records browser actions as nodes,
> with a picture of each action, and adds vision steps whose components the user draws on the
> picture; runs and debugs a test case, live on the canvas; replays the report of a run with its
> pictures, video, network log and measures; inspects the page of a browser for locators; edits
> the code of code nodes, in its own view or in the IDE of the user; and opens, saves, schedules
> and runs test cases on an Alyvix Server. A panel lets an assistant change the test case, after
> the user reviewed each change or at once if the user chose so, and answers how-to questions from
> the user guide; the user sets up the assistant in the settings with the key of a provider (or a
> model on the same computer). Started with `--mcp`, the same application opens
> no window and gives the tools of an assistant to other programs. Installers for Windows, Linux
> and macOS bring all of it with a Python of their own.

**New to Studio?** Read the [user guide](docs/guide/README.md): it shows, with pictures of the
window, how to install Studio, make a first test case, record, run, debug and work with a server.
In the window, **Help, User guide** opens it.

## Documents

| Document                                                | What it holds                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [User guide](docs/guide/README.md)                      | How to use Studio, step by step, with pictures of the window                   |
| [The editor](docs/editor.md)                            | The model of a test case, its commands, the canvas, the outline, the panels    |
| [Runs, reports and debugging](docs/runs-and-reports.md) | A run on the canvas, the report player, debugging                              |
| [Recording and vision](docs/recording-and-vision.md)    | The recorder, the screenshots, the drawing surface of vision nodes, inspecting |
| [The assistant](docs/assistant.md)                      | The tools of an assistant, its panel, the tool server                          |
| [Servers in the editor](docs/servers.md)                | Server profiles, the vault, the test cases and runs of a server                |
| [The desktop application](docs/desktop.md)              | The processes, the rules of the window, the runtime process, the log file      |
| [The settings](docs/settings.md)                        | The settings file of the user: where it is, its sections, wrong values         |
| [The installers](docs/installers.md)                    | Contents, places, first start, signatures, updates, removal, build             |
| [The tool server](docs/tool-server.md)                  | Parts, one tool call, start and end, the tools, privacy                        |
| [HostBridge](docs/host-bridge.md)                       | The interface between the editor and its host, the companion pairing           |
| [Testing](docs/testing.md)                              | What the tests check, the test pages, the continuous integration               |
| [Security](SECURITY.md)                                 | What Studio protects, whom it trusts with what, the known limits               |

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

_The workspaces and how they depend on each other. `mcp-server` takes from `editor-ui` only
`@alyvix/editor-ui/host` and `@alyvix/editor-ui/session`, which import no Vue. The editor talks to
the outside only through one interface, `HostBridge`, so the same editor can later run in a
browser host. Every change to a test case is a command of `graph-model`, which is the only place
where a test case is modified._

```mermaid
flowchart LR
    subgraph studio ["Alyvix Studio (apps/desktop)"]
        WINDOW["window: editor-ui, through HostBridge"]
        MAIN["main process: src/main"]
    end
    RUNTIME["Alyvix runtime (Python)"]
    BROWSER["browser of the runtime"]
    SERVER["Alyvix Server"]
    CLIENT["another program, with --mcp"]
    WINDOW -->|"requests of the window over IPC"| MAIN
    MAIN -->|"session commands: load, save, validate, run, record"| RUNTIME
    RUNTIME -->|"events of a run or a recording"| MAIN
    RUNTIME -->|"drives the pages"| BROWSER
    MAIN -->|"HTTPS: test cases, schedules, runs, reports"| SERVER
    CLIENT -->|"tool calls on standard input and output"| MAIN
```

_The processes at work. The window never reaches a file, the runtime or a server by itself: it
asks the main process, which checks each request. The runtime opens the browser of a run or a
recording; a server runs test cases on its own runners._

How the desktop application is built (its processes, what its window may do, how it owns the
runtime process) is in [docs/desktop.md](docs/desktop.md); `HostBridge` and the pairing with the
local companion are in [docs/host-bridge.md](docs/host-bridge.md); the editor itself is in
[docs/editor.md](docs/editor.md).

## Getting started

### Installing a release

The releases of this repository have an installer for each system: Windows x64 (`.exe`), Linux
x64 (`.deb`, `.rpm`, `.AppImage`) and macOS (`.dmg`, for Apple silicon and Intel), each also as
an offline installer with the browser inside. An installer brings the program, a Python of its
own with the runtime, the command `alyvix-studio` and the association of `.alyvix` files; nothing
else is needed. What goes where, the first start, signatures and removal are in
[docs/installers.md](docs/installers.md).

### Requirements for working on Studio

- Node.js 22.12 or newer in the 22 line, with the npm that comes with it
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
IBM, but only on a server of continuous integration. The workflows of this repository turn it off
with `IBM_TELEMETRY_DISABLED=true`; set the same variable on any other such server.

### Configuration

The settings of a user (theme, where the runtime is, rendering of large graphs) are in the file
`settings.json` in the user data folder of Studio, which can be changed in the window or by hand:
see [docs/settings.md](docs/settings.md). The server profiles are in `servers.json` and the vault
in `vault.json`, next to it; both are changed in the window only
([docs/servers.md](docs/servers.md)). The log file is in the folder `logs` next to them (on macOS
in `~/Library/Logs/Alyvix Studio`); **Settings, Log, Open the log folder** shows it. It stays on
this computer and can hold the addresses and texts of the pages that test cases visit: see
[docs/desktop.md](docs/desktop.md#the-log-file).

| Environment variable   | Meaning                                                                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ALYVIX_STUDIO_PYTHON` | For development and tests: full path of the Python interpreter of an environment where the `alyvix` package is installed, when the setting `runtime.python` is empty. |

## Usage

```sh
npm start
```

builds the desktop application and starts it. The window opens on a new test case:

| Area       | Content                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top bar    | New, Open…, Import a script…, Save, Save as…, Open from server…, Save to server…; Run and Debug, or Pause and Stop during a run, or Continue, Step over, Step into, Step out and Stop while a run waits; Record, or Stop recording and Add vision step; the name, the server with Runs on the server, and the save state; Find a node; Undo, Redo; Settings, Assistant. A narrow window shows it on two lines |
| Left panel | Nodes: the palette of node types; Outline: graphs, functions, variables, parameters ([docs/editor.md](docs/editor.md#the-outline)); Screenshots: the pictures of the test case                                                                                                                                                                                                                                |
| Tabs       | The three graphs of a test case: Main, Fail, Exit; then a tab that can be closed for each function, each code file and each picture of a vision node the user opened                                                                                                                                                                                                                                          |
| Canvas     | The graph of the chosen tab ([docs/editor.md](docs/editor.md#the-canvas) says what the mouse and the keys do)                                                                                                                                                                                                                                                                                                 |
| Properties | The properties of the selected node ([docs/editor.md](docs/editor.md#the-properties-panel)), or the settings of the test case when nothing is selected                                                                                                                                                                                                                                                        |
| Problems   | What the runtime found in the test case, and the warnings of the pictures of vision nodes; a problem that names a node leads to it                                                                                                                                                                                                                                                                            |
| Run        | The run going on or the last one: its state, steps with durations, log; a step of a node leads to it; a failed step says how to see the page at that step                                                                                                                                                                                                                                                     |
| Variables  | While a run waits: its variables (they can be changed), the parameters sent, the values of the pins of the node                                                                                                                                                                                                                                                                                               |
| Measures   | The measures of the run: value, warning and critical limits, state                                                                                                                                                                                                                                                                                                                                            |
| Inspector  | The locators of an element of the page of a browser                                                                                                                                                                                                                                                                                                                                                           |
| Conversion | After a script was imported: the notes of the conversion, each with its line in the script                                                                                                                                                                                                                                                                                                                    |
| Status bar | The version of the runtime, or where to set it; why a file or a change was refused; what the server warns about the runs of a test case just saved                                                                                                                                                                                                                                                            |

Nodes are added from the palette or from the search menu of the canvas (right click or Tab). A new
group is called Group and a new function Function, until the user gives them a name in the
properties panel (a function also in the outline).

### Moving to a newer specification

The submodule stays on its commit until it is moved on purpose. To take a newer specification,
check out the wanted commit of the runtime repository in the submodule, write the generated files
again, and commit them together:

```sh
git -C alyvix-alpha fetch
git -C alyvix-alpha checkout <commit>
npm run generate --workspace @alyvix/graph-model
npm run generate --workspace @alyvix/assistant-tools
npm run check
git add alyvix-alpha packages/graph-model/src/generated packages/assistant-tools/src/generated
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
                            the bottom panel with Problems, Run, Variables, Measures and Inspector, running
                            a test case (testcase-run.ts, run-record.ts, RunForm), recording (testcase-record.ts,
                            record-nodes.ts, RecordForm), the inspector (testcase-inspector.ts,
                            inspector.ts, InspectorPanel), the search for a node,
                            the recovery notice, the notice of an update (UpdateNotice), the keys, the borders
                            that resize and hide the three panels (PanelBorder, panel-size.ts; setting
                            `editor.panels`), the code view (CodeView.vue, code-view.css), its line
                            breakpoints (code-editor.ts), the pins that the code declares (code-pins.ts), the
                            settings of pytest (pytest-settings.ts), the Python packages of the test
                            case and their install (PackagesField, PackagesInstall, packages.ts), the
                            server profiles and the vault in the settings (ServerSettings, VaultSettings),
                            the test cases of a server (ServerOpenDialog, ServerSaveDialog,
                            ServerConflictNotice, ServerRunsDialog) and the compare with a newer revision (ServerCompare,
                            CompareCanvas, revision-compare.ts), the answer of get_run_result (run-result.ts)
  src/assistant/            the panel of the assistant (AssistantPanel), one conversation without the
                            page (conversation.ts), the host of the tools in the window (assistant-host.ts),
                            the review of the changes (ProposalReview) and their sentences (changes.ts)
  src/canvas/               the graph canvas: GraphCanvas, the node component, the adapter to the canvas library,
                            the frames of groups and the room around them (group-box.ts), the search menu and
                            the context menu of a node or a group,
                            the states of a run on the nodes (run-status.ts), alignment and spreading (arrange.ts),
                            the automatic layout (tidy.ts), the marker of a replay on an edge (EdgeMarker)
  src/report/               the report of a run over the editor: the graph of the run with its replay
                            (ReportView), the controls of the replay (PlayerBar), its panels (the video:
                            VideoPanel, report-media.ts; the vision nodes: vision-report.ts), what `load`
                            answers for a report file (report.ts)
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
                            drawing surface alone; the node editor of a vision node), the tests that
                            use them in the browser of Electron, and their frame limits (budget.ts)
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
  src/main/                 main process: window, its rules, its application menu (menu.ts), the requests of
                            the window (host.ts), the files given at the start (arguments.ts), runtime
                            processes (runtime/), settings file, recovery copies, atomic writes (files.ts),
                            the files of the editor for the window (pages.ts), the pictures the runtime wrote
                            (pictures.ts), the videos of a report (media.ts), the browser of the private
                            Python (browser.ts), files of Alyvix 3 (alyvix3.ts), updates (updates.ts,
                            update-policy.ts), the command-line tool of macOS (command-line.ts,
                            command-line-script.ts), the IDE of the user at a breakpoint in the code
                            (ide.ts), the code written for the IDE and watched for changes (workspace.ts),
                            the install of the Python packages of a test case (packages.ts), the vault
                            (vault.ts), the server profiles (servers.ts), the sign-in to a server
                            (sign-in.ts) and the test cases of a server with their leases, runs and reports
                            (server-testcases.ts), the tool server of --mcp (tool-server.ts, its program
                            tool-server-main.ts, its user data folder user-data.ts), the log file
                            of both (log-file.ts)
  src/preload/              the object that the window gets from the main process
  src/renderer/             the page: HostBridge of the desktop application, mounts the editor
  src/shared/               the channels between the window and the main process
  e2e/                      tests that start the built application (studio.ts starts it and answers its
                            dialogs); real-server.test.ts runs the whole chain with a real Alyvix Server;
                            fake-ide.mjs stands in for an IDE, certificate.ts makes a self-signed
                            certificate for a test server
  e2e/guide/                the script that takes the pictures of the user guide, with a small shop site
                            and a small server of its own
  electron-builder.ts       how the installers are made: contents, fuses, file association, signing
  vite.*.config.ts          the builds of the main process, the preload script and the page
  launcher/                 the command alyvix-studio of Windows (Rust): a window, or --mcp as Node.js
  packaging/                the command of Linux and macOS, the scripts of the Linux packages and of the
                            Windows installer, the hashed list of the packages of the private Python
  scripts/                  private-python.ts makes the private Python; check-installed.ts checks an
                            installed Studio
docs/                       the documents of the table above; docs/guide/ is the user guide
tests/                      repository checks: SPDX headers, licenses of the dependencies, the links of
                            the documents
eslint.config.js            lint rules
tsconfig.json               strict TypeScript settings for the whole repository
vitest.config.ts            unit tests; vitest.e2e.config.ts: the tests of apps/desktop/e2e and
                            packages/editor-ui/e2e; vitest.guide.config.ts: the pictures of the user guide
package.json                workspaces, scripts, tool versions
.github/workflows/ci.yml    checks on Windows, Linux and macOS
.github/workflows/e2e-repeat.yml  the end-to-end tests five times in a row, for a branch repeat/…
.github/workflows/installers.yml  the installers: built, installed, checked and removed on each system
```

## Testing

| Check                                                      | Command                  |
| ---------------------------------------------------------- | ------------------------ |
| Format                                                     | `npm run format:check`   |
| Lint                                                       | `npm run lint`           |
| Types                                                      | `npm run typecheck`      |
| Generated files match the specification and the commands   | `npm run generate:check` |
| Tests (including SPDX headers, dependency licenses, links) | `npm test`               |
| Advisories                                                 | `npm audit`              |
| All of the first five                                      | `npm run check`          |
| The built desktop application and the canvas, in a window  | `npm run test:e2e`       |
| The pictures of the user guide (not a test)                | `npm run guide:pictures` |

The tests of `graph-model` read the fixtures and descriptors of `alyvix-alpha/alyvix/spec`, so they
need the submodule. The end-to-end tests that run a test case need `ALYVIX_STUDIO_PYTHON`. What
each test checks, the test pages of the canvas and how to look at them by hand, and the
continuous integration are in [docs/testing.md](docs/testing.md).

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
