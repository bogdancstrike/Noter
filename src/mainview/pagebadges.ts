/**
 * Page badges: short labels plugins add to a page header's meta line,
 * after the word count ("4 min read", "12 links"). Registered through
 * `api.registerPageBadge` (plugins/host.ts), drawn by editor.ts when it
 * paints a page and refreshed with the word count as you type.
 */
import type { DocPage, NoterDoc } from "../shared/types";

export type PageBadge = (page: DocPage, doc: NoterDoc) => string | null;

const badges = new Set<PageBadge>();
let refresh: (() => void) | null = null;

/** Adds a badge; returns a function that removes it. */
export function registerPageBadge(badge: PageBadge): () => void {
  badges.add(badge);
  refresh?.();
  return () => {
    badges.delete(badge);
    refresh?.();
  };
}

/** Called by the editor: how to repaint the badges of the page in front. */
export function setPageBadgeRefresh(hook: () => void): void {
  refresh = hook;
}

/** The labels for a page, in the order the badges were added. A badge that throws is skipped. */
export function pageBadgeLabels(page: DocPage, doc: NoterDoc): string[] {
  const out: string[] = [];
  for (const badge of badges) {
    try {
      const label = badge(page, doc);
      if (label) out.push(label);
    } catch (error) {
      console.error("a page badge failed", error);
    }
  }
  return out;
}

/** The meta line's text for the badges: " · a · b", or "" when there are none. */
export function pageBadgeText(page: DocPage, doc: NoterDoc): string {
  return pageBadgeLabels(page, doc)
    .map((label) => ` · ${label}`)
    .join("");
}
