// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { expect, test } from "vitest";
import { repositoryFiles, repositoryRoot } from "./repository-files.js";

/** The text of a document without its code blocks and code spans, where a link is no link. */
function prose(text: string): string {
  return text.replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]*`/g, "");
}

/** The anchors of the headings of a document, as GitHub makes them. */
function anchors(text: string): Set<string> {
  const seen = new Map<string, number>();
  const found = new Set<string>();
  for (const [, heading] of text
    .replace(/^```[\s\S]*?^```/gm, "")
    .matchAll(/^#{1,6} +(.+?) *#* *$/gm)) {
    const slug = (heading ?? "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, "")
      .replace(/ /g, "-");
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    found.add(count === 0 ? slug : `${slug}-${count}`);
  }
  return found;
}

const documents = repositoryFiles(new Set([".md"])).filter(
  (file) => file === "README.md" || normalize(file).startsWith(normalize("docs/")),
);
const read = (file: string): string => readFileSync(join(repositoryRoot, file), "utf8");

test("every relative link and picture of the documents leads to a file and a heading that exist", () => {
  expect(documents.length, "no document found: the search is broken").toBeGreaterThan(1);
  const broken: string[] = [];
  for (const file of documents) {
    for (const [, target] of prose(read(file)).matchAll(/\]\(([^)\s]+)(?: "[^"]*")?\)/g)) {
      if (target === undefined || /^[a-z]+:/i.test(target)) continue;
      const [path = "", anchor] = target.split("#");
      const linked = path === "" ? file : join(dirname(file), decodeURIComponent(path));
      if (!existsSync(join(repositoryRoot, linked))) {
        broken.push(`${file}: ${target} (no such file)`);
      } else if (anchor !== undefined && !anchors(read(linked)).has(anchor)) {
        broken.push(`${file}: ${target} (no such heading)`);
      }
    }
  }
  expect(broken).toEqual([]);
});
