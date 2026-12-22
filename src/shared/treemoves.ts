/**
 * The explorer's rules for making and moving things, kept apart from the
 * DOM so they are tested on their own (task 161): where "New" puts a
 * page or directory, whether a drop (or a paste, or "Move to…") can land
 * where it is aimed and why not, moving several pages in one step, and
 * the same for vault files and folders.
 *
 * A note's pages are a flat list with levels (shared/pagetree.ts); the
 * "top level" of a note is level 0. A vault path is a plain string; the
 * vault's top folder is its root.
 */
import { ancestors, isFolder, levelOf, MAX_PAGE_LEVEL, parentOf, placePage, subtree, type PagePlacement } from "./pagetree";
import type { DocPage, VaultNode } from "./types";
import { NAME_ORDER } from "./vaultread";

/* ------------------------------------------------------------------ *
 * Where "New" goes
 * ------------------------------------------------------------------ */

/**
 * Where a new page or directory lands: as the last child of `parentId`,
 * or right after `afterId` (and what is under it) at its level, or — both
 * null — at the end of the top level. `inside` names the directory it
 * ends up in (null: the top level), for labels such as "New page in
 * “Payments”".
 */
export interface NewPlace {
  parentId: string | null;
  afterId: string | null;
  inside: DocPage | null;
}

/**
 * The rule (one for every "New" in the explorer):
 *
 *   - `root`: the top level of the note, after the top-level page that
 *     holds the open page (so it shows near where one is), else at the end.
 *   - `here` (the head's buttons, Ctrl Alt N): inside the open page when
 *     it is a directory — the directory one is "in" — otherwise beside the
 *     open page, in the same directory (or at the top level).
 */
export function newPagePlace(pages: readonly DocPage[], openPageId: string | null, where: "here" | "root"): NewPlace {
  const list = pages as DocPage[];
  const open = openPageId ? list.find((page) => page.id === openPageId) ?? null : null;
  if (where === "root" || !open) {
    const top = open ? (ancestors(list, open.id)[0] ?? open) : null;
    return { parentId: null, afterId: top?.id ?? null, inside: null };
  }
  if (isFolder(open)) {
    // A directory at the deepest level takes nothing more inside: beside it then.
    if (levelOf(open) >= MAX_PAGE_LEVEL) return { parentId: null, afterId: open.id, inside: parentOf(list, open.id) };
    return { parentId: open.id, afterId: null, inside: open };
  }
  return { parentId: null, afterId: open.id, inside: parentOf(list, open.id) };
}

/** How a place reads in a label: "in “Payments”" or "at the top level". */
export function placeLabel(place: { inside: { title: string } | null }): string {
  return place.inside ? `in “${place.inside.title || "Untitled"}”` : "at the top level";
}

/** A name not used yet among `taken` (case ignored): `name`, `name 2`, `name 3`… */
export function freshName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((entry) => entry.trim().toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  let n = 2;
  while (used.has(`${name} ${n}`.toLowerCase())) n += 1;
  return `${name} ${n}`;
}

/* ------------------------------------------------------------------ *
 * Moving pages
 * ------------------------------------------------------------------ */

/** Where pages are aimed: next to or into a page, or (`targetId` null) the note's top level, at its end. */
export interface PageDrop {
  targetId: string | null;
  placement: PagePlacement;
}

/**
 * Where a page aimed at another's row lands, `y` being how far down the
 * row the pointer is (0 to 1): near its top before it, near its bottom
 * after it, between them inside it. The bottom of a page whose sub-pages
 * show puts it in first: the line stays by the pointer, not under the
 * whole branch.
 */
export function pagePlacementAt(y: number, childrenShown: boolean): PagePlacement {
  if (y < 0.28) return "before";
  if (y > 0.72) return childrenShown ? "first" : "after";
  return "inside";
}

/**
 * Where pages aimed at a row land. As `pagePlacementAt`, but next to a
 * directory they are already next to is into it: that drop would change
 * nothing, and the edge of the directory's row is the first of it a page
 * from the row beside it comes to.
 */
export function pageLanding(pages: readonly DocPage[], ids: readonly string[], targetId: string, y: number, childrenShown: boolean): PagePlacement {
  const placement = pagePlacementAt(y, childrenShown);
  const target = pages.find((page) => page.id === targetId);
  if (placement === "inside" || !target || !isFolder(target) || pageDropRefusal(pages, ids, { targetId, placement: "inside" })) return placement;
  const placed = placePages(pages, ids, { targetId, placement });
  const same = "pages" in placed && placed.pages.every((page, at) => page.id === pages[at]!.id && levelOf(page) === levelOf(pages[at]!));
  return same ? "inside" : placement;
}

/** The pages among `ids` that are not inside another of them, in the note's order: what actually moves. */
export function pageRoots(pages: readonly DocPage[], ids: readonly string[]): string[] {
  const list = pages as DocPage[];
  const chosen = new Set(ids);
  return list
    .filter((page) => chosen.has(page.id))
    .filter((page) => !ancestors(list, page.id).some((above) => chosen.has(above.id)))
    .map((page) => page.id);
}

/**
 * Why pages cannot go where they are aimed, in words for a toast or the
 * drop marker; null when they can. Landing where they already are is not
 * refused here (it simply changes nothing).
 */
export function pageDropRefusal(pages: readonly DocPage[], ids: readonly string[], drop: PageDrop): string | null {
  const list = pages as DocPage[];
  const roots = pageRoots(list, ids);
  if (!roots.length) return "Nothing to move";
  if (drop.targetId === null) return null;
  const target = list.find((page) => page.id === drop.targetId);
  if (!target) return "That page is gone";
  for (const id of roots) {
    const run = subtree(list, id);
    const into = drop.placement === "inside" || drop.placement === "first";
    if (id === drop.targetId) {
      if (into) return `“${run[0]!.title || "Untitled"}” can't go inside itself`;
      continue;
    }
    if (run.some((page) => page.id === drop.targetId)) {
      return `“${run[0]!.title || "Untitled"}” can't go inside one of its own pages`;
    }
    const level = levelOf(target) + (into ? 1 : 0);
    const depth = Math.max(...run.map(levelOf)) - levelOf(run[0]!);
    if (level + depth > MAX_PAGE_LEVEL) return `That would be deeper than ${MAX_PAGE_LEVEL + 1} levels`;
  }
  return null;
}

/**
 * Moves pages (each with what is under it) to one place, keeping their
 * order: the new page list, or the reason it cannot be done. Pages
 * already inside another moving page go along with it. A drop of a page
 * next to itself changes nothing (the same list comes back).
 */
export function placePages(pages: readonly DocPage[], ids: readonly string[], drop: PageDrop): { pages: DocPage[] } | { refused: string } {
  const refused = pageDropRefusal(pages, ids, drop);
  if (refused) return { refused };
  let list = pages as DocPage[];
  const roots = pageRoots(list, ids).filter((id) => id !== drop.targetId);
  if (!roots.length) return { pages: list };
  if (drop.targetId === null) {
    // To the top level, one after another at the end of the note.
    for (const id of roots) {
      const tops = list.filter((page) => levelOf(page) === 0 && page.id !== id);
      const last = tops.at(-1);
      if (!last) continue;
      // Already the last top-level page: only its level could change.
      list = placePage(list, id, last.id, "after");
    }
    return { pages: list };
  }
  // "before" and "inside" land each one after the one before it in order; "after" and "first" land each right after the target, so they go backwards.
  const order = drop.placement === "after" || drop.placement === "first" ? [...roots].reverse() : roots;
  for (const id of order) list = placePage(list, id, drop.targetId, drop.placement);
  return { pages: list };
}

/** Where a paste (or "Move to…" on a row) puts pages: into a directory, next to a page, or the top level. */
export function pasteDropFor(pages: readonly DocPage[], targetId: string | null): PageDrop {
  if (targetId === null) return { targetId: null, placement: "after" };
  const target = (pages as DocPage[]).find((page) => page.id === targetId);
  return { targetId, placement: target && isFolder(target) ? "inside" : "after" };
}

/* ------------------------------------------------------------------ *
 * Moving vault files and folders
 * ------------------------------------------------------------------ */

const SEP = /[\\/]/;

function under(path: string, folder: string): boolean {
  return path.startsWith(`${folder}/`) || path.startsWith(`${folder}\\`);
}

export function vaultParent(path: string): string {
  return path.replace(/[\\/][^\\/]+[\\/]?$/, "");
}

export function vaultBaseName(path: string): string {
  return path.split(SEP).filter(Boolean).pop() ?? path;
}

/** The paths among `paths` not inside another of them: what moves (a folder takes what is in it along). */
export function vaultTops(paths: readonly string[]): string[] {
  return [...new Set(paths)].filter((path) => !paths.some((other) => other !== path && under(path, other)));
}

/**
 * Why paths cannot be moved into `folder`, or null when at least one of
 * them can. Already being there is not a refusal (nothing happens).
 */
export function vaultDropRefusal(paths: readonly string[], folder: string): string | null {
  const tops = vaultTops(paths);
  if (!tops.length) return "Nothing to move";
  for (const path of tops) {
    if (folder === path || under(folder, path)) return `“${vaultBaseName(path)}” can't go inside itself`;
  }
  return null;
}

/** The paths that would really move into `folder` (not those already there). */
export function vaultMovers(paths: readonly string[], folder: string): string[] {
  if (vaultDropRefusal(paths, folder)) return [];
  return vaultTops(paths).filter((path) => vaultParent(path) !== folder);
}

/**
 * What something moved into a folder is listed in front of, among what
 * the folder shows (null: at the end): folders first, then files, each by
 * name, as the back end lists them (native/src/rpc/vault.rs).
 */
export function vaultLandsBefore<T extends Pick<VaultNode, "name" | "kind">>(siblings: readonly T[], mover: Pick<VaultNode, "name" | "kind">): T | null {
  const folder = mover.kind === "folder";
  return siblings.find((node) => (node.kind === "folder") === folder ? NAME_ORDER.compare(mover.name, node.name) < 0 : folder) ?? null;
}

/**
 * Where a paste or a drop on a vault row puts files: into the row when it is a
 * folder, else into the folder holding it.
 */
export function vaultPasteFolder(path: string, isFolderRow: boolean): string {
  return isFolderRow ? path : vaultParent(path);
}
