# The installers

Studio comes as an installer for each system. An installer holds the whole program: the
application, a Python of its own with the Alyvix runtime in it (the private Python), the command
`alyvix-studio`, and the association of `.alyvix` files with Studio. Nothing else has to be
installed first.

Each system has two installers:

- **The standard installer** has no browser. The runtime needs one for the nodes of a web page;
  it is downloaded once per user (see "The browser" below).
- **The offline installer** has the browser inside and never downloads it. It is for a computer
  without access to the internet. Its names have `-offline` in them.

| System        | Standard installer                                 | What it is                                          |
| ------------- | -------------------------------------------------- | --------------------------------------------------- |
| Windows x64   | `Alyvix-Studio-<version>-win-x64.exe`              | An installer with pages, for the user or all users  |
| Linux x64     | `Alyvix-Studio-<version>-linux-amd64.deb`          | The package for Debian and Ubuntu                   |
| Linux x64     | `Alyvix-Studio-<version>-linux-x86_64.rpm`         | The package for Red Hat Enterprise Linux and others |
| Linux x64     | `Alyvix-Studio-<version>-linux-x86_64.AppImage`    | One file that runs without installation             |
| macOS (arm64) | `Alyvix-Studio-<version>-mac-arm64.dmg` and `.zip` | The application, for a Mac with Apple silicon       |
| macOS (x64)   | `Alyvix-Studio-<version>-mac-x64.dmg` and `.zip`   | The application, for a Mac with an Intel processor  |

A name that ends with `-unsigned` belongs to an installer without a signature (see "Signatures"
below). A release has these files, the files that the updates read (`latest.yml`,
`latest-linux.yml`, `latest-mac.yml` and the `.blockmap` files, see "Updates" below) and
`SHA256SUMS.txt`, the SHA-256 of each of them.

## Where everything is

| What                        | Windows                                                                                          | Linux packages                             | macOS                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------ | ------------------------------------------------- |
| The program                 | `%LOCALAPPDATA%\Programs\Alyvix Studio` (one user) or `%ProgramFiles%\Alyvix Studio` (all users) | `/opt/alyvix-studio`                       | `/Applications/Alyvix Studio.app`                 |
| The command `alyvix-studio` | `resources\bin\alyvix-studio.exe` of the program, on the path of the user or of the machine      | `/usr/bin/alyvix-studio`                   | `Contents/Resources/bin/alyvix-studio`, see below |
| The private Python          | `resources\python\python.exe` of the program                                                     | `resources/python/python3` of the program  | `Contents/Resources/python/python3`               |
| The browser (offline only)  | `resources\python\browsers` of the program                                                       | `resources/python/browsers` of the program | `Contents/Resources/python/browsers`              |
| The data of Studio          | `%APPDATA%\Alyvix Studio`                                                                        | `~/.config/Alyvix Studio`                  | `~/Library/Application Support/Alyvix Studio`     |
| The log of Studio           | `%APPDATA%\Alyvix Studio\logs`                                                                   | `~/.config/Alyvix Studio/logs`             | `~/Library/Logs/Alyvix Studio`                    |
| The data of the runtime     | `%LOCALAPPDATA%\alyvix-alpha`                                                                    | `~/.local/share/alyvix-alpha`              | `~/Library/Application Support/alyvix-alpha`      |

The data of Studio are the settings, the server profiles, the vault and the recovery copies
([settings.md](settings.md)); the log is described in [desktop.md](desktop.md), "The log file". The data of the runtime are the downloaded browser and the Python
packages that the code of test cases imports. The installation never writes into them, and the
removal leaves them.

The AppImage is one file: the program, the private Python and the browser of the offline AppImage
are inside it. It puts no command on the path.

## Installing

**Windows.** The installer asks whether Studio is for the current user (the default, no
administrator needed) or for all users of the computer, and in which folder. An update keeps the
choice. The folder of the command `alyvix-studio` goes on the path of the user or of the machine;
a terminal opened after the installation finds it. When the path cannot be changed safely (it is
longer than 8 000 characters), the installer says so and names the folder to add by hand.

Without questions: `Alyvix-Studio-<version>-win-x64.exe /S` installs for the current user,
`/S /allusers` for all users, and `/D=<folder>` (the last argument) chooses the folder.

**Linux.** `sudo apt install ./Alyvix-Studio-<version>-linux-amd64.deb` on Debian and Ubuntu,
`sudo dnf install ./Alyvix-Studio-<version>-linux-x86_64.rpm` on Red Hat Enterprise Linux,
AlmaLinux, Rocky Linux and Fedora. The package manager installs the libraries of the system that
Studio, the private Python and the browser need, `libatomic1` (`libatomic` on Red Hat systems)
for the Node.js of the browser library too; the installers workflow checks on minimal images that
no program or library of the package misses one (`packaging/missing-libraries.sh`). The folder of
the program is `/opt/alyvix-studio`, without a space: where the system gives no user namespaces,
the window starts through the setuid sandbox of Chromium, which cannot start from a folder whose
name has a space.

Where the system does not let the sandbox make its namespaces (a container without the
capability `SYS_ADMIN`, whose default seccomp profile refuses them; a system without user
namespaces where `chrome-sandbox` is not setuid root, or lies on a `nosuid` disk), Chromium ends
before any code of Studio runs, with a FATAL line about the zygote. No window and no message of
Studio can come then. The command `alyvix-studio` catches that end (a signal such as SIGTRAP,
SIGABRT or SIGSEGV): it says after that line what to do and writes the same sentence in the log
file of Studio ([desktop.md](desktop.md), "The log file"). With a display, it then starts the
program once more with `--no-sandbox --start-failed`: that process loads no page and opens no
window of Studio, it only shows the advice in a box (the two ways out, and where the log is) and
ends, and the command ends with the exit code of the first start. It never does so for `--mcp`
or for the program run as Node.js, and the second start is never repeated. The menu entry starts
this command too: the post-install script of the packages rewrites the `Exec` line of
`/usr/share/applications/alyvix-studio.desktop` to `/usr/bin/alyvix-studio %U`, since
electron-builder lets the entry name only its program. `rpm -V alyvix-studio` therefore reports
that file as changed, which is expected. The installers workflow checks the packages in
containers with `SYS_ADMIN`, with the sandbox on.

The AppImage needs `chmod +x` and starts with a double click. It brings no dependency of its own:
on a minimal system without `libatomic.so.1` its browser library cannot start. Its window needs
user namespaces for its sandbox, and Ubuntu 24.04 and later give them only to programs with a
profile of their own, which an AppImage does not have. There the AppImage does not start: Studio
says so on the terminal and in a window, and names the `.deb` and `.rpm` files of the same
release to install instead. Studio never shows its window without the sandbox, also when
`--no-sandbox` is given; the tool server (`--mcp`) has no window and starts in any case.

The AppImage mounts itself with FUSE. Its runtime is the static one (`toolsets.appimage` in
`electron-builder.ts`): it needs no `libfuse.so.2`, only the program `fusermount3` (package
`fuse3`) or `fusermount` and the device `/dev/fuse`, which desktop systems have. Without them the
AppImage stops before Studio starts, with the message of the AppImage itself: "Cannot mount
AppImage, please check your FUSE setup". There, install the `.deb` or `.rpm` package, which needs
no FUSE, or set `APPIMAGE_EXTRACT_AND_RUN=1`: the AppImage then unpacks itself into a temporary
folder at each start, slower but complete. The unpacking writes nothing on the standard output,
so `<the AppImage> --mcp` serves the tool server this way too; the installers workflow
runs the AppImage only like this.

**macOS.** Open the `.dmg` and drag Alyvix Studio into Applications. The command `alyvix-studio`
is inside the application; the menu command **Alyvix Studio, Install the Command Line Tool…**
links it as `/usr/local/bin/alyvix-studio`, after asking for the password of an administrator
when that folder is not writable. To do it by hand:

```sh
sudo ln -sfn "/Applications/Alyvix Studio.app/Contents/Resources/bin/alyvix-studio" /usr/local/bin/alyvix-studio
```

## Opening a file

A double click on an `.alyvix` file, or **Open with** Alyvix Studio, opens it in Studio. When
Studio is open already, the file opens in a new window of the running Studio (on macOS through
the event of the system that opens a file). `alyvix-studio <file>` does the same from a terminal.
A file that cannot be opened is named in a dialog that says why and what to do; a test case of
Alyvix 4 (one JSON file) is one of them: this version cannot open it, and it still opens with
Alyvix 4.

## The first start

```mermaid
flowchart TD
    START["the window or the tool server starts a runtime"] --> SET{"setting runtime.python"}
    SET -->|"a full path"| USER["that interpreter"]
    SET -->|"empty"| VAR{"variable ALYVIX_STUDIO_PYTHON"}
    VAR -->|"set"| ENV["that interpreter"]
    VAR -->|"not set"| OWN{"resources/python of the installation"}
    OWN -->|"there"| PRIVATE["the private Python"]
    OWN -->|"not there: a clone of the repository"| NONE["no runtime: the window says where to set it"]
    USER & ENV & PRIVATE -->|"the runtime needs a browser"| BROWSER{"browsers folder of the user"}
    BROWSER -->|"there"| DATA["the browser of the data folder of the runtime"]
    BROWSER -->|"not there"| INSIDE{"browsers folder inside its Python"}
    INSIDE -->|"there: offline installer"| BUNDLED["the browser of the installation"]
    INSIDE -->|"not there"| DATA
```

_Which Python and which browser a runtime gets. Studio chooses the Python (`runtimeInterpreter`
and `runtimeCommand` in `apps/desktop/src/main/runtime/process.ts`, `bundledRuntime` for the
folder of the installation); **Settings, Runtime** says which interpreter is in use and why. The
runtime chooses the browser by itself (`browsers_dir` in `alyvix/web/browsers.py`): the
`browsers` folder of the user comes first, then the one inside the Python that runs it, which
only the private Python of the offline installer has._

The private Python reads nothing of another Python of the computer. Its `._pth` file (next to
`python312.dll` on Windows, `python/python3._pth` elsewhere) fixes the folders where it looks
for modules, and makes Python ignore `PYTHONPATH`, `PYTHONHOME`, the other `PYTHON*` variables
and the registry. The file has no line `import site`, so the packages of the user
(`site.USER_SITE`, `PYTHONUSERBASE`) and `.pth` files are not read either; the cost is that the
interactive helpers `exit()` and `quit()` do not exist in it. Studio starts it as any runtime:
`python -P -m alyvix session --stdio`. On Linux it has no module `crypt`: its C part needs
`libcrypt.so.1`, which Red Hat Enterprise Linux 9 has only in the extra package
`libxcrypt-compat`, and nothing of Alyvix or of its packages imports it (the module is
deprecated, and gone in Python 3.13). `import crypt` fails there, as on Windows.

## The browser

The runtime keeps its browser in its data folder (the table above), for Studio and for
`alyvix run` alike. With the standard installer the folder is empty at first. Studio gets the
browser before the first action that needs it in each Studio process: a recording, the
inspector, or a run of a test case with web nodes or scripts of the browser library. A test case
without them never waits for a browser.

```mermaid
sequenceDiagram
    participant W1 as Window 1
    participant W2 as Window 2
    participant M as Main process (browser.ts)
    participant P as Private Python
    W1->>M: browser.ensure (before record.start or a run)
    M->>P: -P -m alyvix browsers installed
    P-->>M: exit 1: not there
    M->>P: -P -m alyvix browsers install
    W2->>M: browser.ensure: waits for the same download
    P-->>M: lines with "NN% of SIZE"
    M-->>W1: browser.state: downloading, NN%
    M-->>W2: browser.state: downloading, NN%
    P-->>M: exit 0
    M-->>W1: ensure resolves: the recording starts
    M-->>W2: ensure resolves: the run starts
```

_How a missing browser is downloaded once for every window (`BrowserDownload` in
`apps/desktop/src/main/browser.ts`, `useBrowserReady` and `BrowserDialog.vue` in the editor).
Once the browser is there, later actions of the same Studio process do not check again._

- **The check** (`alyvix browsers installed`) downloads nothing and starts no browser; it takes
  about 1.5 seconds. Only a runtime older than this command answers it with an error: then
  Studio goes on with the download command, which also ends when the browser is there, after
  about 10 seconds that the dialog shows as a download.
- **The dialog** shows the check only when it takes longer than 2 seconds, so a browser that is
  there opens no dialog at all. A download is shown at once, with its share and size, and
  **Cancel**, which ends the download and the installer it started. The action that waited does
  not start. **Stop recording** and **Stop** of a run do the same while the browser is got ready
  (`guard` in `browser-ready.ts`): nothing has started in the runtime yet. The user chose it, so
  it is no failure: the status bar says "Nothing was recorded: you stopped getting the browser
  ready.", the run panel "The run did not start: you stopped getting the browser ready.", and the
  inspector says nothing. A download that failed keeps its own message.
- **When it fails**, the dialog says why and what to do: no network (check the connection, or use
  the offline installer), a proxy that refuses (check `HTTPS_PROXY`, `HTTP_PROXY` and
  `NO_PROXY`, or use the offline installer), a full disk (free at least 1 GB), or a download that
  wrote nothing for 3 minutes. **Try again** starts it once more. The lines of the download go to
  the log of the main process. A whole download may take at most one hour.
- **Never** for the offline installer, whose private Python brings its browser, and never for a
  Python of the user (the setting `runtime.python` or `ALYVIX_STUDIO_PYTHON`): there a missing
  browser stops the action with the message of the runtime, which names the command to run with
  that Python.

By hand, in a terminal:

```sh
<the private Python> -m alyvix browsers install
```

The offline installer has the browser inside its private Python (`resources/python/browsers`)
and never downloads one. The runtime finds it there by itself, so `alyvix run` in a terminal
with that Python needs nothing more:

```sh
/opt/alyvix-studio/resources/python/python3 -m alyvix run case.alyvix
```

Once the user has a browser folder of their own (after `alyvix browsers install`), the runtime
uses that one; the command also copies there the browser that the Python brought.

## The tool server

`alyvix-studio --mcp` starts the tool server ([tool-server.md](tool-server.md)). The command is
a launcher that runs the Studio program as plain Node.js on `resources/app.asar/dist/main/tool-server.js`
(with `ELECTRON_RUN_AS_NODE`), so its standard output carries only messages of the protocol, on
every system. Any other use of the command starts Studio with its arguments. On Windows the
launcher is a small program (`apps/desktop/launcher`), because a client of the protocol starts a
server without a shell, and a `.cmd` file needs one; on Linux and macOS it is a shell script
(`apps/desktop/packaging/alyvix-studio`).

## Signatures

An installer is signed when the build has a certificate, in the variables of electron-builder:

| Variable                      | Meaning                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------- |
| `CSC_LINK`                    | The certificate (a `.p12` or `.pfx` file, its path or its content in base64) |
| `CSC_KEY_PASSWORD`            | The password of the certificate                                              |
| `APPLE_ID`                    | macOS: the Apple ID that notarises the application                           |
| `APPLE_APP_SPECIFIC_PASSWORD` | macOS: an app-specific password of that Apple ID                             |
| `APPLE_TEAM_ID`               | macOS: the team of the Developer ID certificate                              |

The workflow takes them from the secrets of the repository with the same names. Without
`CSC_LINK` the build says "No CSC_LINK: this build is not signed." and the names of the Windows
and macOS installers end with `-unsigned`. What that means for a user:

- **Windows** shows a warning of SmartScreen before the installer starts ("More info, Run
  anyway").
- **macOS** signs the application ad hoc, without an identity, because a Mac with Apple silicon
  starts nothing without a signature. Gatekeeper refuses to open a downloaded application that is
  not notarised: open it the first time with a right click, **Open**, or allow it in **System
  Settings, Privacy & Security**.
- **Linux** packages are not signed by electron-builder; their names never end with `-unsigned`.
- **Updates** install by themselves only on a signed build (see "Updates" below).

## Updates

An installed Studio from a standard installer looks for a newer version once at each start, a
few moments after its windows open, with electron-updater. It asks only the releases of
`github.com/alyvix/alyvix-studio`, never a server profile, and sends nothing about the user or the
test cases. The setting **Settings, Updates, Look for a new version at start** (`updates.check`
in [settings.md](settings.md)) turns it off. The offline installer never looks: it is for
computers without internet access. Studio started from a clone of the repository never looks
either.

```mermaid
sequenceDiagram
    participant M as Main process (updates.ts)
    participant G as GitHub releases
    participant W as Every window (UpdateNotice.vue)
    M->>G: the latest release, then its latest.yml (latest-linux.yml, latest-mac.yml)
    alt no network, or no newer version
        G-->>M: an error, or the same version
        Note over M: a line in the log, nothing in the windows
    else a newer version, signed build of Windows or macOS
        G-->>M: version, files, SHA-512
        M->>G: download of the installer (or the .zip of macOS)
        M-->>W: updates.notice: install
        W->>M: "Restart and update"
        M-->>W: recovery.keep_requested
        W->>M: recovery.kept (the copy is written, at most 3 s)
        Note over M: the windows close without asking, the installer runs, Studio starts again
    else a newer version, any other build
        G-->>M: version
        M-->>W: updates.notice: notify
        W->>M: "Open the release page"
    end
```

_How an update reaches the user (`Updates` in `apps/desktop/src/main/updates.ts`, `updateMode`
and `isSignedBuild` in `update-policy.ts`, `UpdateNotice.vue` in the editor). The notice sits in
a corner of every window, takes no focus, and shows the notes of the release as plain text.
**Later** hides it in every window until the next start._

- **A signed build of Windows or macOS** downloads the new version in the background and checks
  its SHA-512; on Windows electron-updater also checks that the new installer is signed by the
  same publisher. The notice then offers **Restart and update** and **Later**. Studio never
  restarts unless the user chooses it. On restart a window with unsaved changes does not ask:
  every window first writes its recovery copy at once, without the wait of one second after the
  last change, and the recovery copy offers the changes again when Studio starts. A window that
  does not answer in 3 seconds does not hold the update. The Windows installer runs without
  pages and keeps the folder and the choice of one user or all users. When the update cannot be
  installed, the notice offers the release page instead.
- **Every other build** (unsigned builds, the Linux packages and the AppImage) only says that a
  new version is there, with **Open the release page**, which opens it in the browser of the
  system. The user downloads the installer of the new version and installs it over this one.
- **No network, a proxy that refuses, a release without the files of updates**: a line in the log
  of the main process, nothing in the windows, and the start does not wait.

Whether a build is signed is decided when it is built: `electron-builder.ts` writes `signed`
into the `package.json` inside the program. The build of a standard installer also writes
`app-update.yml` into the resources of the program (the repository to ask) and the `latest*.yml`
files of the release. The offline build has no publish settings, so it writes neither. The two
macOS builds each write a `latest-mac.yml` for their processor; the release job of the workflow
puts both lists of files into one `latest-mac.yml`, and the updater of a Mac takes the files of
its own processor.

## Removing

| System  | How                                                                                                                  |
| ------- | -------------------------------------------------------------------------------------------------------------------- |
| Windows | **Settings, Apps**, Alyvix Studio, Uninstall; without questions `"<program folder>\Uninstall Alyvix Studio.exe" /S`  |
| Linux   | `sudo apt remove alyvix-studio` or `sudo dnf remove alyvix-studio`; the AppImage: delete the file                    |
| macOS   | Move Alyvix Studio from Applications to the trash; remove `/usr/local/bin/alyvix-studio` if the menu command made it |

The removal takes away the program, the command `alyvix-studio` (on Windows its folder leaves the
path again) and the association of `.alyvix` files: on Windows both the class "Alyvix test case"
and the key `.alyvix` (which electron-builder alone leaves, `alyvixForgetExtension` in
`packaging/installer.nsh`), unless another program has taken the extension since. It leaves the
data of Studio and of the runtime; the last page of the uninstaller of Windows says where they
are. The `.rpm` owns its folders as well as its files (`fpm` option `--directories`), so its
removal leaves no empty folders in `/opt/alyvix-studio`. An upgrade of the `.rpm` keeps the
command: rpm runs the after-remove script of the old version after the after-install script of
the new one, so that script takes the link away only on a removal.

## How the installers are built

```mermaid
flowchart LR
    COMMIT["a commit of this repository"] -->|"submodule alyvix-alpha, pinned"| WHEEL["the alyvix wheel (maturin)"]
    COMMIT -->|"npm run build"| DIST["apps/desktop/dist"]
    COMMIT -->|"cargo build, Windows only"| LAUNCHER["launcher/target/release/alyvix-studio.exe"]
    PBS["python-build-standalone, one release, SHA-256 checked"] -->|"scripts/private-python.ts"| PY["staging/python"]
    REQS["packaging/python-requirements.txt, with hashes"] -->|"pip --require-hashes"| PY
    WHEEL -->|"pip --no-index"| PY
    PY -->|"--browser: alyvix browsers install"| BR["staging/browsers"]
    DIST -->|"electron-builder.ts"| EB["electron-builder"]
    LAUNCHER --> EB
    PY --> EB
    BR -->|"ALYVIX_STUDIO_OFFLINE=1 only, into python/browsers"| EB
    EB -->|"fuses, asar with its integrity, signature if CSC_LINK"| OUT["release/: the installers"]
```

_From a commit to the installers of one system. The private Python is made on the system it is
for; the browser goes only into the offline installer._

The application archive (`app.asar`) holds `dist/` without source maps, and `package.json`; Vite
puts every module into `dist/`, so the archive needs no `node_modules`. electron-builder turns
these options of Electron (its fuses) in the program:

| Fuse                                    | State | Why                                                                 |
| --------------------------------------- | ----- | ------------------------------------------------------------------- |
| `RunAsNode`                             | on    | The tool server and the checks run the program as Node.js           |
| `EnableNodeOptionsEnvironmentVariable`  | off   | `NODE_OPTIONS` cannot change the program                            |
| `EnableNodeCliInspectArguments`         | off   | `--inspect` cannot open a debugger in it                            |
| `OnlyLoadAppFromAsar`                   | on    | The program loads only its archive                                  |
| `EnableEmbeddedAsarIntegrityValidation` | on    | Windows and macOS check the archive against its hash in the program |
| `EnableCookieEncryption`                | on    | The cookies of the window are encrypted with the key of the system  |
| `GrantFileProtocolExtraPrivileges`      | off   | The window is served from `alyvix-studio://`, never from `file:`    |

The tests of the application run against the program of the repository, which has none of
these fuses.

To build the installers of this system by hand, from the root of a clone with its submodule:

```sh
npm ci
npm run build
# The alyvix wheel of the submodule into alyvix-alpha/dist (see the runtime repository).
cd apps/desktop
cargo build --release --locked --manifest-path launcher/Cargo.toml   # Windows only
node --experimental-strip-types scripts/private-python.ts ../../alyvix-alpha/dist
npx electron-builder --publish never
node --experimental-strip-types scripts/private-python.ts ../../alyvix-alpha/dist --browser
ALYVIX_STUDIO_OFFLINE=1 npx electron-builder --publish never
```

`npx electron-builder --dir` makes only the unpacked program (`release/win-unpacked`,
`release/linux-unpacked` or `release/mac*/Alyvix Studio.app`), which is enough to try it.

**The packages of the private Python** are listed with their SHA-256 in
`apps/desktop/packaging/python-requirements.txt`: the dependencies of the runtime of the
submodule, with its extra `pytest`, for every system. When the submodule moves, write the list
again with [uv](https://docs.astral.sh/uv/) and commit it with the submodule:

```sh
uv pip compile alyvix-alpha/pyproject.toml --extra pytest --universal --python-version 3.12 \
  --generate-hashes --no-header --no-annotate -o apps/desktop/packaging/python-requirements.txt
```

`scripts/private-python.ts` stops with `pip check` when the list and the runtime do not agree.
Every module of the private Python is compiled at the build (`compileall`), with the hash of its
source instead of a time, and the programs of the build run with `-B`, so they write no compiled
file of their own. So two builds of one commit give the same private Python, file by file, and an
installed Studio never writes into its folder: an installation for all users, which a user cannot
write, starts as fast the second time as an installation for one user, and the uninstaller finds
only the files it installed.

## The workflow

`.github/workflows/installers.yml` runs on demand, for a tag `v*` and for a push to a branch
`ci/installer…`. Its jobs:

| Job             | What it proves                                                                                                                                                                                                                                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `build`         | On each system: the wheel of the submodule, the private Python twice with the same result, both installers, and the files of the updates                                                                                                                                                                          |
| `windows`       | On a clean machine, for the user and for all users, and offline: a silent installation with the files, the path, the association and `app-update.yml` (standard only); the checks below; a silent removal that leaves only the user data                                                                          |
| `linux-package` | The same with the `.deb` in Debian 13 and Ubuntu 24.04 and the `.rpm` in AlmaLinux 9 (containers with a virtual display), the checks run by a user that is not root, no library missing (`packaging/missing-libraries.sh`), and a reinstall over itself, as an upgrade, that keeps the command and the menu entry |
| `appimage`      | The checks with the AppImage on the runner; before them, that the AppImage names the packages to install where its sandbox is not allowed                                                                                                                                                                         |
| `macos`         | The same with the `.dmg` on a Mac with Apple silicon and one with Intel, with the signature of the application checked                                                                                                                                                                                            |
| `release`       | Only for a tag: one `latest-mac.yml` for both Macs, and a draft release with the installers, the files of the updates and `SHA256SUMS.txt`; the only job that may write to the repository                                                                                                                         |

When the build of one system fails or never starts (a runner that GitHub does not give, for
example), the jobs of the other systems still install and check their installers. The jobs of the
system without a build stop at their first step with "The build of installers-… is missing", and
the draft release is not made: it needs all four builds and every check.

The checks are `apps/desktop/scripts/check-installed.ts`, run by the installed program as
Node.js:

- **python**: the private Python imports its own `alyvix` and looks only into its own folder,
  with `PYTHONPATH`, `PYTHONHOME` and `PYTHONUSERBASE` leading to a folder whose `alyvix`,
  `sitecustomize` and `usercustomize` stop Python.
- **tools**: `alyvix-studio --mcp` writes only messages of the protocol on its standard output,
  lists its tools, and builds, saves and runs a small test case to its end against a page served
  on the machine. For the offline installer the run has an empty data folder of the runtime and
  a proxy that refuses every connection: it passes only with the browser inside, and the check
  makes sure nothing was downloaded. When the run fails, the check prints the standard error of
  the tool server and runs the saved test case again with `alyvix run --verbose` of the private
  Python, so that the log of the job has the technical cause.
- **window**: the program starts with a new user data folder, shows the editor, and ends with
  exit code 0 when its window is closed. The check reaches the window with the remote debugging
  of Chromium (`--remote-debugging-port`), a switch of the browser engine; Studio has no switch
  of its own for it. On Linux the check also finds the renderer process of the window.
- **box** (Linux): the program started with `--no-sandbox --start-failed`, as the command
  starts it after an error, writes the advice on its standard error and is still there, in its
  box, 10 seconds later, with no renderer process: no page, no window of Studio. A box needs a
  person, and the remote debugging does not answer while it is open, so the check ends the
  program itself. The Linux jobs also check the `Exec` line of the menu entry, and that a program
  that ends on SIGABRT gets the sentence of the command on its standard error and in the log.
