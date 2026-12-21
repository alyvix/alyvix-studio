# Security of Alyvix Studio

This document says what Alyvix Studio protects, whom it trusts with what, what stands against
each threat, and which limits are known. It describes the code of this repository; the runtime
that Studio starts has a document of its own (`SECURITY.md` of the `alyvix` package), and so has
the Alyvix Server.

## 1. What is protected

| What                                                   | Where it lives                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| The tokens of the Alyvix Servers the user signed in to | The vault (`vault.json`), the main process                                                       |
| The keys of the providers of assistants                | The vault, the main process                                                                      |
| The secret parameters the user chose to keep           | The vault, the main process, the runtime process during a run                                    |
| The test cases of the user, with their code            | Files the user chose; the recovery copies in the user data folder                                |
| The computer of the user                               | Studio starts programs on it: the runtime, the installer of Python packages, the IDE of the user |
| What a web page shows during a recording or a run      | The browser of the runtime; the window only when the user inspects the page                      |

## 2. The parts and their boundaries

```mermaid
flowchart LR
    user(["User"])
    subgraph studio ["Alyvix Studio"]
        window["Window: the editor<br/>(sandboxed page, no Node.js)"]
        main["Main process<br/>(host.ts, vault, servers)"]
        tools["Tool server<br/>(alyvix-studio --mcp, no window)"]
    end
    runtime["Runtime process<br/>(python -P -m alyvix session --stdio)"]
    browser["Browser of a recording or a run"]
    pages(["Web pages"])
    files[("Test case files,<br/>user data folder")]
    server(["Alyvix Server"])
    provider(["Identity provider"])
    client(["Client program of an assistant"])
    assistant(["Provider of an assistant"])

    user -->|"clicks, typed text, chosen files"| window
    window -->|"requests on named channels, each checked against a schema"| main
    main -->|"commands of the session protocol on standard input"| runtime
    runtime -->|"answers and events on standard output"| main
    runtime -->|"browser automation"| browser
    browser -->|"loads"| pages
    main -->|"reads and writes files the user chose"| files
    main -->|"HTTPS with the token of the profile"| server
    main -->|"sign-in in the browser of the system, code with PKCE"| provider
    main -->|"HTTPS with the key of the assistant, no redirect"| assistant
    client -->|"tool calls on standard input"| tools
    tools -->|"commands of the session protocol"| runtime
```

_The parts of Studio and what crosses each boundary. The window never talks to anything but the
main process; the main process and the tool server are the only parts that start programs; web
pages are reached only by the browser that the runtime drives._

## 3. Who is trusted with what

| Who                                                               | Trusted to                                                    | Not trusted to                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| The user                                                          | Choose files, start runs, accept changes, trust a certificate | -                                                                                                                       |
| The window (the editor page)                                      | Ask the main process on its channels                          | Name a path, a program or a secret: the main process chooses them or asks the user in a dialog of its own               |
| A test case file                                                  | Be opened, shown and checked without any of its code running  | Run code before the user starts a run, a debug run or the install of its packages                                       |
| A web page                                                        | Be shown in the browser of the runtime                        | Reach the window, the main process or the files of the user                                                             |
| An Alyvix Server                                                  | Keep and give the test cases and reports of its tenant        | See a token of another server, or anything before its certificate is accepted                                           |
| An assistant (a model behind the panel or behind the tool server) | Propose tool calls                                            | Change the test case without the user (the review), read a page without the switch, name a file that is not a test case |
| The client program of the tool server                             | Call the tools with the rights of the user who started it     | Get page content without `--allow-page-content`                                                                         |

**Running a test case is running a program of whoever wrote it.** Its code nodes are Python and
its Python packages are installed from the network. Opening, editing and checking a test case
run none of it; a run, a debug run and "Install the packages" do, and the last one asks first
and lists the packages. Run test cases from people you do not know the way you would run their
programs: not at all, or in a machine made for it.

## 4. Threats and what stands against them

### A page or a file that tries to take over the window

- Every page runs in the sandbox of the operating system, with context isolation and without
  Node.js (`main.ts`). The window loads only the files of the editor from a scheme of its own;
  it cannot go to another address, open another window or embed a page. Every permission
  request (camera, microphone, place, notifications) is refused.
- The content security policy allows scripts and styles of the application only
  (`default-src 'none'`, `script-src 'self'`, styles with a nonce), so text of a test case, of a
  report or of a server that ends up in the page cannot run as a script.
- The developer tools are off in a packaged build.

### A window that was taken over all the same

The main process treats the window as a caller that may lie (`host.ts`, the table in
[docs/desktop.md](docs/desktop.md)):

- A request is answered only for the main frame of a page of the application, and its payload is
  checked against the JSON schema of its channel before anything is done.
- The window never names a path. Files come from dialogs of the main process or from a drop, a
  run writes its report into a folder the main process chose, and a suggested file name is
  cleaned of path characters before the save dialog shows it.
- A session of the runtime belongs to the window that started it; another window cannot use it.
- The commands that start programs or reach files (`run`, `debug`, `save`, `convert`, recording,
  inspecting, the captures) pass only with the parameters of the protocol.
- A failure reaches the window as a code and a safe sentence; the details stay in the log of the
  main process.

### Secrets

- The tokens and the kept secret parameters are in the vault and in the main process, never in
  the window, in a file in clear, in a log or in a message (`vault.ts`). The operating system
  protects the vault (the credential store of Windows, the Keychain of macOS, the secret service
  of Linux). On Linux without a secret service Studio refuses the weak fallback and asks for a
  passphrase: Argon2id (64 MiB, 3 passes, 4 lanes), then AES-256-GCM.
- A run gets only the secrets kept for its own test case: a window cannot ask for the secrets of
  another one.
- A secret typed in the run form goes to the runtime process of that run and is not kept, unless
  the user asks for it. The runtime masks secret values in what it reports.

### Servers

- A profile takes `https://` addresses; plain `http://` only for this computer.
- A certificate that the system does not trust is shown with its SHA-256 fingerprint before
  anything is sent, and the user can trust it for that profile and take this back. Any other
  problem of a certificate is refused.
- The sign-in at an identity provider uses the authorisation code flow with PKCE and a `state`,
  in the browser of the system, with the redirect to a random port of this computer. The
  provider a server names must have an `https://` address. Studio holds no secret of a client.
- A token is tried on the server before it is kept.

### Starting programs

- **The runtime and the installer of packages** are the Python interpreter of the settings, or
  the private Python of the installation when no interpreter is set, with fixed arguments and
  without a shell. Python starts with `-P`, so the folder Studio was started
  in is not searched for modules: a file named `json.py` in a project somebody else wrote cannot
  run in the place of the real module.
- **The IDE of the user** is one of a closed list of programs, started with a file of the
  workspace folder of the test case that the main process chose. The window can change the
  command only after the user said yes in a dialog of the main process. On Windows the program
  is looked up from the folder of Studio, not from the current folder.
- **The code of a debug run** is written only into a folder the main process chose, named by the
  id of the test case, which must be a UUID; only `code/*.py`, `code/lib/*.py` and
  `code/pytest.ini` are written or removed there.

### The assistant

A model may be wrong, and a page or a document it reads may carry text written to steer it. So
its tool calls are requests of a caller that is not trusted (`packages/assistant-tools`):

- Changes go into a proposal. The user sees them and accepts or rejects them; nothing changes
  before that, and an accepted proposal is one undo step. Applying changes without asking is
  off at the start of every conversation.
- `inspect_page` and `test_locator` answer only when the user allowed the content of pages for
  that conversation (in the tool server: `--allow-page-content`).
- `start_recording` takes only `http://` and `https://` addresses.
- The input of every tool call is checked against the schema of the tool.
- The tool server sends nothing to a network and opens only test case files. On Windows a path
  must have a drive letter: a network share would make the computer sign in to another machine.
- What an assistant gets is the test case (nodes, settings, code), the graph the user looks at
  with the selected nodes, the user guide and what the tools answer; never the value of a secret,
  never a picture. No tool reaches files, secrets, settings or the network; the guide is text
  bundled into the program.
- `run` executes the code of the test case on this computer, and `start_recording` opens a
  browser. In the panel both wait for the user (**Run** or **Record**, **Not now**) unless the
  user turned on _Run and record without asking_ for that conversation; it is off at the start
  of every conversation. The tool server applies changes at once and leaves the question to its
  client.

**The key of a provider** is a secret like a token:

- It is typed once in the window, sent once to the main process and forgotten by the window. It
  is kept in the vault, scope `assistant:<id>`, with the base address it was given for, and only
  there: not in `settings.json`, a log or a message. No channel gives it back; the window learns
  only whether one is kept, and the `secrets.*` channels refuse any scope but `parameter:`.
- It is sent only to the base address it was kept for: a changed address without a new key
  drops it. An address is `https://`, or `http://` only on this computer, with no user name,
  password, query or fragment; requests refuse redirects, so the key never follows one to another
  host.
- The window cannot write the list of assistants with a plain settings write, so a page that took
  over the window cannot point a kept key to its own address.
- Removing an assistant removes its key first; a locked vault keeps both and says why.
- The requests go from the main process only, through the official packages `openai` and
  `@anthropic-ai/sdk`, with timeouts for the first byte and for a silent stream; Stop aborts the
  HTTP request. The log of a failure holds its status, the codes of the provider and the request
  id, never a message, a header or a body.

### The installed program

The installers ([docs/installers.md](docs/installers.md)) set these options of Electron (fuses)
in the program, where nothing at run time can change them:

- `NODE_OPTIONS` and the switches `--inspect` are ignored: no variable or argument can load code
  into the program or attach a debugger to it.
- The program loads only its own archive (`app.asar`), and on Windows and macOS checks that the
  archive has the hash written into the program at the build.
- The cookies of the window are encrypted with the key of the system, and `file:` has no more
  rights than any other address (the window is served from `alyvix-studio://`).
- `RunAsNode` stays on, for the tool server (see "Known limits").

**The private Python** of an installation reads nothing of another Python of the computer: a
`._pth` file fixes where it looks for modules and makes it ignore `PYTHONPATH`, `PYTHONHOME`, the
other `PYTHON*` variables, the registry, the packages of the user and `.pth` files. Its packages
come from a list with the SHA-256 of each file, and Python itself from one release of
python-build-standalone with a checked SHA-256. An installation for all users can be changed by
an administrator only; one for the current user by that user, as any program in the user's
folders.

**Signatures.** An installer is signed and, on macOS, notarised when the build has the
certificate; otherwise its name says `-unsigned`, and macOS gets an ad hoc signature, which only
lets the program start.

**Updates.** An installed Studio asks only the releases of `github.com/alyvix/alyvix-studio`,
over HTTPS, once at each start (the setting `updates.check` turns it off; the offline installer
never asks). It never asks a server profile and sends nothing of the user's test cases or
settings. Only a signed build of Windows or macOS downloads and installs an update by itself: the
download must have the SHA-512 of `latest.yml`, on Windows the new installer must be signed by
the same publisher as the installed program, and macOS checks the signature of the new
application. It installs only when the user chooses "Restart and update". Every other build only
shows the version and opens the release page in the browser of the system; the window never gets
an address to open, and the notes of the release reach it as plain text.

### The user data folder

`settings.json`, `servers.json` (no token), `vault.json` (encrypted) and the recovery copies are
in the user data folder, which only the user can read; the tool server makes it with mode `0700`.
A recovery copy names only a file the user chose, and the window never learns where copies are.

## 5. Known limits

- **A user of the same computer account is not an adversary.** A program that runs as the user
  can read the files of the user and change the settings, the environment variable
  `ALYVIX_STUDIO_PYTHON` (which names the interpreter when the setting is empty) or the Python
  environment itself. Studio does not defend against it.
- **The window reaches every command of the runtime that is not refused by name.**
  `runtime.request` checks the commands that start programs or reach files, and passes the
  others. A command added to the runtime later is reachable from the window until the host
  learns about it. Only a window that was taken over could use this.
- **The packages that are installed are the ones of the saved file.** The question lists the
  packages as the session loaded them; the install reads the file. A program that rewrites the
  file between the two (see the first limit) changes what is installed.
- **Kept secrets follow the id of the test case.** A copy of a test case file has the same id,
  so a run of the copy gets the secrets kept for the original, also when its code was changed.
  Before running a copy that came back from somebody else, look at its code.
- **A trusted certificate is trusted for its host.** Two profiles with the same host share the
  certificate the user trusted for one of them.
- **A run can tell an assistant what a page holds.** Without the switch an assistant cannot read
  a page, but it can build nodes that check a text and read the result of a run the user starts.
  The review shows such nodes before they exist; when changes are applied without asking,
  nothing does.
- **The provider of an assistant sees the conversation.** Whatever the panel says leaves the
  computer goes to the provider the user chose, under the terms of that provider; a model on
  this computer (Ollama, LM Studio) keeps it here. The answers of a model are not checked for
  truth: the review is where the user sees what changes.
- **A key outlives an entry removed by hand.** An assistant deleted from `settings.json` with a
  text editor leaves its key in the vault until the vault is deleted; Remove in the settings
  removes both.
- **The debug port.** A debug run opens the debug adapter of Python on a port of this computer
  without a password, while the run lasts. Another user of the same computer could attach to it.
  See the document of the runtime.
- **The installed program can run as Node.js.** The tool server needs it, so the fuse
  `RunAsNode` is on: any program of the user can start the Studio program with
  `ELECTRON_RUN_AS_NODE` and run its own script in it. That gives it nothing the user's own
  programs do not have already, except on macOS: there it acts with the identity of Studio
  towards the Keychain. A helper program of its own for the tool server would close this.
- **An installer without a signature** (its name ends with `-unsigned`) says nothing about who
  made it. Compare its SHA-256 with `SHA256SUMS.txt` of the release before installing it.
- **The files of an update come from the release.** Whoever can publish a release of the
  repository decides what a signed Studio downloads; the signature check on Windows and macOS
  stops an installer from anybody else. An unsigned build installs nothing by itself.
- **The integrity check of the archive** works on Windows and macOS only: on Linux, whoever can
  write the installation folder (root, for the packages) can change the program.
