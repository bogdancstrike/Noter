/**
 * Pages as a tree: projects, the modules inside them, the pages inside
 * those, as deep as `MAX_PAGE_LEVEL` allows.
 *
 * The tree is stored the way a project plan stores its tasks: one flat
 * list in outline order, each page carrying its depth (`level`). A page
 * is a parent when the page after it is deeper, which is computed and
 * never stored, so indenting is changing a number, and printing, paging
 * and every other walk over `doc.pages` keep working unchanged.
 *
 * Everything here is a pure function over that list (DOM-free, so the
 * back end's shims and the tests can use it). Functions that change the
 * tree return a new array and leave their input alone; callers put the
 * result back inside an `edit()`, which is what makes every change one
 * undo step.
 *
 * The one invariant: the first page is at level 0, and no page is more
 * than one level deeper than the page before it. `normalizeLevels`
 * restores it; every operation here keeps it.
 */
import type { DocPage } from "./types";

/**
 * Deepest level a page can sit at. Deep enough for, say, Projects ›
 * Project › Module › Feature › Page › Sub-page; shallow enough that
 * the sidebar stays readable.
 */
export const MAX_PAGE_LEVEL = 6;

/** Directory kinds offered when making one; people can type any other. */
export const SUGGESTED_FOLDER_KINDS = ["Project", "Module", "Folder", "Area", "Epic", "Feature", "Component", "Service"];

/** Whether a page is a directory (see `DocPage.folderKind`). */
export function isFolder(page: DocPage): boolean {
  return page.folderKind !== "";
}

/**
 * The directory kinds a note already uses, most used first, followed by
 * the suggestions it does not use yet: what the "kind" field offers.
 */
export function folderKinds(pages: DocPage[]): string[] {
  const counts = new Map<string, number>();
  for (const page of pages) if (page.folderKind) counts.set(page.folderKind, (counts.get(page.folderKind) ?? 0) + 1);
  const used = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([kind]) => kind);
  const lower = new Set(used.map((kind) => kind.toLowerCase()));
  return [...used, ...SUGGESTED_FOLDER_KINDS.filter((kind) => !lower.has(kind.toLowerCase()))];
}

export function levelOf(page: DocPage): number {
  return page.level ?? 0;
}

/** Clamps every level so the list is a well-formed outline again. */
export function normalizeLevels(pages: DocPage[]): DocPage[] {
  let previous = -1;
  return pages.map((page) => {
    const wanted = Math.max(0, Math.min(MAX_PAGE_LEVEL, Math.round(levelOf(page)) || 0));
    const level = Math.min(wanted, previous + 1);
    previous = level;
    return level === page.level ? page : { ...page, level };
  });
}

/** The index one past the last descendant of the page at `index`. */
export function subtreeEnd(pages: DocPage[], index: number): number {
  const level = levelOf(pages[index]!);
  let end = index + 1;
  while (end < pages.length && levelOf(pages[end]!) > level) end += 1;
  return end;
}

export function hasChildren(pages: DocPage[], index: number): boolean {
  const next = pages[index + 1];
  return !!next && levelOf(next) > levelOf(pages[index]!);
}

/** The page and every page under it, in order. */
export function subtree(pages: DocPage[], id: string): DocPage[] {
  const at = pages.findIndex((page) => page.id === id);
  return at === -1 ? [] : pages.slice(at, subtreeEnd(pages, at));
}

/** How many pages sit under this one, at any depth. */
export function descendantCount(pages: DocPage[], id: string): number {
  return Math.max(0, subtree(pages, id).length - 1);
}

/** The page's parent, or null at the top. */
export function parentOf(pages: DocPage[], id: string): DocPage | null {
  const at = pages.findIndex((page) => page.id === id);
  if (at === -1) return null;
  const level = levelOf(pages[at]!);
  for (let i = at - 1; i >= 0; i -= 1) {
    if (levelOf(pages[i]!) < level) return pages[i]!;
  }
  return null;
}

/** The pages above this one, outermost first: a breadcrumb. */
export function ancestors(pages: DocPage[], id: string): DocPage[] {
  const path: DocPage[] = [];
  let parent = parentOf(pages, id);
  while (parent) {
    path.unshift(parent);
    parent = parentOf(pages, parent.id);
  }
  return path;
}

/** The direct children of a page (or the top-level pages, for null). */
export function childrenOf(pages: DocPage[], id: string | null): DocPage[] {
  if (id === null) return pages.filter((page) => levelOf(page) === 0);
  const at = pages.findIndex((page) => page.id === id);
  if (at === -1) return [];
  const level = levelOf(pages[at]!);
  return pages.slice(at + 1, subtreeEnd(pages, at)).filter((page) => levelOf(page) === level + 1);
}

/**
 * The pages the sidebar shows: everything, except what sits under a
 * collapsed page. `collapsed` is view state, so it is passed in rather
 * than stored on the pages.
 */
export function visiblePages(pages: DocPage[], collapsed: ReadonlySet<string>): DocPage[] {
  const shown: DocPage[] = [];
  let hideDeeperThan = Infinity;
  for (const page of pages) {
    const level = levelOf(page);
    if (level > hideDeeperThan) continue;
    hideDeeperThan = collapsed.has(page.id) ? level : Infinity;
    shown.push(page);
  }
  return shown;
}

/** Shifts a run of pages by `delta` levels. */
function shift(run: DocPage[], delta: number): DocPage[] {
  return run.map((page) => ({ ...page, level: levelOf(page) + delta }));
}

/** Whether a page could go one level deeper (it needs a sibling above it). */
export function canIndent(pages: DocPage[], id: string): boolean {
  const at = pages.findIndex((page) => page.id === id);
  if (at <= 0) return false;
  const level = levelOf(pages[at]!);
  const deepest = Math.max(...subtree(pages, id).map(levelOf));
  return levelOf(pages[at - 1]!) >= level && deepest < MAX_PAGE_LEVEL;
}

/** Makes a page (and everything under it) a child of the sibling above. */
export function indentPage(pages: DocPage[], id: string): DocPage[] {
  if (!canIndent(pages, id)) return pages;
  const at = pages.findIndex((page) => page.id === id);
  const end = subtreeEnd(pages, at);
  return [...pages.slice(0, at), ...shift(pages.slice(at, end), 1), ...pages.slice(end)];
}

export function canOutdent(pages: DocPage[], id: string): boolean {
  const page = pages.find((entry) => entry.id === id);
  return !!page && levelOf(page) > 0;
}

/**
 * Lifts a page out of its parent. It lands right after the parent's
 * subtree, so the siblings that followed it stay where they were rather
 * than becoming its children.
 */
export function outdentPage(pages: DocPage[], id: string): DocPage[] {
  if (!canOutdent(pages, id)) return pages;
  const parent = parentOf(pages, id)!;
  const at = pages.findIndex((page) => page.id === id);
  const end = subtreeEnd(pages, at);
  const run = shift(pages.slice(at, end), -1);
  const rest = [...pages.slice(0, at), ...pages.slice(end)];
  const landAt = subtreeEnd(rest, rest.indexOf(parent));
  return [...rest.slice(0, landAt), ...run, ...rest.slice(landAt)];
}

/**
 * Moves a page, with everything under it, past its neighbouring sibling
 * (`delta` -1 up, +1 down). It never leaves its parent.
 */
export function movePage(pages: DocPage[], id: string, delta: -1 | 1): DocPage[] {
  const at = pages.findIndex((page) => page.id === id);
  if (at === -1) return pages;
  const level = levelOf(pages[at]!);
  const end = subtreeEnd(pages, at);
  const run = pages.slice(at, end);

  if (delta < 0) {
    // The sibling above: the nearest earlier page at this level, as long
    // as nothing shallower (the parent) comes first.
    let before = at - 1;
    while (before >= 0 && levelOf(pages[before]!) > level) before -= 1;
    if (before < 0 || levelOf(pages[before]!) < level) return pages;
    return [...pages.slice(0, before), ...run, ...pages.slice(before, at), ...pages.slice(end)];
  }

  const next = pages[end];
  if (!next || levelOf(next) !== level) return pages;
  const nextEnd = subtreeEnd(pages, end);
  return [...pages.slice(0, at), ...pages.slice(end, nextEnd), ...run, ...pages.slice(nextEnd)];
}

/**
 * Where a page dropped in the sidebar lands, relative to another one:
 * beside it (before, or after it and everything under it), or inside it
 * as its last child ("inside") or its first ("first").
 */
export type PagePlacement = "before" | "after" | "inside" | "first";

/**
 * Moves a page and its subtree next to (or into) another page. Refuses
 * (returns the input unchanged) when the target is inside what is being
 * moved, or when the move would go deeper than `MAX_PAGE_LEVEL`.
 */
export function placePage(
  pages: DocPage[],
  id: string,
  targetId: string,
  placement: PagePlacement,
): DocPage[] {
  if (id === targetId) return pages;
  const run = subtree(pages, id);
  if (!run.length || run.some((page) => page.id === targetId)) return pages;
  const rest = pages.filter((page) => !run.includes(page));
  const targetAt = rest.findIndex((page) => page.id === targetId);
  const target = rest[targetAt]!;

  const into = placement === "inside" || placement === "first";
  const level = levelOf(target) + (into ? 1 : 0);
  const depth = Math.max(...run.map(levelOf)) - levelOf(run[0]!);
  if (level + depth > MAX_PAGE_LEVEL) return pages;

  const landAt = placement === "before" ? targetAt : placement === "first" ? targetAt + 1 : subtreeEnd(rest, targetAt);
  const moved = shift(run, level - levelOf(run[0]!));
  return [...rest.slice(0, landAt), ...moved, ...rest.slice(landAt)];
}

/**
 * Inserts pages as the last children of `parentId` (or at the end of the
 * note, at the top level, for null). The inserted run keeps its own
 * shape: its first page becomes the child, deeper pages follow it.
 */
export function insertUnder(pages: DocPage[], parentId: string | null, run: DocPage[]): DocPage[] {
  if (!run.length) return pages;
  const base = levelOf(run[0]!);
  const at = parentId === null ? -1 : pages.findIndex((page) => page.id === parentId);
  if (at === -1) return normalizeLevels([...pages, ...shift(run, -base)]);
  const level = levelOf(pages[at]!) + 1;
  const end = subtreeEnd(pages, at);
  return normalizeLevels([...pages.slice(0, end), ...shift(run, level - base), ...pages.slice(end)]);
}

/**
 * Moves a page one step up or down the way the keyboard expects, so any
 * place in the tree can be reached: past its neighbouring sibling while
 * there is one (`movePage`), and out of its parent at either end — the
 * first child goes up to just before its parent, the last child down to
 * just after it. Returns the input when there is nowhere to go.
 */
export function nudgePage(pages: DocPage[], id: string, delta: -1 | 1): DocPage[] {
  const moved = movePage(pages, id, delta);
  if (moved !== pages) return moved;
  const parent = parentOf(pages, id);
  if (!parent) return pages;
  return placePage(pages, id, parent.id, delta < 0 ? "before" : "after");
}

/** Inserts pages right after a page's subtree, as its siblings. */
export function insertAfter(pages: DocPage[], siblingId: string, run: DocPage[]): DocPage[] {
  if (!run.length) return pages;
  const at = pages.findIndex((page) => page.id === siblingId);
  if (at === -1) return insertUnder(pages, null, run);
  const level = levelOf(pages[at]!);
  const end = subtreeEnd(pages, at);
  return normalizeLevels([
    ...pages.slice(0, end),
    ...shift(run, level - levelOf(run[0]!)),
    ...pages.slice(end),
  ]);
}

/** Takes a page and its whole subtree out. */
export function removeSubtree(pages: DocPage[], id: string): DocPage[] {
  const run = new Set(subtree(pages, id));
  return pages.filter((page) => !run.has(page));
}
