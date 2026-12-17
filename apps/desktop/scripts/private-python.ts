// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Makes the private Python of an installer in `staging/python`, for the system this script runs
// on: Python of one release of python-build-standalone, its SHA-256 checked, with the packages of
// `packaging/python-requirements.txt` (each file checked against its SHA-256) and the alyvix
// wheel of the submodule. With `--browser` it also puts the browser of the offline installer in
// `staging/browsers`; without, it removes that folder. See docs/installers.md.
//
//   node --experimental-strip-types scripts/private-python.ts <folder of the wheel> [--browser]

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readdirSync } from "node:fs";
import { mkdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { extract } from "tar";

const RELEASE = "20261215";
const PYTHON_VERSION = "3.12.16";

/** The archive of each system, by `process.platform-process.arch`, with its SHA-256. */
const ARCHIVES: Readonly<Record<string, { readonly triple: string; readonly sha256: string }>> = {
  "win32-x64": {
    triple: "x86_64-pc-windows-msvc",
    sha256: "51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da",
  },
  "linux-x64": {
    triple: "x86_64-unknown-linux-gnu",
    sha256: "482ab7e324d42b0701f9ae88a8a86e9591b84a9a89d69e91d760796474609aad",
  },
  "darwin-arm64": {
    triple: "aarch64-apple-darwin",
    sha256: "608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255",
  },
  "darwin-x64": {
    triple: "x86_64-apple-darwin",
    sha256: "c6383b7e07bfda82bde259e716b1a66b57e794601bc883c4a60a14d5685fa995",
  },
};

const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const INSTALL_TIMEOUT_MS = 20 * 60_000;

const desktop = resolve(import.meta.dirname, "..");
const staging = join(desktop, "staging");
const python = join(staging, "python");
const windows = process.platform === "win32";

/**
 * The interpreter that Studio starts. Next to it is the `._pth` file, which Python reads before
 * anything else: it fixes `sys.path`, and makes Python ignore `PYTHONPATH`, `PYTHONHOME`, the
 * other `PYTHON*` variables and the registry. On Linux and macOS the interpreter is a link in the
 * top folder to `bin/python3.12`, so that the folder of the `._pth` file is the prefix of Python.
 * The file has no line `import site`: the module `site` would add the packages of the user
 * (`site.USER_SITE`, also through `PYTHONUSERBASE`), and nothing else can stop it there.
 */
const interpreter = windows ? join(python, "python.exe") : join(python, "python3");

async function main(argv: readonly string[]): Promise<void> {
  const [wheels, ...options] = argv;
  if (wheels === undefined || options.some((option) => option !== "--browser")) {
    throw new Error("usage: private-python.ts <folder of the alyvix wheel> [--browser]");
  }
  const archive = ARCHIVES[`${process.platform}-${process.arch}`];
  if (archive === undefined) {
    throw new Error(`no Python archive for ${process.platform}-${process.arch}`);
  }
  const wheel = theWheel(resolve(wheels));
  const downloaded = await download(archive.triple, archive.sha256);
  await rm(python, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  // The archive holds one folder, `python`.
  await extract({ file: downloaded, cwd: staging });
  await isolate();
  if (process.platform === "linux") await withoutCrypt();
  const scripts = join(python, windows ? "Scripts" : "bin");
  const scriptsBefore = new Set(readdirSync(scripts));
  pip(
    "install",
    "--require-hashes",
    "--no-deps",
    "--only-binary",
    ":all:",
    "--requirement",
    join(desktop, "packaging", "python-requirements.txt"),
  );
  pip("install", "--no-deps", "--no-index", wheel);
  // The list and the wheel must agree: a dependency that the runtime of the submodule asks for
  // and the list does not hold, or holds in another version, stops the build here.
  pip("check");
  // pip writes the commands of the packages with the absolute path of this build in them: they
  // would not work once installed elsewhere. The runtime is started as `python -m alyvix`.
  for (const name of readdirSync(scripts)) {
    if (!scriptsBefore.has(name)) await rm(join(scripts, name), { force: true });
  }
  compileAll();
  await rm(join(staging, "browsers"), { recursive: true, force: true });
  if (options.includes("--browser")) addBrowser();
}

/** The only alyvix wheel of the folder. */
function theWheel(folder: string): string {
  const found = readdirSync(folder).filter(
    (name) => name.startsWith("alyvix_alpha-") && name.endsWith(".whl"),
  );
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one alyvix wheel in ${folder}, found ${found.length}`);
  }
  return join(folder, found[0]);
}

/** The archive of Python, downloaded once into `staging/downloads` and checked every time. */
async function download(triple: string, sha256: string): Promise<string> {
  const name = `cpython-${PYTHON_VERSION}+${RELEASE}-${triple}-install_only_stripped.tar.gz`;
  const folder = join(staging, "downloads");
  const file = join(folder, name);
  if (existsSync(file) && (await sha256Of(file)) === sha256) return file;
  await mkdir(folder, { recursive: true });
  const address = `https://github.com/astral-sh/python-build-standalone/releases/download/${RELEASE}/${encodeURIComponent(name)}`;
  const response = await fetch(address, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok || response.body === null) {
    throw new Error(`the download of ${address} failed: ${response.status}`);
  }
  const partial = `${file}.partial`;
  await pipeline(
    Readable.fromWeb(response.body as ReadableStream<Uint8Array>),
    createWriteStream(partial),
  );
  const actual = await sha256Of(partial);
  if (actual !== sha256) {
    await rm(partial, { force: true });
    throw new Error(`${name} has the SHA-256 ${actual}, not ${sha256}`);
  }
  await rename(partial, file);
  return file;
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/** Makes the Python of `staging/python` blind to every other Python of the machine. */
async function isolate(): Promise<void> {
  const paths = windows
    ? ["Lib", "DLLs", "Lib/site-packages"]
    : ["lib/python3.12", "lib/python3.12/lib-dynload", "lib/python3.12/site-packages"];
  if (!windows) await symlink(join("bin", "python3.12"), interpreter);
  // On Windows the file is found next to python312.dll, elsewhere next to the interpreter.
  const pth = windows ? join(python, "python312._pth") : `${interpreter}._pth`;
  await writeFile(pth, `${paths.join("\n")}\n`);
}

/**
 * The C part of the module `crypt` needs `libcrypt.so.1`, which Red Hat Enterprise Linux 9 has
 * only in the extra package `libxcrypt-compat`. Nothing of Alyvix or of its packages imports the
 * module (deprecated, and gone in Python 3.13), so it is left out: `import crypt` then fails, as
 * on Windows.
 */
async function withoutCrypt(): Promise<void> {
  const dynload = join(python, "lib", "python3.12", "lib-dynload");
  for (const name of readdirSync(dynload)) {
    if (name.startsWith("_crypt.")) await rm(join(dynload, name));
  }
}

/**
 * Every module of the Python gets its compiled file, checked against the hash of its source: an
 * installed Studio never writes one (a folder for all users cannot be written, and the uninstaller
 * would have to find them), and two builds give the same bytes.
 */
function compileAll(): void {
  run(interpreter, [
    "-B",
    "-m",
    "compileall",
    "-q",
    "-j",
    "0",
    "--invalidation-mode",
    "checked-hash",
    join(python, windows ? "Lib" : join("lib", "python3.12")),
  ]);
}

function pip(...args: string[]): void {
  // --isolated: no configuration file and no variable of pip on this machine changes the build.
  run(interpreter, [
    "-B",
    "-m",
    "pip",
    "--isolated",
    "--disable-pip-version-check",
    ...args,
    ...(args[0] === "install" ? ["--no-warn-script-location"] : []),
  ]);
}

/**
 * The browser of the offline installer, with the command of the runtime. It is kept apart from
 * staging/python, so two builds of the Python compare alike; the installer puts it into the
 * Python (resources/python/browsers), where the runtime looks before the folder of the user.
 */
function addBrowser(): void {
  run(interpreter, ["-B", "-m", "alyvix", "browsers", "install"], {
    PLAYWRIGHT_BROWSERS_PATH: join(staging, "browsers"),
  });
}

function run(program: string, args: readonly string[], env: NodeJS.ProcessEnv = {}): void {
  const done = spawnSync(program, args, {
    stdio: "inherit",
    timeout: INSTALL_TIMEOUT_MS,
    // -B: the programs of the build write no compiled file of the modules they import; with
    // SOURCE_DATE_EPOCH, the files that pip compiles carry the hash of their source, not a time.
    env: { ...process.env, SOURCE_DATE_EPOCH: "315532800", ...env },
  });
  if (done.error !== undefined) throw done.error;
  if (done.status !== 0) {
    throw new Error(`${[program, ...args].join(" ")} ended with ${done.status ?? done.signal}`);
  }
}

await main(process.argv.slice(2));
