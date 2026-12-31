# Testing

What the tests of the repository check, and how the continuous integration runs them.

The tests of `graph-model` read the fixtures and descriptors of `alyvix-alpha/alyvix/spec`, so they need
the submodule. `npm run test:e2e` builds the desktop application, starts it and checks from inside
its window the rules of [desktop.md](desktop.md), the new test case on the canvas with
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
passes with its states and its measure, and the file opened again with all of it. The same
journey ends with the place and zoom of a graph and of a picture, looked at again after another tab
and after a new start of the application without a save. The test of the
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
node with a test case in memory, the same picture at the same place, and the list next to it. The
places of the picture and of the list in a narrow window, between the panels, are checked in the
application itself (`apps/desktop/e2e/application.test.ts`).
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

The whole chain with the real products (`apps/desktop/e2e/real-server.test.ts`) is skipped unless
the environment names an Alyvix Server with a runner: the workflow "Containers" of the server
repository starts one and runs this file. A user records a page with the pointer and the keyboard
of the system, runs the test case on the computer, saves it to the server with a schedule, runs
it once there and replays the runs of the server. The variables it reads are listed at the top of
the file.

The links of the documents are checked by `tests/documentation-links.test.ts`, part of `npm test`:
every relative link and picture of `README.md` and of `docs/` leads to a file that exists, and
every heading that a link names is there.

The pictures of the user guide are not a test. `npm run guide:pictures` builds the application,
does each step of the guide in a real window and saves the pictures in `docs/guide/images`; see
[guide/README.md](guide/README.md#the-pictures-of-this-guide).

The licenses allowed for dependencies are listed in `tests/dependency-licenses.test.ts`. The IBM
Plex fonts are under the SIL Open Font License, which that test allows for the two font packages
only: the fonts are shipped as files of their own, never linked into the program.

## Continuous integration

The continuous integration (`.github/workflows/ci.yml`) runs the same commands on Windows, Linux
and macOS, and then the tests of the built desktop application (on Linux inside a virtual
display). The frame limits of the end-to-end tests are three times larger there
(`SLACK` in `packages/editor-ui/e2e/budget.ts`): a machine of the workflow is a shared virtual
machine without a graphics processor. The submodule is checked out at the
commit this repository pins; the runtime repository is public, so the workflow needs no secret.

The check of the advisories (`npm audit`) is the last step, and it runs also when a step before
it failed. An advisory for a dependency can come out on any day, without a change here: it
still fails the job, but the results of the tests are there to read. The fix is a newer version
of that dependency, most times with an entry in `overrides` of `package.json`; after it, check
the lockfile with `npm ci --dry-run`.

The workflow of the installers (`.github/workflows/installers.yml`) runs on demand, for a tag `v*`
and for a push to a branch `ci/installer…`. It builds both installers on each system, installs
them on clean machines (Windows, Debian, Ubuntu, AlmaLinux, the AppImage, macOS on Apple silicon
and on Intel), checks the private Python, the tool server with a run and the window, removes them
again, and for a tag makes a draft release; see [installers.md](installers.md).

The workflow `.github/workflows/e2e-repeat.yml` looks for tests that pass only sometimes: for a
push to a branch `repeat/…` it runs the end-to-end tests five times in a row, on two machines of
each system.
