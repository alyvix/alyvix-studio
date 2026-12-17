# HostBridge and the local companion

## HostBridge

The editor (`packages/editor-ui`) is the same code in every place it runs. It never opens a file,
starts a process, calls a server or reads a secret by itself. It asks its **host** through one
interface, `HostBridge`, defined in
[`packages/editor-ui/src/host/host-bridge.ts`](../packages/editor-ui/src/host/host-bridge.ts).

```mermaid
flowchart LR
    UI["editor-ui"]
    HB["HostBridge (interface)"]
    subgraph hosts ["Implementations"]
        DESK["Desktop application: calls to its main process"]
        WEB["Web host: server API and local companion (later)"]
        IDE["IDE extension: extension API (later)"]
    end
    RT["Alyvix runtime process"]
    SRV["Alyvix Server"]
    PRV["Provider of an assistant"]
    UI -->|"testCases, runtime, settings, clipboard, recovery, secrets, servers, assistant"| HB
    DESK -->|"implements"| HB
    WEB -->|"implements"| HB
    IDE -->|"implements"| HB
    DESK -->|"session protocol on standard input and output"| RT
    WEB -->|"session protocol through the companion"| RT
    DESK -->|"HTTPS with the token of the profile"| SRV
    WEB -->|"HTTPS"| SRV
    DESK -.->|"requests of the assistant panel (none set up yet)"| PRV
```

_The editor depends only on the interface. Each host implements it with what it has. The dotted
arrow is not built yet: the desktop host has no assistant to offer so far._

| Part           | What the editor can ask                                                                                                                                                                                                                                           |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capabilities` | Whether files of this machine, a runtime, an IDE and assistants are available; the editor hides what is not                                                                                                                                                       |
| `testCases`    | Choose a file to open or save, or a script to import; the location of a dropped file; the file the window was opened for; the name of a location; ask before unsaved changes are lost                                                                             |
| `runtime`      | Start a session with a runtime process; which interpreter a session gets, and why; pair with the companion when the host needs one; open the code in the IDE of the user and be told when a code file changes there; install the Python packages of the test case |
| `settings`     | Read and write the settings of the user by dotted name (null: the default); be told of changes                                                                                                                                                                    |
| `clipboard`    | Read and write the plain text of the clipboard of the system: copy, cut and paste of nodes                                                                                                                                                                        |
| `recovery`     | Keep a copy of unsaved changes, at once when the host asks before a restart; find the copy a crash left; discard it once it is used                                                                                                                               |
| `secrets`      | Store a secret, ask whether it exists, remove it; the state of the vault, its passphrase, its deletion. **There is no method to read one**                                                                                                                        |
| `servers`      | List, save and remove the profiles; sign in (with a token, or at the identity provider) and out; take back the trust of a certificate; list, open, create and save the test cases of a server; turn their runs on or off                                          |
| `assistant`    | The models of assistants that the user set up; one request to an assistant, whose answer comes as events and which can be cancelled                                                                                                                               |

Rules that every implementation follows:

- **Secrets stay in the host.** The editor names a stored secret with a `SecretKey` and never
  gets its value. `RuntimeSession.start` takes, for each secret parameter, either such a key or
  the value the user typed for this run only (`{ value }`, a `RunSecret`); the host puts the
  values into the `run` or `debug` command itself. The editor keeps no typed value after the
  call. The editor stores the secrets of a test case under `parameterScope(testcase id)`; the
  tokens of the servers are in the same vault, but the editor can never name them. A vault that
  needs a passphrase answers `vault_locked` until `unlock` was called (`state()` says which).
- **Tokens stay in the host.** `servers.signIn(profile, token?)` takes a typed personal access
  token once and keeps it; a profile shows only whether it is signed in.
- **The test cases of a server are a closed list of operations.** The editor names a profile and
  the id of a test case, never an address, a method or a path of the API: `testcases`,
  `openTestcase(profile, id, edit)`, `newCopy`, `createTestcase(profile, name, path)`,
  `saveTestcase(onTop)`, `saveAsRevision(profile, id, headId, path, name?)`, `newerGraph`,
  `setExecution`, `closeTestcase`. The host keeps one test case of a server per window.
  `openTestcase` downloads its head revision into a copy that the host chose, and `newCopy` gives
  such a file for a first save; the runtime loads and saves that copy like any file, and
  `createTestcase`, `saveTestcase` and `saveAsRevision` send it to the server. With `edit` the
  host takes the editing lease and renews it until `closeTestcase`, or until the window closes.
  Refusals: `signed_out` (the token is missing, not valid or expired: sign in again), `forbidden`
  (the role does not allow it: ask the administrator of the server), `lease_held` (another user
  edits it: open it read-only), `read_only` (a save of a test case opened read-only),
  `name_taken`, `testcase_exists` (the server has the identity of the file: save with
  `new_identity`, or as a revision of that test case), and `head_changed` with `data.savedAt` and
  `data.savedBy` (somebody else saved after the revision the copy is based on: `saveTestcase(true)`
  saves on top of it). The answer of `saveTestcase` and `saveAsRevision` of a test case that an
  enabled schedule runs has `runCheck`: the warnings of the server about the runs of the revision
  just saved, or the `reason` why the host could not ask.
- **A file the server already has goes on top of its head.** `saveAsRevision` takes the editing
  lease of that test case, renames it first when `name` is given, and saves the copy as a new
  revision only when the head is still `headId`. The window then works on that test case.
- **The compare reads only.** `newerGraph` gives the testcase and the layout of the newer revision
  that the last `head_changed` named (`no_newer_revision` without one); the editor draws them on
  a canvas that takes no change.
- **The runs of the open test case.** `runs(offset)` gives a page of its runs, the newest first,
  with `nextOffset` when there are more. `openRun(runId)` downloads the report of a run into a
  file that the host chose and gives its path, which the runtime loads like a report file;
  `closeRun` removes that file (the host also removes it when the window closes).
  `locations()` gives the places of the tenant, `runOnce(location?)` asks the server to run its
  head revision once and gives the id of the request, and `runRequest(id)` says where that
  request is: `queued`, `running`, `finished`, `not_started` or `not_stored`, with `runId` and
  `reason` when the server gives them. Refusals besides `signed_out` and `forbidden`: `not_found`
  (the run is gone), `report_missing`, `report_too_large`, `report_timeout`, `request_unknown`,
  `testcase_unavailable`, `location_unknown`, `queue_full`, with the sentence of the server.
- **The host decides where a run writes.** `RuntimeSession.start` is the only way to start a run:
  `request` refuses `run` and `debug`, and `start` takes only the parameters of a run that are
  the window's own (`testcase_name`, `trigger`, `arguments`, `headed`, `until`,
  `until_before`, `store_screenshots`); any other one, such as `secrets` or `report_dir`, is refused
  (`not_allowed`). The host adds `secrets` and `report_dir` itself.
- **A session speaks the session protocol** of the Alyvix specification unchanged. `request` and
  `onEvent` carry its commands and events; the host only moves them. One event is the host's
  own: `host.ide_not_opened` (`IDE_NOT_OPENED_EVENT`), after `debug.attach`, when the host could
  not bring the IDE of the user to the line where the code stopped.
- **The host brings the IDE to a breakpoint in the code.** The host chooses the folder where
  the runtime writes the code of a debug run and adds it to `debug` (`workspace`); the editor
  never names it. At `debug.attach` the host opens the file in the IDE of the settings.
- **The IDE belongs to a session.** `RuntimeSession.openInIde` gives the code files of the test
  case, the file to open and a line, never a folder. The host writes the code into the folder of
  the test case of that session (it must be saved) and opens the IDE of the settings there.
  `onCodeChanged` then gives each code file that the user saves in that folder; the editor takes
  it as a typed change, and the last writer wins.
- **The host installs the Python packages, after it asked.** `RuntimeSession.installPackages`
  names nothing but its session: the host installs the list (`requirements.txt`) of the file
  that the session loaded or saved last, only after its own question to the user, with the
  command of the runtime for it. The editor never gives a command, a list or a path.
  `cancelInstall` ends an install that is going on. A refusal is a `HostError`: `cancelled`,
  `not_saved`, `install_running`, `requirements_invalid`, or `packages_not_installed` with the
  last lines of the installer in `data.output`.
- **The editor names only locations its host gave it.** A path for `load`, `convert`, `save` or
  `capture.report` comes from `pickToOpen`, `pickScript`, `pickToSave`, `droppedFile` or
  `givenFile`, or is the report of the last run or of a run of a server that the host wrote; the desktop host refuses any
  other one (`not_allowed`). `droppedFile` takes the `File` of a drop and gives null for a file
  that has no path on the machine, such as one that the page made itself. `givenFile` gives the
  file that the user opened with Studio (a double click, **Open with**, or an argument of
  `alyvix-studio`), once: a second call gives null. A `load` of a test case of Alyvix 4 is
  refused with `alyvix4_file`.
- **`browser`** (optional) gets the browser of web pages ready before a recording, the
  inspector or a run of a test case with web nodes: `ensure` resolves once it is there, after a
  download when it was missing, and rejects with `browser_not_ready` and `data.reason`
  (`no_network`, `proxy`, `disk_full`, `stalled`, `failed`, `cancelled`); `onState` tells how the
  check or the download goes, `cancel` ends it. One check or download serves every window. The
  editor guards its session with it (`useBrowserReady`); a host without it lets every action go.
- **`updates`** (optional) is the notice of a newer version of the program, the same in every
  window: `current` gives it (null when there is none, or after "Later"), `onNotice` tells when it
  comes or goes, `install` restarts the program on a downloaded version (mode `install`),
  `openReleasePage` opens the page of the release in the browser of the system (mode `notify`),
  and `later` hides it until the next start. `UpdateNotice.vue` shows it; a host without it shows
  no notice and no setting `updates.check`.
- **`logs`** (optional) is the log file of the program on this computer: `openFolder` shows its
  folder in the file manager of the system, and rejects with `log_folder_not_opened`, whose
  message names the folder, when it cannot. The settings view shows **Open the log folder** only
  on a host that has it.
- **`runtime.interpreter`** says which Python a session gets and why: `setting`, `variable`
  (`ALYVIX_STUDIO_PYTHON`), `bundled` (the private Python of the installation) or `none`, with
  its path. The settings view shows it under the field of the interpreter.
- **The editor never reads a file.** `RuntimeSession.readPicture` gives a picture as a `data:`
  address, and only for a path that the runtime named to that session (in `record.action` or in
  the answer of `screenshot.read`, `capture.screenshot`, `capture.report` or `report.picture`); the desktop host
  refuses any other one (`not_allowed`). The pictures of `vision.suggest` and `vision.test` follow
  the same rule. `RuntimeSession.videoAddress` gives a video of the report that the session
  loaded last, named as in the report (`video.webm`), as an address the page can play; the
  editor never sends `report.artifact` itself.
- **The assistant is provider-free.** `assistant.request` takes the instructions, the messages
  of the conversation and the tools, and gives the answer as events: `text` (a part of the text,
  as it comes), `tool_call`, then one `end` (`complete`, or `max_length` when the answer was cut)
  or one `failure`. The code of a failure names what the user can do: `offline`, `key_refused`,
  `model_unavailable`, `rate_limited`, `not_set_up`, `too_long` (the conversation is longer than
  the model or the host takes: only a new conversation goes on), or `failed` with a message that
  can be shown. The desktop host answers `too_long` itself, without a request to the main
  process, for a conversation over the limits of its channel. Disposing of the request cancels it, and no event comes after that. The host chooses
  the provider and keeps its key; the editor never sees one. The tools themselves run in the
  editor, which sends their results with the next request. The desktop host answers `models`
  with an empty list and refuses a request with `not_set_up`, until assistants can be set up.
- **Errors are `HostError`** with a stable `code` and a message that can be shown to the user. For
  a failed command of a session the code is the `data.code` of the protocol.
- **Server calls go through the host**, which adds the token and checks the certificate. The
  editor never sees a token.

## The local companion

In a web page the editor cannot start a browser that Alyvix controls, so it cannot record, inspect
or run by itself. A small local program, the **companion**, does this for it: it is the desktop
application without its main window, and it drives the same runtime. The page talks to it over a
WebSocket on the loopback address. The messages are defined in
[`packages/editor-ui/src/host/companion-protocol.ts`](../packages/editor-ui/src/host/companion-protocol.ts).

The companion is built with the NetEye integration. The pairing is fixed now because it decides
the shape of `HostBridge` (`capabilities.runtime` and `runtime.pairCompanion`).

### Pairing

```mermaid
sequenceDiagram
    participant U as User
    participant P as Editor in a web page
    participant C as Companion
    U->>P: "Connect local recorder"
    P->>C: opens alyvix://companion/pair?v=1&request=R
    Note over C: starts if needed, listens on 127.0.0.1,<br/>first free port of the fixed list
    P->>C: WebSocket to each port of the list until one answers
    P->>C: hello (protocol 1, request R)
    Note over C: checks the Origin header of the connection<br/>and that R is the value of the link
    C-->>P: challenge (code of 6 digits)
    Note over P,C: both windows show the code
    U->>C: confirms that the two codes are equal
    C-->>P: paired (token, runtime version)
    P->>C: command (record.start, inspect.pick, ...)
    C-->>P: result, event (record.action, ...)
```

_From the click in the page to the first command. Nothing is accepted before the user has confirmed
the code in the companion._

1. The page creates a random value `R` (at least 128 bits) and opens the link
   `alyvix://companion/pair?v=1&request=R`. It does this only after a click of the user, never when
   the page loads.
2. The companion listens on `127.0.0.1` only, on the first free port of `COMPANION_PORTS`.
3. The page connects to the ports of the list in order. Browsers ask the user before a public page
   may reach a loopback address; the page explains this prompt before it connects.
4. The companion reads the `Origin` header that the browser adds to the connection. A page cannot
   change it. An origin the user has not approved before is shown to the user, who approves or
   refuses it. Then the page sends `hello` with `R`; the companion refuses a value that is not the
   one of the link that started this pairing.
5. The companion creates a code of `PAIRING_CODE_DIGITS` digits and sends it in `challenge`. Both
   windows show it. The user confirms **in the companion**; a page cannot confirm for the user.
6. The companion answers `paired` with a random token, or `rejected` with a reason. A pairing that
   is not confirmed within two minutes is rejected with `timed_out`.
7. After a lost connection the page sends `resume` with the token instead of `hello`. The token is
   valid until the companion closes; it is kept in memory only, on both sides.

### After pairing

- The page sends `command` messages and gets `result` or `error`, and `event` messages as they
  happen. Method names, parameters, results and events are the ones of the session protocol.
- Only the methods of `COMPANION_ALLOWED_METHODS` are accepted. `load`, `save` and `shutdown` are
  not in the list: a page never makes the companion read or write a file of the machine or end
  its runtime.
- The companion accepts one paired page at a time.
- The test case stays on the server. Giving it to the runtime of the companion by value, instead of
  by a file path, needs one more command in the session protocol; it is added with the NetEye
  integration.

### What protects the user

| Risk                                     | Protection                                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Another web page talks to the companion  | The `Origin` header is checked against the origins the user approved; the value `R` is known only to the page that opened the link; the user confirms a code |
| A page connects without the user knowing | The companion starts only from the link, which needs a click; nothing works before the confirmation in the companion                                         |
| Another computer reaches the companion   | It listens on the loopback address only                                                                                                                      |
| A paired page reads files of the machine | The allowed methods have no file path; the test case comes from the server                                                                                   |
| The token is stolen from disk            | It is never written to disk and ends with the companion                                                                                                      |

Not checked yet, to be confirmed when the companion is built: how each browser treats a WebSocket
from a secure page to the loopback address, and the wording of its permission prompt.
