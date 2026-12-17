/**
 * Picking at random, fairly, with the random source passed in so the
 * tests can pin it. DOM-free, tested in pick.test.ts.
 */
import { isBlank } from "../../shared/richtext";
import { pageTags, tagKey } from "../../shared/tags";
import type { DocPage } from "../../shared/types";

/** A number in [0, 1), like Math.random. */
export type Random = () => number;

/** One of `items` at random, or null when there are none. */
export function pickRandom<T>(items: readonly T[], random: Random = Math.random): T | null {
  if (!items.length) return null;
  const at = Math.min(items.length - 1, Math.floor(random() * items.length));
  return items[at]!;
}

/** Whether a page has anything written on it (a directory with no overview of its own has not). */
export function hasContent(page: DocPage): boolean {
  return page.blocks.some((block) => !("html" in block) || !isBlank((block as { html: string }).html));
}

/**
 * The pages a random pick chooses from: those with something on them,
 * other than `exclude` (the page in front), and carrying `tag` (or a tag
 * nested under it) when one is given.
 */
export function randomCandidates(pages: readonly DocPage[], options: { exclude?: string | null; tag?: string | null } = {}): DocPage[] {
  const wanted = options.tag ? tagKey(options.tag) : null;
  return pages.filter((page) => {
    if (page.id === options.exclude || !hasContent(page)) return false;
    if (!wanted) return true;
    return pageTags(page).some((tag) => {
      const key = tagKey(tag);
      return key === wanted || key.startsWith(`${wanted}/`);
    });
  });
}

/** Vault files that are notes or Markdown (not canvases, pictures …). */
export function noteFiles<T extends { kind: string; path: string }>(files: readonly T[], exclude: readonly string[] = []): T[] {
  return files.filter((entry) => (entry.kind === "note" || entry.kind === "markdown") && !exclude.includes(entry.path));
}
