/**
 * Search: what the Find bar (Ctrl F) and Find in Notes (Ctrl Shift F)
 * look through, and how they look.
 *
 * DOM-free, because both sides search: the view searches the notes it
 * has open, and the Rust back end searches the notes saved on disk that
 * are not open (native/src/rpc/library/search.rs, held to this module's
 * results by its tests), so a query means the same thing everywhere.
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
 * the back end by the file's modification time.
 */
import { REGEX_MS } from "./limits";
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

/*
 * Every distinct word any index holds, numbered once for the whole
 * process: an index keeps numbers, and each word's string lives here
 * once, however many notes use it. With thousands of notes on disk this
 * is what keeps the indexes small (a map of strings per note cost
 * gigabytes for 20,000 notes). Words are never forgotten; the list only
 * grows with words never seen before.
 */
const WORD_IDS = new Map<string, number>();
const WORD_LIST: string[] = [];

function wordId(word: string): number {
  let id = WORD_IDS.get(word);
  if (id === undefined) {
    id = WORD_LIST.length;
    // A fresh copy: a match result may hold on to the whole text it came from.
    const own = JSON.parse(JSON.stringify(word)) as string;
    WORD_LIST.push(own);
    WORD_IDS.set(own, id);
  }
  return id;
}

/**
 * One note's inverted index, packed: `words` are the note's distinct
 * word ids, ascending; the units word `words[i]` appears in are
 * `postings[starts[i]]` up to `postings[starts[i + 1]]`, ascending.
 */
export interface SearchIndex {
  units: SearchUnit[];
  /** The table the word ids are numbers in. */
  table: WordTable;
  words: Uint32Array;
  starts: Uint32Array;
  postings: Uint32Array;
}

/**
 * A table of words and their numbers, and the packed index of a note's
 * texts in it. This module has its own (`SCRIPT_TABLE`); another can be
 * put in front (`setWordTable`) that does the same. Every index keeps the table
 * it was built in, so indexes of both kinds can be searched side by side.
 */
export interface WordTable {
  readonly name: string;
  /** The packed index of a note's unit texts, in order. */
  index(texts: string[]): { words: Uint32Array; starts: Uint32Array; postings: Uint32Array };
  /** A word's id, or -1 when no index holds it. */
  wordId(word: string): number;
  /** How many words the table holds (ids are 0 up to this). */
  wordCount(): number;
  /** The word an id stands for. */
  word(id: number): string;
  /** The ids from `from` on whose word contains `part`. */
  wordsContaining(part: string, from: number): ArrayLike<number>;
  /** Many notes' indexes at once (a native table does them on every core). */
  indexMany?(notes: string[][]): { words: Uint32Array; starts: Uint32Array; postings: Uint32Array }[];
}

/** Scratch space for the script table's `index`, grown as needed and reused: one (word, unit) pair per slot. */
let pairs = new Float64Array(4096);

/** Units per note an index can number (pairs are packed as word * UNIT_SPAN + unit). */
const UNIT_SPAN = 2 ** 21;

function packTexts(texts: string[]): { words: Uint32Array; starts: Uint32Array; postings: Uint32Array } {
  if (texts.length >= UNIT_SPAN) return packTextsSlow(texts);
  // Every (word, unit) pair as one number, sorted natively: the words come
  // out ascending, each with its units ascending; repeats sit side by side.
  let count = 0;
  for (let unit = 0; unit < texts.length; unit += 1) {
    for (const word of words(texts[unit]!)) {
      if (count === pairs.length) {
        const grown = new Float64Array(pairs.length * 2);
        grown.set(pairs);
        pairs = grown;
      }
      pairs[count++] = wordId(word) * UNIT_SPAN + unit;
    }
  }
  const sorted = pairs.subarray(0, count).sort();
  let distinctPairs = 0;
  let distinctWords = 0;
  let lastPair = -1;
  let lastWord = -1;
  for (let i = 0; i < count; i += 1) {
    const pair = sorted[i]!;
    if (pair === lastPair) continue;
    lastPair = pair;
    distinctPairs += 1;
    const word = Math.floor(pair / UNIT_SPAN);
    if (word !== lastWord) {
      lastWord = word;
      distinctWords += 1;
    }
  }
  const ids = new Uint32Array(distinctWords);
  const starts = new Uint32Array(distinctWords + 1);
  const postings = new Uint32Array(distinctPairs);
  let w = -1;
  let at = 0;
  lastPair = -1;
  lastWord = -1;
  for (let i = 0; i < count; i += 1) {
    const pair = sorted[i]!;
    if (pair === lastPair) continue;
    lastPair = pair;
    const word = Math.floor(pair / UNIT_SPAN);
    if (word !== lastWord) {
      lastWord = word;
      w += 1;
      ids[w] = word;
      starts[w] = at;
    }
    postings[at++] = pair - word * UNIT_SPAN;
  }
  starts[distinctWords] = at;
  if (pairs.length > 1 << 20) pairs = new Float64Array(4096); // let a huge note's scratch go
  return { words: ids, starts, postings };
}

/** The same for a note of two million units or more (never seen; kept correct). */
function packTextsSlow(texts: string[]): { words: Uint32Array; starts: Uint32Array; postings: Uint32Array } {
  const lists = new Map<number, number[]>();
  let total = 0;
  texts.forEach((text, index) => {
    for (const word of new Set(words(text))) {
      const id = wordId(word);
      const list = lists.get(id);
      if (list) list.push(index);
      else lists.set(id, [index]);
      total += 1;
    }
  });
  const ids = [...lists.keys()].sort((a, b) => a - b);
  const starts = new Uint32Array(ids.length + 1);
  const postings = new Uint32Array(total);
  let at = 0;
  ids.forEach((id, i) => {
    starts[i] = at;
    for (const unit of lists.get(id)!) postings[at++] = unit;
  });
  starts[ids.length] = at;
  return { words: Uint32Array.from(ids), starts, postings };
}

/** This module's own word table (the view always uses it). */
export const SCRIPT_TABLE: WordTable = {
  name: "script",
  index: packTexts,
  wordId: (word) => WORD_IDS.get(word) ?? -1,
  wordCount: () => WORD_LIST.length,
  word: (id) => WORD_LIST[id] ?? "",
  wordsContaining(part, from) {
    const out: number[] = [];
    for (let id = from; id < WORD_LIST.length; id += 1) if (WORD_LIST[id]!.includes(part)) out.push(id);
    return out;
  },
};

let defaultTable: WordTable = SCRIPT_TABLE;

/** The table new indexes are built in (null: this module's own). */
export function setWordTable(table: WordTable | null): void {
  defaultTable = table ?? SCRIPT_TABLE;
}

export function wordTable(): WordTable {
  return defaultTable;
}

export function buildIndex(units: SearchUnit[], table: WordTable = defaultTable): SearchIndex {
  return { units, table, ...table.index(units.map((unit) => unit.text)) };
}

/** Indexes for many notes' units, the same as `buildIndex` on each, in one go where the table can. */
/** Each unit's words, as the index holds them (for tests: what was indexed). */
export function unitWords(index: SearchIndex): string[][] {
  const out: string[][] = index.units.map(() => []);
  for (let i = 0; i < index.words.length; i += 1) {
    const word = index.table.word(index.words[i]!);
    for (let at = index.starts[i]!; at < index.starts[i + 1]!; at += 1) out[index.postings[at]!]!.push(word);
  }
  return out.map((list) => list.sort());
}

export function buildIndexes(notes: SearchUnit[][], table: WordTable = defaultTable): SearchIndex[] {
  if (!table.indexMany || notes.length < 2) return notes.map((units) => buildIndex(units, table));
  const packed = table.indexMany(notes.map((units) => units.map((unit) => unit.text)));
  return notes.map((units, i) => ({ units, table, ...packed[i]! }));
}

/**
 * Which word ids a query word stands for: with Words, the word itself;
 * otherwise every word containing it (`auth` finds `oauth`). Worked out
 * once over all the words known and reused for every note a search
 * looks through; words learnt since are checked when next asked.
 */
interface WordMatch {
  /** How many of the table's words have been checked. */
  scanned: number;
  hits: Uint8Array;
}
const wordMatches = new Map<WordTable, Map<string, WordMatch>>();

function matchingWords(table: WordTable, word: string): Uint8Array {
  let byWord = wordMatches.get(table);
  if (!byWord) wordMatches.set(table, (byWord = new Map()));
  let match = byWord.get(word);
  if (!match) {
    if (byWord.size >= 64) byWord.clear();
    match = { scanned: 0, hits: new Uint8Array(0) };
    byWord.set(word, match);
  }
  const count = table.wordCount();
  if (match.scanned < count) {
    if (match.hits.length < count) {
      const grown = new Uint8Array(Math.max(count, match.hits.length * 2));
      grown.set(match.hits);
      match.hits = grown;
    }
    const found = table.wordsContaining(word, match.scanned);
    for (let i = 0; i < found.length; i += 1) match.hits[found[i]!] = 1;
    match.scanned = count;
  }
  return match.hits;
}

/** Whole-word ids already looked up, per table (an id never changes once given). */
const knownIds = new Map<WordTable, Map<string, number>>();

function idOf(table: WordTable, word: string): number {
  let known = knownIds.get(table);
  if (!known) knownIds.set(table, (known = new Map()));
  const cached = known.get(word);
  if (cached !== undefined) return cached;
  const id = table.wordId(word);
  if (id !== -1) {
    if (known.size >= 256) known.clear();
    known.set(word, id);
  }
  return id;
}

/** Where word id `id` is in a note's sorted `words`, or -1. */
function findWord(index: SearchIndex, id: number): number {
  let low = 0;
  let high = index.words.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const at = index.words[mid]!;
    if (at === id) return mid;
    if (at < id) low = mid + 1;
    else high = mid - 1;
  }
  return -1;
}

/** The units that hold every word of the query somewhere (the candidate step). */
function candidates(index: SearchIndex, query: string, options: SearchOptions): Iterable<number> {
  const wanted = options.regex ? [] : words(query);
  if (!wanted.length) return index.units.keys();

  let result: Set<number> | undefined;
  for (const word of new Set(wanted)) {
    const found = new Set<number>();
    const take = (i: number) => {
      for (let at = index.starts[i]!; at < index.starts[i + 1]!; at += 1) found.add(index.postings[at]!);
    };
    if (options.wholeWord) {
      const id = idOf(index.table, word);
      const i = id === -1 ? -1 : findWord(index, id);
      if (i !== -1) take(i);
    } else {
      const hits = matchingWords(index.table, word);
      for (let i = 0; i < index.words.length; i += 1) if (hits[index.words[i]!]) take(i);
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
/** The last matcher made: a search over thousands of notes asks for the same one each time. */
let lastMatcher: { key: string; made: Matcher | { error: string } } | null = null;

export function compileMatcher(query: string, options: SearchOptions): Matcher | { error: string } {
  const key = `${options.regex ? 1 : 0}${options.wholeWord ? 1 : 0}${options.caseSensitive ? 1 : 0}${query}`;
  if (lastMatcher?.key === key) return lastMatcher.made;
  const made = makeMatcher(query, options);
  lastMatcher = { key, made };
  return made;
}

function makeMatcher(query: string, options: SearchOptions): Matcher | { error: string } {
  if (!query) return () => [];
  const pattern = compilePattern(query, options);
  if ("error" in pattern) return pattern;
  return (text) => {
    const ranges: [number, number][] = [];
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) && ranges.length < 1000) {
      if (match[0].length === 0) {
        // Past the empty match by a whole character: one code unit into a surrogate pair,
        // a `u` pattern starts at the pair again and matched empty there for ever.
        pattern.lastIndex = match.index + ((text.codePointAt(match.index) ?? 0) > 0xffff ? 2 : 1);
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
export function snippetOf(text: string, range: [number, number], room = 48): Snippet {
  return snippetIn(text, 0, text.length, range, room);
}

/**
 * `snippetOf` cut from a piece of the text: `piece` is the text from
 * offset `base` on, `length` the whole text's length. The piece must hold
 * the text from `start - room` to one past `end + 2 room` (or its ends):
 * all the snippet reads. The native search sends only that piece.
 */
export function snippetIn(piece: string, base: number, length: number, [start, end]: [number, number], room = 48): Snippet {
  const flat = (value: string) => value.replace(/\s+/g, " ");
  let from = Math.max(0, start - room);
  if (from > 0) {
    const space = piece.indexOf(" ", from - base);
    if (space !== -1 && space + base < start) from = space + base + 1;
  }
  let to = Math.min(length, end + room * 2);
  if (to < length) {
    const space = piece.lastIndexOf(" ", to - base);
    if (space !== -1 && space + base > end) to = space + base;
  }
  return {
    before: (from > 0 ? "…" : "") + flat(piece.slice(from - base, start - base)),
    match: flat(piece.slice(start - base, end - base)),
    after: flat(piece.slice(end - base, to - base)) + (to < length ? "…" : ""),
  };
}

export interface QueryResult {
  hits: UnitHit[];
  /** Matches counted, including those past the limit. */
  matchCount: number;
  /** True when hits were left out because of the limit. */
  truncated: boolean;
  /** The pattern took too long: the texts after some point were not searched. */
  slow?: true;
  error?: string;
}

/**
 * Runs a query over an index. `pageIds`, when given, limits it to those
 * pages (the scope); `limit` caps the hits kept, though every match is
 * still counted. A regular expression starts on no further text once
 * `until` (`performance.now()`'s clock) is past; several calls may share it.
 */
export function query(
  index: SearchIndex,
  text: string,
  options: SearchOptions,
  pageIds?: ReadonlySet<string> | null,
  limit = 500,
  until = performance.now() + REGEX_MS,
): QueryResult {
  const matcher = compileMatcher(text, options);
  if ("error" in matcher) return { hits: [], matchCount: 0, truncated: false, error: matcher.error };
  const hits: UnitHit[] = [];
  let matchCount = 0;
  if (!text) return { hits, matchCount, truncated: false };

  for (const at of candidates(index, text, options)) {
    const unit = index.units[at]!;
    if (pageIds && !pageIds.has(unit.pageId)) continue;
    if (options.regex && performance.now() > until) return { hits, matchCount, truncated: true, slow: true };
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
 * back end sends these for notes on disk, the view makes the same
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
/** What `rowsOf` reads of a note: its title and its pages' ids, titles and levels. */
export interface NoteOutline {
  title: string;
  pages: Pick<DocPage, "id" | "title" | "level">[];
}

/** A note's outline, kept instead of the note where only result rows are wanted. */
export function outlineOf(doc: NoterDoc): NoteOutline {
  return { title: doc.title, pages: doc.pages.map((page) => ({ id: page.id, title: page.title, level: page.level })) };
}

/** What `rowsOf` reads of a hit: the unit's place, how many matches (`ranges.length`) and the snippet. */
export interface RowHit {
  unit: Pick<SearchUnit, "pageId" | "blockId" | "kind">;
  ranges: { length: number };
  snippet: Snippet;
}

export function rowsOf(doc: NoteOutline, hits: readonly RowHit[], source: string, path: string | null): SearchRow[] {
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
  /** Files that could not be read (or are too big), by path. */
  unread?: string[];
  /** Notes the pattern was too slow for, by path: not searched to the end. */
  gaveUp?: string[];
}
