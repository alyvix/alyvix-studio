// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The commands `browsers installed` and `browsers install` of the runtime, for the tests of
// BrowserDownload. FAKE_BROWSERS says what they find: `there`, `missing` (the download works),
// `offline` (the download finds no network), `slow` (the download waits until it is ended) or
// `old` (a runtime without the command `installed`). Node.js runs this file as it is.

import { setTimeout as sleep } from "node:timers/promises";

const mode = process.env["FAKE_BROWSERS"] ?? "missing";
const command = process.argv.slice(2).join(" ");

if (command === "browsers installed") {
  if (mode === "old") {
    console.error("alyvix browsers: error: argument action: invalid choice: 'installed'");
    process.exit(2);
  }
  process.exit(mode === "there" ? 0 : 1);
}
if (command === "browsers install") {
  console.log("Downloading Chrome for Testing 159.0 from https://cdn.example/chrome.zip");
  if (mode === "offline") {
    console.error("Error: getaddrinfo ENOTFOUND cdn.example");
    process.exit(1);
  }
  for (const percent of [10, 50, 100]) {
    console.log(`|■■■■■■■■                                | ${percent}% of 172.6 MiB`);
    if (mode === "slow") await sleep(60_000);
  }
  process.exit(0);
}
process.exit(2);
