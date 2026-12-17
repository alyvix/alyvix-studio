// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

//! `alyvix-studio`, the command of Alyvix Studio on the path of Windows. The installer puts it in
//! `resources\bin` and adds that folder to the path.
//!
//! - `alyvix-studio --mcp [ARGUMENTS]` runs the tool server: the Studio program as plain Node.js
//!   (`ELECTRON_RUN_AS_NODE`) on `dist\main\tool-server.js`, with the standard streams of this
//!   command, and ends with its exit code. The graphical start of Electron writes an empty line
//!   on the standard output of Windows, which a client of the protocol would read as a message.
//! - `alyvix-studio [ARGUMENTS]` starts Studio with the arguments (a test case to open) and ends
//!   at once.
//!
//! A program and not a command script: a client of the protocol starts its server without a
//! shell, and Windows starts only programs that way.

use std::env;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

const TOOL_SERVER_SWITCH: &str = "--mcp";
const STUDIO_PROGRAM: &str = "Alyvix Studio.exe";

fn main() -> ExitCode {
    let arguments: Vec<OsString> = env::args_os().skip(1).collect();
    let Some((install, resources)) = folders() else {
        eprintln!(
            "alyvix-studio: the folder of Alyvix Studio was not found. Install Alyvix Studio again."
        );
        return ExitCode::FAILURE;
    };
    let studio = install.join(STUDIO_PROGRAM);
    if arguments
        .iter()
        .any(|argument| argument == TOOL_SERVER_SWITCH)
    {
        serve_tools(&studio, &resources, &arguments)
    } else {
        start_studio(&studio, &arguments)
    }
}

/// The installation folder and its folder `resources`: this program is in `resources\bin`.
fn folders() -> Option<(PathBuf, PathBuf)> {
    let program = env::current_exe().ok()?;
    let resources = program.parent()?.parent()?;
    Some((resources.parent()?.to_path_buf(), resources.to_path_buf()))
}

fn serve_tools(studio: &Path, resources: &Path, arguments: &[OsString]) -> ExitCode {
    let tool_server = resources
        .join("app.asar")
        .join("dist")
        .join("main")
        .join("tool-server.js");
    let status = Command::new(studio)
        .arg(tool_server)
        .args(arguments)
        .env("ELECTRON_RUN_AS_NODE", "1")
        .status();
    match status {
        // A code that does not fit the exit code of this program is a failure all the same.
        Ok(status) => ExitCode::from(
            status
                .code()
                .and_then(|code| u8::try_from(code).ok())
                .unwrap_or(1),
        ),
        Err(error) => {
            eprintln!(
                "alyvix-studio: the tool server could not start: {error}. Install Alyvix Studio again."
            );
            ExitCode::FAILURE
        }
    }
}

fn start_studio(studio: &Path, arguments: &[OsString]) -> ExitCode {
    match Command::new(studio).args(arguments).spawn() {
        Ok(_) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!(
                "alyvix-studio: Alyvix Studio could not start: {error}. Install Alyvix Studio again."
            );
            ExitCode::FAILURE
        }
    }
}
