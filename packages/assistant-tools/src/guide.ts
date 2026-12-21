// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { guideChapters } from "./generated/guide.js";

/** A chapter of the user guide, as scripts/generate.ts writes it from docs/guide. */
export interface GuideChapter {
  /** The name of its file without `.md`, for example `04-edit`. */
  readonly id: string;
  readonly title: string;
  /** Its first paragraph of text, shortened. */
  readonly summary: string;
  /** The titles of its sections, so that a topic is found in a chapter whose title is broader. */
  readonly sections: readonly string[];
  /** Its Markdown text, without pictures. */
  readonly text: string;
}

/** The chapters of the guide with a line each, for the assistant to choose one. */
export function guideContents(): Omit<GuideChapter, "text">[] {
  return guideChapters.map(({ id, title, summary, sections }) => ({
    id,
    title,
    summary,
    sections,
  }));
}

/** The chapter with this id; undefined when the guide has none. */
export function guideChapter(id: string): GuideChapter | undefined {
  return guideChapters.find((chapter) => chapter.id === id);
}
