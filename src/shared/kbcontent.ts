/**
 * What pages say, for the knowledge base: relations found in the words
 * of pages rather than in their links (Obsidian's unlinked mentions and
 * the "related notes" idea). Two kinds:
 *
 * Unlinked mentions
 * -----------------
 * Page P mentions page Q when Q's title appears in P's text as whole
 * words, case-insensitively (P's own title and comments do not count):
 *
 * - a title is cut into words as search cuts text (`search.ts` `words`);
 *   it is a mention key when it has 1–8 words, is not "Untitled page",
 *   and at least one of its words is a term (see below: three letters or
 *   more, not a number, not a stop word);
 * - a key that more than MAX_SAME_TITLE pages share ("Overview" in every
 *   note) says nothing and is dropped;
 * - P mentions Q as many times as Q's words follow one another in one of
 *   P's units (a paragraph, a cell…); a page never mentions itself, and a
 *   pair already joined by a link or an @mention (either way) is left out.
 *
 * Related by content
 * ------------------
 * TF-IDF over each page's terms (its title and its text, not comments):
 *
 * - terms are the words of three to forty letters that are not a number
 *   and not a stop word (`shared/stopwords.ts`, eight languages);
 * - a term on fewer than two pages relates nothing and is left out; the
 *   weight of term t on page p is (1 + ln tf) × ln((N + 1) / df), N the
 *   pages with any term, df the pages with t;
 * - each page keeps its KEY_TERMS heaviest terms (ties: the term first
 *   in code-point order), normalised to length 1 and rounded to integers
 *   on a SCALE of 4096, so every later sum is exact and order-free;
 * - two pages' similarity is the cosine of those vectors (integer dot
 *   product over SCALE²), found through an inverted index of key terms
 *   (never all pairs); a term on the key lists of more than POSTING_CAP
 *   pages is too common to relate pages by and is skipped;
 * - page p's related pages are those sharing at least MIN_SHARED key
 *   terms with a similarity of at least 0.1, not already linked to it,
 *   best first (ties: reading order), TOP_RELATED at most; the reason
 *   shown is the shared key terms, heaviest product first.
 *
 * The logarithm is computed here with + − × ÷ only (`lnDet`), not
 * `Math.log`, so the Rust engine (native/src/kbtext.rs), which does the
 * very same operations, gets the very same bits: the differential tests
 * (src/bun/kbcontent.native.test.ts) hold the two to the same results.
 *
 * DOM-free and pure: used by the Bun side (the workspace, the site
 * builder) and the view (the "This note" graph).
 */
import { words } from "./search";
import { STOP_WORDS } from "./stopwords";

/** Key terms kept per page. */
export const KEY_TERMS = 20;
/** Related pages kept per page. */
export const TOP_RELATED = 8;
/** Key term weights are integers out of this (a page's vector has length SCALE). */
export const SCALE = 4096;
/** The least similarity (0.1) on SCALE², rounded up. */
export const MIN_SCORE = Math.ceil(0.1 * SCALE * SCALE);
/** Key terms two related pages must share. */
export const MIN_SHARED = 2;
/** A term on more pages' key lists than this relates none of them. */
export const POSTING_CAP = 1000;
/** Shared terms given as the reason. */
export const REASONS = 5;
/** Titles of more words than this are not looked for in text. */
export const MAX_TITLE_WORDS = 8;
/** A title more pages share than this is not looked for in text. */
export const MAX_SAME_TITLE = 3;

/** A similarity score as a number from 0 to 1. */
export const similarity = (score: number) => score / (SCALE * SCALE);

/** Whether a word (as `words` gives it) is a term: 3–40 letters, not only digits, not a stop word. */
export function isTerm(word: string): boolean {
  let n = 0;
  for (const _ of word) if (++n > 40) return false;
  return n >= 3 && !/^[0-9]+$/.test(word) && !STOP_WORDS.has(word);
}

/** How many code points a string has. */
function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n += 1;
  return n;
}

/** Strings in code-point order (as Rust compares them), not UTF-16's. */
export function compareCodePoints(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    let x = a.charCodeAt(i);
    let y = b.charCodeAt(i);
    if (x === y) continue;
    // UTF-16 and code-point order differ only between surrogates and U+E000–U+FFFF.
    if (x >= 0xd800 && y >= 0xd800) {
      x = x >= 0xe000 ? x - 0x800 : x + 0x2000;
      y = y >= 0xe000 ? y - 0x800 : y + 0x2000;
    }
    return x - y;
  }
  return a.length - b.length;
}

const LN2 = 0.6931471805599453;
const SQRT2 = 1.4142135623730951;

/**
 * The natural logarithm of x > 0 with + − × ÷ only (an atanh series on
 * the mantissa), so Rust computes the same bits (`Math.log` may differ
 * from the C library's in the last bit).
 */
export function lnDet(x: number): number {
  let e = 0;
  while (x >= 2) {
    x /= 2;
    e += 1;
  }
  while (x < 1) {
    x *= 2;
    e -= 1;
  }
  if (x > SQRT2) {
    x /= 2;
    e += 1;
  }
  const s = (x - 1) / (x + 1);
  const s2 = s * s;
  let term = s;
  let sum = 0;
  for (let k = 1; k <= 31; k += 2) {
    sum += term / k;
    term *= s2;
  }
  return 2 * sum + e * LN2;
}

/** A page's terms: how often each is in its text, and in its title. */
export interface PageTerms {
  body: Map<string, number>;
  title: Map<string, number>;
}

/** Counts the terms of some texts into `into`. */
function countTerms(texts: readonly string[], into: Map<string, number>): void {
  for (const text of texts) for (const word of words(text)) if (isTerm(word)) into.set(word, (into.get(word) ?? 0) + 1);
}

/** A page's terms from its title texts and its body texts (no comments). */
export function pageTerms(titles: readonly string[], body: readonly string[]): PageTerms {
  const out: PageTerms = { body: new Map(), title: new Map() };
  countTerms(titles, out.title);
  countTerms(body, out.body);
  return out;
}

/** One page, as the relations read it. */
export interface ContentPage {
  /** Its title as shown (looked for in other pages' text). */
  title: string;
  /** Its terms; null for a page whose text is not known. */
  terms: PageTerms | null;
  /** Its body texts, one per unit (asked only for the pages a title of several words may be in). */
  body: () => readonly string[];
}

export interface ContentRelations {
  pages: number;
  /** Each page's related pages, best first: `from[i]` is related to `to[i]` with `score[i]` (on SCALE²). */
  related: { from: Uint32Array; to: Uint32Array; score: Uint32Array };
  /** `from[i]`'s text names `to[i]`'s title `count[i]` times; by `from`, then `to`. */
  mentions: { from: Uint32Array; to: Uint32Array; count: Uint32Array };
  /** The key terms pages a and b share, heaviest first (REASONS at most). */
  reasons(a: number, b: number): string[];
}

/** A pair of page numbers as one key, either way round. */
const pairKey = (a: number, b: number) => (a < b ? a * 0x100000000 + b : b * 0x100000000 + a);

/** The words of a title as a mention key, or null (see the header). */
export function titleWords(title: string): string[] | null {
  const tokens = words(title);
  if (!tokens.length || tokens.length > MAX_TITLE_WORDS) return null;
  if (tokens.join(" ") === "untitled page") return null;
  return tokens.some(isTerm) ? tokens : null;
}

/** How many times `key`'s words follow one another in one of `units` (as word lists). */
function phraseCount(units: readonly string[][], key: readonly string[]): number {
  let count = 0;
  for (const tokens of units) {
    for (let i = 0; i + key.length <= tokens.length; i += 1) {
      let k = 0;
      while (k < key.length && tokens[i + k] === key[k]) k += 1;
      if (k === key.length) count += 1;
    }
  }
  return count;
}

/**
 * The content relations of `pages` (in reading order: a page's number is
 * its place), leaving out the pairs `linked` joins (in either direction).
 */
export function contentRelations(pages: readonly ContentPage[], linked: { from: ArrayLike<number>; to: ArrayLike<number> }): ContentRelations {
  const n = pages.length;
  const isLinked = new Set<number>();
  for (let i = 0; i < linked.from.length; i += 1) isLinked.add(pairKey(linked.from[i]!, linked.to[i]!));

  // Terms numbered as met; each page's merged counts (text + title).
  const ids = new Map<string, number>();
  const vocab: string[] = [];
  const idOf = (term: string) => {
    let id = ids.get(term);
    if (id === undefined) {
      id = vocab.length;
      ids.set(term, id);
      vocab.push(term);
    }
    return id;
  };
  const merged: { t: number[]; tf: number[] }[] = pages.map((page) => {
    if (!page.terms) return { t: [], tf: [] };
    const counts = new Map(page.terms.body);
    for (const [term, count] of page.terms.title) counts.set(term, (counts.get(term) ?? 0) + count);
    const t: number[] = [];
    const tf: number[] = [];
    for (const [term, count] of counts) {
      t.push(idOf(term));
      tf.push(count);
    }
    return { t, tf };
  });
  const df = new Uint32Array(vocab.length);
  let withTerms = 0;
  for (const page of merged) {
    if (page.t.length) withTerms += 1;
    for (const t of page.t) df[t]! += 1;
  }
  const idf = new Float64Array(vocab.length);
  for (let t = 0; t < vocab.length; t += 1) if (df[t]! >= 2) idf[t] = lnDet((withTerms + 1) / df[t]!);

  // Key vectors: the KEY_TERMS heaviest terms, normalised, as integers.
  const vecT: number[][] = [];
  const vecQ: number[][] = [];
  for (const page of merged) {
    const cand: { t: number; w: number }[] = [];
    page.t.forEach((t, i) => {
      if (df[t]! >= 2) cand.push({ t, w: (1 + lnDet(page.tf[i]!)) * idf[t]! });
    });
    cand.sort((a, b) => (a.w !== b.w ? b.w - a.w : compareCodePoints(vocab[a.t]!, vocab[b.t]!)));
    const top = cand.slice(0, KEY_TERMS);
    let sumSq = 0;
    for (const { w } of top) sumSq += w * w;
    const norm = Math.sqrt(sumSq);
    const kept = top.map(({ t, w }) => ({ t, q: Math.floor((w / norm) * SCALE + 0.5) })).filter((entry) => entry.q > 0);
    kept.sort((a, b) => a.t - b.t);
    vecT.push(kept.map((entry) => entry.t));
    vecQ.push(kept.map((entry) => entry.q));
  }

  // The inverted index of key terms, pages ascending.
  const postPages = new Map<number, number[]>();
  const postQ = new Map<number, number[]>();
  for (let p = 0; p < n; p += 1) {
    vecT[p]!.forEach((t, i) => {
      let list = postPages.get(t);
      if (!list) {
        postPages.set(t, (list = []));
        postQ.set(t, []);
      }
      list.push(p);
      postQ.get(t)!.push(vecQ[p]![i]!);
    });
  }

  const relFrom: number[] = [];
  const relTo: number[] = [];
  const relScore: number[] = [];
  const score = new Float64Array(n);
  const shared = new Uint32Array(n);
  for (let p = 0; p < n; p += 1) {
    const touched: number[] = [];
    vecT[p]!.forEach((t, i) => {
      const list = postPages.get(t)!;
      if (list.length > POSTING_CAP) return;
      const qs = postQ.get(t)!;
      const qp = vecQ[p]![i]!;
      for (let j = 0; j < list.length; j += 1) {
        const o = list[j]!;
        if (o === p) continue;
        if (!shared[o]) touched.push(o);
        score[o]! += qp * qs[j]!;
        shared[o]! += 1;
      }
    });
    const found: number[] = [];
    for (const o of touched) {
      if (shared[o]! >= MIN_SHARED && score[o]! >= MIN_SCORE && !isLinked.has(pairKey(p, o))) found.push(o);
    }
    found.sort((a, b) => score[b]! - score[a]! || a - b);
    for (const o of found.slice(0, TOP_RELATED)) {
      relFrom.push(p);
      relTo.push(o);
      relScore.push(score[o]!);
    }
    for (const o of touched) {
      score[o] = 0;
      shared[o] = 0;
    }
  }

  // Unlinked mentions: each title's key, found through its rarest term.
  interface Key {
    words: string[];
    sites: number[];
  }
  const keys = new Map<string, Key>();
  pages.forEach((page, q) => {
    const tokens = titleWords(page.title);
    if (!tokens) return;
    const text = tokens.join(" ");
    const key = keys.get(text);
    if (key) key.sites.push(q);
    else keys.set(text, { words: tokens, sites: [q] });
  });
  const byAnchor = new Map<string, Key[]>();
  for (const key of keys.values()) {
    if (key.sites.length > MAX_SAME_TITLE) continue;
    let anchor = "";
    let best = Infinity;
    let length = 0;
    for (const token of key.words) {
      if (!isTerm(token)) continue;
      const id = ids.get(token);
      const count = id === undefined ? 0 : df[id]!;
      const size = codePoints(token);
      if (count < best || (count === best && size > length)) {
        anchor = token;
        best = count;
        length = size;
      }
    }
    const list = byAnchor.get(anchor);
    if (list) list.push(key);
    else byAnchor.set(anchor, [key]);
  }
  const menFrom: number[] = [];
  const menTo: number[] = [];
  const menCount: number[] = [];
  pages.forEach((page, p) => {
    if (!page.terms) return;
    let units: string[][] | null = null;
    const out: [number, number][] = [];
    for (const [term, count] of page.terms.body) {
      const found = byAnchor.get(term);
      if (!found) continue;
      for (const key of found) {
        let c = count;
        if (key.words.length > 1) {
          units ??= page.body().map(words);
          c = phraseCount(units, key.words);
        }
        if (!c) continue;
        for (const q of key.sites) if (q !== p && !isLinked.has(pairKey(p, q))) out.push([q, c]);
      }
    }
    out.sort((a, b) => a[0] - b[0]);
    for (const [q, c] of out) {
      menFrom.push(p);
      menTo.push(q);
      menCount.push(c);
    }
  });

  return {
    pages: n,
    related: { from: Uint32Array.from(relFrom), to: Uint32Array.from(relTo), score: Uint32Array.from(relScore) },
    mentions: { from: Uint32Array.from(menFrom), to: Uint32Array.from(menTo), count: Uint32Array.from(menCount) },
    reasons(a, b) {
      const ta = vecT[a];
      const tb = vecT[b];
      if (!ta || !tb) return [];
      const both: { t: number; w: number }[] = [];
      let j = 0;
      for (let i = 0; i < ta.length; i += 1) {
        while (j < tb.length && tb[j]! < ta[i]!) j += 1;
        if (j < tb.length && tb[j] === ta[i]) both.push({ t: ta[i]!, w: vecQ[a]![i]! * vecQ[b]![j]! });
      }
      both.sort((x, y) => y.w - x.w || compareCodePoints(vocab[x.t]!, vocab[y.t]!));
      return both.slice(0, REASONS).map((entry) => vocab[entry.t]!);
    },
  };
}
