/**
 * Search: what the Find bar (Ctrl F) and Find in Notes (Ctrl Shift F)
 * look through, and how they look.
 *
 * DOM-free, because both sides search: the view searches the notes it
 * has open, and the Bun process searches the notes saved on disk that
 * are not open (see `bun/library.ts`). Both use this one module, so a
 * query means the same thing everywhere.
 *
 * How it works
 * ------------
 * A note is cut into *units*: a page title, or one piece of text inside
 * a block (a paragraph, a table cell, a diagram label, a task name).
 * `buildIndex` reads every unit once and keeps an inverted index: each
 * lower-cased word points at the units it appears in. A query is then
 * answered in two steps:
 *
 *   1. Candidates. Every word of the query is looked up in the
 *      vocabulary (a substring match, so `auth` finds `OAuth`), and only
 *      units holding all of the query's words go on. Most of a note is
 *      ruled out here without its text being read.
 *   2. Verification. The real matcher — exact text, whole words, a
 *      regular expression, with or without case — runs over the few
 *      candidates and reports where each match is, for the snippet.
 *
 * A regular expression cannot be narrowed by words, so it skips step 1
 * and runs over every unit; that is still a scan of plain strings
 * extracted once, not of the document.
 *
 * Indexes are cheap to build (one pass over the text) and are rebuilt
 * only when a note changes: the view keys them by the note's revision,
 * the Bun process by the file's modification time.
 */
import { plainText } from "./richtext";
import { ancestors, levelOf, subtree } from "./pagetree";
import type { Block, DocPage, NoterDoc } from "./types";

/* ------------------------------------------------------------------ *
 * Options and scopes
 * ------------------------------------------------------------------ */

export interface SearchOptions {
  /** Match upper and lower case exactly. */
  caseSensitive: boolean;
  /** Only whole words: `test` does not find `testing`. */
  wholeWord: boolean;
  /** The query is a regular expression (JavaScript syntax). */
  regex: boolean;
}

export const DEFAULT_OPTIONS: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false };

/**
 * Where Find in Notes looks, widest first. The tree scopes (project,
 * module) are the current page's ancestors at that depth.
 */
export type SearchScope = "everywhere" | "folder" | "open" | "note" | "project" | "module" | "dir" | "page" | "refs";

/**
 * The scopes the dialog offers, widest first. "refs" (the things picked
 * in the explorer, "Find in these…") is offered only while it is set.
 */
export const SEARCH_SCOPES: SearchScope[] = ["everywhere", "folder", "open", "note", "project", "module", "dir", "page"];

export const SCOPE_LABEL: Record<SearchScope, string> = {
  everywhere: "Everywhere",
  folder: "Folder",
  open: "Open notes",
  note: "This note",
  project: "This project",
  module: "This module",
  dir: "This directory",
  page: "This page",
  refs: "These items",
};

export const SCOPE_HINT: Record<SearchScope, string> = {
  everywhere: "Open notes, and every note saved in your Noter folder or opened recently",
  folder: "The notes saved in a folder (the vault folder, or one you pick) and everything under it",
  open: "Every note open in a tab",
  note: "Every page of the note in front",
  project: "The top-level page you are in, and everything under it",
  module: "The page one level below the project, and everything under it",
  dir: "The directory the page is in (or the page, when it is one), and everything under it",
  page: "Only the page in front",
  refs: "The folders, notes and pages picked in the explorer",
};

/**
 * The pages a scope covers in a note, around the page in front, or null
 * for every page. Project is the current page's top-level ancestor and
 * everything under it; module is the ancestor one level down and
 * everything under it (the project, when the page is itself at the top);
 * dir is the nearest directory (the page itself, or one above it) and
 * everything under it, else the project. Folder and refs are not about
 * one note's pages (null here; the caller narrows by refs).
 */
export function scopePageIds(pages: DocPage[], pageId: string, scope: SearchScope): Set<string> | null {
  if (scope === "everywhere" || scope === "open" || scope === "note" || scope === "folder" || scope === "refs") return null;
  const page = pages.find((entry) => entry.id === pageId);
  if (!page) return null;
  if (scope === "page") return new Set([page.id]);
  const chain = [...ancestors(pages, page.id), page];
  const head =
    scope === "project"
      ? chain[0]!
      : scope === "dir"
        ? ([...chain].reverse().find((entry) => !!entry.folderKind) ?? chain[0]!)
        : (chain.find((entry) => levelOf(entry) === 1) ?? chain[0]!);
  return new Set(subtree(pages, head.id).map((entry) => entry.id));
}

/**
 * Why a scope does not apply around the page in front, or null when it
 * does. Find in notes greys such a scope out with this as its tooltip,
 * rather than let it quietly search something else:
 *   - project needs pages above or under the page (else it is the page);
 *   - module needs the page to be below the top level;
 *   - dir needs a directory, the page itself or one above it.
 * Scopes that are not about the page tree always apply.
 */
export function scopeUnavailable(pages: DocPage[], pageId: string, scope: SearchScope): string | null {
  if (scope !== "project" && scope !== "module" && scope !== "dir") return null;
  const page = pages.find((entry) => entry.id === pageId);
  if (!page) return "No page is open";
  const chain = [...ancestors(pages, page.id), page];
  if (scope === "project") {
    return subtree(pages, chain[0]!.id).length > 1 ? null : "This page has no pages above or under it, so it is not in a project";
  }
  if (scope === "module") {
    return levelOf(page) >= 1 ? null : "This page is at the top level; a module is a page one level down";
  }
  return chain.some((entry) => !!entry.folderKind) ? null : "This page is not in a directory";
}

/* ------------------------------------------------------------------ *
 * Units: the text of a note, in pieces that know where they came from
 * ------------------------------------------------------------------ */

export interface SearchUnit {
  pageId: string;
  /** The block the text is in; null for the page's own title. */
  blockId: string | null;
  /** What the text is: "title", or the block's kind. Shown in results. */
  kind: string;
  text: string;
}

/**
 * The fields that hold words a person typed. Everything else in a block
 * — ids, colours, icon names, coordinates — is not worth finding, and
 * leaving it out is what keeps a search for "red" from matching every
 * red box.
 */
const TEXT_KEYS = new Set([
  "html",
  "text",
  "label",
  "name",
  "title",
  "caption",
  "subtitle",
  "value",
  "cite",
  "notes",
  "note",
  "message",
  "headerText",
  "alt",
  // A board card's rich-text description.
  "description",
]);

/** Block kinds whose text is generated from other blocks, so would only duplicate hits. */
const SKIP_KINDS = new Set(["contents", "divider", "image"]);

function collectText(value: unknown, key: string | null, out: string[], depth: number): void {
  if (depth > 12 || value === null || value === undefined) return;
  if (typeof value === "string") {
    if (key === null || !TEXT_KEYS.has(key)) return;
    const text = value.includes("<") || value.includes("&") ? plainText(value) : value;
    const trimmed = text.trim();
    if (trimmed) out.push(trimmed);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectText(item, key, out, depth + 1);
    return;
  }
  if (typeof value === "object") {
    for (const [name, inner] of Object.entries(value as Record<string, unknown>)) {
      // Pictures carry their bytes in `src`; nothing else is that large.
      if (name === "src" || name === "id") continue;
      collectText(inner, name, out, depth + 1);
    }
  }
}

/** Every piece of searchable text in a block. */
export function blockTexts(block: Block): string[] {
  if (SKIP_KINDS.has(block.kind)) return block.kind === "image" ? [block.alt].filter(Boolean) : [];
  const out: string[] = [];
  collectText(block, null, out, 0);
  return out;
}

/** Every piece of searchable text in any value (an item of a block: a card, a task), as `blockTexts` reads a block. */
export function valueTexts(value: unknown): string[] {
  const out: string[] = [];
  collectText(value, null, out, 0);
  return out;
}

/**
 * A note cut into units, in reading order. After a page's blocks come
 * its review comments (kind "comment"): each remark of a thread is a
 * unit on the block the thread is anchored to, so Find in notes, the
 * graph's Find and the index's `[[links]]` see them; a page's card
 * comments (a base board's) are units on the page itself.
 */
export function docUnits(doc: NoterDoc): SearchUnit[] {
  const units: SearchUnit[] = [];
  for (const page of doc.pages) {
    if (page.title.trim()) units.push({ pageId: page.id, blockId: null, kind: "title", text: page.title });
    for (const block of page.blocks) {
      for (const text of blockTexts(block)) {
        units.push({ pageId: page.id, blockId: block.id, kind: block.kind, text });
      }
    }
    for (const thread of page.threads ?? []) {
      for (const comment of thread.comments) {
        const text = comment.text.trim();
        if (text) units.push({ pageId: page.id, blockId: thread.anchor.blockId || null, kind: "comment", text });
      }
    }
    for (const comment of page.comments ?? []) {
      const text = comment.text.trim();
      if (text) units.push({ pageId: page.id, blockId: null, kind: "comment", text });
    }
  }
  return units;
}

/** Whether a unit is a remark about the text rather than the text (not counted as the page's words). */
export function isCommentUnit(unit: Pick<SearchUnit, "kind">): boolean {
  return unit.kind === "comment";
}

/* ------------------------------------------------------------------ *
 * The index
 * ------------------------------------------------------------------ */

/** Words, as the index and the candidate step see them. */
const WORD = /[\p{L}\p{N}_]+/gu;

export function words(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? [];
}

export interface SearchIndex {
  units: SearchUnit[];
  /** Word → the units it appears in, ascending. */
  postings: Map<string, number[]>;
  /** The distinct words, for substring lookup. */
  vocabulary: string[];
}

export function buildIndex(units: SearchUnit[]): SearchIndex {
  const postings = new Map<string, number[]>();
  units.forEach((unit, index) => {
    for (const word of new Set(words(unit.text))) {
      const list = postings.get(word);
      if (list) list.push(index);
      else postings.set(word, [index]);
    }
  });
  return { units, postings, vocabulary: [...postings.keys()] };
}

/** The units that hold every word of the query somewhere (the candidate step). */
function candidates(index: SearchIndex, query: string, options: SearchOptions): Iterable<number> {
  const wanted = options.regex ? [] : words(query);
  if (!wanted.length) return index.units.keys();

  let result: Set<number> | undefined;
  for (const word of new Set(wanted)) {
    const found = new Set<number>();
    if (options.wholeWord) {
      for (const unit of index.postings.get(word) ?? []) found.add(unit);
    } else {
      for (const entry of index.vocabulary) {
        if (!entry.includes(word)) continue;
        for (const unit of index.postings.get(entry)!) found.add(unit);
      }
    }
    const previous: Set<number> | undefined = result;
    result = previous ? new Set([...previous].filter((unit) => found.has(unit))) : found;
    if (!result.size) break;
  }
  return [...(result ?? [])].sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ *
 * Matching
 * ------------------------------------------------------------------ */

export type Matcher = (text: string) => [number, number][];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The regular expression a query stands for (global, Unicode): the one
 * place that decides what Match case, Words and Regex mean, so finding
 * (`compileMatcher`) and replacing (`shared/replace.ts`) agree.
 */
export function compilePattern(query: string, options: SearchOptions): RegExp | { error: string } {
  let source = options.regex ? query : escapeRegex(query);
  if (options.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  try {
    return new RegExp(source, `gu${options.caseSensitive ? "" : "i"}`);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Turns a query into a function that finds it, or an error message for
 * a regular expression that does not compile. An empty query matches
 * nothing.
 */
export function compileMatcher(query: string, options: SearchOptions): Matcher | { error: string } {
  if (!query) return () => [];
  const pattern = compilePattern(query, options);
  if ("error" in pattern) return pattern;
  return (text) => {
    const ranges: [number, number][] = [];
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) && ranges.length < 1000) {
      if (match[0].length === 0) {
        pattern.lastIndex += 1; // an empty match would loop forever
        continue;
      }
      ranges.push([match.index, match.index + match[0].length]);
    }
    return ranges;
  };
}

/* ------------------------------------------------------------------ *
 * Results
 * ------------------------------------------------------------------ */

export interface Snippet {
  before: string;
  match: string;
  after: string;
}

export interface UnitHit {
  unit: SearchUnit;
  /** Every match in the unit's text. */
  ranges: [number, number][];
  snippet: Snippet;
}

/** A line of context around the first match, trimmed at word boundaries. */
export function snippetOf(text: string, [start, end]: [number, number], room = 48): Snippet {
  const flat = (value: string) => value.replace(/\s+/g, " ");
  let from = Math.max(0, start - room);
  if (from > 0) {
    const space = text.indexOf(" ", from);
    if (space !== -1 && space < start) from = space + 1;
  }
  let to = Math.min(text.length, end + room * 2);
  if (to < text.length) {
    const space = text.lastIndexOf(" ", to);
    if (space > end) to = space;
  }
  return {
    before: (from > 0 ? "…" : "") + flat(text.slice(from, start)),
    match: flat(text.slice(start, end)),
    after: flat(text.slice(end, to)) + (to < text.length ? "…" : ""),
  };
}

export interface QueryResult {
  hits: UnitHit[];
  /** Matches counted, including those past the limit. */
  matchCount: number;
  /** True when hits were left out because of the limit. */
  truncated: boolean;
  error?: string;
}

/**
 * Runs a query over an index. `pageIds`, when given, limits it to those
 * pages (the scope); `limit` caps the hits kept, though every match is
 * still counted.
 */
export function query(
  index: SearchIndex,
  text: string,
  options: SearchOptions,
  pageIds?: ReadonlySet<string> | null,
  limit = 500,
): QueryResult {
  const matcher = compileMatcher(text, options);
  if ("error" in matcher) return { hits: [], matchCount: 0, truncated: false, error: matcher.error };
  const hits: UnitHit[] = [];
  let matchCount = 0;
  if (!text) return { hits, matchCount, truncated: false };

  for (const at of candidates(index, text, options)) {
    const unit = index.units[at]!;
    if (pageIds && !pageIds.has(unit.pageId)) continue;
    const ranges = matcher(unit.text);
    if (!ranges.length) continue;
    matchCount += ranges.length;
    if (hits.length < limit) hits.push({ unit, ranges, snippet: snippetOf(unit.text, ranges[0]!) });
  }
  return { hits, matchCount, truncated: hits.length >= limit };
}

/* ------------------------------------------------------------------ *
 * Rows: hits with the names a result list shows
 * ------------------------------------------------------------------ */

/**
 * One result line, self-contained, so it can cross the RPC channel: the
 * Bun process sends these for notes on disk, the view makes the same
 * ones for open notes, and the result list draws both alike.
 */
export interface SearchRow {
  /** The open note's session id, or the file's path for a note on disk. */
  source: string;
  /** Where the note is saved; null for one never saved. */
  path: string | null;
  noteTitle: string;
  pageId: string;
  pageTitle: string;
  /** The page's ancestors' titles, outermost first (project › module). */
  trail: string[];
  blockId: string | null;
  kind: string;
  snippet: Snippet;
  /** Matches in this piece of text. */
  count: number;
}

/** Turns a note's hits into rows, naming each page and where it sits in the tree. */
export function rowsOf(doc: NoterDoc, hits: UnitHit[], source: string, path: string | null): SearchRow[] {
  const titles = new Map<string, string>();
  const trails = new Map<string, string[]>();
  const stack: string[] = [];
  for (const page of doc.pages) {
    const level = page.level ?? 0;
    stack.length = Math.min(stack.length, level);
    trails.set(page.id, [...stack]);
    titles.set(page.id, page.title || "Untitled page");
    stack.push(page.title || "Untitled page");
  }
  return hits.map((hit) => ({
    source,
    path,
    noteTitle: doc.title || "Untitled note",
    pageId: hit.unit.pageId,
    pageTitle: titles.get(hit.unit.pageId) ?? "",
    trail: trails.get(hit.unit.pageId) ?? [],
    blockId: hit.unit.blockId,
    kind: hit.unit.kind,
    snippet: hit.snippet,
    count: hit.ranges.length,
  }));
}

export interface LibrarySearchResult {
  rows: SearchRow[];
  matchCount: number;
  /** Notes on disk that were looked through. */
  fileCount: number;
  truncated: boolean;
  error?: string;
}
