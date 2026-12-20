/**
 * Find in notes over the library in Rust (native/src/searchstore.rs):
 * the notes' search units are kept in Rust memory instead of as script
 * objects, and a query runs over them on every core with the results of
 * `shared/search.ts` `query` note after note (the differential tests,
 * `nativesearch.test.ts`, hold it to that).
 *
 * What stays in script: compiling the query first (so a pattern's error
 * is JavaScript's own message), cutting the snippet from the piece of
 * text Rust sends (`snippetIn`, the same code as `snippetOf`), the rows
 * (`rowsOf`, which need the note's outline), and any query Rust cannot
 * read alike (a lookbehind, a backreference, a query with a lone
 * surrogate), which the caller searches in script over units it reads
 * back (`units`).
 */
import type { ContentRelations } from "../shared/kbcontent";
import { snippetIn, type SearchOptions, type SearchUnit, type Snippet } from "../shared/search";
import { native } from "./native";

/** No block id, in `put`'s lengths. */
const NO_BLOCK = 0xffffffff;

interface RawFound {
  matchCount: number;
  hits: Uint32Array;
  windows: string[];
  pageIds: string[];
  blockIds: string[];
  hasBlock: Uint8Array;
  kinds: string[];
}

interface RawStore {
  put(strings: string, lens: Uint32Array): number;
  remove(slot: number): void;
  clear(): void;
  stats(): number[];
  unitsJson(slot: number): string;
  search(query: string, caseSensitive: boolean, wholeWord: boolean, regex: boolean, slots: Uint32Array, keep: number, scopeAt?: Uint32Array | null, scopePages?: string[] | null): RawFound | null;
  supports(query: string, caseSensitive: boolean, wholeWord: boolean, regex: boolean): boolean;
  saveShard(path: string, token: number, slots: Uint32Array): boolean;
  readMarkdown?(paths: string[]): { notes: string[]; slots: Uint32Array };
  readNotes?(paths: string[]): { notes: string[]; slots: Uint32Array };
  textSearch?(words: string[], slots: Uint32Array, scopeAt?: Uint32Array | null, scopePages?: string[] | null): { pages: Uint32Array; pageIds: string[]; blockIds: string[]; hasBlock: Uint8Array; windows: string[] } | null;
  loadShard(path: string, token: number): Uint32Array | null;
  kbContent?(slots: Uint32Array, pageIds: string, titles: string, from: Uint32Array, to: Uint32Array): RawContent | null;
  kbReasons?(a: number, b: number): string[];
  kbContentStats?(): number[];
}

interface RawContent {
  relFrom: Uint32Array;
  relTo: Uint32Array;
  relScore: Uint32Array;
  menFrom: Uint32Array;
  menTo: Uint32Array;
  menCount: Uint32Array;
  counted: number;
}

/** A page with no text in the store (`kbContent`'s slots). */
export const NO_SLOT = 0xffffffff;

/** One hit: the note (its place in the slots searched), the unit's page, block and kind, its matches and snippet. */
export interface NativeHit {
  place: number;
  unit: Pick<SearchUnit, "pageId" | "blockId" | "kind">;
  count: number;
  snippet: Snippet;
}

export interface NativeFound {
  hits: NativeHit[];
  matchCount: number;
}

/** A note's units as `put` takes them (four strings a unit, one after the other), or null when one is not well-formed text. */
function pack(units: readonly SearchUnit[]): { strings: string; lens: Uint32Array } | null {
  const parts: string[] = [];
  const lens = new Uint32Array(units.length * 4);
  units.forEach((unit, i) => {
    parts.push(unit.pageId, unit.blockId ?? "", unit.kind, unit.text);
    lens[i * 4] = unit.pageId.length;
    lens[i * 4 + 1] = unit.blockId === null ? NO_BLOCK : unit.blockId.length;
    lens[i * 4 + 2] = unit.kind.length;
    lens[i * 4 + 3] = unit.text.length;
  });
  const strings = parts.join("");
  // A lone surrogate would reach Rust as U+FFFD: such a note is kept and searched in script.
  return strings.isWellFormed() ? { strings, lens } : null;
}

/** The library's units in Rust: one per WorkspaceStore, let go with it. */
export class NativeSearch {
  private constructor(private readonly raw: RawStore) {}

  /** A new store, or null without the native module (or one built before it had the search). */
  static create(): NativeSearch | null {
    const Store = native()?.SearchStore as (new () => RawStore) | undefined;
    if (typeof Store !== "function") return null;
    try {
      return new NativeSearch(new Store());
    } catch {
      return null;
    }
  }

  /** Keeps a note's units; its slot, or -1 when they stay in script (text that is not well-formed). */
  put(units: readonly SearchUnit[]): number {
    const packed = pack(units);
    return packed ? this.raw.put(packed.strings, packed.lens) : -1;
  }

  remove(slot: number): void {
    if (slot >= 0) this.raw.remove(slot);
  }

  clear(): void {
    this.raw.clear();
  }

  /** How many notes it holds and their bytes. */
  stats(): { notes: number; bytes: number } {
    const [notes = 0, bytes = 0] = this.raw.stats();
    return { notes, bytes };
  }

  /** A note's units, read back (a fresh copy each time; none for a slot let go). */
  units(slot: number): SearchUnit[] {
    return JSON.parse(this.raw.unitsJson(slot)) as SearchUnit[];
  }

  /** Whether `search` runs this query (else the script must). */
  supports(text: string, options: SearchOptions): boolean {
    return text.isWellFormed() && this.raw.supports(text, !!options.caseSensitive, !!options.wholeWord, !!options.regex);
  }

  /**
   * Runs a query over the notes in `slots`, in order, `keep` hits at most;
   * `scopes[i]`, when given, limits note i to those pages. Null when the
   * query is one only the script reads right.
   */
  search(text: string, options: SearchOptions, slots: Uint32Array, keep: number, scopes?: (readonly string[] | null)[] | null): NativeFound | null {
    if (!text.isWellFormed()) return null;
    // Whole hits: up to the first whole number at or past `keep` (as `query` keeps hits while fewer than its limit).
    keep = Number.isNaN(keep) ? 0 : Math.min(0xffffffff, Math.max(0, Math.ceil(keep)));
    let scopeAt: Uint32Array | null = null;
    let scopePages: string[] | null = null;
    if (scopes?.some((scope) => scope)) {
      if (scopes.some((scope) => !scope)) return this.searchMixed(text, options, slots, keep, scopes);
      scopeAt = new Uint32Array(slots.length + 1);
      scopePages = [];
      for (let i = 0; i < slots.length; i += 1) {
        for (const page of scopes[i]!) scopePages.push(page);
        scopeAt[i + 1] = scopePages.length;
      }
    }
    // (Options from a request may leave one out: off, as `query` reads it.)
    const raw = this.raw.search(text, !!options.caseSensitive, !!options.wholeWord, !!options.regex, slots, keep, scopeAt, scopePages);
    if (!raw) return null;
    const hits: NativeHit[] = [];
    for (let i = 0; i < raw.windows.length; i += 1) {
      const at = i * 7;
      const [place, , count, base, length, start, end] = raw.hits.subarray(at, at + 7) as unknown as number[];
      hits.push({
        place: place!,
        unit: { pageId: raw.pageIds[i]!, blockId: raw.hasBlock[i] ? raw.blockIds[i]! : null, kind: raw.kinds[i]! },
        count: count!,
        snippet: snippetIn(raw.windows[i]!, base!, length!, [start!, end!]),
      });
    }
    return { hits, matchCount: raw.matchCount };
  }

  /**
   * `shared/workspacequery.ts` `textSearch` over the notes in `slots`
   * (`words` as `textSearchWords` makes them): each note's pages with a
   * unit holding every word, in the order of the first, with how many
   * units and the first one's block and snippet. `scopes[i]` limits note
   * i to those pages (all are given). Null when the script must answer.
   */
  textSearch(words: string[], slots: Uint32Array, scopes?: (readonly string[])[] | null): { place: number; pageId: string; count: number; blockId: string | null; snippet: Snippet }[] | null {
    if (!this.raw.textSearch || !words.length || !words.every((word) => word.isWellFormed())) return null;
    let scopeAt: Uint32Array | null = null;
    let scopePages: string[] | null = null;
    if (scopes) {
      scopeAt = new Uint32Array(slots.length + 1);
      scopePages = [];
      for (let i = 0; i < slots.length; i += 1) {
        for (const page of scopes[i]!) scopePages.push(page);
        scopeAt[i + 1] = scopePages.length;
      }
    }
    const raw = this.raw.textSearch(words, slots, scopeAt, scopePages);
    if (!raw) return null;
    return raw.pageIds.map((pageId, i) => {
      const [place, count, base, length, start, end] = raw.pages.subarray(i * 6, i * 6 + 6) as unknown as number[];
      return { place: place!, pageId, count: count!, blockId: raw.hasBlock[i] ? raw.blockIds[i]! : null, snippet: snippetIn(raw.windows[i]!, base!, length!, [start!, end!]) };
    });
  }

  /** Scoped and unscoped notes together: each run of the same kind on its own, in order. */
  private searchMixed(text: string, options: SearchOptions, slots: Uint32Array, keep: number, scopes: (readonly string[] | null)[]): NativeFound | null {
    const out: NativeFound = { hits: [], matchCount: 0 };
    let from = 0;
    while (from < slots.length) {
      const scoped = !!scopes[from];
      let to = from + 1;
      while (to < slots.length && !!scopes[to] === scoped) to += 1;
      const part = this.search(text, options, slots.subarray(from, to), Math.max(0, keep - out.hits.length), scoped ? scopes.slice(from, to) : null);
      if (!part) return null;
      out.matchCount += part.matchCount;
      for (const hit of part.hits) out.hits.push({ ...hit, place: hit.place + from });
      from = to;
    }
    return out;
  }

  /**
   * Reads Markdown notes with the native reader, their units kept here:
   * each note's JSON without its units ("" where the script must read it)
   * and its slot. Null with a module built before it could.
   */
  readMarkdown(paths: string[]): { notes: string[]; slots: Uint32Array } | null {
    return this.raw.readMarkdown ? this.raw.readMarkdown(paths) : null;
  }

  /**
   * Reads Noter notes (`.noter.html`) and indexes them in Rust
   * (native/src/note/index.rs), their units kept here: each note's JSON
   * without its units ("" where the script must read it) and its slot.
   * Null with a module built before it could.
   */
  readNotes(paths: string[]): { notes: string[]; slots: Uint32Array } | null {
    return this.raw.readNotes ? this.raw.readNotes(paths) : null;
  }

  /** Writes the units of the notes in `slots` to a shard's units file. */
  saveShard(path: string, token: number, slots: Uint32Array): boolean {
    return this.raw.saveShard(path, token, slots);
  }

  /**
   * The knowledge base's content relations (native/src/kbtext.rs) of the
   * pages given by their note's slot (NO_SLOT: no text here) and page id,
   * with their titles, the pairs `from`–`to` being linked already: what
   * `shared/kbcontent.ts` `contentRelations` gives, its reasons from this
   * store's last build. Null with a module built before it could, or for
   * ids or titles holding a NUL.
   */
  contentRelations(slots: Uint32Array, pageIds: readonly string[], titles: readonly string[], from: Uint32Array, to: Uint32Array): (ContentRelations & { counted: number }) | null {
    if (!this.raw.kbContent || !this.raw.kbReasons) return null;
    if (pageIds.some((id) => id.includes("\0")) || titles.some((title) => title.includes("\0") || !title.isWellFormed())) return null;
    const raw = this.raw.kbContent(slots, pageIds.join("\0"), titles.join("\0"), from, to);
    if (!raw) return null;
    const reasons = this.raw.kbReasons.bind(this.raw);
    return {
      pages: slots.length,
      related: { from: raw.relFrom, to: raw.relTo, score: raw.relScore },
      mentions: { from: raw.menFrom, to: raw.menTo, count: raw.menCount },
      reasons: (a, b) => reasons(a, b),
      counted: raw.counted,
    };
  }

  /** The content relations' memory: notes counted, terms, bytes (benchmarks). */
  contentStats(): { notes: number; terms: number; bytes: number } | null {
    const raw = this.raw.kbContentStats?.();
    return raw ? { notes: raw[0]!, terms: raw[1]!, bytes: raw[2]! } : null;
  }

  /** Reads a shard's units file back: the notes' new slots, in order, or null. */
  loadShard(path: string, token: number): Uint32Array | null {
    return this.raw.loadShard(path, token);
  }
}
