/**
 * The graph view's colour key (which swatches are worth a legend) and
 * the hint it gives when a layout has nothing to show.
 *
 * A page's colour says which group it belongs to: the first matching
 * colour group (Display › Groups), else its project (top-level page),
 * note or community. A key is only worth showing when the colour really
 * groups pages: a project that colours a single page is just that
 * page's name again (a flat note would list every page), and when every
 * page wears one colour there is nothing to tell apart.
 *
 * Pure, so it is tested without a canvas.
 */

export interface KeyPage {
  /** The project (note, community) the page sits under. */
  project: string;
  /** The colour it is drawn in. */
  color: string;
  /** Its project's colour, worn when no colour group matched. */
  baseColor: string;
}

export interface KeySwatch {
  label: string;
  color: string;
  /** What the swatch stands for in full (a group's query). */
  title?: string;
}

/**
 * The swatches of the key, groups first, then the projects that colour
 * at least two pages; empty when colour tells no pages apart.
 */
export function colourKey(
  pages: readonly KeyPage[],
  projects: readonly { id: string; title: string; color: string }[],
  groups: readonly { query: string; color: string }[],
): KeySwatch[] {
  if (new Set(pages.map((page) => page.color)).size < 2) return [];
  const own = new Map<string, number>();
  for (const page of pages) if (page.color === page.baseColor) own.set(page.project, (own.get(page.project) ?? 0) + 1);
  return [
    ...groups.map((group) => ({ label: group.query, color: group.color, title: group.query })),
    ...projects.filter((project) => (own.get(project.id) ?? 0) >= 2).map((project) => ({ label: project.title, color: project.color })),
  ];
}

/**
 * What the graph says when its layout has nothing to show, and how to
 * fix that; null when there is something (or when a filter, hidden
 * pages or a switched-off link kind may be why: then it isn't news).
 * `tags` counts real tags (not "Untagged"); `links` the page-to-page
 * links and mentions drawn.
 */
export function graphHint(
  mode: "links" | "tags" | "tagtree" | "dirtree",
  counts: { pages: number; tags: number; links: number },
  narrowed: boolean,
): string | null {
  if (narrowed) return null;
  if ((mode === "tags" || mode === "tagtree") && counts.tags === 0) return "No tags yet: add a `tags` property or a #tag to a page.";
  if (mode === "links" && counts.pages > 0 && counts.links === 0) return "No links yet: link pages with [[ or @.";
  return null;
}
