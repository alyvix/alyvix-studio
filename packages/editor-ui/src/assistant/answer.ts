// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The answer of an assistant as the panel shows it: the part of Markdown that answers use
// (paragraphs, fenced code, inline code, bold, bullet and numbered lists). Everything else, a link,
// a picture or HTML among them, stays text: the panel draws elements and text only, so an answer
// never loads anything. An answer that is still coming may end inside a fence or a bold: the
// fence runs to the end, and a bold without its end stays text.

/** A piece of a line: text as it is, code, or bold text. */
export interface Inline {
  readonly kind: "text" | "code" | "bold";
  readonly text: string;
}

export type AnswerBlock =
  | { readonly kind: "paragraph"; readonly parts: readonly Inline[] }
  | { readonly kind: "code"; readonly text: string }
  | {
      readonly kind: "list";
      readonly ordered: boolean;
      /** The number of the first item of a numbered list. */
      readonly start: number;
      readonly items: readonly (readonly Inline[])[];
    };

const FENCE = /^(\s*)```/u;
const BULLET = /^\s*[-*]\s+(.*)$/u;
const NUMBERED = /^\s*(\d{1,9})[.)]\s+(.*)$/u;

/** The pieces of one line or paragraph: `code` and **bold** with their ends, the rest text. */
export function inlineParts(text: string): Inline[] {
  const parts: Inline[] = [];
  let plain = "";
  const add = (part: Inline): void => {
    if (plain !== "") parts.push({ kind: "text", text: plain });
    plain = "";
    parts.push(part);
  };
  let at = 0;
  while (at < text.length) {
    if (text.startsWith("`", at)) {
      const end = text.indexOf("`", at + 1);
      if (end > at + 1) {
        add({ kind: "code", text: text.slice(at + 1, end) });
        at = end + 1;
        continue;
      }
    } else if (text.startsWith("**", at)) {
      const end = text.indexOf("**", at + 2);
      if (end > at + 2) {
        add({ kind: "bold", text: text.slice(at + 2, end) });
        at = end + 2;
        continue;
      }
    }
    plain += text.charAt(at);
    at += 1;
  }
  if (plain !== "") parts.push({ kind: "text", text: plain });
  return parts;
}

export function answerBlocks(text: string): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | undefined;

  const close = (): void => {
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", parts: inlineParts(paragraph.join("\n")) });
    }
    if (list !== undefined) {
      blocks.push({ kind: "list", ...list, items: list.items.map(inlineParts) });
    }
    paragraph = [];
    list = undefined;
  };

  const lines = text.replace(/\r\n/gu, "\n").split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const fence = FENCE.exec(line);
    if (fence !== null) {
      close();
      // A fence indented under a list item: its lines lose the same indent.
      const indent = fence[1]?.length ?? 0;
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !FENCE.test(lines[index] ?? "")) {
        const each = lines[index] ?? "";
        code.push(each.slice(Math.min(indent, each.length - each.trimStart().length)));
        index += 1;
      }
      blocks.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    if (line.trim() === "") {
      close();
      continue;
    }
    const numbered = NUMBERED.exec(line);
    const bullet = numbered === null ? BULLET.exec(line) : null;
    if (numbered !== null || bullet !== null) {
      const ordered = numbered !== null;
      const item = (numbered?.[2] ?? bullet?.[1] ?? "").trim();
      if (paragraph.length > 0 || list?.ordered !== ordered) close();
      list ??= { ordered, start: ordered ? Number(numbered?.[1]) : 1, items: [] };
      list.items.push(item);
      continue;
    }
    if (list !== undefined && /^\s/u.test(line)) {
      // An indented line goes on with the item above it.
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    if (list !== undefined) close();
    // As in Markdown, the indent of a line of a paragraph is not shown.
    paragraph.push(line.trimStart());
  }
  close();
  return blocks;
}
