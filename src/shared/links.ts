/**
 * Links between pages: wikilinks, backlinks, unlinked mentions and the
 * graph they make.
 *
 * A link to a page is an ordinary anchor whose target is the page's id:
 * `<a href="#pg…">Title</a>`. That is all the format there is. It
 * survives the sanitizer (which keeps `#` links), and in the saved file
 * every page is a `<section id="pg…">`, so the same link works when the
 * note is opened in a browser or printed to PDF. Typing `[[` in a text
 * block offers the pages to link (see `shared/mentions.ts` and `mainview/autocomplete.ts`;
 * an `@` mention is the same link with `class="mention"`).
 *
 * Everything here reads the document and is DOM-free.
 */
import { escapeRegex } from "./encode";
import { escapeHtml, plainText } from "./richtext";
import { levelOf } from "./pagetree";
import type { Block, DocPage, NoterDoc } from "./types";

/** `href="#pg…"` in stored markup; group 1 is the page id. */
const PAGE_HREF = /href="#(pg[^"]*)"/g;

/** The markup for a link to a page. */
export function pageLinkHtml(page: Pick<DocPage, "id" | "title">, label?: string): string {
  return `<a href="#${escapeHtml(page.id)}">${escapeHtml(label ?? (page.title || "Untitled page"))}</a>`;
}

/** Whether an href names a page of a note (rather than a web address). */
export function pageIdOfHref(href: string | null | undefined): string | null {
  const match = /^#(pg[\w-]*)$/.exec(href ?? "");
  return match ? match[1]! : null;
}

/** Every stored string of a block, markup included, so links in any text field are found. */
function blockStrings(block: Block, out: string[] = []): string[] {
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      if (value.includes("href")) out.push(value);
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(block);
  return out;
}

/** The page ids a block links to. */
export function blockLinks(block: Block): string[] {
  const ids: string[] = [];
  for (const text of blockStrings(block)) {
    for (const match of text.matchAll(PAGE_HREF)) ids.push(match[1]!);
  }
  return ids;
}

/** The ids of a note's pages. Whoever asks after every page makes it once and hands it to `outgoingLinks`. */
export function pageIds(doc: NoterDoc): Set<string> {
  return new Set(doc.pages.map((page) => page.id));
}

/** The pages a page links to (ids that exist in the note), without repeats. */
export function outgoingLinks(doc: NoterDoc, page: DocPage, exists: ReadonlySet<string> = pageIds(doc)): string[] {
  const ids = new Set<string>();
  for (const block of page.blocks) for (const id of blockLinks(block)) if (exists.has(id) && id !== page.id) ids.add(id);
  return [...ids];
}

export interface Backlink {
  page: DocPage;
  block: Block;
  /** The block's text, for context. */
  text: string;
}

/** Every block, on another page, that links to this page. */
export function backlinks(doc: NoterDoc, pageId: string): Backlink[] {
  const found: Backlink[] = [];
  for (const page of doc.pages) {
    if (page.id === pageId) continue;
    for (const block of page.blocks) {
      if (blockLinks(block).includes(pageId)) {
        found.push({ page, block, text: collectPlain(block).trim() });
      }
    }
  }
  return found;
}

/* ------------------------------------------------------------------ *
 * Unlinked mentions
 * ------------------------------------------------------------------ */

/** The title as a whole-word, case-insensitive pattern; null for a title too short to mean anything. */
function titlePattern(title: string): RegExp | null {
  const trimmed = title.trim();
  if (trimmed.length < 3) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegex(trimmed)}(?![\\p{L}\\p{N}_])`, "iu");
}

/** The rich-text fields a mention can be linked in place in. */
type Mentionable = Extract<Block, { kind: "paragraph" | "heading" | "quote" }>;

function isMentionable(block: Block): block is Mentionable {
  return block.kind === "paragraph" || block.kind === "heading" || block.kind === "quote";
}

export interface Mention {
  page: DocPage;
  block: Block;
  text: string;
  /** True when "Link it" can turn the mention into a link in place. */
  linkable: boolean;
}

/**
 * Places where a page's title appears as plain words in another page but
 * is not linked: candidates to become links (Obsidian's "unlinked
 * mentions").
 */
export function unlinkedMentions(doc: NoterDoc, pageId: string): Mention[] {
  const target = doc.pages.find((page) => page.id === pageId);
  const pattern = target ? titlePattern(target.title) : null;
  if (!target || !pattern) return [];
  const found: Mention[] = [];
  for (const page of doc.pages) {
    if (page.id === pageId) continue;
    for (const block of page.blocks) {
      if (blockLinks(block).includes(pageId)) continue;
      const text = collectPlain(block);
      if (pattern.test(text)) found.push({ page, block, text: text.trim(), linkable: isMentionable(block) });
    }
  }
  return found;
}

/** The fields that hold a person's words (as in `search.ts`). */
const TEXT_FIELDS = new Set(["html", "text", "label", "name", "title", "caption", "value", "cite"]);

/** A block's words, without markup: what a person reads in it. */
function collectPlain(block: Block): string {
  const parts: string[] = [];
  const walk = (value: unknown, key: string | null) => {
    if (typeof value === "string") {
      if (key && TEXT_FIELDS.has(key)) parts.push(plainText(value));
    } else if (Array.isArray(value)) value.forEach((item) => walk(item, key));
    else if (value && typeof value === "object") {
      for (const [name, inner] of Object.entries(value)) if (name !== "id" && name !== "src") walk(inner, name);
    }
  };
  walk(block, null);
  return parts.join(" ");
}

/**
 * Turns the first plain mention of `title` in some rich text into a link
 * to the page (`href`: by default the page of this note; a page of
 * another note is a `#wiki:Note#Page` link). Only text outside tags and
 * outside existing links is touched. Returns the markup unchanged when
 * there is no such mention.
 */
export function linkMentionInHtml(html: string, page: Pick<DocPage, "id" | "title">, href = `#${page.id}`): string {
  const pattern = titlePattern(page.title);
  if (!pattern) return html;
  const parts = html.split(/(<[^>]+>)/);
  let insideLink = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (part.startsWith("<")) {
      if (/^<a[\s>]/i.test(part)) insideLink += 1;
      else if (/^<\/a>/i.test(part)) insideLink = Math.max(0, insideLink - 1);
      continue;
    }
    if (insideLink) continue;
    const match = pattern.exec(part);
    if (!match) continue;
    parts[i] =
      part.slice(0, match.index) +
      `<a href="${escapeHtml(href)}">${match[0]}</a>` +
      part.slice(match.index + match[0].length);
    return parts.join("");
  }
  return html;
}

/** The href of a link to a page of another note: `[[Note#Page]]`, pending until the workspace resolves it. */
export function wikiHref(noteTitle: string, pageTitle: string): string {
  return `#wiki:${encodeURIComponent(`${noteTitle}#${pageTitle}`)}`;
}

/** Links an unlinked mention in place (`href` as `linkMentionInHtml`). Returns true when the block changed. */
export function linkMention(block: Block, page: Pick<DocPage, "id" | "title">, href?: string): boolean {
  if (!isMentionable(block)) return false;
  const next = linkMentionInHtml(block.html, page, href);
  if (next === block.html) return false;
  block.html = next;
  return true;
}

/* ------------------------------------------------------------------ *
 * Resolving [[Title]] and the graph
 * ------------------------------------------------------------------ */

/** The page a `[[Title]]` names: an exact title first, then case-insensitively. */
export function pageByTitle(doc: NoterDoc, title: string): DocPage | undefined {
  const wanted = title.trim();
  return (
    doc.pages.find((page) => page.title === wanted) ??
    doc.pages.find((page) => page.title.toLowerCase() === wanted.toLowerCase())
  );
}

export interface GraphNode {
  id: string;
  title: string;
  level: number;
  /** Links in and out, for sizing the dot. */
  degree: number;
}

export interface GraphEdge {
  from: string;
  to: string;
  /** "link" for a wikilink, "tree" for parent → child. */
  kind: "link" | "tree";
}

/**
 * The note as a graph: pages are nodes, wikilinks are edges, and (when
 * asked) each page is also tied to its parent in the page tree.
 */
export function linkGraph(doc: NoterDoc, withTree = true): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  const exists = pageIds(doc);
  for (const page of doc.pages) {
    for (const to of outgoingLinks(doc, page, exists)) {
      const key = `${page.id}>${to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from: page.id, to, kind: "link" });
    }
  }
  if (withTree) {
    const stack: string[] = [];
    for (const page of doc.pages) {
      const level = levelOf(page);
      stack.length = Math.min(stack.length, level);
      const parent = stack[level - 1];
      if (parent) edges.push({ from: parent, to: page.id, kind: "tree" });
      stack[level] = page.id;
    }
  }
  const degree = new Map<string, number>();
  for (const edge of edges) {
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }
  return {
    nodes: doc.pages.map((page) => ({
      id: page.id,
      title: page.title || "Untitled page",
      level: levelOf(page),
      degree: degree.get(page.id) ?? 0,
    })),
    edges,
  };
}

/** Pages nothing links to and that link to nothing: the orphans worth a look. */
export function orphanPages(doc: NoterDoc): DocPage[] {
  const { edges } = linkGraph(doc, false);
  const touched = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
  return doc.pages.filter((page) => !touched.has(page.id));
}
