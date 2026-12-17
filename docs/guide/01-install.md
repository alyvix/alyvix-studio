# 1. Install Alyvix Studio

Studio comes as an installer for Windows, Linux and macOS. The installer has everything: the
program, the Alyvix runtime with a Python of its own, the command `alyvix-studio`, and the link
between `.alyvix` files and Studio. You do not install anything else first.

## Choose the installer

Each system has two installers. Download them from the
[releases of Alyvix Studio](https://github.com/alyvix/alyvix-studio/releases).

- **The standard installer** has no browser inside. Studio downloads the browser once, the first
  time a test case needs it.
- **The offline installer** has the browser inside. Use it on a computer without access to the
  internet. Its name has `-offline` in it.

| System                              | File of the standard installer                  |
| ----------------------------------- | ----------------------------------------------- |
| Windows (64 bit)                    | `Alyvix-Studio-<version>-win-x64.exe`           |
| Debian, Ubuntu                      | `Alyvix-Studio-<version>-linux-amd64.deb`       |
| Red Hat, AlmaLinux, Fedora          | `Alyvix-Studio-<version>-linux-x86_64.rpm`      |
| Any Linux, without installing       | `Alyvix-Studio-<version>-linux-x86_64.AppImage` |
| macOS, Apple silicon (M1 and later) | `Alyvix-Studio-<version>-mac-arm64.dmg`         |
| macOS, Intel processor              | `Alyvix-Studio-<version>-mac-x64.dmg`           |

A name that ends with `-unsigned` is an installer without a signature. Windows and macOS warn you
before they start it: see "A warning before the start" below.

## Install on Windows

1. Double-click the `.exe` file.
2. Choose whether Studio is only for you (the default, no administrator needed) or for all users
   of the computer, and choose the folder.
3. Finish the installer. Studio is in the Start menu.

The installer also puts the command `alyvix-studio` on the path: a terminal that you open after
the installation finds it.

## Install on Linux

On Debian and Ubuntu, in a terminal:

```sh
sudo apt install ./Alyvix-Studio-<version>-linux-amd64.deb
```

On Red Hat Enterprise Linux, AlmaLinux, Rocky Linux and Fedora:

```sh
sudo dnf install ./Alyvix-Studio-<version>-linux-x86_64.rpm
```

The package manager also installs the libraries that Studio needs. Studio is then in the menu of
your desktop, and `alyvix-studio` works in a terminal.

**The AppImage** needs no installation:

1. Make the file executable: `chmod +x Alyvix-Studio-<version>-linux-x86_64.AppImage`.
2. Double-click it.

On Ubuntu 24.04 and later the AppImage does not start, because the system does not give it what
its window needs. Studio says so and names the `.deb` and `.rpm` files to install instead.

## Install on macOS

1. Open the `.dmg` file.
2. Drag **Alyvix Studio** into **Applications**.
3. Start it from Applications.

To use the command `alyvix-studio` in a terminal, choose **Alyvix Studio, Install the Command Line
Tool…** in the menu bar. macOS may ask for the password of an administrator.

## A warning before the start

An installer without a signature (its name ends with `-unsigned`) gets a warning:

- **Windows** shows a warning of SmartScreen. Choose **More info**, then **Run anyway**.
- **macOS** refuses to open the application the first time. Open it with a right click and
  **Open**, or allow it in **System Settings, Privacy & Security**.

## The first start

Studio opens a window with a new, empty test case. At the bottom left it shows the version of the
Alyvix runtime, for example "Alyvix runtime 0.1.0". Chapter 2 explains the window.

With the standard installer, the browser is not there yet. The first time you record, inspect a
page or run a test case with web nodes, Studio downloads it. A window shows **Downloading the
browser for web pages** with the share that is done. This happens once: every test case uses the
same browser afterwards. If the download fails, the window says why and what to do (see
[chapter 11](11-troubleshooting.md)).

## Open a test case with a double click

After the installation, a double click on an `.alyvix` file opens it in Studio. When Studio is
open already, the file opens in a new window. In a terminal, `alyvix-studio shop.alyvix` does the
same.

## Updates

Studio looks for a new version once at each start, and tells you in a corner of the window:
"Alyvix Studio 0.2.0 is available" (with the number of the new version).

- On Windows and macOS, with a signed installer, Studio downloads the new version itself. Choose
  **Restart and update** to install it now, or **Later**. Studio never restarts without your
  choice. A test case with unsaved changes is offered to you again after the restart.
- Everywhere else (Linux, and installers without a signature), choose **Open the release page**,
  download the new installer and install it over the old version. Your settings and test cases
  stay.

The offline installer never looks for updates. To stop the check, see
[chapter 10](10-settings.md).

## Remove Studio

| System  | How                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------- |
| Windows | **Settings, Apps**, Alyvix Studio, **Uninstall**                                                  |
| Linux   | `sudo apt remove alyvix-studio` or `sudo dnf remove alyvix-studio`; the AppImage: delete the file |
| macOS   | Drag Alyvix Studio from Applications to the trash                                                 |

The removal keeps your settings, your server profiles and your test cases. The folders where they
are, and every other detail of the installers, are in [the installers](../installers.md).
