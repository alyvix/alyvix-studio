# The desktop application

`apps/desktop` is Alyvix Studio as a program of its own. It is an Electron application: a **main
process** that may use the machine, and a **window** that shows the editor and may not. The window
asks the main process for everything it needs, through the `HostBridge` interface described in
[host-bridge.md](host-bridge.md).

## The parts

```mermaid
flowchart LR
    subgraph window ["Window: sandboxed page, alyvix-studio://app"]
        UI["editor-ui: mountEditor, EditorApp.vue, SettingsView.vue"]
        DH["renderer/desktop-host.ts: createDesktopHost"]
        PRE["preload/preload.ts: window.alyvixDesktop"]
    end
    subgraph main ["Main process"]
        HOST["main/host.ts: registerHostHandlers"]
        PAGES["main/pages.ts: serveEditor"]
        RP["main/runtime/process.ts: RuntimeProcess"]
        FR["main/runtime/framing.ts: FrameDecoder, encodeFrame"]
        ST["main/settings.ts: SettingsStore"]
        RS["main/recovery.ts: RecoveryStore"]
        FS["main/files.ts: writeAtomically"]
        PIC["main/pictures.ts: pictureAddress"]
        MED["main/media.ts: shareMedia, serveMedia"]
        IDE["main/ide.ts: workspaceFolder, ideCommand, startIde"]
        PKG["main/packages.ts: installQuestion, PackagesInstall"]
    end
    INST["Alyvix runtime: python -P -m alyvix packages install FILE"]
    EXT["IDE of the user"]
    WS[("workspaces/&lt;testcase_id&gt;: code/*.py, code/pytest.ini, .vscode/launch.json")]
    RT["Alyvix runtime: python -P -m alyvix session --stdio"]
    FILE[("settings.json")]
    COPIES[("recovery/*.json")]
    PNG[("PNG files that the runtime wrote")]
    WEBM[("videos of a report that the runtime wrote")]
    CLIP["clipboard of the system"]
    UI -->|"HostBridge calls"| DH
    DH -->|"invoke(channel, payload)"| PRE
    PRE -->|"ipcRenderer.invoke"| HOST
    HOST -->|"runtime.session messages: events, closed"| PRE
    PRE -->|"onSessionMessage"| DH
    ST -->|"settings.changed messages"| PRE
    PRE -->|"onSettingsChanged"| DH
    HOST -->|"assistant.event messages: the answer of a request"| PRE
    PRE -->|"onAssistantAnswer"| DH
    HOST -->|"read, write"| ST
    ST -->|"reads, watches"| FILE
    ST -->|"new content"| FS
    HOST -->|"keep, forget, find, discard"| RS
    RS -->|"new content"| FS
    FS -->|"temporary file, then rename"| FILE
    FS -->|"temporary file, then rename"| COPIES
    RS -->|"reads, deletes"| COPIES
    HOST -->|"readText, writeText"| CLIP
    PAGES -->|"files of dist/renderer with the content security policy"| UI
    HOST -->|"start, request, close"| RP
    RP -->|"frames to write, bytes read"| FR
    RP -->|"JSON-RPC on standard input and output"| RT
    HOST -->|"a path that the runtime named"| PIC
    PIC -->|"reads, checks size and PNG signature"| PNG
    HOST -->|"a video path that the runtime named"| MED
    MED -->|"reads in parts, on a Range request"| WEBM
    MED -->|"the video at alyvix-studio://app/media/ID.webm"| UI
    HOST -->|"the folder of a test case, the place of a stop"| IDE
    IDE -->|"writes the attach configuration"| WS
    RT -->|"writes the code of a debug run"| WS
    IDE -->|"starts the command of the settings"| EXT
    EXT -->|"attaches to the debug server on a loopback port"| RT
    HOST -->|"after Install in its question: start, cancel"| PKG
    PKG -->|"starts with the file as one argument, reads its output"| INST
```

_The files of `apps/desktop/src` and what passes between them. The names of the channels, their
payloads and the JSON schema of each payload are in `shared/ipc.ts`, which the three sides
import. The settings file and its store are described in [settings.md](settings.md); the recovery
copies in "The recovery copy" below. No assistant can be set up yet: `assistant.models` answers an
empty list and `assistant.request` refuses with `not_set_up`, so no `assistant.event` is sent so
far._

| Folder         | Runs in                                | What it does                                                                                                                    |
| -------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `src/main`     | Main process (Node.js)                 | Opens the window, serves its files, answers its requests, owns the runtime processes, the settings file and the recovery copies |
| `src/preload`  | Window, in a world apart from the page | Gives the page the object `window.alyvixDesktop` with three functions                                                           |
| `src/renderer` | Window, the page                       | Builds the `HostBridge` of the desktop application and mounts the editor                                                        |
| `src/shared`   | All three                              | The channels between the window and the main process                                                                            |

## What the window may do

The window shows the editor and nothing else. Each rule below is checked by the tests that start
the built application (`apps/desktop/e2e`).

| Rule                                                                                                                                                                                                                  | Where                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| The page runs in the sandbox of the operating system, without Node.js                                                                                                                                                 | `app.enableSandbox()`, `webPreferences` in `main.ts`                                                                             |
| The page and the preload script live in two worlds: the page sees only `window.alyvixDesktop`                                                                                                                         | `contextIsolation`, `contextBridge` in `preload.ts`                                                                              |
| Only files of the application are loaded and run: no inline script, no code made from text                                                                                                                            | `contentSecurityPolicy` in `pages.ts`                                                                                            |
| A style element applies only with the nonce of its page, which is new in every answer; no inline style attribute is allowed                                                                                           | `serveEditor`, `contentSecurityPolicy` in `pages.ts`                                                                             |
| The page cannot reach the network                                                                                                                                                                                     | The same policy: there is no `connect-src`                                                                                       |
| The page cannot go to another address, open a window or embed another page                                                                                                                                            | `will-navigate`, `setWindowOpenHandler`, `will-attach-webview`                                                                   |
| No permission is given (camera, microphone, place, notifications, ...)                                                                                                                                                | The two permission handlers of the session                                                                                       |
| The files come from an address of the application, never from `file:`; a path cannot leave them                                                                                                                       | `alyvix-studio://app`, `editorFile` in `pages.ts`                                                                                |
| A request is answered only for the main frame of a page of the application                                                                                                                                            | `handle` in `host.ts`                                                                                                            |
| Every request is checked against the JSON schema of its channel before anything is done                                                                                                                               | `HOST_PAYLOAD_SCHEMAS`, `handle` in `host.ts`                                                                                    |
| A failure reaches the page as a code and a safe message; the details stay in the main process                                                                                                                         | `handle` in `host.ts`                                                                                                            |
| The runtime reads and writes only files the user chose in a dialog of the main process, or dropped on the window (`load`, `convert`, `save`, `capture.report`)                                                        | `chosenFiles`, `FILE_COMMANDS`, `runtime.request` in `host.ts`                                                                   |
| The path of a dropped file comes only from the preload script, from the `File` of the drop; the page cannot send that channel, and a file that the page made has no path                                              | `droppedFile`, `DROPPED_CHANNEL` in `preload.ts`, `testcases.dropped` in `host.ts`                                               |
| `convert` carries only `path` and `as_script`                                                                                                                                                                         | `WINDOW_COMMAND_VALIDATORS`, `runtime.request` in `host.ts`                                                                      |
| A run writes its report only into the folder the main process chose; the window cannot name one                                                                                                                       | `runtime.start_run` in `host.ts`, `main.ts`                                                                                      |
| `debug` starts only through `runtime.start_run`, with `options` and `stop_on_entry` alone: the window never names the workspace folder of the code                                                                    | `DEBUG_PARAMS`, `runtime.start_run` in `host.ts`                                                                                 |
| The code of a test case that is debugged is written only into a folder the main process chose, named by the id of the test case, which must be a UUID                                                                 | `workspaceFolder` in `ide.ts`, `runtime.start_run` in `host.ts`                                                                  |
| At a breakpoint in the code only the command of the settings is started, with a file of that folder; a window changes the command only after the user said yes                                                        | `showInIde`, `confirmIdeCommand`, `settings.write` in `host.ts`                                                                  |
| "Open in the IDE" gives code files and a Python file of them, never a folder: at most 500 files with a name of the runtime rule, each at most 1 MiB                                                                   | `HOST_PAYLOAD_SCHEMAS`, `runtime.open_in_ide` in `host.ts`                                                                       |
| The code goes only into the workspace folder of the test case of that session, and only `code/*.py`, `code/lib/*.py` and `code/pytest.ini` are written or removed                                                     | `checkOut` in `workspace.ts`, `runtime.open_in_ide` in `host.ts`                                                                 |
| A code file comes back to the window only from that folder, with a name of the rule, at most 1 MiB and valid UTF-8                                                                                                    | `CodeWatcher` in `workspace.ts`                                                                                                  |
| The commands of a run that waits carry exactly the parameters of the protocol (`pause`, `resume`, the steps, `set_breakpoints`, `get_variables`, `set_variable`, `evaluate_pin`)                                      | `WINDOW_COMMAND_VALIDATORS`, `runtime.request` in `host.ts`                                                                      |
| A recovery copy names only a file the user chose; the window never learns where copies are kept                                                                                                                       | `chosenFiles`, `recovery.keep` in `host.ts`                                                                                      |
| A recording command carries only the parameters of the protocol (`url`, `headed`, `screenshots`, `wait_for_user`)                                                                                                     | `WINDOW_BROWSER_PARAMS`, `runtime.request` in `host.ts`                                                                          |
| Only the five inspecting commands pass, each with the parameters of the protocol (`x`, `y`, `ref` for `inspect.pick`; `locator` for `inspect.test_locator`; none for the others)                                      | `WINDOW_BROWSER_PARAMS`, `runtime.request` in `host.ts`                                                                          |
| A run gets only files the user chose in a dialog of the main process; the window names them by an id and never learns their paths                                                                                     | `runFiles`, `runtime.pick_run_file`, `runtime.start_run` in `host.ts`                                                            |
| `save` and `screenshot.read` carry only the parameters of the protocol (for each screenshot of `save`: `id`, or `id`, `path`, `context`, `control_rect`)                                                              | `WINDOW_COMMAND_VALIDATORS`, `runtime.request` in `host.ts`                                                                      |
| `capture.screenshot` carries no parameter; `vision.suggest` and `vision.test` carry only the parameters of the protocol (`image_path`, `scaling_factor`; `config`, `image_path`, `definition_path`, `scaling_factor`) | `WINDOW_COMMAND_VALIDATORS`, `runtime.request` in `host.ts`                                                                      |
| `capture.report` carries only `path`, `span_id` and `role` (`on_success` or `on_failure`); its `path` is a report that the window opened from a dialog, the report of its last run or the report of a run of a server | `WINDOW_COMMAND_VALIDATORS`, `FILE_COMMANDS`, `chosenFiles`, `runtime.request` in `host.ts`                                      |
| The vision commands name only pictures that the runtime named to the session of that window (`image_path`, `definition_path`)                                                                                         | `PICTURE_PARAMS`, `pictures`, `runtime.request` in `host.ts`                                                                     |
| The window gets the bytes of a picture only when the runtime named its path to the session of that window, only a PNG file and at most 32 MiB                                                                         | `pictures`, `runtime.read_picture` in `host.ts`, `pictures.ts`                                                                   |
| A picture reaches the page as a `data:` address, so the content security policy stays as it is                                                                                                                        | `pictureAddress` in `pictures.ts`, `img-src` in `pages.ts`                                                                       |
| `report.picture` carries only `frame` or `id`, and `report.network` no parameter; the window cannot send `report.artifact`                                                                                            | `WINDOW_COMMAND_VALIDATORS`, `runtime.request` in `host.ts`                                                                      |
| A video of a report is asked for by its name in the report (`video.webm`, `video-2.webm`), never by a path; the main process gives the page an address of its own for the file the runtime named, at most 256 MiB     | `runtime.video_address` in `host.ts`, `shareMedia` in `media.ts`                                                                 |
| A video is served only at that address, only to a `GET`, only while its session is open; the page may play media only from the application                                                                            | `serveMedia` in `media.ts`, `protocol.handle` in `main.ts`, `media-src` in `pages.ts`                                            |
| An install of Python packages names only its session: the main process installs the list of the file that the session loaded or saved last, after Install in its own question                                         | `runtime.install_packages` in `host.ts`, `installQuestion` in `packages.ts`                                                      |
| The install starts only the Python of the runtime, with the file as one argument and no shell; one at a time for a session, ended with its session, its window or `runtime.cancel_install`                            | `installCommand`, `PackagesInstall` in `packages.ts`, `host.ts`                                                                  |
| The window never gets the value of a secret or a token back; it names a kept secret only as `parameter:<testcase id>` and a name, never a server token                                                                | `parameterSecret` in `shared/ipc.ts`, `secrets.*` in `host.ts`                                                                   |
| The window names a server only by the name of its profile; every request to a server is made by the main process, with no redirect and a time limit                                                                   | `servers.*` in `host.ts`, `#fetch` in `servers.ts`                                                                               |
| A certificate the system does not trust is used only after the user saw its fingerprint and said yes, for the host of that one profile; the trust can be taken back                                                   | `#trust`, `#checkedNetwork` in `servers.ts`                                                                                      |
| The test cases of a server are a closed list of operations: the window names a profile and the UUID of a test case, never an address, a method or a path of the API                                                   | `servers.*_testcase`, `servers.testcases`, `servers.save_as_revision`, `servers.newer_graph` in `host.ts`, `server-testcases.ts` |
| The window sends to a server only a file that the main process prepared for that window; the runtime loads and saves the copy of a test case of a server only because the main process registered it as chosen        | `ServerCopies.create`, `fileLocation` in `host.ts`                                                                               |
| The vault is not written with the weak protection of Linux without a secret service: a passphrase is asked instead                                                                                                    | `systemCipher` in `main.ts`, `vault.ts`                                                                                          |

The developer tools of the window can be opened only when the application is not packaged.

## Choosing a file

```mermaid
sequenceDiagram
    participant E as editor-ui (useTestcaseFile)
    participant H as host.ts (main process)
    participant D as dialog of Electron
    participant R as RuntimeProcess
    E->>H: invoke("testcases.pick_to_open", {})
    H->>D: showOpenDialog(window)
    D-->>H: the path the user chose
    Note over H: chosenFiles of this window gets the path
    H-->>E: { kind: "file", path }
    E->>H: invoke("runtime.request", { session, method: "load", params: { path } })
    Note over H: the path must be in chosenFiles of this window,<br/>else not_allowed
    H->>R: request("load", { path })
    R-->>H: testcase, layout, code, problems
    H-->>E: result
```

_A window names a path only after a dialog of the main process gave it to that window. The same
check holds for `save`, after `testcases.pick_to_save` or after the file was opened. The path a
window gets is the one of a file the user chose; the window cannot make one up._

**A dropped file, and a script to import.** "Import a script…" opens a dialog of the main
process for scripts of the browser library (`testcases.pick_script`); the file is then a chosen
one, as above, and the runtime may `convert` it. A file dropped on the window takes another way,
because no dialog was shown:

```mermaid
sequenceDiagram
    participant P as Page (EditorApp.vue)
    participant L as preload.ts
    participant H as host.ts (main process)
    participant R as RuntimeProcess
    P->>L: droppedFile(the File of the drop)
    L->>L: webUtils.getPathForFile(file)
    alt the File has no path (the page made it)
        L-->>P: { ok: true, value: null }
    else a file of the disk
        L->>H: invoke("testcases.dropped", { path })
        Note over H: chosenFiles of this window gets the path
        H-->>L: { kind: "file", path }
        L-->>P: the location
        P->>H: runtime.request convert (path, as_script) or load (path)
        H->>R: request, once the path is in chosenFiles
    end
```

_Only the preload script sends on `testcases.dropped` (`DROPPED_CHANNEL`): its `invoke`, the one
the page has, refuses that channel, and the path comes from Electron for a `File` of a real
drop. A `File` that the page made has no path, so the page cannot name a file this way._

**Unsaved changes.** The editor tells the main process whether its test case has unsaved changes
(`testcases.set_unsaved`). While it has, closing the window, or quitting the application, first
shows a question of the main process (`askAboutChanges` in `host.ts`) with three answers: Save,
Discard changes, Cancel. With Save the main process asks the window to save
(`testcases.save_requested`) and closes it when the window answers that the test case is saved
(`testcases.save_done`); a save that fails or is cancelled leaves the window open. The runtimes
are ended only after the changes are saved or given up. The editor asks the same question before
New and Open (`testcases.ask_about_changes`) and saves by itself when the answer is Save.

**The interpreter of the runtime.** When a window changes the setting `runtime.python`, the main
process first shows the new path and asks whether Studio may start that program
(`confirmRuntime` in `host.ts`). Without a yes the setting stays as it was. A change made by hand
in the settings file is not asked about: whoever can write that file can already start programs.

**One process, several windows.** The main process takes the single-instance lock of Electron
(`requestSingleInstanceLock` in `main.ts`). A second start of Studio with the same user data
folder ends at once, and the first process opens one more window. Each window has its own test
case, runtime and recovery copy; the settings are shared.

**A file opened with Studio.** The files that a start names (a double click on an `.alyvix` file,
**Open with**, `alyvix-studio <file>`), or that macOS gives with its `open-file` event, open each
in a window of their own; a second start gives them to the first process
(`filesOfArguments` in `arguments.ts`, `main.ts`). The main process keeps the file for its window
(`giveFile` in `host.ts`), and the editor asks for it once, after its runtime started
(`testCases.givenFile`); the file then counts as chosen by the user, as one of the open dialog.
When it cannot be opened, a dialog of the editor names it, says why (an Alyvix 3 test case, a
missing, unreadable, damaged or newer file, a file of another kind) and what the user can do
(`GivenFileRefusal.vue`); a file opened from the menu or dropped gets the same reason in the
status bar. The runtime refuses an Alyvix 3 test case as an archive that is not valid; the main
process tells it apart from its first bytes, as the runtime does, and answers `alyvix3_file`
(`alyvix3.ts`). Two processes on one folder would write
the settings over each other, and each would take the recovery copy of the other for what a crash
left.

## The clipboard

The page gets no permission, so it cannot use the clipboard API of the browser. Copy, cut and paste
of nodes go through the main process instead: `clipboard.write_text` and `clipboard.read_text` in
`host.ts` use the `clipboard` module of Electron. Only plain text passes, at most 20 000 000
characters. The editor checks every node of a pasted text against the schema of the specification
before anything is added (`pasteCommands` in `packages/graph-model/src/clipboard.ts`), so a text
that another program put on the clipboard is refused with a sentence and changes nothing.

## The recovery copy

While a test case has unsaved changes, the editor sends a copy of it to the main process one
second after the last change (`recovery.keep`). `RecoveryStore` (`main/recovery.ts`) writes it to
one file per window in the folder `recovery` of the user data folder, never next to the file of
the user. The write is atomic, as for the settings (`writeAtomically` in `main/files.ts`), and the
copies of one window are written one after the other.

```mermaid
sequenceDiagram
    participant E as editor-ui (useTestcaseFile)
    participant H as host.ts (main process)
    participant S as RecoveryStore
    participant F as recovery folder
    E->>H: invoke("recovery.keep", { name, path?, testcase, layout, code, requirements })
    Note over H: a path must be in chosenFiles of this window,<br/>else not_allowed
    H->>S: keep(window, copy)
    S->>F: temporary file, then rename to a file named by a random id
    E->>H: invoke("testcases.set_unsaved", { unsaved: false })
    H->>S: forget(window)
    S->>F: delete the file of this window
    Note over E,F: Studio stops without a save or a discard: the file stays
    E->>H: next start: invoke("recovery.find", {})
    H->>S: find(window)
    S->>F: read and check the copies left
    H-->>E: { name, location?, testcase, layout, code, requirements?, savedAt } or null
    Note over H: the path of the copy joins chosenFiles of this window
    E->>H: invoke("recovery.discard", {}) after Restore or Discard
    H->>S: discard(window)
    S->>F: delete the copy that was offered
```

_The life of a recovery copy. A save, New or Open after the user gave the changes up, and closing
the window with "discard" all remove the copy of that window. A copy left by an earlier session is
offered to one window only; a restored copy becomes the unsaved changes of that window, which keep
a copy of their own again. A file of the folder that cannot be read, or that is not a copy, is
skipped, written to the log, and left where it is. The temporary file of a write that a crash
stopped half way is deleted at the next start._

## A request, from the editor to the runtime and back

```mermaid
sequenceDiagram
    participant E as editor-ui
    participant D as desktop-host.ts
    participant P as preload.ts
    participant H as host.ts (main process)
    participant R as RuntimeProcess
    participant X as Runtime process
    E->>D: runtime.startSession()
    D->>P: invoke("runtime.start", {})
    P->>H: ipcRenderer.invoke
    Note over H: checks the sender and the payload
    H->>R: RuntimeProcess.start(runtimeCommand)
    R->>X: starts python -P -m alyvix session --stdio
    H-->>D: { ok: true, value: { session } }
    D-->>E: RuntimeSession
    E->>D: session.request("initialize", params)
    D->>H: invoke("runtime.request", { session, method, params })
    Note over H: the session must belong to this window
    H->>R: request(method, params)
    R->>X: Content-Length frame with the command
    X-->>R: frame with the result
    R-->>H: result
    H-->>D: { ok: true, value: result }
    D-->>E: result
    X--)R: frame with an event
    R--)H: event(method, params)
    H--)P: "runtime.session" message
    P--)D: onSessionMessage
    D--)E: the listeners of session.onEvent
```

_The first two calls of a session. A failure travels the same way back as `{ ok: false, error }`,
and `desktop-host.ts` turns it into a `HostError` again, because an error object loses its code
between two processes._

## A run

```mermaid
sequenceDiagram
    participant A as EditorApp and RunForm
    participant U as useTestcaseRun (testcase-run.ts)
    participant D as desktop-host.ts
    participant H as host.ts (main process)
    participant X as Runtime process
    A->>A: Run: saves the test case first if it has unsaved changes
    A->>H: for a file parameter: invoke("runtime.pick_run_file"), a dialog of the main process
    H-->>A: { id, name }: the path stays in the main process (runFiles)
    A->>U: start(name, { arguments, secrets, files, headed })
    U->>D: session.start("run", params, { password: { value } }, { document: id })
    D->>H: invoke("runtime.start_run", { session, method, params, secrets, files })
    Note over H: refuses params that are not the window's own, such as<br/>secrets, files or report_dir (not_allowed), a vault key that is not<br/>the one of a test case parameter (invalid_request), a kept secret the vault<br/>does not have (secret_missing), and the id of a file that no dialog gave (not_allowed)
    H->>H: the value of each vault key (Vault.value, vault.ts)
    H->>X: run { ...params, secrets: values, files: paths, report_dir: userData/reports/window id }
    X-->>H: { run_id }
    H-->>U: { run_id }
    X--)U: run.started, node.started, node.finished, span.started, span.finished, log (through host.ts and desktop-host.ts)
    Note over U: runEvent (run-record.ts) builds the run:<br/>node states for the canvas (every node that runs), spans, log
    A->>U: stop()
    U->>H: invoke("runtime.request", { method: "stop" })
    H->>X: stop
    X--)U: span.finished of the node that ran, then the exit graph
    X--)U: run.finished { exit, state, error_code, error_message, report_path }
```

_A run from the top bar. The typed value of a secret leaves the page only in the
`runtime.start_run` request, or in `secrets.store` when the user keeps it in the vault; the form
forgets it at once and the run record never has it. A kept secret is sent as its key
(`{ scope: "parameter:<testcase id>", name }`) and the main process puts the value in. The main
process decides where the report goes: a folder of the window in `reports`, in the user data
folder of Studio. Studio keeps no history of runs: the folder is emptied before each run of the
window, and `reports` when Studio starts. The window
cannot send `run` or `debug` through `runtime.request`, so this is the only way to start a run._

- **What a run uses.** The runtime runs the test case it loaded or saved last, so Run first saves
  the test case when it has unsaved changes or no file yet (Save as asks where). While the run goes
  on, the test case takes no change: the canvas refuses edits with a sentence, the panels on the
  left and right cannot be used, and New, Open, Save, Undo and Redo are turned off.
- **The report of the last run.** When `run.finished` names a report inside the folder of the
  window, the main process keeps it as a file that the window may name, as if a dialog had given
  it: "Replay on the graph" sends `load` with that path. A path outside that folder is not kept.
  `testcases.save_report` copies only a report of that folder, to the file the user chose in the
  save dialog; the folder goes at the next run of the window and at the next start.
- **How to see the page of a failed step.** The runtime keeps the texts of the page out of the
  sentence of a failure. Under the sentence of a failed run, the run panel says how to see the page
  at the step that failed, when that sentence is the one of a failed node (`failedStep`): with a
  picture in the report (`screenshots` of its `span.finished`), Replay on the graph and Show where
  it failed; without one, the setting that kept it (`pictureOff`: the one of the node comes
  before the one of the test case). Nodes whose type takes no picture of the page (`screenshot` of
  their descriptor) get no line, whatever the error code.
- **Stop** ends the run after the node that is running; the runtime still runs the exit graph. If
  that node fails on its own before it ends, the run failed and was not stopped: the run panel
  says what the runtime says (`error_code` `stop_requested` or not). What the stop ended is shown
  as Stopped, not as Failed ([runs-and-reports.md](runs-and-reports.md#a-run-that-was-stopped)).
- **When the runtime goes away** during a run, what was running counts as failed and the run panel
  says that the runtime stopped.

## The panels of a report

The answer to `load` of a report holds its measures, values, log and the names of its
artifacts, so the step, values, log and transaction panels need nothing more. The pictures, the
video and the network log stay in the report file: the runtime gives them from the report it
loaded last.

```mermaid
sequenceDiagram
    participant R as ReportPanels.vue (window)
    participant H as host.ts (main process)
    participant M as media.ts
    participant X as Runtime process
    R->>H: invoke("runtime.request", { method: "report.picture", params: { frame } or { id } })
    H->>X: report.picture
    X-->>H: { path, width, height }
    Note over H: adds path to the pictures of the session
    H-->>R: { path, width, height }
    R->>H: invoke("runtime.read_picture", { session, path })
    H-->>R: the PNG as a data address
    R->>H: invoke("runtime.video_address", { session, name: "video.webm" })
    H->>X: report.artifact { name }
    X-->>H: { path, size }
    Note over H: refuses a video over 256 MiB (too_large)
    H->>M: shareMedia(path)
    M-->>R: alyvix-studio://app/media/ID.webm
    R->>M: GET with Range, from the video element
    M-->>R: 206 and the bytes asked for
    R->>H: invoke("runtime.request", { method: "report.network", params: {} })
    H->>X: report.network
    X-->>R: { requests: at most 5000 rows, truncated }
```

_The page names a picture by its frame or its id and a video by its name in the report; the
runtime writes the file into its session folder and the main process decides what the page gets:
a `data:` address for a picture, an address of its own for a video. The addresses of the videos
are forgotten when the session closes. The network log never reaches the page as a file: the
runtime reads the HAR file of the report and answers rows._

- **The video follows the replay.** It has no controls: at each moment of the replay it is moved
  to the picture of that moment. The times of a report leave out what the run did off the clock
  (the start of the browser, the screenshots), and the video shows it. So the report says when
  each video began (`videos` of `run.json`) and, for each step of the flow, for how long the
  clock of the run had stood still when the step began (`unmeasured_us`); `machineTime` of
  `@alyvix/report-player` turns the moment of the replay into the time on the clock of the
  machine, and the start of the video is taken from it. A report of an older runtime says
  neither: its run is stretched over the whole video, which is close but not exact, and the
  panel says so. A run with more pages has a video for each, offered in the order the pages
  opened (`video.webm` is Page 1, `video-2.webm` Page 2). The picture shown is the last one
  taken before the moment of the replay. Measured with a page that writes the time in its
  picture: with Chromium, Firefox and WebKit it is up to about a tenth of a second old (a
  browser that takes few pictures a second gives some older ones), and stays so over a video of
  100 seconds and after a run waited at a breakpoint. The start of a Chromium video is the time
  of its first picture, which Chromium gives exactly. Firefox and WebKit give the times of
  their pictures late, so the runtime works out the start of their videos from the end.
  A browser takes the first picture of a page some tenths of a second after the page opened.
  After each node the run waits for it, off the clock and for one second and a half at most,
  so the video has every page as it was before the first thing the test case did to it.
  A video has no picture of a moment before its page opened or after it closed: for such a
  moment the panel shows a line of text in the place of the video, which says that the page was
  not open yet or was already closed, and not a picture of another moment.
- **The network table** shows the start of each request on the clock of the machine, from the
  start of the run, and does not follow the replay.
- **The list Vision** (`VisionList.vue`, `visionStepsOf` in `report/vision-report.ts`) has each
  vision node that looks for something (`vision.object`, `vision.find_image`,
  `vision.find_rectangles`, `vision.read_text`) and that the run reached, in the order the nodes
  began; a node that ran again is there each time. Found or not comes from how the span ended:
  `ok`, `warning` and `critical` are found, `vision_not_found` is not found, anything else failed.
  A search of a given picture (the input `image`) ends well also with nothing found: the
  attribute `found` of its span says so, and `false` is not found.
  It never comes from the score, which the runtime takes before it compares the colors. Next to
  it: the best score of each template in the look that counted (`score` of `vision.find_image`,
  `score_<component>` of each image component of `vision.object`), the threshold of the test case
  that ran, and the time of the node. A row leads to its step. A run without such nodes, or a
  report of a runtime that did not write scores yet, says so in a sentence.

### A picture of a run as the screenshot of a node

On the step of a `vision.object` that has a picture of the page (`on_success` or `on_failure`),
**Use as the screenshot of this node** makes that picture the definition screenshot of the node in
the test case open in the editor under the report. It works for a report opened from a file, the
report of the last run and the report of a run of a server: the main process allows the path of
each of them for `capture.report`.

```mermaid
sequenceDiagram
    participant U as User
    participant V as ReportView.vue (window)
    participant Q as CaptureQuestion.vue
    participant H as host.ts (main process)
    participant X as Runtime process
    participant A as EditorApp.vue
    participant E as TestcaseEditor
    U->>V: Use as the screenshot of this node
    Note over V: pictureTargetOf: the open test case has a vision.object with this id,<br/>else a sentence (another test case, or the node is gone) and no button
    V->>H: invoke("runtime.request", { method: "capture.report", params: { path, span_id, role } })
    Note over H: path must be allowed for the window (not_allowed), the schema is closed
    H->>X: capture.report
    X-->>H: { path, width, height, context, missing }
    Note over H: adds path to the pictures of the session
    H-->>V: the same answer
    opt missing is not empty
        V->>Q: the members that are missing, proposed from the browser settings of the open test case
        Q->>U: How was this picture taken?
        U->>Q: the values, Use the picture
        Note over Q: completedPicture checks them: a language tag,<br/>a viewport that at the scale gives the size of the picture
        Q-->>V: the picture with a whole capture context
    end
    V->>A: givePicture({ graph, node }, picture)
    A->>E: add_screenshot, update_node { screenshot_id }, remove_screenshot of an unused old one
    alt the editor takes the commands
        Note over A: the report closes and the drawing opens on the picture
    else the test case would not be valid
        A-->>V: a plain sentence: nothing changed, take the picture from the page instead
    end
```

_The runtime tells only what the report proves: the viewport and the scale when they give the
size of the picture, the locale and the color scheme when no node of the test case can change
them. The user gives the rest, starting from the settings of the open test case; Studio never
fills a member in silently. The picture with marks drawn on it (`annotation`) is not offered._

## Debugging

**Debug**, next to Run, starts a run that waits at the node breakpoints (section "Debugging" of
`spec/session-protocol.md` of the runtime). It goes the way of Run: the same form, with "Wait
before the first node" (`stop_on_entry`), and the same request of the main process, which adds the
secrets, the files and the report folder inside `options`.

```mermaid
sequenceDiagram
    participant A as EditorApp, TestcaseNode, GroupFrames
    participant B as useBreakpoints (breakpoints.ts)
    participant U as useTestcaseRun (testcase-run.ts)
    participant V as useRunVariables (run-variables.ts)
    participant H as host.ts (main process)
    participant X as Runtime process
    A->>B: toggle(graph, box): the left edge of a node or of a group
    B->>H: runtime.request set_breakpoints { nodes: breakpointNodes(), code: lines }
    H->>X: set_breakpoints, checked by WINDOW_COMMAND_VALIDATORS
    A->>U: start(name, { ..., debug: { stopOnEntry } })
    U->>H: runtime.start_run { method: "debug", params: { options, stop_on_entry } }
    Note over H: DEBUG_PARAMS refuses any other key, such as workspace<br/>WINDOW_RUN_PARAMS checks the keys of options
    H->>X: debug { options: { ...options, secrets, files, report_dir }, stop_on_entry }
    X--)U: paused { reason, graph, node, call_stack }
    Note over A,U: statusesOf shows the node as Next<br/>the canvas goes to it, also in a function
    V->>X: get_variables, and evaluate_pin for each data pin (through host.ts)
    A->>V: change(variable, value)
    V->>X: set_variable { name, value, function } (through host.ts)
    A->>U: goOn("step_over")
    U->>X: step_over (through host.ts)
    Note over U: resuming: no other command until resumed
    X--)U: resumed, then the events of the node
    X--)U: paused { reason: "step" } or run.finished
```

_A debug run. Every command of the window goes through `runtime.request` of `host.ts`, which lets
it pass only with the parameters of the protocol; `debug` goes only through `runtime.start_run`.
The runtime answers `get_variables`, `set_variable` and `evaluate_pin` only while the run waits._

- **Breakpoints belong to the window, not to the test case.** `useBreakpoints` keeps them by
  graph, by the id of the box on the canvas: a node, or a group (`groupNodeId`). They are not
  saved in the file and are no step of undo; another test case starts without any. A node that
  gets another title keeps its breakpoint (its id stays); a breakpoint goes away with its node or
  group, and an undo does not bring it back.
- **What the runtime gets.** `breakpointNodes` turns them into nodes, as the protocol wants: a
  node is itself; the Start node of an event graph and the entry node of a function stand for
  their graph, so a breakpoint on them is the one of the event graph or of the function; a group
  is each of its nodes that an execution edge from outside the group enters. The runtime gets
  all of them with `set_breakpoints` when a session starts and each time these nodes change,
  with the lines that the code view marked in `code` (`file`, `line`).
- **Where the run waits.** The node of `paused` did not start yet: the canvas shows it as Next,
  not as running (after `until` it is over and keeps its state). The canvas shows its graph,
  opens the tab of a function when the node is in one, and selects the node, or the collapsed
  group around it. The Run tab says that the run waits, with the calls of `call_stack`, each of
  which leads to its node.
- **The top bar** offers Continue, Step over, Step into and Step out while the run waits, Pause
  while it goes on (in any run, also one started with Run), and Stop. After a command the buttons
  are off until `resumed` comes. The keys are in [settings.md](settings.md) (`debug_*`).
- **Variables** (bottom panel) shows the variables of `get_variables`, the function of a variable
  of a function, the parameters the window sent (a secret only as "Hidden", a file as "A file
  chosen for the run": the runtime does not list them) and the values of the data pins of the
  node, from `evaluate_pin`; a pin without a value says why, in the words of the runtime. A
  variable is changed in its field (`set_variable`), and is read again; a refusal (`wrong_state`,
  `not_found`, a value of the wrong type, a secret) is the sentence of the runtime.
- **A stop on a line of code** (`paused` with `code_breakpoint`) leaves the run `Running`: the node
  says "Waiting in the IDE", the top bar offers only Stop, and the Variables tab asks nothing.
  The next section says how the IDE gets there.

## A breakpoint in the code

A debug run can stop on a line of a code file, in the IDE of the user (bullet "Breakpoints in
code files" of `spec/session-protocol.md` of the runtime). The runtime needs a folder for the
code, and somebody must bring the IDE to the line: both are work of the main process.

```mermaid
sequenceDiagram
    participant W as Window (run-record.ts, RunPanel.vue)
    participant H as host.ts (main process)
    participant I as ide.ts (main process)
    participant X as Runtime process
    participant E as IDE of the user
    W->>H: runtime.request load or save
    H->>X: load or save
    X-->>H: manifest with testcase_id
    Note over H: OwnedSession.testcaseId
    W->>H: runtime.start_run { method: "debug", params: { options } }
    H->>I: workspaceFolder(workspaces, testcaseId)
    H->>X: debug { options, workspace }
    Note over X: writes code/*.py into the workspace<br/>runs the code under those file names
    X--)H: debug.attach { file, line, port } on a marked line
    H--)W: debug.attach: the Run tab shows the file, the line and the port
    H->>I: writeAttachConfiguration(workspace, port): .vscode/launch.json
    H->>I: ideCommand(debug.ide, debug.ide_command, stop), startIde(command)
    I->>E: the program of the settings, with the folder, the file and the line
    opt the program did not start
        H--)W: host.ide_not_opened: the Run tab says so
    end
    E->>X: attach with the Debug Adapter Protocol, on the loopback port
    X--)W: paused { reason: "code_breakpoint" } (through host.ts)
    Note over E,X: the user steps in the IDE
    E->>X: continue
    X--)W: resumed, then the rest of the run
```

_A stop on a marked line. The window sends no path and starts no program: the main process
chooses the folder, and starts only the command of the settings._

- **The workspace folder** is `workspaces/<testcase_id>` in the user data folder of Studio: the
  same folder at every debug run of a test case, so the IDE keeps what it knows about it. The id
  comes from the manifest that the runtime answers to `load` and `save` of that window
  (`OwnedSession.testcaseId`); it must be a UUID, because it becomes a part of a path
  (`workspaceFolder`). The runtime writes the code there before the run and removes a code file
  that the test case does not have any more. The folder is a copy for the IDE: the code of the
  test case is the one in its file.
- **The IDE** is the setting `debug.ide` ([settings.md](settings.md)). `ideCommand` makes the
  program and its arguments from a command with `{workspace}`, `{file}`, `{line}` and `{port}`:
  Studio has one for Visual Studio Code, Cursor and PyCharm, and `debug.ide_command` is the one
  of the user for any other. Each word of the command is one argument and the values are put in
  as they are, so no shell reads the path of a file. `startIde` starts the program and leaves it
  alone. The program of a known IDE is the one of its setting (`debug.vscode_program`,
  `debug.cursor_program`, `debug.pycharm_program`) when the user wrote one, or else the one
  that `foundProgram` finds: the command on the search path, or the newest launcher where an
  installer put it (`installedLaunchers`). The installer of PyCharm adds the command to the
  path only when it is asked to, and on macOS a program that the Finder started does not have
  the search path of the shell. The settings show the found program through
  `settings.found_ide_program` ([settings.md](settings.md)). Without an IDE in the settings the file is shown in its folder
  (`shell.showItemInFolder`); the program that the operating system has for a Python file is
  never started, because on Windows it is often Python itself, which would run the file.
- **Attaching.** Every IDE attaches in the same way, to the debug server of the runtime on the
  loopback port of the event. `writeAttachConfiguration` writes a configuration "Alyvix: attach
  to the run" with the port into the workspace at every `debug.attach` (the port is another one
  in every runtime process): `.vscode/launch.json` for Visual Studio Code, Cursor and the
  editors made from them, and for PyCharm a run configuration of the type "Attach to DAP",
  `.run/Alyvix attach.run.xml`, with the paths of the workspace mapped to themselves. The user
  starts it in the IDE (F5, or the Debug button of PyCharm): no IDE lets another program start a
  debug session, and the Run tab says which key it is. An IDE that stays attached is used again
  by the next stop without a new `debug.attach`, and a run that is no debug run never stops in
  it.
- **When the IDE does not come.** The main process adds an event of its own to the ones of the
  runtime, `host.ide_not_opened` (`IDE_NOT_OPENED_EVENT`), and the Run tab says to check the
  program of the IDE in the settings, or to open the file by hand. The run still waits: an IDE that attaches lets it go
  on, and Stop ends the wait.
- **A command is a program that Studio starts**, so the main process asks the user before a
  window changes `debug.ide_command` (`confirmIdeCommand`), as it does for the Python
  interpreter. A change made by hand in the settings file is taken as it is.

## The code view, and the code that comes back

"Edit code" in the properties panel of a code node opens its code file as a tab next to the
graph tabs (`CodeView.vue`). The text is the `code` of `useTestcaseFile`, or the starter file
when the node has none yet. A change typed there makes the test case unsaved, goes into the
recovery copy, is written by Save and is validated; undo and redo of the text stay inside the
view. During a run the view is read-only. "Open in the IDE" writes the code into the workspace
folder of the test case and opens the IDE of the settings at the line of the cursor. From then
on, a file saved in the IDE comes back into the test case.

```mermaid
sequenceDiagram
    participant V as CodeView.vue and useTestcaseFile
    participant D as desktop-host.ts (window)
    participant H as host.ts (main process)
    participant W as checkOut and CodeWatcher (workspace.ts)
    participant E as IDE of the user
    V->>D: openInIde(code, file, line)
    D->>H: runtime.open_in_ide { session, code, file, line }
    Note over H: HOST_PAYLOAD_SCHEMAS: names of the rule,<br/>at most 500 files of at most 1 MiB, file is one of them
    H->>H: workspaceFolder(workspaces, testcaseId)
    opt the test case was never saved
        H-->>D: not_saved: save the test case first
    end
    H->>W: CodeWatcher.start(folder), expect(code)
    H->>W: checkOut(folder, code): write changed files, remove lost ones
    H->>E: ideCommand and startIde: the folder, the file, the line
    E->>W: the user saves code/n2.py
    W->>W: 100 ms of quiet, size, UTF-8, LF, no BOM,<br/>different from what main wrote or sent last
    W-->>H: changed(file, text)
    H--)D: runtime.session { kind: "code", file, text }
    D--)V: onCodeChanged(file, text)
    Note over V: changeCode: as if typed, the test case is unsaved
```

_Open in the IDE, and a file saved in the IDE. The window gives code and a file name, never a
folder; the main process chooses the folder and starts only the command of the settings._

- **The editor of the text** is CodeMirror 6, with Python colours, line numbers, the light and
  dark theme of the settings and a label for screen readers. Tab indents; Escape and then Tab
  leaves the text. CodeMirror makes its styles as `<style>` elements, so the main process puts a
  new nonce into every HTML answer (`serveEditor` in `pages.ts`) and the policy allows only
  styles of the application and those with that nonce (`style-src 'self' 'nonce-…'`). The build
  writes a placeholder into `<meta property="csp-nonce">` (`html.cspNonce` of Vite), and the view
  gives the nonce to `EditorView.cspNonce`.
- **Pins.** `validate` answers the pins that the code of each `code.python` node declares
  (`code_pins`). When they differ from the inputs and outputs of the node, the code view and the
  properties panel offer "Update the pins": one step of undo that writes the pins into the node
  and removes the edges of the pins that are gone. Studio never does it alone.
- **Line breakpoints.** A click in the gutter, or the key `debug_toggle_breakpoint` on the line
  of the cursor, marks or unmarks a line. The marks live in `useBreakpoints` next to the ones of
  the nodes and go to the runtime in `set_breakpoints.code`. A mark follows its line while the
  text changes, and goes away with its line, its file or its node. Marks are not saved.
- **The workspace folder** is the one of the debug run (`workspaceFolder`). A test case that was
  never saved has no id yet, so "Open in the IDE" asks to save it first. `checkOut` follows the
  rule of the runtime (`_check_out`): a file is written only when its bytes differ, a
  `code/*.py` or `code/lib/*.py` file and a `code/pytest.ini` that the test case does not have
  are removed, and nothing else is touched. On Windows the names are compared without case, as
  the runtime finds them. `{port}` of a command is empty here, because no run waits.
- **The settings of pytest.** `code/pytest.ini` is a code file like the others
  (`CODE_FILE_PATTERN` in `ipc.ts`, the rule of the runtime): it is written into the workspace,
  removed from there when the test case no longer has it, and comes back when the IDE saves it.
  It has no lines to stop on, so a breakpoint and the file of "Open in the IDE" are always a
  Python file (`PYTHON_FILE_PATTERN`).
- **Watching.** From the first "Open in the IDE" or debug run of a session, the main process
  watches the `code` folder of the workspace, until the session ends or loads another test case.
  A changed file comes back only when its name follows the rule, it has at most 1 MiB and it is
  valid UTF-8; its line ends become LF, the BOM goes away, and it is sent only when it differs
  from what the main process wrote or sent last. A deleted file is left alone: the test case
  keeps its code.
- **The last writer wins.** A file that comes back replaces the code of the test case as if it
  were typed, also during a run, and with no question. The view and the IDE do not merge: a
  change typed in the view and not yet written into the folder is lost when the IDE saves the
  same file, and the next "Open in the IDE" or debug run overwrites a file changed in the IDE
  that did not come back.

## The Python packages of the code

The code of a test case may import packages that are not part of Alyvix. Their list is
`requirements.txt` of the test case: one package on a line with one exact version
(`name==1.2.3`), as the runtime wants it (paragraph "Python packages of the code" of
`spec/session-protocol.md` of the runtime). The properties panel of every code node shows the
list as the field "Python packages" (`PackagesField.vue`), with "Install packages". The list is
part of the test case in the editor (`requirements` of `useTestcaseFile`): it comes with `load`,
goes with every `save` and `validate`, and a change of it makes the test case unsaved and goes
into the recovery copy. A line that the runtime cannot use is the problem `requirements_invalid`,
in the Problems panel and at the field. A run installs nothing: a run whose packages are missing
is refused with `packages_missing`, and the Run tab offers the same install.

```mermaid
sequenceDiagram
    participant A as EditorApp (launch, installPackages)
    participant F as useTestcaseFile and usePackageInstall
    participant H as host.ts (main process)
    participant Q as installQuestion (dialog of the main process)
    participant P as PackagesInstall (packages.ts)
    participant X as Runtime process (session)
    participant I as python -P -m alyvix packages install FILE
    A->>H: runtime.start_run { method: "run" }
    H->>X: run
    X-->>A: refused: packages_missing (through host.ts)
    Note over A: the Run tab offers "Install packages"
    A->>F: install()
    F->>H: runtime.request save { ..., requirements }, when there are changes
    Note over H: OwnedSession.file and .requirements: the saved file and its list
    F->>H: runtime.install_packages { session }
    H->>Q: showMessageBox: the lines of the list, where they come from
    Q-->>H: Install (Cancel: cancelled, nothing starts)
    H->>P: PackagesInstall.start(installCommand(python of the session, file))
    P->>I: spawn, no shell, the file as one argument
    I-->>P: exit code and the last lines of its output
    P-->>H: ended: 0, 1, 2 or cancelled
    H-->>F: null, or packages_not_installed { output }, requirements_invalid, cancelled
    F-->>A: installed
    A->>H: runtime.start_run again: the run that waited
    opt the runtime has loaded the packages of an older list: packages_changed
        A->>H: runtime.close, runtime.start: a new session (startRuntime)
        A->>H: runtime.request load of the file, set_breakpoints
        A->>H: runtime.start_run once more
    end
```

_An install that a refused run asked for, and the run that follows. The window names only its
session: the main process takes the file and the list from the last `load` or `save` of that
session, asks its own question, and starts only the Python of the runtime. An install from the
field goes the same way and starts no run._

- **The question** lists the lines of the list that name a package, and says that the packages
  are downloaded from the internet and that their code runs with the test case. Cancel is the
  answer of Enter and Escape. A list with no package installs nothing and asks nothing.
- **While it runs** the field and the Run tab say "Installing the packages…" with Cancel
  (`runtime.cancel_install`), which ends the command with every process it started. The command
  also ends when its session closes or its window goes away. One install at a time for a
  session (`install_running`).
- **The results.** Exit code 0: installed. 1: "The packages could not be installed", and the last
  40 lines (at most 8 KiB) of what the installer wrote can be opened under the message. 2: the list
  of the file cannot be used. The command has no time limit of Studio: the runtime limits its
  installer itself.
- **A changed list.** The runtime keeps the modules that the code imported, so after the list
  changed a run is refused with `packages_changed`. The window then closes its session, starts a
  new one, which loads the file again and gets the breakpoints, and repeats the run once, without
  a question.

## A recording

The recorder of the runtime turns what the user does in a browser into nodes (section "Recording"
of `spec/session-protocol.md` of the runtime). Studio puts each node on the canvas while the user
works, and the user may change the test case meanwhile.

```mermaid
sequenceDiagram
    participant A as EditorApp and RecordForm
    participant U as useTestcaseRecorder (testcase-record.ts)
    participant N as recordedAction (record-nodes.ts)
    participant E as TestcaseEditor
    participant H as host.ts (main process)
    participant X as Runtime process
    A->>U: start(request, url, waitForUser)
    Note over U: anchorOf: the selected node for "start from the page",<br/>else the last node of the chain from Start
    U->>H: invoke("runtime.request", { method: "record.start", params: { url, screenshots, wait_for_user } })
    Note over H: refuses any other parameter (not_allowed)
    H->>X: record.start
    X-->>U: {}
    loop for each action of the user in the browser
        X--)U: record.action { node, replaces?, parameter? }
        U->>A: measured(last recorded node): its size on the canvas (GraphCanvas.sizeOf)
        Note over U: while the canvas has not measured that node yet,<br/>the event waits, at most 0.4 s, the order is kept
        U->>N: recordedAction(model, place, params, sizeOf)
        N-->>U: commands: add_parameter, add_node, disconnect, connect, move_nodes, add_group or update_group
        U->>E: execute(...commands), then joinSince: one step with the recorded steps just before
    end
    A->>U: stop() (Stop recording)
    U->>H: invoke("runtime.request", { method: "record.stop", params: {} })
    H->>X: record.stop
    X--)U: record.finished { reason }
    U->>N: restMoved(model, place, sizeOf)
    N-->>U: move_nodes, when the nodes after the last recorded node are too close to it
    U->>E: joinSince(the model before the recording)
```

A recorded node starts 80 pixels below the whole node before it (to its right in a horizontal
graph), whatever the height of that node: a Click node with its picture is taller than an Expect
URL node. The canvas knows the sizes, so the recorder asks it; for a graph that the canvas does
not show, a node counts as 240 by 160 pixels. When the recording ends, the nodes that follow the
last recorded node move away only if they lie under it; a node that the user put beside it, or
before it, stays where it is.

_A new recording from the Record button of the top bar. The runtime gives each node an id of the
recording (`rec_1`, ...); `recordedAction` gives it the first free id of the graph (`n4`, ...)
and keeps the pair, because a later event names the old id in `replaces` (more text in the same
field, one more redirect) and then changes the inputs of that node. When the user deleted that
node meanwhile, the event is left out._

```mermaid
sequenceDiagram
    participant A as EditorApp and RunForm
    participant U as useTestcaseRecorder (testcase-record.ts)
    participant R as useTestcaseRun (testcase-run.ts)
    participant X as Runtime process (through host.ts)
    A->>A: Record from here (menu of a node): saves the test case first, as Run does
    A->>U: awaitRun(request with the node as anchor)
    A->>R: start(name, { arguments, secrets, headed: true, until: { graph, node } })
    R->>X: run (runtime.start_run)
    X--)R: node.started, node.finished, span events up to the node
    X--)U: paused { reason: "until" }
    U->>X: record.start { screenshots }
    X--)U: record.action (as above)
    A->>U: stop()
    U->>X: record.stop
    X--)U: record.finished
    U->>X: stop
    X--)R: run.finished (the exit graph ran)
```

_"Record from here": the run brings the browser to the node and waits there, the recording is
done in that browser, and the run is stopped when the recording ends. A `run.finished` without
`paused` before it means that the run did not reach the node, or that the node failed: the status
bar says so, and the run panel says why. The run form is shown only when the test case has
parameters._

- **Where the nodes go.** Each node goes on the execution edge that leaves the last recorded node
  (at first the anchor), one step further along the direction of the graph, as a node dropped on
  that edge. So the nodes that followed the anchor stay connected after the new ones at every
  moment, and are moved further when the new nodes would lie on them. "Record from here and
  replace the rest" leaves them unplugged instead. When the user deletes the last recorded node,
  the next one goes after the last recorded node that is still there, or after the anchor. When
  the graph of the recording is on screen, the canvas selects each new node and brings it to the
  middle.
- **Undo.** One undo takes the whole recording back, with the changes the user made during it.
  While the recording goes on, recorded steps that follow each other are one step, and a change
  of the user is a step of its own, so the undo list keeps the model from before the recording.
- **Changes during a recording.** The canvas, the panels, Undo and Redo work; New, Open, Save,
  Save as and Run are turned off. In "record from here" the test case takes no change while the
  run goes to the node and while its exit graph runs.
- **The settings of the recorder** ([settings.md](settings.md)): `recorder.screenshots` is sent
  with `record.start`; with `recorder.group_by_page` a new group starts at each Go to node and at
  each address reached that does not follow a Go to directly, named by the address.
- **Record at URL** is "Prepare the page before recording" in the form of Record: the runtime waits
  until the user presses "Start recording" in the page, and the nodes go after the selected node.

## A picture, from the recording to the file and back

With `recorder.screenshots`, the runtime takes a picture for each recorded action and names its
file in the `record.action` event. The test case keeps its pictures in
`assets/screenshots/index.json` of the file; a web node names one with `screenshot_id`.

```mermaid
sequenceDiagram
    participant X as Runtime process
    participant H as host.ts (main process)
    participant P as pictures.ts
    participant N as recordedAction (record-nodes.ts)
    participant E as TestcaseEditor
    participant S as useTestcaseScreenshots (screenshots.ts)
    participant F as useTestcaseFile (testcase-file.ts)
    participant A as EditorApp.vue
    X--)H: record.action { node, screenshot: { path, width, height, context, control_rect? } }
    Note over H: adds path to the pictures of the session
    H--)N: the same event, through the session of the window
    N->>E: add_screenshot { id: shot_..., path, ... }, add_node { screenshot_id }
    E-->>S: the new list of screenshots
    S->>H: invoke("runtime.read_picture", { session, path })
    Note over H: refuses a path that the runtime did not name (not_allowed)
    H->>P: pictureAddress(path)
    P-->>S: the PNG as a data address
    Note over S: the node shows a thumbnail, Properties a preview,<br/>the Screenshots tab a row
    F->>H: invoke("runtime.request", { method: "save", params: { ..., screenshots: [{ id, path, context }, { id }] } })
    Note over H: refuses a parameter that the protocol does not have (not_allowed)
    H->>X: save
    X-->>F: { screenshots: the index written in the file }
    F->>E: replaceScreenshots(index): no undo step
    Note over F,X: later: open, then load answers the same index
    S->>H: invoke("runtime.request", { method: "screenshot.read", params: { id } })
    H->>X: screenshot.read
    X-->>H: { path, width, height }
    Note over H: adds path to the pictures of the session
    H-->>S: { path, width, height }
    S->>H: invoke("runtime.read_picture", { session, path })
    H->>P: pictureAddress(path)
    P-->>S: the PNG as a data address
    Note over X,A: a vision node: "Take picture" of the open page in the picture tab, or "Add vision step" while recording
    A->>H: invoke("runtime.request", { method: "capture.screenshot", params: {} })
    H->>X: capture.screenshot
    X-->>H: { path, width, height, context }
    Note over H: adds path to the pictures of the session
    H-->>A: { path, width, height, context }
    A->>E: add_screenshot { path, ... }, update_node { screenshot_id }, remove_screenshot of an unused old one
    A->>N: Add vision step, through addVisionStep of the recorder: the picture for a new vision.object node
    N->>E: add_screenshot { id: shot_..., path, ... }, add_node { screenshot_id }, connect after the last recorded node
```

_A picture of a recording goes into the model with the node that uses it, so one undo takes both
away. At save, a picture the file already has is sent as `{ id }` and a new one with the path of
the recording; the runtime copies the new ones into the file and answers the index, which replaces
the list of the editor without an undo step. A stored picture is read from the file with
`screenshot.read`. A vision node gets a new picture of the open page with `capture.screenshot`,
whose path is named in the same way. The page never reads a file: only the main process does,
and only for a path that the runtime named to the session of that window. The vision commands
(`vision.suggest`, `vision.test`) may name only such a path too._

- **The thumbnail** of a web node shows the part of the picture around `control_rect`, or the
  whole picture when there is none (the pictures of Go to and of an address reached); the
  thumbnail of a vision node is the same cut around the box of its main component. The
  **Preview** in the properties panel and the **Screenshots** tab show the whole picture with the
  control drawn on it.
- **Delete.** A screenshot stays in the test case until the user deletes it in the Screenshots
  tab. When nodes use it, the tab asks first; the delete clears their `screenshot_id` in the same
  undo step.
- **Copy and paste.** A pasted node keeps its `screenshot_id` only when the test case has that
  picture; the ids of new pictures are random, so the picture of another file is never taken.
- **A recovery copy** does not keep the pictures. When a file is restored from a copy, the editor
  takes the index of the file from the runtime (`load`); until it has it, a save sends no
  `screenshots`, and the runtime leaves the pictures of the file as they are.

## Inspecting

The inspector of the runtime finds the locators of an element of the open page and tries them
(section "Inspecting" of `spec/session-protocol.md` of the runtime). Its commands are served only
while a browser is open: in the session states `Recording` and `Paused`.

```mermaid
sequenceDiagram
    participant P as InspectorPanel
    participant I as useTestcaseInspector (testcase-inspector.ts)
    participant H as host.ts (main process)
    participant X as Runtime process
    P->>I: open(url) (Inspect at URL)
    I->>H: invoke("runtime.request", { method: "record.start", params: { url, wait_for_user, screenshots: false } })
    Note over H: refuses any record. or inspect. method or parameter<br/>that is not of the protocol (not_allowed)
    H->>X: record.start
    X-->>I: {} (session state Recording)
    P->>I: setPicking(true)
    I->>X: inspect.start
    X--)I: event inspect.candidates { candidates, rect, properties }
    Note over I: inspectedOf (inspector.ts) checks it, else it is left out
    P->>I: readOutline()
    I->>X: inspect.outline
    X-->>I: { rows, truncated }
    P->>I: pickRow(ref) (a row of the outline)
    I->>X: inspect.pick { ref }
    X-->>I: { candidates, rect, properties }
    P->>I: test(locator) (the chosen locator, after a pause of 300 ms)
    I->>X: inspect.test_locator { locator }
    X-->>I: { count, rects }, and the page highlights the matches
    P->>I: close()
    I->>X: record.stop
    X--)I: event record.finished { reason }
```

_The inspector in "Inspect at URL". Every command goes through `runtime.request` of `host.ts`,
drawn only for the first one. Every answer and event goes through a check of
`inspector.ts` (`inspectedOf`, `outlineOf`, `matchCountOf`) before the panel uses it. In a
recording, or in a run that waits at a node, the same commands work on that browser, without
`record.start` and `record.stop` of the inspector._

- **When it works.** `inspectorAvailability` (`inspector.ts`) reads what the editor already knows:
  the phase of `useTestcaseRecorder` (a recording that started, `Recording`), the browser of
  "Inspect at URL" (`Recording` too), and the run of `useTestcaseRun`, which follows the events
  `paused` and `resumed` (`Paused`). In any other state the tab says why it cannot work.
- **Inspect at URL** is a recording that waits for the user (`wait_for_user`) and takes no
  pictures. The recorder does not follow it, so none of its actions becomes a node, also when
  the user presses "Start recording" in the page. While it is open, New, Open, Save, Run and
  Record are turned off, as in a recording.
- **Pick in the page** sends `inspect.start` and `inspect.stop`. A recording that starts turns
  it off, because `record.start` ends the picking in the runtime; so do the end of a recording
  and the end of a run.
- **Refine** adds `has_text` and `nth` to the locator of the element itself (the innermost one,
  also through frames), and "inside another locator" puts the whole locator as the child
  `locator` of the innermost locator of the other one. The result is checked against the schema
  before it is tried.
- **Use it.** A locator dragged onto a node of the canvas, or onto an input of type `locator` in
  the properties panel, becomes the input `locator` of that node (command `set_input`); the
  command refuses a node without one. "Set on the selected node" does the same with the keyboard.
  "Copy as code" writes the call of `alyvix.web` for a simple locator, such as
  `web.label("Password")`, and the object as a Python literal for any other (inside a frame,
  with a filter or `nth`), to the clipboard of the host.
- **Messages.** `wrong_state`, `browser_not_ready` and `locator_invalid` are short sentences in
  the panel; any other refusal shows the safe message of the runtime.

## Servers and the vault

[servers.md](servers.md#servers-and-the-vault) shows the sign-in through the identity provider and where the
vault sits. This section gives the rules of the main process.

```mermaid
sequenceDiagram
    participant W as ServerSettings (window)
    participant M as ServerProfiles (servers.ts)
    participant C as Session of the servers (Chromium)
    participant S as Alyvix Server
    W->>M: servers.sign_in { profile, token }
    M->>M: the token must match axp_ and 64 hexadecimal digits in lower case (token_invalid)
    M->>C: GET /alpha/v1/{tenant}/testcases?limit=1
    C-->>M: certificate refused: unknown authority (setCertificateVerifyProc)
    M->>M: a new session: Chromium keeps refusals in the old one
    M->>W: a native question with the SHA-256 fingerprint, issuer and subject
    W-->>M: Trust this certificate
    M->>M: servers.json: trusted_certificate of this profile
    M->>C: the same request again
    C->>S: TLS: the certificate has the trusted fingerprint and the host of the profile
    S-->>M: 200 (401: token_refused, 403: forbidden)
    M->>M: vault, scope server:(profile name): url, token, expires_at
    M-->>W: null
```

_A sign-in with a personal access token to a server whose certificate no authority signed. A
server with a certificate of a known authority goes straight to the request._

- **Profiles.** `servers.json` in the user data folder:
  `{ "format": 1, "profiles": [{ "name", "url", "tenant", "method", "trusted_certificate"? }] }`.
  A name is 1 to 64 characters with no space at the ends, and a tenant has no slash; the address is `https://`,
  or `http://` for `127.0.0.1`, `[::1]` and `localhost`, with no user, query or fragment. A new
  address or way to sign in signs the profile out; a new address also drops the trust. A file that
  is not valid is never overwritten: Studio says so (`servers_file_invalid`) until it is corrected.
  A profile is removed only after a native question of the main process.
- **Tokens.** In the vault under `server:<profile name>`, with the address they were made for:
  a token is used only for that address and only before its end (`expires_at`, from the ID
  token). There is no refresh token: when the token ends, the profile shows "Not signed in".
- **The identity provider.** `GET /alpha/v1/sign-in` of the server gives the issuer and the client
  id. Discovery must name the same issuer and support PKCE with S256. Studio listens on
  `127.0.0.1` with a port the system chooses, opens the authorisation address in the browser of the
  system (`shell.openExternal`), takes only a callback with the right `state`, and exchanges the
  code with its verifier. It waits five minutes at most; Cancel ends the wait. The ID token is the
  bearer token, because its audience is the client id that the server checks.
- **Requests.** Every request goes through one session of Electron (`session.fromPartition`, in
  memory), with no redirect, 30 seconds at most, and an answer of at most 1 MiB. A failure that is
  not a refused certificate is `server_unreachable`; the details go to the log of the main process,
  never the token.
- **The vault.** `vault.json` in the user data folder, written with mode 0600 and replaced at once
  (`writeAtomically`):
  `{ "format": 1, "protection": "system", "data" }` (the entries encrypted by `safeStorage`), or
  `{ "format": 1, "protection": "passphrase", "key": { "algorithm": "argon2id", "memory_kib",
"passes", "parallelism", "salt" }, "nonce", "data" }` (AES-256-GCM, the tag at the end of
  `data`). Its state for the window is `system`, `new` (a passphrase must be chosen, at least 12
  characters, typed twice in the window), `locked` or `open`. A wrong passphrase is `wrong_passphrase`; a file that is not a
  vault is `vault_unreadable` and is kept until the user deletes the vault, after a native
  question. Deleting the vault signs every profile out.

### The test cases of a server

`ServerCopies` (`main/server-testcases.ts`) keeps the test case of a server that each window has
open, with a copy of its file in `server-copies` of the user data folder (emptied at each start).
The runtime loads and saves that copy like a file the user chose; the main process sends it to the
server. The requests go through `ServerProfiles.callTenant`, which adds the token of the profile.

```mermaid
sequenceDiagram
    participant E as Editor (testcase-file.ts)
    participant R as Runtime session
    participant M as ServerCopies (main process)
    participant S as Alyvix Server
    E->>M: servers.open_testcase { profile, testcaseId, edit: true }
    M->>S: GET testcases/{id} (head revision, lease)
    M->>S: PUT testcases/{id}/lease { holder, client_id }
    S-->>M: 200, or 409 lease_held: the editor offers "Open read-only"
    M->>S: GET testcases/{id}/revisions/{head}/archive
    M-->>E: the copy: its path, the test case, editing
    E->>R: load { path of the copy }
    loop every 60 seconds while it is open
        M->>S: PUT testcases/{id}/lease
    end
    E->>R: save { path of the copy, ... }
    E->>M: servers.save_testcase { onTop: false }
    M->>S: PUT testcases/{id}/head, If-Match: the hash of the revision it is based on
    alt nobody saved in the meantime
        S-->>M: 200, the new revision: the next save is based on it
    else somebody else saved
        S-->>M: 412 head_changed
        M->>S: GET testcases/{id}: who saved the head, and when
        M-->>E: head_changed { savedBy, savedAt }
        Note over E: the user chooses: compare, mine on top,<br/>open theirs, mine on this computer, or later
        opt Compare
            E->>M: servers.newer_graph
            M->>S: GET testcases/{id}/revisions/{newer}/graph
            M-->>E: { testcase, layout } of their revision
            Note over E: theirs next to mine, read-only,<br/>with the nodes that differ marked
        end
        E->>M: mine on top: servers.save_testcase { onTop: true }
        M->>S: PUT testcases/{id}/head, If-Match: the hash of their revision
    end
    E->>M: servers.close_testcase (another test case, or the window closes)
    M->>S: DELETE testcases/{id}/lease?client_id=...
```

_Open for edit, save, and the conflict. "Open theirs" downloads the head again and keeps the
lease; "mine on this computer" is Save as, after which the test case is a file and its lease ends.
The compare reads only; its canvases take no change._

```mermaid
sequenceDiagram
    participant D as ServerSaveDialog (window)
    participant M as ServerCopies (main process)
    participant S as Alyvix Server
    D->>M: servers.create_testcase { profile, name, path }
    M->>S: POST testcases?name=
    S-->>M: 409 testcase_exists
    M-->>D: testcase_exists (the window adds the identity of the file it wrote)
    D->>M: servers.testcases { profile }
    M-->>D: the list: the test case with that id, its name, head and lease
    Note over D: rename it on the server, save as a new test case,<br/>or keep the name of the server
    alt Save as a new test case
        D->>M: servers.create_testcase (the file saved with new_identity)
    else Rename, or keep the name
        D->>M: servers.save_as_revision { profile, testcaseId, headId, path, name? }
        M->>S: GET testcases/{id}: the head is still headId (else head_changed)
        M->>S: PUT testcases/{id}/lease (409 lease_held: nothing is saved)
        M->>S: PATCH testcases/{id} { name } (only to rename)
        M->>S: PUT testcases/{id}/head, If-Match: the hash of headId
        S-->>M: 200, the new revision, the window works on that test case
    end
```

_The three choices when the file is already on the server under another name. The window shows
who saved the head and when before the user chooses; a failure after the lease was taken
releases it._

- **The list.** `GET testcases` gives each test case with its head revision and its lease, one
  request per page; `GET schedules` gives its runs. An item without `head` and `lease` is refused
  (`server_answer_invalid`). A user whose role does not show schedules (the server answers 403)
  sees no runs, and the save dialog says so.
- **Refusals.** 401 means that the token is missing, not valid or expired: `signed_out`, "sign in
  again in Settings, Servers". 403 means that the role of the user, or the tenants they belong
  to, do not allow the request: `forbidden`, "ask the administrator of the server".
- **A first save.** `servers.new_copy` gives a new file of the window; the runtime saves the test
  case into it (with `new_identity` for "Save as a new test case" after `testcase_exists`), and
  `servers.create_testcase` sends it with `POST testcases?name=`. The name is 1 to 100 characters
  without `/`, `\` or a control character. The window then works on that test case, with its lease.
- **A file the server already has.** `testcase_exists` says neither the id nor the name, so the
  window looks for the identity of the file it wrote in the list. When the test case is not in the
  list (the identity belongs to a test case the user cannot see), only "Save as a new test case" is
  offered. A name that another test case uses stays `name_taken`.
- **Saves.** `PUT testcases/{id}/head` with `If-Match`, the content hash of the revision the copy
  is based on. A test case opened read-only is never sent (`read_only`).
- **The lease.** Taken when a test case opens for edit, renewed every 60 seconds (the server keeps
  it two minutes), released when the window opens another test case or closes. The holder that
  other users see is "user on computer", from the operating system. A failed renewal is only
  logged: the lease is advice, the `If-Match` check of a save is the guarantee. When the application
  quits it releases the leases of all its windows first, and waits three seconds at most for the
  servers. A lease that Studio could not release, because it crashed or the server did not answer,
  ends by itself after two minutes.
- **Enabled for execution.** The oldest schedule of the test case: `PUT schedules/{id}` changes
  `enabled` and `interval_minutes` and keeps everything else; without one, turning it on makes a
  schedule with `POST schedules`. The warnings of the server are shown after the save.
- **The warnings at each save.** The server says what may go wrong with the runs of a schedule
  (a browser that no runner has, for one) in the answer to `POST` and `PUT schedules`, and to
  `GET schedules/{id}`, which changes nothing. After each save of a test case (`saveTestcase`,
  `saveAsRevision`), each enabled schedule of the test case is read with `GET schedules/{id}`, so
  a change that another user makes to the schedule at the same time is never overwritten; a
  schedule that was deleted meanwhile (404) is left out. The answer of the save carries the
  warnings in `runCheck`, or the reason when the server could not be asked; the save itself is done
  either way. The window shows them in the save dialog and in the status bar.
- **Limits.** A test case file is at most 64 MiB, both ways, and has five minutes; the graph of a
  revision for the compare is at most 32 MiB and has five minutes; any other JSON answer is at most
  1 MiB and has 30 seconds. A list stops after 200 pages of 500.

### The runs of a test case of a server

**Runs on the server** (next to the name of the server, for a test case of a server) opens
`ServerRunsDialog`: the runs of the test case, the newest first, **Run once** and **Verify on the
server**.

```mermaid
sequenceDiagram
    participant D as ServerRunsDialog (window)
    participant F as testcase-file.ts (window)
    participant M as ServerCopies (main process)
    participant S as Alyvix Server
    participant R as Runtime session
    D->>M: servers.runs { offset: 0 }
    M->>S: GET runs?testcase_id={id}&limit=50&offset=0
    S-->>M: the runs, next_offset when there are more
    M-->>D: ServerRunPage: the rows, nextOffset
    D->>F: openServerRun(runId)
    F->>M: servers.open_run { runId }
    M->>S: GET runs/{run id}/report, Accept: application/vnd.alyvix.report+zip
    S-->>M: the report file, streamed (at most 64 MiB)
    M->>M: write server-copies/{random}/run.report.alyvix, allow it for load
    M-->>F: the path of that file
    F->>R: load { path }
    R-->>F: the report, read into memory
    Note over F: the report player opens over the editor
    F->>M: servers.close_run (Close the report)
    M->>M: remove the folder of the file
```

_Opening a run. The name in `Content-Disposition` is not used: the main process names the file.
The runtime reads the whole report when it loads it, so the file can go as soon as the report
closes. When the answer is not a report file, or the runtime does not load it as a report, the
file is removed and the editor loads its test case again._

```mermaid
sequenceDiagram
    participant U as User
    participant D as ServerRunsDialog (window)
    participant F as testcase-file.ts (window)
    participant M as ServerCopies (main process)
    participant S as Alyvix Server
    U->>D: Run once on the server, or Verify on the server
    opt the test case has changes that are not on the server
        D->>U: Save to the server and run (or verify), the revision of the server, or Cancel
        U->>D: Save to the server and run (or verify)
        D->>M: servers.save_testcase { onTop: false } (the usual save)
    end
    D->>M: servers.locations
    M->>S: GET locations
    S-->>M: the labels of the places of the tenant
    M-->>D: the labels
    opt more than one place
        D->>U: where should it run?
        U->>D: a label, Run here
    end
    D->>M: servers.run_once { location? }
    M->>S: POST testcases/{id}/run-now, body {} or { location }
    S-->>M: 202 { request_id }
    M-->>D: the request id
    loop every 3 seconds while queued or running, and the dialog is open
        D->>M: servers.run_request { requestId }
        M->>S: GET run-requests/{request id}
        S-->>M: { state, run_id, reason }
        M-->>D: ServerRunRequest, shown in words
    end
    D->>M: servers.runs { offset: 0 } (the list again)
    alt Verify, and the run is stored (finished with a run id)
        D->>F: openServerRun(runId, "vision")
        Note over F: the report player opens over the editor, with the list Vision in front
    else Run once, and the run is stored (finished with a run id)
        U->>D: Open the run
    else a run that did not start or was not stored
        D->>U: why, that there is no report to open, and what to fix before running again
    end
```

_Run once and Verify. The server runs its head revision; changes that are only in Studio are not
part of the run unless the user saves them first. A save that ends in a conflict closes the dialog
and shows the usual question. Verify is the same request: only the end differs, as its stored run
opens by itself with the vision nodes in front. A run that did not start or was not stored is said
in the same words as for Run once; a run stored without a run id in the answer is found in the
list._

- **The list.** Pages of 50 with `limit` and `offset`; **Show older runs** reads the next page.
  Each row shows when the run started (in the time of the user's computer), how it ended, who
  started it (its schedule, Run once, or an upload of a run made elsewhere), how long it took, and
  its error. A run that could not start (the server gives it no `runtime_version`) has no report:
  its row says so, and to fix its error on the server before running again, instead of offering
  **Open**.
- **The report file.** A random folder in `server-copies` of the user data folder; it is removed
  when the report closes, when another run opens, when the window closes or opens another test
  case, and at the next start. Studio checks `Content-Length` first and stops reading past 64 MiB
  (`report_too_large`).
- **Following a request.** Every request has 10 seconds. When the server cannot be reached or
  fails, the dialog says that the state is unknown and asks again; the request goes on on the
  server. Closing the dialog stops the questions, not the run.
- **Refusals.** Each has its own sentence: 401 sign in again, 403 the role (reading runs needs
  viewer, Run once needs editor), `not_found` (the run is gone), `report_missing`,
  `report_too_large`, `report_timeout`, `request_unknown` (the server forgot the request; the list
  shows whether the run was stored), `testcase_unavailable`, `location_unknown`, `queue_full`.
  The sentences of the server are shown as they are.

## The runtime process

`RuntimeProcess` (`main/runtime/process.ts`) owns one runtime process and speaks the session
protocol of the Alyvix specification with it. A session belongs to the window that started it.

```mermaid
stateDiagram-v2
    [*] --> open: RuntimeProcess.start
    open --> closing: close() sends shutdown
    open --> broken: no answer in time, or bytes that are not of the protocol
    open --> ended: the process ended by itself (process_ended)
    closing --> ended: the process ended, or was killed after the time limit (closed_by_host)
    broken --> ended: the process tree was killed (connection_lost)
    ended --> [*]
```

_The states of `RuntimeProcess`. The word in brackets is the reason that `RuntimeSession.onClosed`
gets._

- **Where the runtime is.** The setting `runtime.python` ([settings.md](settings.md)) holds the
  full path of the Python interpreter of an environment where the `alyvix` package is installed;
  when it is empty, the environment variable `ALYVIX_STUDIO_PYTHON` does, for development and
  tests, and without it the private Python of an installed Studio (`resources/python`, see
  [installers.md](installers.md)). Studio starts
  `<that interpreter> -P -m alyvix session --stdio --verbose`, without a shell; `-P` keeps the folder Studio was started in out of the places where Python
  looks for modules. When the setting changes, the editor closes its runtime and starts the new
  one. The browser of the offline installer is inside its private Python, where the runtime finds
  it by itself; Studio passes nothing for it.
- **The browser of web pages** of the private Python of the standard installer is checked once
  for each Studio process, and downloaded when it is missing, by `browser.ts` with the commands
  of the runtime; see [installers.md](installers.md), "The browser".
- **Updates.** An installed Studio looks for a newer version once after its windows open
  (`updates.ts`); see [installers.md](installers.md), "Updates". On "Restart and update" the main
  process first asks every window to write its recovery copy now (`keepAllCopies` in `host.ts`,
  channel `recovery.keep_requested`, answer `recovery.kept`, at most 3 seconds); then the windows
  close without asking about unsaved changes (`asksBeforeClosing` in `main.ts`), and their
  recovery copies offer them again at the next start.
- **Time limits.** A command without an answer for 60 seconds means a runtime that hangs: the
  command fails with `runtime_timeout` and the process is ended. `shutdown` has 10 seconds.
- **Ending a process ends what it started**, the browsers too. On Windows this is done with the
  system tool `taskkill`, because Node.js can end one process only; elsewhere the runtime leads a
  process group and the group gets the signal.
- **When things end.** Closing the window closes its sessions. Before the application quits, every
  runtime is closed, once no window has unsaved changes left (see "Unsaved changes" above).
- **When Studio cannot start** (for example, its settings folder cannot be written), it says so
  in a dialog, writes the details to its standard error and its log ("The log file" below) and
  ends.
- **What the runtime writes on its standard error** (its technical log, because of `--verbose`)
  is read line by line and goes to the standard error of Studio and to its log, each line after
  `runtime <process id>:`; it is never read as part of the protocol.
- **A message from the runtime** is accepted only when it is a result, an error or an event of
  JSON-RPC 2.0 and at most 64 MiB long. Anything else breaks the session.
- **Without a window**, the tool server starts one `RuntimeProcess` the same way, and ends it
  when it ends itself. It is a second built module, `dist/main/tool-server.js`, that the Studio
  program runs as plain Node.js; `alyvix-studio --mcp` starts it that way
  ([tool-server.md](tool-server.md)).

## The log file

The window and the tool server keep a log file, for the user to give to support when something
goes wrong (`log-file.ts`). Nothing reads it but the user: Studio sends it nowhere.

- **Where.** `studio.log` in the folder `logs` of the user data folder, and on macOS in
  `~/Library/Logs/Alyvix Studio` (see the table of [installers.md](installers.md), "Where
  everything is"); a user data folder given with `--user-data-dir` has the log
  inside it on every system (`logFolder` in `user-data.ts`, `app.getPath("logs")` of the window).
  **Settings, Log, Open the log folder** shows the folder in the file manager of the system
  (`logs.open_folder`); when the system cannot, the sentence under the button names the folder.
- **How big.** Two files at most: when `studio.log` reaches 5 MB it becomes `studio.old.log`, in
  the place of the one before. A record longer than 8 KiB is cut and ends with `[cut]`, so that one
  traceback or the output of a test cannot fill the file.
- **What is in it.** Every line starts with the time (ISO 8601, UTC) and the id of the Studio
  process. The first line of each start says which Studio runs (version, window or tool server)
  and the system and its architecture, nothing else about the computer or the user. Then
  everything the process writes on its standard error, which it still writes there too: the
  errors of the main process, and the lines of each runtime after `runtime <process id>:`, with
  the version of that runtime when it starts and its exit code when it ends. **The lines of the
  runtime can hold the addresses and texts of the pages that a test case visits.** The file stays
  on this computer, in the profile of the user (mode 0600 in a folder of mode 0700 elsewhere than
  on Windows).
- **What is never in it.** Tokens, passwords and keys: a record loses the user and password of
  an address (`https://***@host`), the value after `Bearer` or `Basic`, and the value of a
  `token`, `password`, `secret` or `api_key` written as `name=value` or `"name": "value"`. A JSON
  text that cannot be read (the settings file, the answer of a server) is not quoted: the error
  says only that the text is not valid JSON. The main process never logs the content of the
  settings file, of the vault or of the answers of servers.
- **Two processes, one file.** The window and a tool server can write at the same time. Each
  record is one append to the file, so records never mix. Each process looks at the size of the
  file at its first record and then after every 64 KiB it wrote. Only the process that makes the
  folder `studio.log.turning` (making a folder that exists fails on every system) turns a full
  file into the older one, and it looks at the size again first: the other process cannot turn
  the new small file over the full one. A lock folder older than 30 seconds was left by a process
  that ended while it turned the file, and is taken over.
- **A log that cannot be written** (a full disk, a folder without the right to write) never stops
  Studio: the process says it once on its standard error, not through the log, and goes on.
  The records are written in the background; a process that ends because of an error, and the
  window at a normal quit (after it has ended its runtimes), wait up to 2 seconds for their last
  records. On Linux the command `alyvix-studio` adds the sentence it says when the program ends
  on an error, such as a sandbox that cannot start ([installers.md](installers.md)).

## What of HostBridge works today

| Part           | State                                                                                                                                                                                                                                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capabilities` | Local files, a local runtime and the IDE of the settings                                                                                                                                                                                                                                                                         |
| `testCases`    | Open and save dialogs, the dialog of a script to import, the files dropped on the window, file names, the question before changes are lost                                                                                                                                                                                       |
| `runtime`      | Sessions, commands, events, runs and debug runs with typed or kept secrets and chosen files, recordings, the inspector, the pictures that the runtime wrote, the code in the IDE, the install of the Python packages                                                                                                             |
| `settings`     | Read, write, changes: the settings file of [settings.md](settings.md)                                                                                                                                                                                                                                                            |
| `clipboard`    | Plain text of the clipboard of the system                                                                                                                                                                                                                                                                                        |
| `recovery`     | The recovery copies of this section                                                                                                                                                                                                                                                                                              |
| `secrets`      | The vault: store, ask, remove the secrets of the parameters of a test case; its state, the passphrase, its deletion                                                                                                                                                                                                              |
| `servers`      | The profiles, sign-in with a token or at the identity provider, sign-out, the trust of a certificate; the test cases of a server: list, open with the editing lease or read-only, create, save, rename, the graph of a newer revision, runs on or off; its runs, the report of a run, Run once (also for Verify) and its request |

## Running it

```sh
npm start
```

builds the three parts into `apps/desktop/dist` and starts the application. Without a runtime
location the window says where to set it: in its settings view, or in the settings file.

```sh
npm run test:e2e
```

builds the application and runs the tests of `apps/desktop/e2e` against it. Every start of the
application in these tests has a user data folder of its own (`--user-data-dir`), so the tests
never read or change the settings of the person who runs them. The tests that need a real runtime
are skipped when `ALYVIX_STUDIO_PYTHON` is not set. The workflow sets it: it installs the runtime
of the submodule `alyvix-alpha`, at the commit that this repository pins, in a Python environment
of its own with its browser, so there every test runs, on the three systems. The tests answer the
dialogs of the main process by replacing the functions of Electron that show them, from inside
the main process (`answerDialogs`); the window has no such way.

The test files run one at a time: two applications at once would share the screen, the keyboard
focus and the clipboard of the system, and some tests measure frames. The canvas tests open a
window 1 632 pixels wide. On Windows and on Linux the screen must be that wide (the workflow sets
its size); on macOS the windows of the tests grow past the screen, which the application lets a
program do (`enableLargerThanScreen`). The workflow runs the tests on Linux, Windows and macOS.
Its machines are shared and have no graphics processor, so with the variable `CI` set the frame
limits of the tests are three times wider (`packages/editor-ui/e2e/budget.ts`).
A push to a branch named `repeat/...` runs the tests five times on two machines of each system
(`.github/workflows/e2e-repeat.yml`): the way to find a test that fails only sometimes.

On macOS the keys of the editor have Command where the other systems have Control
(`packages/editor-ui/src/platform.ts`), and the tests press the key of the system they run on.
No key opens a context menu there (Shift+F10 and the menu key do it on the other systems), so
the mouse opens it.

### The check with a real server

`apps/desktop/e2e/real-server.test.ts` checks the whole way of a user with the real products: the
built application, the runtime of `ALYVIX_STUDIO_PYTHON`, and an Alyvix Server in containers with
a runner. It runs in the workflow "Containers" of the repository `alyvix/alyvix-server` (job "End
to end with Studio"), which builds the images, starts them with
`packaging/container/check/end-to-end.sh` and gives the test these variables; without them the
test is skipped:

| Variable                      | What it is                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ALYVIX_E2E_SERVER`           | The address of the server                                                                                                                  |
| `ALYVIX_E2E_TENANT`           | The tenant of the test                                                                                                                     |
| `ALYVIX_E2E_TOKEN_FILE`       | A file with a personal access token of the role editor of the tenant                                                                       |
| `ALYVIX_E2E_CERTIFICATE_FILE` | The certificate that the server shows, which Studio asks to trust                                                                          |
| `ALYVIX_E2E_SITE`             | The page to record, at an address that the runner of the tenant opens too                                                                  |
| `ALYVIX_E2E_RUNNER_ID`        | Optional: the runner that must run the schedule                                                                                            |
| `ALYVIX_E2E_COLLECTOR_FILE`   | Optional: the file where the OpenTelemetry collector of the tenant writes                                                                  |
| `ALYVIX_E2E_EVIDENCE_DIR`     | Optional: where a failed step leaves pictures, the nodes it read and a copy of the test case                                               |
| `ALYVIX_E2E_PACKAGE`          | Optional: `name==version` of a package of the allow list, which the runner installs from its index; without it steps 12 and 13 are skipped |

The recorder takes only what a user does, so the test records the page with the pointer and the
keyboard of the system, through `xdotool` on X11: it runs on Linux, under `xvfb-run`. Each step
needs the one before; after a failed step the next ones are skipped, and the message names the
step and the alerts that the window showed. To run it by hand against a deployment of your own,
set the variables, build the application (`npm run build`) and run
`npx vitest run --config vitest.e2e.config.ts apps/desktop/e2e/real-server.test.ts`; the
documentation of the server (`docs/containers.md`, "The check with Studio") shows how to start the
deployment of the check.

```mermaid
flowchart TB
  subgraph here["The machine of the test"]
    profile["1. Profile: trust the certificate, sign in with the token"]
    record["2. Record: type a name, click Send the order"]
    edit["3. Edit: name the node of the click, measure send_order, video always"]
    local["4. Run on this computer, replay the report"]
    upload["6. alyvix run --server: upload"]
  end
  subgraph server["Alyvix Server and its runner"]
    save["5. Save to the server, schedule every minute"]
    once["7. Run once on the runner"]
    scheduled["8. Scheduled run, measure in the collector"]
    replay["9. Replay of the scheduled run, with its video"]
    revision["10. New revision: new name in the next run, old name in the old run"]
    triggers["11. The list of the runs: three triggers"]
    refused["12. A package not on the allow list: the save is refused"]
    allowed["13. A package of the allow list: run once on the runner"]
    firefox["14. Set to Firefox: warned at the save, run once does not start"]
  end
  profile -->|"signed-in profile"| record
  record -->|"recorded nodes"| edit
  edit -->|"test case file"| local
  local -->|"file saved by Run"| save
  save -->|"revision 1 on the server"| upload
  upload -->|"run with trigger upload"| once
  once -->|"run with trigger manual"| scheduled
  scheduled -->|"run with trigger schedule"| replay
  replay -->|"node titles of revision 1"| revision
  revision -->|"revision 2 and its run"| triggers
  triggers -->|"a test case with a code node opened from a file"| refused
  refused -->|"the sentence of the server"| allowed
  allowed -->|"the file saved by Run, opened again"| firefox
```

The steps in the order of the test. The upload comes after the save to the server: the server
takes a run only of a test case that it has. Steps 12 and 13 open test cases whose code node
imports a package: the server refuses the one whose package is not on the allow list of the
tenant, and the runner installs the other one from its package index before it runs it. Step 14
sets the browser engine of the recorded test case to Firefox in its settings and saves it as a new
test case with a schedule: the runner of the check has Chromium only, so the save dialog shows the
warning of the server that names Firefox, and Run once does not start, with the same sentence.

## The look of the window

The window uses `packages/theme`: Carbon 10 (`carbon-components`) with the tokens, the `light`
and `dark` classes and the component overrides of the Alyvix module for NetEye, accent `#0A9D81`,
and the IBM Plex fonts as files of the application. The editor puts the class of the theme of the
settings on the body of the page; with `system` it follows the operating system. The main process
sets `nativeTheme.themeSource` to the same value, so the frame of the window follows too. The
forms are Carbon components of `@carbon/vue`, and every sentence comes from
`packages/editor-ui/src/i18n/en.json` through `i18next`.

The window opens at 1280 x 800 pixels and cannot be made smaller than 800 x 600 (`openWindow` in
`main.ts`): below that the bar, the panels and the canvas no longer fit. The status bar is never
wider than the window: a long sentence there, such as a warning of the server, wraps on more
lines and stays whole.

Not tried yet: Linux and macOS.
