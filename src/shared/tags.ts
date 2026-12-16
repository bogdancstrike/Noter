/**
 * Tags: the labels a page carries, and the hierarchy nested tags make.
 *
 * A page's tags come from two places:
 *
 *   - its `tags` property (a list, or comma-separated text), and
 *   - tags written in its text: a tag chip (`<span class="tag">…</span>`,
 *     what the editor's "Make a tag" and Markdown import produce) or a
 *     plain `#word` typed in prose.
 *
 * A tag is written without its `#`. Spaces become `-`, as in Obsidian.
 * Tags compare case-insensitively; the first spelling met is the one
 * shown. `a/b` is a nested tag: `a` is its parent, so a page tagged
 * `a/b` also sits under `a`.
 *
 * DOM-free, so the graph view and the tests share it.
 */
import { plainText } from "./richtext";
import { propertyOf } from "./properties";
import type { Block, DocPage, NoterDoc } from "./types";

/** A tag as written, cleaned: no `#`, no spaces, no stray slashes. "" when nothing is left. */
export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, "-")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/");
}

/** The key two spellings of one tag share. */
export function tagKey(tag: string): string {
  return normalizeTag(tag).toLowerCase();
}

/** `a/b/c` → `["a", "a/b", "a/b/c"]`. */
export function tagAncestors(tag: string): string[] {
  const parts = normalizeTag(tag).split("/").filter(Boolean);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

/** The parent of a nested tag, or null for a top-level one. */
export function tagParent(tag: string): string | null {
  const clean = normalizeTag(tag);
  const at = clean.lastIndexOf("/");
  return at > 0 ? clean.slice(0, at) : null;
}

/** The last segment of a tag: what a node in a tag tree is labelled. */
export function tagLeaf(tag: string): string {
  const clean = normalizeTag(tag);
  return clean.slice(clean.lastIndexOf("/") + 1);
}

/** A tag chip in stored markup; group 1 is its words. */
const TAG_SPAN = /<span\b[^>]*\bclass="(?:[^"]*\s)?tag(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/span>/gi;
/** A plain `#word` in prose: after a space or at the start, and not all digits. */
const HASH_TAG = /(?:^|(?<=[\s(]))#([\p{L}\p{N}_/-]+)/gu;

/** The tags written in a piece of rich text, in order, with repeats. */
export function inlineTagsOfHtml(html: string): string[] {
  const found: string[] = [];
  const rest = html.replace(TAG_SPAN, (_whole, inner: string) => {
    const tag = normalizeTag(plainText(inner));
    if (tag) found.push(tag);
    return " ";
  });
  for (const match of plainText(rest).matchAll(HASH_TAG)) {
    const tag = normalizeTag(match[1]!);
    if (tag && /[^\d/]/.test(tag)) found.push(tag);
  }
  return found;
}

/** The fields that hold a person's words (as in `links.ts`). */
const TEXT_FIELDS = new Set(["html", "text", "label", "name", "title", "caption", "value", "cite"]);
/** Blocks whose text is not prose, where `#` means something else. */
const NOT_PROSE = new Set(["code", "diagram", "mermaid", "math", "embed", "base"]);

function blockTags(block: Block, out: string[]): void {
  if (NOT_PROSE.has(block.kind)) return;
  const walk = (value: unknown, key: string | null) => {
    if (typeof value === "string") {
      if (key && TEXT_FIELDS.has(key)) out.push(...inlineTagsOfHtml(value));
    } else if (Array.isArray(value)) value.forEach((item) => walk(item, key));
    else if (value && typeof value === "object") {
      for (const [name, inner] of Object.entries(value)) if (name !== "id" && name !== "src") walk(inner, name);
    }
  };
  walk(block, null);
}

/** A page's tags: its `tags` property first, then those in its text. No repeats (case-insensitively). */
export function pageTags(page: DocPage): string[] {
  const raw: string[] = [];
  const property = page.properties ? propertyOf(page, "tags") : undefined;
  if (property) {
    const value = property.value;
    if (Array.isArray(value)) raw.push(...value);
    else if (typeof value === "string") raw.push(...value.split(/[,\s]+/));
  }
  for (const block of page.blocks) blockTags(block, raw);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const tag = normalizeTag(entry);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

export interface TagInfo {
  /** The key (lower case), e.g. `area/work`. */
  key: string;
  /** The full tag as first written, e.g. `Area/Work`. */
  name: string;
  /** The parent tag's key, or null. */
  parent: string | null;
  /** Pages that carry this tag itself, in note order. */
  pages: string[];
  /** Pages that carry it or any tag nested under it. */
  total: number;
}

export interface TagIndex {
  /** Every tag, nested ones' ancestors included, sorted by key. */
  tags: TagInfo[];
  /** Each page's tag keys, in the order the page gives them. */
  byPage: Map<string, string[]>;
}

/** Every tag in the note and the pages under it. */
export function tagIndex(doc: NoterDoc): TagIndex {
  const tags = new Map<string, TagInfo>();
  const byPage = new Map<string, string[]>();
  const under = new Map<string, Set<string>>();
  const ensure = (name: string): TagInfo => {
    const key = name.toLowerCase();
    let info = tags.get(key);
    if (!info) {
      const parent = tagParent(name);
      info = { key, name, parent: parent ? parent.toLowerCase() : null, pages: [], total: 0 };
      tags.set(key, info);
    }
    return info;
  };
  for (const page of doc.pages) {
    const keys: string[] = [];
    for (const tag of pageTags(page)) {
      const ancestors = tagAncestors(tag);
      for (const ancestor of ancestors) {
        const info = ensure(ancestor);
        const set = under.get(info.key) ?? new Set<string>();
        set.add(page.id);
        under.set(info.key, set);
      }
      const own = ensure(tag);
      if (!own.pages.includes(page.id)) own.pages.push(page.id);
      keys.push(own.key);
    }
    byPage.set(page.id, keys);
  }
  for (const info of tags.values()) info.total = under.get(info.key)?.size ?? 0;
  return { tags: [...tags.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)), byPage };
}
