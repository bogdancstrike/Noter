/**
 * The native word table (native/, Rust) against the script one
 * (shared/search.ts): on the same texts, every unit must hold the same
 * words, and every query must find the same hits. The corpus is tricky
 * Unicode by hand, plus every doc in the repository and the sample note
 * as the app reads them. Builds the module first when Rust is there;
 * without it these tests are skipped (the app then uses the script table).
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildNative } from "../../scripts/build-native";
import { markdownToPages } from "../shared/markdown";
import { buildIndex, buildIndexes, docUnits, query, SCRIPT_TABLE, unitWords, type SearchOptions, type SearchUnit } from "../shared/search";
import { fromHtml } from "../shared/serialize";
import { defaultPrint } from "../shared/document";
import { DOC_VERSION } from "../shared/types";
import { nativeWordTable, splitBatch } from "./native";

const root = resolve(import.meta.dir, "..", "..");
const ready = buildNative(() => {});
const native = ready ? nativeWordTable() : null;
const maybe = native ? test : test.skip;

const unit = (text: string, i = 0): SearchUnit => ({ pageId: `p${i}`, blockId: `b${i}`, kind: "paragraph", text });

const TRICKY = [
  "",
  "   ",
  "Hello, World! hello WORLD",
  "snake_case_word and __dunder__ _x_",
  "ΟΔΟΣ ΟΔΟΣ. Σ σ ς ΣΑΣ",
  "İstanbul ISTANBUL ıi",
  "Straße STRASSE ß ẞ",
  "naïve café résumé CAFÉ",
  "日本語のテキスト 中文 한국어",
  "emoji 🎉 party🎉time 👩‍👩‍👧",
  "مرحبا بالعالم עברית",
  "e\u0301 cafe\u0301 a\u0308",
  "1,234.56 v2.0 x86_64 ٣٤٥ Ⅻ ½",
  "tab\tnew\nline\r\nend",
  "ǅemal ǈ ǋ",
  "A".repeat(500) + " " + "b".repeat(3),
  "mixed ASCII then ünïcödé then ASCII again",
  "<b>html</b> &amp; [[wiki|link]] #tag @mention",
];

function repoNotes(): SearchUnit[][] {
  const notes: SearchUnit[][] = [];
  const docs = ["README.md", ...readdirSync(join(root, "docs")).filter((name) => name.endsWith(".md")).map((name) => join("docs", name))];
  for (const path of docs) {
    const text = readFileSync(join(root, path), "utf8");
    notes.push(docUnits({ version: DOC_VERSION, title: path, print: defaultPrint(), pages: markdownToPages(text, path) }));
  }
  const sample = fromHtml(readFileSync(join(root, "examples", "sample.noter.html"), "utf8"));
  if (sample) notes.push(docUnits(sample));
  return notes;
}

describe("the native word table", () => {
  maybe("cuts tricky Unicode into the same words as the script", () => {
    const units = TRICKY.map(unit);
    expect(unitWords(buildIndex(units, native!))).toEqual(unitWords(buildIndex(units, SCRIPT_TABLE)));
  });

  maybe("indexes every doc and the sample note the same way", () => {
    const notes = repoNotes();
    expect(notes.length).toBeGreaterThan(10);
    for (const units of notes) expect(unitWords(buildIndex(units, native!))).toEqual(unitWords(buildIndex(units, SCRIPT_TABLE)));
  });

  maybe("a batch gives each note what indexing it alone gives", () => {
    const notes = [...repoNotes(), TRICKY.map(unit), [], [unit("one")]];
    const batch = buildIndexes(notes, native!);
    notes.forEach((units, i) => expect(unitWords(batch[i]!)).toEqual(unitWords(buildIndex(units, native!))));
    // The shared arrays split into views, one per note.
    const split = splitBatch(
      { words: new Uint32Array([5, 9, 2]), starts: new Uint32Array([0, 1, 2, 0, 1]), postings: new Uint32Array([0, 1, 0]), wordAt: new Uint32Array([0, 2, 3]), postingAt: new Uint32Array([0, 2, 3]) },
      2,
    );
    expect(split.map((note) => [...note.words])).toEqual([[5, 9], [2]]);
    expect(split.map((note) => [...note.starts])).toEqual([[0, 1, 2], [0, 1]]);
  });

  maybe("every query finds the same hits in both", () => {
    const notes = [...repoNotes(), TRICKY.map(unit)];
    const queries = ["the", "note", "ΟΔΟΣ", "σ", "istanbul", "straße", "café", "🎉", "日本", "snake_case", "a b", "zzzz-none", "x86", "tag"];
    const modes: SearchOptions[] = [
      { caseSensitive: false, wholeWord: false, regex: false },
      { caseSensitive: false, wholeWord: true, regex: false },
      { caseSensitive: true, wholeWord: false, regex: false },
      { caseSensitive: false, wholeWord: false, regex: true },
    ];
    for (const units of notes) {
      const a = buildIndex(units, native!);
      const b = buildIndex(units, SCRIPT_TABLE);
      for (const text of queries)
        for (const options of modes) {
          const x = query(a, text, options);
          const y = query(b, text, options);
          expect([x.matchCount, x.hits.map((hit) => hit.unit.blockId)]).toEqual([y.matchCount, y.hits.map((hit) => hit.unit.blockId)]);
        }
    }
  });

  maybe("ids are stable, unknown words are -1, substring lookups see words learnt later", () => {
    const first = buildIndex([unit("stablewordxyz")], native!);
    const id = native!.wordId("stablewordxyz");
    expect(id).toBeGreaterThanOrEqual(0);
    expect(native!.word(id)).toBe("stablewordxyz");
    expect([...first.words]).toContain(id);
    buildIndex([unit("stablewordxyz again")], native!);
    expect(native!.wordId("stablewordxyz")).toBe(id);
    expect(native!.wordId("never-seen-qqq")).toBe(-1);
    const before = native!.wordCount();
    buildIndex([unit("laterwordxyzzy")], native!);
    expect(Array.from(native!.wordsContaining("wordxyzzy", before), (at) => native!.word(at))).toEqual(["laterwordxyzzy"]);
  });

  test("NOTER_NATIVE=0 turns it off; a missing module means the script table", () => {
    const off = Bun.spawnSync([process.execPath, "-e", `process.env.NOTER_NATIVE="0"; const m = require(${JSON.stringify(join(import.meta.dir, "native.ts"))}); console.log(m.nativeWordTable() === null)`]);
    expect(off.stdout.toString().trim()).toBe("true");
  });
});
