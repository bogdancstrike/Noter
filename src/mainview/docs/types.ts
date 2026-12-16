/**
 * The shape of the in-app documentation (Documentation in the menu bar,
 * F1): chapters of sections, each section a Markdown body.
 *
 * DOM-free, like everything under docs/ except the view, so the tests
 * can load every chapter and render it.
 *
 * A section is addressed as "<chapter id>/<section id>", e.g.
 * "settings/appearance"; `openDocs` takes that, or a chapter id alone.
 * Inside a body, `[words](doc:settings/appearance)` links to a section.
 */

/** Parts written by the view at open time, from the app's own data, so they never go stale. */
export type DocGenerated = "shortcuts" | "templates" | "plugins" | "languages" | "window";

export interface DocSection {
  /** Unique within its chapter: lower-case letters, digits and dashes. */
  id: string;
  title: string;
  /** Markdown, rendered by `renderDocMarkdown` (render.ts). */
  body: string;
  /** Drawn after the body, from live data (see docsview.ts). */
  generated?: DocGenerated;
}

export interface DocChapter {
  /** Unique: lower-case letters, digits and dashes. */
  id: string;
  title: string;
  /** An icon id from shared/icons.ts, e.g. "lucide:rocket". */
  icon: string;
  /** One line under the chapter title. */
  summary: string;
  sections: DocSection[];
}

/** "settings/appearance" → ["settings", "appearance"]; "settings" → ["settings", null]. */
export function splitDocLink(link: string): [string, string | null] {
  const [chapter, section] = link.split("/", 2) as [string, string | undefined];
  return [chapter, section || null];
}
