// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// How electron-builder makes the installers of this system (docs/installers.md). Before it runs,
// `npm run build` writes dist/ and scripts/private-python.ts writes staging/python (and, for the
// offline installer, staging/browsers); on Windows the launcher is built with Cargo.
//
// ALYVIX_STUDIO_OFFLINE=1 makes the offline installer: the browser inside, "-offline" in the
// names. Signing follows the variables of electron-builder (CSC_LINK, CSC_KEY_PASSWORD and, on
// macOS, the variables of the notarisation); without CSC_LINK the build is not signed and its
// names end with "-unsigned".

import { createRequire } from "node:module";
import type { Configuration } from "electron-builder";

// npm puts Electron in the node_modules of the workspace root, where electron-builder does not
// look: the version comes from the installed package.
const electron = createRequire(import.meta.url)("electron/package.json") as { version: string };

const offline = process.env["ALYVIX_STUDIO_OFFLINE"] === "1";
const signed = (process.env["CSC_LINK"] ?? "") !== "";
// Linux packages are never signed: the suffix is for the systems that check a signature.
const unsigned = !signed && process.platform !== "linux";
if (unsigned) console.warn("No CSC_LINK: this build is not signed.");

const suffix = `${offline ? "-offline" : ""}${unsigned ? "-unsigned" : ""}`;

const config: Configuration = {
  appId: "com.alyvix.studio",
  // The packages of Linux install into /opt/<product name>, which must have no space: where the
  // system gives no user namespaces, Chromium starts its helpers through the setuid sandbox, and
  // it cuts the path of the sandbox at a space, so the program would not start. The menu entry
  // keeps the name (linux.desktop); the program reads its name from package.json.
  productName: process.platform === "linux" ? "alyvix-studio" : "Alyvix Studio",
  copyright: "Copyright © 2026 Alan Pipitone",
  electronVersion: electron.version,
  artifactName: `Alyvix-Studio-\${version}-\${os}-\${arch}${suffix}.\${ext}`,
  directories: { output: "release", buildResources: "packaging" },
  // The updates come from the releases of GitHub (src/main/updates.ts): the build writes
  // latest*.yml for the release and app-update.yml into the program. The offline installer does
  // not look for updates, and its build must not write its own latest.yml over the standard one.
  publish: offline ? null : { provider: "github", owner: "alyvix", repo: "alyvix-studio" },
  // Only a signed build installs an update by itself.
  extraMetadata: { signed },
  // Vite puts every module inside dist/, so the program needs no node_modules. No source map.
  files: ["dist/**/*", "!**/*.map", "package.json"],
  asar: true,
  // The native rebuild of node modules is for modules that the program does not have.
  npmRebuild: false,
  extraResources: [
    { from: "staging/python", to: "python" },
    ...(offline ? [{ from: "staging/browsers", to: "python/browsers" }] : []),
  ],
  electronFuses: {
    // The tool server is the Studio program run as Node.js (`alyvix-studio --mcp`).
    runAsNode: true,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    // Electron checks the archive on Windows and macOS only.
    enableEmbeddedAsarIntegrityValidation: process.platform !== "linux",
    onlyLoadAppFromAsar: true,
    // The window is served from the scheme of the application, never from file:.
    grantFileProtocolExtraPrivileges: false,
  },
  fileAssociations: [
    {
      ext: "alyvix",
      name: "Alyvix test case",
      description: "Alyvix test case",
      mimeType: "application/vnd.alyvix.testcase+zip",
      role: "Editor",
      rank: "Owner",
    },
  ],
  win: {
    target: [{ target: "nsis", arch: "x64" }],
    extraResources: [
      { from: "launcher/target/release/alyvix-studio.exe", to: "bin/alyvix-studio.exe" },
    ],
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: true,
    allowToChangeInstallationDirectory: true,
    // The user data stay; installer.nsh says where.
    deleteAppDataOnUninstall: false,
    include: "packaging/installer.nsh",
  },
  linux: {
    target: [
      { target: "AppImage", arch: "x64" },
      { target: "deb", arch: "x64" },
      { target: "rpm", arch: "x64" },
    ],
    executableName: "alyvix-studio",
    // The entry is alyvix-studio.desktop, the desktopName of package.json, which Electron gives
    // to its windows: the desktop ties a window to its entry.
    syncDesktopName: true,
    category: "Development",
    desktop: { entry: { Name: "Alyvix Studio" } },
    maintainer: "Alyvix <info@alyvix.com>",
    vendor: "Alyvix",
    extraResources: [{ from: "packaging/alyvix-studio", to: "bin/alyvix-studio" }],
  },
  // The menu entry of the AppImage starts it without --no-sandbox: the window keeps its sandbox
  // where the system allows it, and Studio says what to install where it does not (main.ts).
  appImage: { executableArgs: [] },
  // The static runtime of the AppImage: it needs no libfuse.so.2, and with
  // APPIMAGE_EXTRACT_AND_RUN it unpacks without listing the files on the standard output, which
  // the tool server keeps for the protocol (the older runtime lists them).
  toolsets: { appimage: "1.0.3" },
  // /usr/bin/alyvix-studio is the launcher, not the program: these are the scripts of
  // electron-builder with that one change. The dependencies are the ones of electron-builder and
  // the libraries that Electron and the browser of the runtime load and a minimal system lacks.
  deb: {
    packageName: "alyvix-studio",
    afterInstall: "packaging/linux-after-install.sh",
    afterRemove: "packaging/linux-after-remove.sh",
    depends: [
      "libgtk-3-0",
      "libnotify4",
      "libnss3",
      "libxss1",
      "libxtst6",
      "xdg-utils",
      "libatspi2.0-0",
      "libuuid1",
      "libsecret-1-0",
      "libgbm1",
      "libasound2t64 | libasound2",
      // The Node.js of the browser library, inside the private Python.
      "libatomic1",
    ],
  },
  rpm: {
    packageName: "alyvix-studio",
    afterInstall: "packaging/linux-after-install.sh",
    afterRemove: "packaging/linux-after-remove.sh",
    depends: [
      "gtk3",
      "libnotify",
      "nss",
      "libXScrnSaver",
      "(libXtst or libXtst6)",
      "xdg-utils",
      "at-spi2-core",
      "(libuuid or libuuid1)",
      "mesa-libgbm",
      "alsa-lib",
      "(libatomic or libatomic1)",
    ],
    // The package owns its folders, not only its files: without this, a removal leaves the
    // empty folders of /opt/alyvix-studio behind (dpkg owns the folders of a deb by itself).
    fpm: ["--directories", "/opt/alyvix-studio"],
  },
  mac: {
    target: ["dmg", "zip"],
    category: "public.app-category.developer-tools",
    // Without a certificate the program is signed ad hoc: macOS on Apple silicon starts nothing
    // that has no signature at all.
    ...(signed ? {} : { identity: "-" }),
    hardenedRuntime: true,
    entitlements: "packaging/entitlements.mac.plist",
    entitlementsInherit: "packaging/entitlements.mac.plist",
    extraResources: [{ from: "packaging/alyvix-studio", to: "bin/alyvix-studio" }],
  },
};

export default config;
