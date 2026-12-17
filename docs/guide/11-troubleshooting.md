# 11. When something goes wrong

Studio always says what went wrong and what you can do. This chapter collects the cases that
people meet most often. When nothing here helps, look at the log file (see
[chapter 10](10-settings.md#the-log-file)) and send it with your question.

## Studio does not know where the runtime is

The top bar has no Open, Save, Run or Record: it shows **New** and "Opening and saving need the
Alyvix runtime." The status bar says: "Studio does not know where the Alyvix runtime is. In the settings, under Runtime, enter
the full path of the Python interpreter of an environment where the alyvix package is installed."

![Studio without a runtime](images/no-runtime.png)

An installed Studio brings its own runtime, so this happens only when Studio runs from the
sources, or when the field **Python interpreter** of the settings names a Python that is gone.

1. Click **Settings**.
2. Under **Runtime**, empty the field **Python interpreter** to use the Python of Studio, or type
   the full path of a Python where the `alyvix` package is installed.

## A test case of Alyvix 4

Alyvix 4 saved a test case as one JSON file, also with the ending `.alyvix`. This version of
Studio cannot open it, and says so:

![A test case of Alyvix 4 was not opened](images/alyvix4.png)

The file is unchanged and still opens with Alyvix 4. Make the test case again in Studio, for
example by recording it (see [chapter 3](03-record.md)).

## A file that does not open

When a file cannot be opened, Studio names it and says why, with what to do:

| Studio says                                                                                            | What to do                                                             |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| It was saved by a newer version of Alyvix, which writes test cases that this version cannot read.      | Install the latest version of Alyvix Studio, then open the file again. |
| It is not a test case that Alyvix Studio can read, or it is damaged.                                   | Copy or download the file again, or open a backup copy of it.          |
| The file is not there any more: it was moved, renamed or deleted after it was opened.                  | Find the file and open it again.                                       |
| The file could not be read: you may not have the right to read it, or another program keeps it locked. | Check that you may read the file and close the programs that use it.   |

## The browser is missing, or its download fails

With the standard installer, Studio downloads the browser the first time a test case needs it
(see [chapter 1](01-install.md#the-first-start)). When the download fails, the window **The
browser was not downloaded** says why:

| Why                                              | What to do                                                                                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| This computer cannot reach the download server.  | Check the connection to the internet, then **Try again**. Without internet access, use the offline installer: it has the browser inside |
| The proxy of this computer refused the download. | Check the proxy variables `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`, then try again; or use the offline installer                      |
| The disk of your user folder is full.            | Free at least 1 GB on that disk, then try again                                                                                         |
| The download stopped going on.                   | Try again; on a slow connection, use the offline installer                                                                              |

When you use your own Python (the field **Python interpreter** of the settings), Studio does not
download the browser. A missing browser then stops the run with a message of the runtime that
names the command to run with that Python.

## The server refuses

| Studio says                                                                               | What to do                                                                                        |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Studio could not reach … Check the address and the network, then try again.               | Check the **Address of the server** of the profile, and your network                              |
| This is not a whole personal access token …                                               | Copy the token again from the server, whole, and paste it                                         |
| The server did not accept the sign-in: the token is not valid, or it expired.             | Make a new token on the server and sign in again                                                  |
| The server knows you, but your role does not allow reading the test cases of the tenant … | Check the **Tenant** of the profile, or ask the administrator for a role                          |
| This computer does not trust the certificate of …                                         | Compare the fingerprint with the one of the administrator (see [chapter 7](07-server.md#sign-in)) |
| The certificate of … is not valid for this connection.                                    | The certificate does not name the server. Ask the administrator to correct it                     |
| You are not signed in to the server …                                                     | Sign in again in **Settings**, **Servers**                                                        |
| This server has no identity provider.                                                     | Change the profile to sign in with a personal access token                                        |

## Studio does not start on Linux

- **The AppImage on Ubuntu 24.04 and later.** The system does not give the AppImage what its
  window needs. Studio says so in the terminal and in a window: install the `.deb` package of the
  same release instead.
- **"Cannot mount AppImage, please check your FUSE setup".** Install the `.deb` or `.rpm` package,
  or start the AppImage with the variable `APPIMAGE_EXTRACT_AND_RUN=1`.
- **In a container, or on a system without user namespaces**, the window cannot start its
  sandbox. Start Studio with the command `alyvix-studio`: it says what to do, in the terminal and
  in a small window, and writes the same sentence into the log file.

The details are in [the installers](../installers.md#installing).

## Where the log is

Click **Settings**, then **Open the log folder** in the section **Log**. Without a window, look in
the folder of your system:

| System  | Folder of the log              |
| ------- | ------------------------------ |
| Windows | `%APPDATA%\Alyvix Studio\logs` |
| Linux   | `~/.config/Alyvix Studio/logs` |
| macOS   | `~/Library/Logs/Alyvix Studio` |

Next: [keyboard shortcuts](12-shortcuts.md).
