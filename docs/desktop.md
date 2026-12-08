# The desktop application

`apps/desktop` is Alyvix Studio as a program of its own. It is an Electron application: a **main
process** that may use the machine, and a **window** that shows the editor and may not. The window
asks the main process for everything it needs, through the `HostBridge` interface described in
[host-bridge.md](host-bridge.md).

## The parts

```mermaid
flowchart LR
    subgraph window ["Window: sandboxed page, alyvix-studio://app"]
        UI["editor-ui: mountEditor, EditorApp.vue"]
        DH["renderer/desktop-host.ts: createDesktopHost"]
        PRE["preload/preload.ts: window.alyvixDesktop"]
    end
    subgraph main ["Main process"]
        HOST["main/host.ts: registerHostHandlers"]
        PAGES["main/pages.ts: serveEditor"]
        RP["main/runtime/process.ts: RuntimeProcess"]
        FR["main/runtime/framing.ts: FrameDecoder, encodeFrame"]
    end
    RT["Alyvix runtime: python -m alyvix session --stdio"]
    UI -->|"HostBridge calls"| DH
    DH -->|"invoke(channel, payload)"| PRE
    PRE -->|"ipcRenderer.invoke"| HOST
    HOST -->|"runtime.session messages: events, closed"| PRE
    PRE -->|"onSessionMessage"| DH
    PAGES -->|"files of dist/renderer with the content security policy"| UI
    HOST -->|"start, request, close"| RP
    RP -->|"frames to write, bytes read"| FR
    RP -->|"JSON-RPC on standard input and output"| RT
```

_The files of `apps/desktop/src` and what passes between them. The names of the channels, their
payloads and the JSON schema of each payload are in `shared/ipc.ts`, which the three sides
import._

| Folder         | Runs in                                | What it does                                                                         |
| -------------- | -------------------------------------- | ------------------------------------------------------------------------------------ |
| `src/main`     | Main process (Node.js)                 | Opens the window, serves its files, answers its requests, owns the runtime processes |
| `src/preload`  | Window, in a world apart from the page | Gives the page the object `window.alyvixDesktop` with two functions                  |
| `src/renderer` | Window, the page                       | Builds the `HostBridge` of the desktop application and mounts the editor             |
| `src/shared`   | All three                              | The channels between the window and the main process                                 |

## What the window may do

The window shows the editor and nothing else. Each rule below is checked by the tests that start
the built application (`apps/desktop/e2e`).

| Rule                                                                                            | Where                                                          |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| The page runs in the sandbox of the operating system, without Node.js                           | `app.enableSandbox()`, `webPreferences` in `main.ts`           |
| The page and the preload script live in two worlds: the page sees only `window.alyvixDesktop`   | `contextIsolation`, `contextBridge` in `preload.ts`            |
| Only files of the application are loaded and run: no inline script, no code made from text      | `CONTENT_SECURITY_POLICY` in `pages.ts`                        |
| The page cannot reach the network                                                               | The same policy: there is no `connect-src`                     |
| The page cannot go to another address, open a window or embed another page                      | `will-navigate`, `setWindowOpenHandler`, `will-attach-webview` |
| No permission is given (camera, microphone, place, notifications, ...)                          | The two permission handlers of the session                     |
| The files come from an address of the application, never from `file:`; a path cannot leave them | `alyvix-studio://app`, `editorFile` in `pages.ts`              |
| A request is answered only for the main frame of a page of the application                      | `handle` in `host.ts`                                          |
| Every request is checked against the JSON schema of its channel before anything is done         | `HOST_PAYLOAD_SCHEMAS`, `handle` in `host.ts`                  |
| A failure reaches the page as a code and a safe message; the details stay in the main process   | `handle` in `host.ts`                                          |

The developer tools of the window can be opened only when the application is not packaged.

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
    R->>X: starts python -m alyvix session --stdio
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

- **Where the runtime is.** The environment variable `ALYVIX_STUDIO_PYTHON` holds the full path
  of the Python interpreter of an environment where the `alyvix` package is installed. Studio
  starts `<that interpreter> -m alyvix session --stdio`, without a shell. A setting and the
  private Python of the installer will come with the tasks that build them.
- **Time limits.** A command without an answer for 60 seconds means a runtime that hangs: the
  command fails with `runtime_timeout` and the process is ended. `shutdown` has 10 seconds.
- **Ending a process ends what it started**, the browsers too. On Windows this is done with the
  system tool `taskkill`, because Node.js can end one process only; elsewhere the runtime leads a
  process group and the group gets the signal.
- **When things end.** Closing the window closes its sessions. Before the application quits, every
  runtime is closed.
- **What the runtime writes on its standard error** goes to the standard error of Studio and is
  never read as part of the protocol.
- **A message from the runtime** is accepted only when it is a result, an error or an event of
  JSON-RPC 2.0 and at most 64 MiB long. Anything else breaks the session.

## What of HostBridge works today

| Part           | State                                                                        |
| -------------- | ---------------------------------------------------------------------------- |
| `capabilities` | Local files and a local runtime; no IDE yet                                  |
| `testCases`    | The dialogs to open and to save a file, the name of a file                   |
| `runtime`      | Sessions, commands, events. A run with secret parameters waits for the vault |
| `settings`     | Not built: every call fails with the code `not_available`                    |
| `secrets`      | Not built: `not_available`                                                   |
| `ide`          | Not built: `not_available`                                                   |
| `servers`      | Not built: `not_available`                                                   |

## Running it

```sh
npm start
```

builds the three parts into `apps/desktop/dist` and starts the application. Set
`ALYVIX_STUDIO_PYTHON` first; without it the window says what to set.

```sh
npm run test:e2e
```

builds the application and runs the tests of `apps/desktop/e2e` against it. One of them needs a
real runtime and is skipped when `ALYVIX_STUDIO_PYTHON` is not set.

Not tried yet: Linux and macOS.
