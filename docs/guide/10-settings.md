# 10. Settings, the log file and updates

Click **Settings** in the top bar to open the settings. Click it again to go back to the test
case. A change counts at once; there is no button to save the settings.

![The settings: Appearance and Runtime](images/settings.png)

## Appearance

**Theme**: **Light**, **Dark**, or **Same as the system**.

## Runtime

**Python interpreter**: leave it empty to use the Python that comes with Alyvix Studio. Type the
full path of another Python only when you want to use your own installation of the Alyvix
runtime. The line under the field says which Python is in use, and why.

## Debug

**IDE for breakpoints in code files**: the program that opens when a debug run stops on a line of
a code node (see [chapter 5](05-run-and-debug.md)): **Visual Studio Code**, **Cursor**,
**PyCharm**, **Other, with a command**, or **None: show the file in its folder**.

For Visual Studio Code, Cursor and PyCharm, the field **Program of the IDE** shows the program
that Studio starts. Studio finds it on your computer by itself. To use another one, write its
whole path in the field: Studio asks you once whether it may start it. Clear the field, or
press **Use the program that Studio finds**, to go back to that program. When Studio finds
none, the line under the field says so: write the path of the program there.

## Editor, Recorder and Advanced

- **Editor**: the small map of the graph at the bottom left of the canvas.
- **Recorder**: **Group the new nodes by page**, and **Take a definition screenshot for each
  action** (see [chapter 3](03-record.md#settings-of-the-recorder)).
- **Advanced**: how large graphs are drawn, such as the far view (see
  [chapter 2](02-the-window.md#move-around-on-the-canvas)). **Number of nodes above which a graph is large** is
  200: a graph with more nodes has a far view, any other is always drawn in full. A higher number
  can make a graph of that size slow on a computer without a graphics processor. Keep the default
  values unless a large graph is slow.

## Updates

In an installed Studio, **Look for a new version at start** says whether Studio asks for a new
version at each start. Studio never installs one without your choice (see
[chapter 1](01-install.md#updates)).

## The log file

Studio writes what goes wrong, and the messages of the Alyvix runtime, into a log file on your
computer. It never sends the file anywhere. When you ask for help with a problem, attach the file
yourself.

To find it, click **Open the log folder** in the section **Log**. The folder opens in the file
manager of your system.

![The section Log of the settings](images/settings-log.png)

| System  | Folder of the log              |
| ------- | ------------------------------ |
| Windows | `%APPDATA%\Alyvix Studio\logs` |
| Linux   | `~/.config/Alyvix Studio/logs` |
| macOS   | `~/Library/Logs/Alyvix Studio` |

The log can hold the addresses and the texts of the pages that your test cases visit. Look at it
before you send it to somebody.

## Servers, the assistant and the vault

**Servers** holds your server profiles (see [chapter 7](07-server.md)).

**Assistant** holds the assistants of the panel of the assistant: for each one the service, its
key, the model and the effort. **Test** sends one tiny request and says whether it works;
**Change** and **Remove** do what they say. How to add one is in
[chapter 9](09-assistant.md#add-an-assistant).

**Vault**: Studio keeps your secrets, server tokens and the keys of the assistants encrypted.
Usually the protection of your operating system does this, and the section says so. On a
computer that cannot protect secrets by itself (for example Linux without a keyring), Studio asks
you for a **passphrase** of at least 12 characters, and asks for it again after each start: type
it and click **Unlock**. Studio cannot recover a forgotten passphrase.

## Keyboard shortcuts

The section **Keyboard shortcuts** lists every key. To change one, click the key, then press the
new one; Escape keeps the old key. **Restore the default keys** brings back the keys of Studio.
The default keys are in [chapter 12](12-shortcuts.md).

Next: [when something goes wrong](11-troubleshooting.md).
