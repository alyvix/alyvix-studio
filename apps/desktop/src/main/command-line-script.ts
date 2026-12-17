// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The texts of the macOS menu command "Install the Command Line Tool": the shell command that
// links the launcher, and the AppleScript that runs it with the rights of an administrator.

/** A text as one word of a POSIX shell: between single quotes, each single quote written as '\''. */
export function shellQuoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

/**
 * The shell command that makes `link` a symbolic link to `launcher`. It replaces only a link (of
 * an earlier installation); a file or a folder at that place stays, and the command fails.
 */
export function linkCommand(launcher: string, link: string): string {
  const target = shellQuoted(link);
  const folder = shellQuoted(link.slice(0, link.lastIndexOf("/")) || "/");
  return (
    `mkdir -p ${folder} || exit 1; ` +
    `if [ -e ${target} ] && [ ! -L ${target} ]; then exit 1; fi; ` +
    `ln -sfn ${shellQuoted(launcher)} ${target}`
  );
}

/** The AppleScript that runs the link command after macOS asks for the password of an administrator. */
export function administratorScript(launcher: string, link: string): string {
  const command = linkCommand(launcher, link).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  return `do shell script "${command}" with administrator privileges`;
}
