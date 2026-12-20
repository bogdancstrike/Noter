/**
 * Find in notes in Rust (native/src/searchstore.rs, `nativesearch.ts`)
 * against the TypeScript search it stands in for: `shared/search.ts`
 * `query` over each note's index in turn, as `searchLibrary` ran it
 * before. Same hits (note, page, block, kind, match count, snippet), same
 * order, same total, same truncation, on:
 *
 * - hand-made Unicode and edge cases (emoji, combining marks, RTL, CJK,
 *   case folding that differs from lower-casing, an empty and a very long
 *   query, regular-expression characters typed as text, patterns), in
 *   every combination of Match case, Words and Regex;
 * - the repository's own Markdown (README, docs), read by the store;
 * - thousands of random queries (pieces of the notes' text, re-cased,
 *   random patterns) over generated vaults, with limits and page scopes;
 * - the store end to end (`WorkspaceStore.search`): masks, open notes left
 *   out, page scopes, notes kept in script, patterns only the script reads.
 *
 * Skipped without Rust (the app then searches in script).
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { buildNative } from "../../scripts/build-native";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import type { ItemRef } from "../shared/itemref";
import { buildIndex, compileMatcher, query, rowsOf, SCRIPT_TABLE, type SearchOptions, type SearchUnit, type Snippet } from "../shared/search";
import { toHtml } from "../shared/serialize";
import type { DocPage } from "../shared/types";
import { pageNodeId, scopePages } from "../shared/workspaceindex";
import { textSearch } from "../shared/workspacequery";
import { NativeSearch } from "./nativesearch";
import { benchNotes, fuzzNotes } from "./nativemarkdown.parity";
import { WorkspaceStore, type FileRecord } from "./workspace";

const root = resolve(import.meta.dir, "..", "..");
const ready = buildNative(() => {});
const available = ready && !!NativeSearch.create();
const maybe = available ? test : test.skip;

/** Every combination of the three options. */
const ALL_OPTIONS: SearchOptions[] = [];
for (const caseSensitive of [false, true]) for (const wholeWord of [false, true]) for (const regex of [false, true]) ALL_OPTIONS.push({ caseSensitive, wholeWord, regex });

interface Hit {
  place: number;
  unit: Pick<SearchUnit, "pageId" | "blockId" | "kind">;
  count: number;
  snippet: Snippet;
}

/** The TypeScript search over notes' units, note after note (what `searchLibrary` did). */
class Reference {
  private readonly indexes;
  constructor(readonly notes: SearchUnit[][]) {
    this.indexes = notes.map((units) => buildIndex(units, SCRIPT_TABLE));
  }

  search(text: string, options: SearchOptions, limit: number, scopes?: (string[] | null)[] | null): { hits: Hit[]; matchCount: number } {
    const hits: Hit[] = [];
    let matchCount = 0;
    this.indexes.forEach((index, place) => {
      const scope = scopes?.[place];
      const found = query(index, text, options, scope ? new Set(scope) : null, Math.max(0, limit - hits.length));
      if (found.error) throw new Error(found.error);
      matchCount += found.matchCount;
      for (const hit of found.hits) hits.push({ place, unit: { pageId: hit.unit.pageId, blockId: hit.unit.blockId, kind: hit.unit.kind }, count: hit.ranges.length, snippet: hit.snippet });
    });
    return { hits, matchCount };
  }
}

/** The same notes in a native store. */
function nativeOf(notes: SearchUnit[][]): { store: NativeSearch; slots: Uint32Array; kept: number } {
  const store = NativeSearch.create()!;
  const slots = notes.map((units) => store.put(units));
  // Every note of these corpora is well-formed text.
  expect(slots.every((slot) => slot >= 0)).toBe(true);
  return { store, slots: Uint32Array.from(slots), kept: slots.length };
}

/**
 * Compares the two on one query; false when the query is one the native
 * search declines (the script searches it), or one that does not compile.
 */
function same(ref: Reference, native: { store: NativeSearch; slots: Uint32Array }, text: string, options: SearchOptions, limit = 500, scopes?: (string[] | null)[] | null): boolean {
  if (!text || "error" in compileMatcher(text, options)) return false;
  if (!native.store.supports(text, options)) {
    expect(native.store.search(text, options, native.slots, limit, scopes)).toBeNull();
    return false;
  }
  const mine = native.store.search(text, options, native.slots, Math.ceil(limit), scopes)!;
  const theirs = ref.search(text, options, limit, scopes);
  const label = `${JSON.stringify(text)} ${JSON.stringify(options)} limit ${limit}`;
  expect({ label, ...mine }).toEqual({ label, ...theirs });
  return true;
}

/** Units of a note: one page per few units, blocks and kinds of every sort. */
function unitsOf(texts: string[], note: number): SearchUnit[] {
  return texts.map((text, i) => ({
    pageId: `p${note}-${i % 3}`,
    blockId: i % 4 === 0 ? null : `b${note}-${i}`,
    kind: ["title", "paragraph", "code", "comment", "table"][i % 5]!,
    text,
  }));
}

const EDGE_TEXTS = [
  "Hello, World! hello_there x86_64 v2.0",
  "OAuth tokens: auth, AUTH, Auth-z, oauth2 and re-auth.",
  "Straße STRASSE strasse ẞ ß",
  "ΟΔΟΣ οδος οδοσ Σίσυφος ς σ Σ",
  "İstanbul istanbul ISTANBUL ı I i̇",
  "café cafe\u0301 CAFÉ naïve NAÏVE",
  "Kelvin \u212A k K kelvin; long ſ s S",
  "\u0345ypo ypo \u0399 \u03B9 \u1FBE",
  "ﬁne fine FINE ﬀ ff",
  "日本語のテキスト 日本 語 テキスト 東京都",
  "한국어 텍스트 조선",
  "עברית שלום עולם — مرحبا بالعالم العربية",
  "emoji 😀 party🎉time 👍🏽 family 👨‍👩‍👧 flags 🇷🇴",
  "𐐀𐐨 Deseret 𐐀 𐐨 ꭰ Ꭰ Cherokee",
  "tab\there\nnew line\r\nwindows\u2028separator\u2029para \u00A0nbsp\u3000ideographic",
  "regex chars: a.b a*b (x) [y] {z} \\ $5 ^up a|b a+b? /slash/",
  "numbers 123 ١٢٣ ٣٤٥ Ⅻ ½ 3.14 1e10",
  "aaaa aaa aa a",
  "word_with_underscores _leading trailing_ __",
  "zero\u200Bwidth\u200Djoiner soft\u00ADhyphen",
  " ".repeat(10) + "spaces" + " ".repeat(200) + "end",
  "x".repeat(300) + " needle " + "y".repeat(300),
  "😀".repeat(60) + "needle" + "é".repeat(120),
  "a ".repeat(1500),
  "Ⓐⓑ ⓐⒷ circled",
  "Ǆ ǅ ǆ titlecase Ǳǲǳ",
  "mixed ASCII then ünïcödé then ASCII again auth",
  "",
];

const EDGE_QUERIES = [
  "a",
  "auth",
  "Auth",
  "AUTH",
  "oauth2",
  "re-auth",
  "a.b",
  "a*b",
  "(x)",
  "[y]",
  "{z}",
  "\\",
  "$5",
  "^up",
  "a|b",
  "a+b?",
  "/slash/",
  "straße",
  "STRASSE",
  "ẞ",
  "ß",
  "σ",
  "ς",
  "Σ",
  "οδος",
  "i",
  "I",
  "İ",
  "ı",
  "café",
  "e\u0301",
  "\u0301",
  "k",
  "K",
  "\u212A",
  "s",
  "ſ",
  "ypo",
  "\u0345",
  "ι",
  "ﬁ",
  "fi",
  "日本",
  "テキスト",
  "語",
  "שלום",
  "مرحبا",
  "😀",
  "🎉",
  "👍",
  "🏽",
  "party",
  "𐐀",
  "𐐨",
  "Ꭰ",
  "ꭰ",
  "here new",
  "\t",
  " ",
  "  ",
  "separator",
  "123",
  "٣",
  "ⅻ",
  "aa",
  "aaa",
  "_",
  "__",
  "word_with",
  "needle",
  "zero",
  "width",
  "ⓐ",
  "Ⓐ",
  "ǆ",
  "Ǆ",
  "ünïcödé",
  "x".repeat(5000),
  "needle ".repeat(400),
  // Patterns
  "\\d+",
  "[a-z]+",
  "^\\w+",
  "\\w+$",
  "é|e",
  "(?:a|aa)+",
  "\\bauth\\b",
  ".",
  "a*",
  "x*",
  "^",
  "$",
  "\\p{L}+",
  "\\p{Lu}",
  "\\P{L}+",
  "[^ ]+",
  "[^]",
  "\\s+",
  "\\S+",
  "\\u{1F600}",
  "\\uD83D\\uDE00",
  "[😀🎉]",
  "a{2}",
  "a{1,}",
  "(a)(b)?",
  "(?<name>auth)",
  "(?<=o)auth",
  "(a)\\1",
  "\\k<x>",
  "[\\d.]+",
  "\\.",
  "\\x41",
  "\\cJ",
  "\\0",
  "\\n",
];

describe("the native search against query(), note after note", () => {
  maybe("hand-made Unicode and edge cases, every option, several limits", () => {
    const notes = [
      EDGE_TEXTS.slice(0, 10).map((text, i) => text + (i % 2 ? "" : " auth")),
      EDGE_TEXTS.slice(10, 20),
      EDGE_TEXTS.slice(20),
      EDGE_TEXTS.map((text) => text.toUpperCase()),
      EDGE_TEXTS.map((text) => text.toLowerCase()),
      EDGE_TEXTS.map((text) => text.normalize("NFD")),
    ].map(unitsOf);
    const ref = new Reference(notes);
    const native = nativeOf(notes);
    let compared = 0;
    let declined = 0;
    for (const text of EDGE_QUERIES) {
      for (const options of ALL_OPTIONS) {
        for (const limit of [500, 3, 1, 0, 2.5, Infinity]) {
          if (same(ref, native, text, options, limit)) compared += 1;
          else declined += 1;
        }
      }
    }
    expect(compared).toBeGreaterThan(declined * 2);
    // An empty query finds nothing, in either.
    expect(native.store.search("", { caseSensitive: false, wholeWord: false, regex: false }, native.slots, 500)).toBeNull();
  }, 120_000);

  maybe("each single character of the Basic Multilingual Plane and some astral ones, without and with case", () => {
    // Every character, alone and in words, to find where case folding (Rust's tables, JavaScript's) could differ.
    const chars: string[] = [];
    for (let code = 0x20; code < 0x10000; code += 1) {
      if (code >= 0xd800 && code < 0xe000) continue;
      chars.push(String.fromCodePoint(code));
    }
    for (const code of [0x10400, 0x10428, 0x104b0, 0x104d8, 0x10c80, 0x10cc0, 0x118a0, 0x118c0, 0x16e40, 0x16e60, 0x1e900, 0x1e922, 0x1f600]) chars.push(String.fromCodePoint(code));
    // Characters the regex crate's tables do not know yet (Unicode 17 in JavaScript, 16 there) are
    // searched in script: a note holding one is not taken (tested below); left out here.
    const probe = NativeSearch.create()!;
    const known = chars.filter((ch) => probe.put([{ pageId: "p", blockId: null, kind: "k", text: ch }]) >= 0);
    expect(chars.length - known.length).toBeLessThan(2000);
    expect(known.length).toBeGreaterThan(50000);
    const notes: SearchUnit[][] = [];
    for (let at = 0; at < known.length; at += 512) notes.push(unitsOf([known.slice(at, at + 512).join(" "), known.slice(at, at + 512).join("")], notes.length));
    const ref = new Reference(notes);
    const native = nativeOf(notes);
    const queries = new Set<string>();
    // Letters whose case changes, and a sample of all.
    for (const ch of known) if (ch.toLowerCase() !== ch || ch.toUpperCase() !== ch) queries.add(ch);
    for (let i = 0; i < known.length; i += 97) queries.add(known[i]!);
    let compared = 0;
    for (const text of queries) {
      for (const options of [
        { caseSensitive: false, wholeWord: false, regex: false },
        { caseSensitive: false, wholeWord: true, regex: false },
        { caseSensitive: true, wholeWord: false, regex: false },
      ]) {
        if (same(ref, native, text, options, 50)) compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(3000);
  }, 120_000);

  maybe("thousands of random queries over generated notes, with limits and page scopes", () => {
    const texts = [...benchNotes(60), ...fuzzNotes(140, 7)];
    // Units like a Markdown note's: a paragraph each, the edge texts mixed in.
    const notes = texts.map((text, n) => unitsOf([...text.split(/\n\n+/).filter(Boolean), EDGE_TEXTS[n % EDGE_TEXTS.length]!].filter((unit) => unit.isWellFormed()), n));
    const ref = new Reference(notes);
    const native = nativeOf(notes);
    let seed = 20261220;
    const random = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 2 ** 32;
    };
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const allText = notes.flat().map((unit) => unit.text);
    const recase = (text: string) => [...text].map((ch) => (random() < 0.3 ? ch.toUpperCase() : random() < 0.3 ? ch.toLowerCase() : ch)).join("");
    const PIECES = [".", "\\d", "\\w", "\\s", "\\S", "[a-zé]", "[^ ]", "+", "*", "?", "{1,3}", "|", "(?:", ")", "^", "$", "\\b", "\\p{L}", "\\P{L}", "a", "e", "term", "auth", "😀", "[0-9]", "\\.", "-", "_", "x"];
    let compared = 0;
    for (let round = 0; round < 4000; round += 1) {
      const kind = random();
      let text: string;
      if (kind < 0.55) {
        // A piece of some note's text: a word, part of one, or words with what is between them.
        const source = pick(allText);
        const start = Math.floor(random() * source.length);
        text = [...source.slice(start)].slice(0, 1 + Math.floor(random() * (random() < 0.8 ? 8 : 30))).join("");
        if (random() < 0.3) text = recase(text);
      } else if (kind < 0.7) {
        text = pick(pick(allText).split(/\s+/).filter(Boolean)) ?? "a";
      } else {
        text = Array.from({ length: 1 + Math.floor(random() * 5) }, () => pick(PIECES)).join("");
      }
      if (!text.isWellFormed()) continue;
      const options = { caseSensitive: random() < 0.3, wholeWord: random() < 0.3, regex: kind >= 0.7 || random() < 0.1 };
      const limit = pick([500, 500, 20, 5, 1, 0]);
      const scopes = random() < 0.2 ? notes.map((units) => (random() < 0.5 ? [...new Set(units.map((unit) => unit.pageId))].filter(() => random() < 0.5) : [`p-none`])) : null;
      if (same(ref, native, text, options, limit, scopes)) compared += 1;
    }
    expect(compared).toBeGreaterThan(3000);
  }, 120_000);

  maybe("units read back are the units put in; a note with a lone surrogate stays in script", () => {
    const notes = [EDGE_TEXTS, EDGE_TEXTS.map((text) => text.toUpperCase())].map(unitsOf);
    const native = nativeOf(notes);
    expect(native.store.units(native.slots[0]!)).toEqual(notes[0]!);
    expect(native.store.units(native.slots[1]!)).toEqual(notes[1]!);
    expect(native.store.put([{ pageId: "p", blockId: null, kind: "title", text: "half \uD83D pair" }])).toBe(-1);
    expect(native.store.put([{ pageId: "p\uDE00", blockId: null, kind: "title", text: "x" }])).toBe(-1);
    // Halves that would meet across two strings are not joined into a pair.
    expect(native.store.put([{ pageId: "p", blockId: null, kind: "k\uD83D", text: "\uDE00" }])).toBe(-1);
    // A character newer than the regex crate's tables (U+A7CE, Unicode 17): the note, and a query with it, go to the script.
    expect(native.store.put([{ pageId: "p", blockId: null, kind: "title", text: "new \uA7CE letter" }])).toBe(-1);
    expect(native.store.supports("\uA7CF", { caseSensitive: false, wholeWord: false, regex: false })).toBe(false);
    expect(native.store.stats().notes).toBe(2);
    native.store.remove(native.slots[0]!);
    expect(native.store.units(native.slots[0]!)).toEqual([]);
    expect(native.store.stats().notes).toBe(1);
  });
});

/* ------------------------------------------------------------------ *
 * The store end to end
 * ------------------------------------------------------------------ */

/** Each record's index in script, built once (the records are not read again during a test). */
const scriptIndexes = new WeakMap<FileRecord, ReturnType<typeof buildIndex>>();

/** `searchLibrary` as it was: `query` over each record's index, in the store's order. */
function referenceSearch(records: FileRecord[], workspace: ReturnType<WorkspaceStore["workspace"]>, text: string, options: SearchOptions, exclude: string[] = [], limit = 500, mask?: { include: string[]; exclude: string[] } | null, refs?: ItemRef[] | null) {
  const { compileMask } = require("../shared/glob") as typeof import("../shared/glob");
  const skip = new Set(exclude.map((path) => resolve(path)));
  const passes = compileMask(mask);
  const result: { rows: ReturnType<typeof rowsOf>; matchCount: number; fileCount: number; truncated: boolean; error?: string } = { rows: [], matchCount: 0, fileCount: 0, truncated: false };
  const inScope = refs?.length ? scopePages(workspace, refs) : null;
  for (const record of records) {
    if (skip.has(record.path) || !passes(record.path)) continue;
    let pageIds: Set<string> | null = null;
    if (inScope) {
      pageIds = new Set(record.entry.pages.filter((page) => inScope.has(pageNodeId(record.entry.note, page.pageId))).map((page) => page.pageId));
      if (!pageIds.size) continue;
    }
    result.fileCount += 1;
    let index = scriptIndexes.get(record);
    if (!index) scriptIndexes.set(record, (index = buildIndex(record.units, SCRIPT_TABLE)));
    const found = query(index, text, options, pageIds, Math.max(0, limit - result.rows.length));
    if (found.error) return { ...result, error: found.error };
    result.matchCount += found.matchCount;
    result.truncated ||= found.truncated;
    result.rows.push(...rowsOf(record.outline, found.hits, record.path, record.path));
  }
  return result;
}

function save(path: string, title: string, pages: DocPage[]): void {
  const doc = emptyDoc(title);
  doc.pages = pages;
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, toHtml(doc));
}

/** Every Markdown file of the repository (docs, READMEs), outside dependencies and build output. */
function repoMarkdown(): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".") || name === "node_modules" || name === "target" || name === "build" || name === "dist") continue;
      const full = join(dir, name);
      const info = statSync(full);
      if (info.isDirectory()) visit(full);
      else if (/\.md$/i.test(name)) out.push(full);
    }
  };
  visit(root);
  return out;
}

describe("WorkspaceStore.search against the TypeScript search", () => {
  maybe("the repository's Markdown and notes with several pages: options, limits, masks, open notes, page scopes", () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-nativesearch-"));
    const files = repoMarkdown();
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const target = join(dir, "repo", relative(root, file));
      mkdirSync(join(target, ".."), { recursive: true });
      writeFileSync(target, readFileSync(file));
    }
    for (let n = 0; n < 6; n += 1) {
      save(join(dir, "notes", `note${n}.noter.html`), `Note ${n}`, [
        newPage("Overview", [paragraph(`The auth service ${n}, OAuth tokens and the kumquat 😀 plan`), paragraph("Straße ΟΔΟΣ İstanbul ſ K")]),
        { ...newPage("Child", [paragraph(`child page ${n} mentions auth twice: auth`)]), level: 1 },
        newPage("Other", [paragraph(`unrelated text ${EDGE_TEXTS[n]}`)]),
      ]);
    }
    // A note whose text has a lone surrogate: kept and searched in script, in its place.
    save(join(dir, "notes", "broken.noter.html"), "Broken", [newPage("Half", [paragraph("auth with half a pair \uD83D here")])]);
    // And one with a letter newer than the regex crate's tables (Unicode 17): in script too.
    writeFileSync(join(dir, "notes", "newer.md"), "# Newer\n\nThe letter \uA7CE and \uA7CF next to auth.\n");
    const store = new WorkspaceStore(() => ({ roots: [dir] }));
    store.refresh();
    const records = store.records();
    expect(store.nativeStats()!.notes).toBe(records.length - 2);
    const workspace = store.workspace();
    const notePaths = records.filter((record) => record.path.endsWith(".noter.html")).map((record) => record.path);
    const someRefs: ItemRef[][] = [
      [{ kind: "page", note: { path: notePaths[0]!, noteId: "" }, pageId: records.find((record) => record.path === notePaths[0])!.entry.pages[0]!.pageId }],
      [{ kind: "folder", path: join(dir, "notes") }],
      [{ kind: "note", note: { path: notePaths[1]!, noteId: "" } }, { kind: "folder", path: join(dir, "repo", "docs") }],
    ];
    const words = new Set<string>();
    for (const record of records) for (const unit of record.units.slice(0, 40)) for (const word of unit.text.split(/\s+/).slice(0, 3)) if (word) words.add(word);
    const queries = ["auth", "\uA7CE", "\uA7CF letter", "Auth", "the", "rust", "kumquat", "😀", "ſ", "k", "straße", "\\w+ing\\b", "(?<=a)uth", "[", "", "a", "e", ...[...words].slice(0, 40)];
    let compared = 0;
    for (const text of queries) {
      for (const options of ALL_OPTIONS) {
        if (!text.isWellFormed()) continue;
        const variants: Parameters<WorkspaceStore["search"]>[] = [
          [text, options],
          [text, options, [], 7],
          [text, options, [notePaths[0]!], 500, { include: ["**/notes/**", "**/docs/**"], exclude: ["**/note3*"] }],
          [text, options, [], 40, null, someRefs[compared % someRefs.length]],
        ];
        for (const args of variants) {
          const mine = store.search(...args);
          const theirs = referenceSearch(records, workspace, args[0], args[1], args[2] as string[] | undefined, args[3], args[4], args[5]);
          expect({ args: JSON.stringify(args), ...mine }).toEqual({ args: JSON.stringify(args), ...theirs });
          compared += 1;
        }
      }
    }
    expect(compared).toBeGreaterThan(1000);

    // The graph's Find over page text (textSearch), with an open note in front of its file.
    const open = emptyDoc("Open copy");
    open.pages = [newPage("Open page", [paragraph("auth from the open copy, café")])];
    store.setOpen({ path: notePaths[2]!, noteId: "open-1" }, open);
    const ws = store.workspace();
    const scriptPages = (text: string, scope: ReadonlySet<string> | null, limit?: number) =>
      textSearch(
        ws.entries.flatMap((entry) => {
          const found = store.note(entry.note);
          return found ? [{ entry, units: found.units }] : [];
        }),
        text,
        { scope, limit },
      );
    let pagesCompared = 0;
    for (const text of ["auth", "AUTH tokens", "cafe", "Café", "straße", "οδος", "istanbul", "ſ", "😀", "the", "rust", "   ", "", "\uA7CE", ...[...words].slice(0, 60)]) {
      for (const [scope, limit] of [[null, undefined], [null, 3], [scopePages(ws, someRefs[1]!), 500], [scopePages(ws, someRefs[2]!), 20]] as const) {
        expect({ text, ...store.textSearch(text, { scope, limit }) }).toEqual({ text, ...scriptPages(text, scope, limit) });
        pagesCompared += 1;
      }
    }
    expect(pagesCompared).toBeGreaterThan(250);
  }, 120_000);

  maybe("options a request leaves out are off, as query() reads them", () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-nativesearch-partial-"));
    benchNotes(10).forEach((text, i) => writeFileSync(join(dir, `n${i}.md`), text));
    const store = new WorkspaceStore(() => ({ roots: [dir] }));
    store.refresh();
    for (const options of [{}, { regex: true }, { wholeWord: true }, { caseSensitive: true }] as unknown as SearchOptions[]) {
      expect(store.search("Term1", options)).toEqual(referenceSearch(store.records(), store.workspace(), "Term1", options));
    }
  });

  maybe("a store without the native search (NOTER_NATIVE=0) answers the same", () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-nativesearch-off-"));
    benchNotes(40).forEach((text, i) => writeFileSync(join(dir, `n${i}.md`), text));
    const script = `
      const { WorkspaceStore } = await import(${JSON.stringify(join(import.meta.dir, "workspace.ts"))});
      const store = new WorkspaceStore(() => ({ roots: [${JSON.stringify(dir)}] }));
      store.refresh();
      const out = [];
      for (const [text, regex] of [["term1", false], ["kernel", false], ["term1[0-9]+x", true], ["(?<=term)1", true]]) {
        const found = store.search(text, { caseSensitive: false, wholeWord: false, regex }, [], 30);
        out.push({ ...found, rows: found.rows.map((row) => [row.path, row.kind, row.count, row.snippet]) });
      }
      console.log(JSON.stringify({ native: !!store.nativeStats(), out }));
    `;
    const run = (value: string) => JSON.parse(Bun.spawnSync([process.execPath, "-e", script], { env: { ...process.env, NOTER_NATIVE: value } }).stdout.toString().trim().split("\n").pop()!);
    const off = run("0");
    const on = run("1");
    expect(off.native).toBe(false);
    expect(on.native).toBe(true);
    expect(on.out).toEqual(off.out);
  }, 60_000);
});
