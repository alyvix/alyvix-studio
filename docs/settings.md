# The settings file

The settings of a user are kept in one JSON file, `settings.json`, in the user data folder of
Studio. Studio changes it when the user changes a setting in the window, and the user may also
change it by hand with any text editor: Studio notices the change and the window follows it at
once.

| System  | File                                                        |
| ------- | ----------------------------------------------------------- |
| Windows | `%APPDATA%\Alyvix Studio\settings.json`                     |
| macOS   | `~/Library/Application Support/Alyvix Studio/settings.json` |
| Linux   | `~/.config/Alyvix Studio/settings.json`                     |

The file exists only after a first change. Without it every setting has its default.

## Sections

The file has one object per section. A setting that is not in the file has its default.

```json
{
  "appearance": { "theme": "dark" },
  "runtime": { "python": "C:\\envs\\alyvix\\Scripts\\python.exe" },
  "editor": { "shortcuts": { "find": "Control+K" } },
  "advanced": { "far_view_zoom": 0.4 }
}
```

| Setting                                                                 | Values                                                     | Default    | Meaning                                                                                                                                                 |
| ----------------------------------------------------------------------- | ---------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `appearance.theme`                                                      | `"light"`, `"dark"`, `"system"`                            | `"system"` | The theme of the window; `system` follows the operating system                                                                                          |
| `runtime.python`                                                        | `""` or a full path                                        | `""`       | The Python interpreter of an environment where the `alyvix` package is installed. Empty: the variable `ALYVIX_STUDIO_PYTHON`, else the private Python   |
| `debug.ide`                                                             | `"folder"`, `"vscode"`, `"cursor"`, `"pycharm"`, `"other"` | `"folder"` | The IDE that opens a code file when a debug run stops on one of its lines, or from the code view. `folder`: no IDE, the file is shown in its folder     |
| `debug.ide_command`                                                     | a text, at most 1024 characters                            | `""`       | The command of the IDE `other`: a program and its arguments (see below)                                                                                 |
| `debug.vscode_program`, `debug.cursor_program`, `debug.pycharm_program` | a whole path, or an empty text                             | `""`       | The program of that IDE, when the user chose it. Empty: the program that Studio finds on the computer (see below)                                       |
| `editor.minimap`                                                        | `true`, `false`                                            | `true`     | The small map of the graph in a corner of the canvas. The far view never shows it                                                                       |
| `editor.panels`                                                         | an object of panel and size                                | see below  | The width of the left and of the right panel, the height of the bottom one, and the width of the panel of the assistant, in CSS pixels; 0 hides a panel |
| `recorder.group_by_page`                                                | `true`, `false`                                            | `false`    | A recording puts its nodes into a group for each page of the site, named by its address; `false` leaves them flat                                       |
| `recorder.screenshots`                                                  | `true`, `false`                                            | `true`     | A recording takes a definition screenshot for each action                                                                                               |
| `editor.shortcuts`                                                      | an object of action and key                                | `{}`       | The keys of the editor that the user changed; an action that is not in it has its default key (see below)                                               |
| `updates.check`                                                         | `true`, `false`                                            | `true`     | An installed Studio looks for a newer version once at each start ([installers.md](installers.md), "Updates"); `false`: it never asks                    |
| `advanced.far_view`                                                     | `true`, `false`                                            | `true`     | Below the zoom level of the far view, a large graph is drawn without its texts, pictures and data edges; its nodes keep their size                      |
| `advanced.far_view_nodes`                                               | a whole number, 0 or more                                  | `200`      | The number of nodes above which a graph is large: a graph with more has a far view, any other is always drawn in full. `0`: every graph has one         |
| `advanced.far_view_zoom`                                                | a number above 0, at most 1                                | `0.35`     | The zoom level below which the far view starts                                                                                                          |
| `advanced.only_visible_nodes`                                           | `true`, `false`                                            | `true`     | At a working zoom, only the nodes on screen are in the page                                                                                             |
| `advanced.far_view_keeps_all_nodes`                                     | `true`, `false`                                            | `true`     | In the far view, every node stays in the page                                                                                                           |
| `assistant.list`                                                        | a list of at most 20 assistants                            | `[]`       | The assistants of the panel (see below); the window changes it only through the section Assistant                                                       |

`assistant.list` holds one object per assistant, without its key:

```json
{
  "assistant": {
    "list": [
      {
        "id": "0f8fad5b-d9cb-469f-a165-70867728950e",
        "provider": "zai",
        "model": "glm-5.4",
        "effort": "high"
      },
      {
        "id": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        "provider": "custom",
        "name": "Company gateway",
        "protocol": "openai",
        "base_url": "https://ai.example.com/v1",
        "model": "gpt-6.3-astra",
        "effort": "default"
      }
    ]
  }
}
```

- `id`: a UUID that Studio gives. The key of the assistant is in the vault under the scope
  `assistant:<id>`, with the base address it was given for, never in this file.
- `provider`: a preset (`anthropic`, `openai`, `gemini`, `xai`, `mistral`, `deepseek`, `zai`,
  `groq`, `openrouter`, `ollama`, `lmstudio`) or `custom`. A custom one has `name`, `protocol`
  (`openai` for Chat Completions, `anthropic` for the Messages API) and `base_url` (`https://`, or
  `http://` only on this computer).
- `model`: the id of the model at the provider; empty until the user chose one.
- `effort`: `default`, `low`, `medium` or `high` (see [assistant.md](assistant.md)).

The window cannot write `assistant.list` with a plain settings write: only the channels of the
section Assistant change it, so a page cannot point an assistant and its key to another address.
A list that does not fit, for example with a `key` member, is read as the default, empty list.

`debug.ide_command` is read word by word: each word is one argument of the program, and a word
in double quotes may hold spaces (a program path, for example). `{file}`, `{line}`, `{workspace}`
and `{port}` stand for the code file, its line, the folder of the code of the test case and the
port of the debug server; they are put in as they are, so a path with spaces stays one argument.
"Open in the IDE" of the code view uses the same command, with `{port}` empty: no run waits.
An example: `"C:\Program Files\My Editor\editor.exe" {file}:{line}`. Studio starts this program,
so the window asks the user before it takes a new command; a command written by hand into the
file is taken as it is. How the IDE gets to the line and attaches is in
[desktop.md](desktop.md) ("A breakpoint in the code").

For Visual Studio Code, Cursor and PyCharm the section Debug has a field **Program of the
IDE**. It shows the program that is started. While the setting of that IDE is empty, this is
the program that Studio finds on the computer: the command of the IDE on the search path, or
else the newest launcher in the folder where its installer puts it (`foundProgram` in
`apps/desktop/src/main/ide.ts`). A path that the user writes there is kept in the setting and
used instead; a field that the user clears, the button **Use the program that Studio finds** and a
setting back at its default show and use the found program again. The path that Studio found is never written into the settings, so a
newer version of the IDE is found without a change. The main process takes a path only when a
file is there and the user says yes to the question, as for the command.

The five settings of `advanced` decide how large graphs are drawn. Their defaults come from
measures with 2 000 nodes: with other values a large graph can become slow, and "Restore
defaults" in the window removes the five of them from the file. The
number of nodes counts the boxes of the graph on screen: its nodes, and each collapsed group as
one. The default zoom level of the far
view was measured again with the canvas and kept: just above it, a full HD window shows at most
about 270 full nodes of a dense graph. The window gives these five values to the canvas as its
`rendering` property (`canvasRendering` in `packages/editor-ui/src/app/rendering.ts`), so the
canvas follows a change at once.

`editor.panels` is `{ "left": 256, "right": 352, "bottom": 192, "assistant": 384 }` by default.
The user changes a size by dragging the border between a panel and the canvas; a double click on
the border, or Enter while it has the focus, hides the panel or brings it back, and the arrow keys
move it. A panel has a smallest size (176, 240, 96 and 288 pixels), and it always leaves room for
the canvas: in a narrower window the panels are drawn narrower than their sizes, down to the smallest
ones, and the canvas keeps 240 pixels. No panel is hidden by the window: only the user hides one. A
window too narrow for the smallest sizes too (less than 959 pixels with the left panel, the
Properties panel and the assistant, so also a page made larger with the zoom of the View menu) still
leaves the canvas its 240 pixels: the panels that are shown share the rest in proportion to their
smallest sizes (`panelParts` in `panel-size.ts`), so that every panel stays and the page does not
scroll sideways. At 800 pixels the three are 136, 185 and 223 pixels wide; a panel that the user
hides leaves its part to the others. The style sheet of `EditorApp.vue` holds these rules. In a low page the bottom panel is drawn lower in the same way (`drawnBottom` in
`panel-size.ts`): the graphs keep their tabs and 120 pixels of canvas, the panel its smallest
size, and in a still lower page the panel has half of the height. The window measures that height,
because the top bar and the status bar wrap. A panel that is drawn smaller keeps its size in the
setting, and has it again when the window has the room. The panel of the assistant is opened and
closed with its button in the top bar or its key; its border closes it instead of making it 0 wide,
so it opens again with the width it had.

`editor.shortcuts` holds only the keys that differ from the defaults, which are in
`DEFAULT_SHORTCUTS` of `packages/editor-ui/src/app/shortcuts.ts`. A key is written as its
modifiers in the order `Control`, `Alt`, `Shift`, `Meta`, then the key: `Control+Shift+Z`, `F`,
`Home`, `Space`. The Keyboard shortcuts section of the settings view changes them: the user clicks
the key of an action and presses the new one. A key that another action already has is refused
with a sentence that names that action. In a file changed by hand, a key that clashes with another
one is not used: that action keeps its default key. An action that Studio does not know is
ignored. "Restore the default keys" removes the setting.

On macOS the default keys have Command where the table below has Control: `Meta+Z`, `Meta+C`,
`Meta+F2` in the file, shown as `Command+Z` in the settings view. Redo is `Shift+Meta+Z` there,
and the key of the assistant `Shift+Meta+A`.

| Action                                                    | Default key                                |
| --------------------------------------------------------- | ------------------------------------------ |
| `undo`, `redo`                                            | `Control+Z`, `Control+Y`                   |
| `find` (the search for a node in every graph)             | `Control+F`                                |
| `copy`, `cut`, `paste`                                    | `Control+C`, `Control+X`, `Control+V`      |
| `add_node` (the search menu), `turn`, `group`             | `Tab`, `O`, `Control+G`                    |
| `zoom_to_fit`, `zoom_to_selection`                        | `Home`, `F`                                |
| `align_left`, `align_right`, `align_top`, `align_bottom`  | `Shift+A`, `Shift+D`, `Shift+W`, `Shift+S` |
| `align_centers`, `align_middles`                          | `Shift+C`, `Shift+M`                       |
| `distribute_horizontally`, `distribute_vertically`        | `Shift+H`, `Shift+V`                       |
| `tidy_up` (the automatic layout)                          | `Shift+T`                                  |
| `debug_continue`, `debug_pause`, `debug_stop`             | `F9`, `F6`, `Control+F2`                   |
| `debug_step_over`, `debug_step_into`, `debug_step_out`    | `F8`, `F7`, `Shift+F8`                     |
| `debug_toggle_breakpoint` (the line of the code view)     | `Control+F8`                               |
| `assistant` (opens and closes the panel of the assistant) | `Control+Shift+A`                          |

The keys of a run that waits are the ones of PyCharm: `F11`, the key of "step into" in other IDEs,
makes the window full screen in Studio. `debug_toggle_breakpoint` works in the code view, on the
line of the cursor.

The Delete key of the canvas and the arrow keys of the lists (palette, outline, search) are not in
the table: they are the keys of those widgets.

The environment variable `ALYVIX_STUDIO_PYTHON` is only for development and tests: an interpreter
set in the file wins over it. When both are empty, an installed Studio uses its private Python,
the one that comes with the installer ([installers.md](installers.md)); in a clone of the
repository there is none, and the window says where to set the interpreter. Under the field of
the interpreter, **Settings, Runtime** says which interpreter is in use and why.

## Wrong values and keys of your own

- **A value that is not valid** (a theme that does not exist, a zoom level of 5, a path that is
  not a full path, a section that is not an object) is read as its default. The other values of
  the file are still used, and the wrong value stays in the file until it is corrected or the
  setting is changed in the window.
- **A key that Studio does not know** stays in the file: Studio never removes it.
- **A file that is not JSON**, or not a JSON object, gives the defaults for every setting. Studio
  then refuses to save a setting from the window, so that nothing of the file is lost, and says
  that the file must be corrected or deleted first. The reason is written to the log of Studio.
- **A save is atomic**: Studio writes a new file next to the old one and then puts it in its
  place, so a crash leaves the old file or the new one, never half of one. Windows does not let
  a file be replaced while another program has it open (a virus scanner, an editor), so Studio
  tries again for about a second before it says that the settings could not be saved.

## How a setting travels

```mermaid
flowchart LR
    FILE[("settings.json in the user data folder")]
    subgraph main ["Main process"]
        STORE["main/settings.ts: SettingsStore"]
        HOST["main/host.ts: settings.read, settings.write"]
        THEME["nativeTheme.themeSource"]
        RUN["runtime.start: runtimeCommand"]
    end
    subgraph window ["Window"]
        DH["renderer/desktop-host.ts: HostBridge.settings"]
        APP["EditorApp.vue: theme class, runtime, rendering of the canvas"]
        VIEW["SettingsView.vue"]
    end
    USER["The user with a text editor"]
    USER -->|"edits"| FILE
    FILE -->|"read and checked against SETTINGS"| STORE
    STORE -->|"atomic write of the changed keys"| FILE
    FILE -->|"change seen by fs.watch"| STORE
    HOST -->|"values, changes"| STORE
    STORE -->|"new values of the changed settings, settings.changed"| DH
    STORE -->|"appearance.theme"| THEME
    RUN -->|"runtime.python"| STORE
    DH -->|"invoke settings.read, settings.write"| HOST
    DH -->|"onChanged"| APP
    APP -->|"values"| VIEW
    VIEW -->|"write, null for a default"| DH
```

_The settings file and the code that reads and writes it. `SettingsStore` reads the file at the
start and again whenever it changes on disk, checks every value against the JSON schema of its
setting, and sends the new values of the settings that changed to every page of the application.
A request of the window to change a setting is checked against the same schemas before anything
is written. The window never learns where the file is._

## Adding a setting

Every setting is one entry of `SETTINGS` in `packages/editor-ui/src/host/settings.ts`: its section,
its name, the JSON schema of its value and its default. The check of the file, the check of the
requests of the window and the reading of a default all come from that list, so a new setting
needs nothing else in the host. Its label and help go to the translation file
`packages/editor-ui/src/i18n/en.json`.
