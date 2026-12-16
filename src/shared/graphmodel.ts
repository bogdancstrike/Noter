/**
 * The data behind the graph view's modes, beyond `linkGraph`: which
 * links are @-mentions, and the forests the "Tree" modes lay out.
 *
 * DOM-free; the layout itself is `treelayout.ts`.
 */
import { levelOf } from "./pagetree";
import { tagLeaf, type TagIndex } from "./tags";
import type { TreeItem } from "./treelayout";
import type { DocPage } from "./types";

/** An anchor in stored markup: group 1 its attributes, group 2 its contents. */
const ANCHOR = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

/**
 * How a page reaches each page it links to: "mention" when every link to
 * that page is an @-mention (`<a href="#pg…" class="mention">@Title</a>`;
 * an anchor whose text starts with `@` counts too, in case the class was
 * lost on the way), otherwise "link".
 */
export function pageLinkKinds(page: DocPage): Map<string, "link" | "mention"> {
  const kinds = new Map<string, "link" | "mention">();
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      if (!value.includes("href")) return;
      for (const match of value.matchAll(ANCHOR)) {
        const attrs = match[1] ?? "";
        const to = /\bhref="#(pg[^"]*)"/.exec(attrs)?.[1];
        if (!to || to === page.id) continue;
        const mention = /\bclass="(?:[^"]*\s)?mention(?:\s[^"]*)?"/.test(attrs) || /^\s*@/.test((match[2] ?? "").replace(/<[^>]*>/g, ""));
        const kind = mention ? "mention" : "link";
        kinds.set(to, kinds.get(to) === "link" ? "link" : kind);
      }
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  page.blocks.forEach(walk);
  return kinds;
}

/** Node id for a tag in the graph, apart from page ids (which start "pg"). */
export function tagNodeId(key: string): string {
  return `tag:${key}`;
}

/** The pseudo-root untagged pages hang from in "Tree by tags". */
export const UNTAGGED_ID = "tag::untagged";

export interface TagTreeOptions {
  /** Pages to place, in note order. */
  pages: Pick<DocPage, "id">[];
  /** Put pages without a tag under an "Untagged" root. Default true. */
  untagged?: boolean;
}

export interface TagTree {
  items: TreeItem[];
  /** Each placed page's tag nodes other than the one it hangs from: drawn as secondary lines. */
  also: { from: string; to: string }[];
  /** Whether the "Untagged" root is used. */
  hasUntagged: boolean;
}

/**
 * The forest for "Tree by tags": tags are the branches (`a` above `a/b`),
 * pages the leaves. A page with several tags hangs from its most nested
 * one (the first of those, by the page's own order) and is tied to the
 * rest by `also` lines, so the tree stays a tree.
 */
export function tagTreeItems(index: TagIndex, options: TagTreeOptions): TagTree {
  const items: TreeItem[] = [];
  const also: { from: string; to: string }[] = [];
  const known = new Set(index.tags.map((tag) => tag.key));
  for (const tag of index.tags) {
    items.push({ id: tagNodeId(tag.key), parent: tag.parent && known.has(tag.parent) ? tagNodeId(tag.parent) : null });
  }
  let hasUntagged = false;
  const untagged = options.untagged ?? true;
  for (const page of options.pages) {
    const keys = index.byPage.get(page.id) ?? [];
    if (!keys.length) {
      if (!untagged) continue;
      if (!hasUntagged) {
        items.push({ id: UNTAGGED_ID, parent: null });
        hasUntagged = true;
      }
      items.push({ id: page.id, parent: UNTAGGED_ID });
      continue;
    }
    let primary = keys[0]!;
    for (const key of keys) if (key.split("/").length > primary.split("/").length) primary = key;
    items.push({ id: page.id, parent: tagNodeId(primary) });
    for (const key of keys) if (key !== primary) also.push({ from: tagNodeId(key), to: page.id });
  }
  // Tags before pages, so a tag's subtags come before its pages among its children.
  return { items, also, hasUntagged };
}

/** The forest for "Tree by directories": each page under its parent in the page tree. */
export function directoryTreeItems(pages: DocPage[]): TreeItem[] {
  const stack: string[] = [];
  return pages.map((page) => {
    const level = levelOf(page);
    stack.length = Math.min(stack.length, level);
    const parent = level > 0 ? stack[level - 1] ?? null : null;
    stack[level] = page.id;
    return { id: page.id, parent };
  });
}

/** A tag node's label: its last segment with the `#`, e.g. `#work` for `area/work`. */
export function tagLabel(name: string): string {
  return `#${tagLeaf(name)}`;
}
