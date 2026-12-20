#!/usr/bin/env bun
/**
 * Benchmarks the knowledge base's content relations (pages related by
 * content, unlinked mentions: shared/kbcontent.ts in script,
 * native/src/kbtext.rs in Rust over the search store's text) on a
 * synthetic vault: notes of 3 pages of ~120 words each (a Zipf
 * vocabulary of 40,000 words, each note leaning on a topic of its own,
 * titles named in other pages' text), a link from every page.
 *
 * For each size it reports: the first build (every note's terms counted),
 * the build after one note was edited (only it counted again), and the
 * process's resident memory grown by the content state (RSS after the
 * builds, less RSS with the text loaded). Each engine and size runs in a
 * fresh process, so the memory figures are its own.
 *
 *   bun scripts/bench-kbcontent.ts                      2k, 20k, 100k notes, both engines
 *   bun scripts/bench-kbcontent.ts --notes 2000 --engine rust   one run (what the others spawn)
 */
import { contentRelations, pageTerms, type ContentPage, type PageTerms } from "../src/shared/kbcontent";
import type { SearchUnit } from "../src/shared/search";
import { NativeSearch, NO_SLOT } from "../src/bun/nativesearch";

const PAGES = 3;
const WORDS = 120;
const VOCAB = 40_000;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const syllables = ["ka", "lo", "mi", "ne", "ru", "sa", "ti", "vo", "ze", "pa", "do", "gri", "fen", "mar", "tol", "bex"];
const vocab = Array.from({ length: VOCAB }, (_, i) => {
  let word = "";
  for (let n = i + 7; word.length < 4 || n > 0; n = Math.floor(n / syllables.length)) word += syllables[n % syllables.length];
  return word;
});

/** A note's units: 3 pages, each a title and four paragraphs. */
function noteUnits(n: number, notes: number, rand: () => number, extra = ""): SearchUnit[] {
  const zipf = () => vocab[Math.min(VOCAB - 1, Math.floor(Math.pow(rand(), 3) * VOCAB))]!;
  const topic = Array.from({ length: 12 }, (_, k) => vocab[(n * 37 + k * 101) % VOCAB]!);
  const units: SearchUnit[] = [];
  for (let p = 0; p < PAGES; p += 1) {
    const pageId = `pg${n}_${p}`;
    units.push({ pageId, blockId: null, kind: "title", text: `${topic[p]} ${topic[p + 3]} ${n}` });
    for (let b = 0; b < 4; b += 1) {
      const words: string[] = [];
      for (let w = 0; w < WORDS / 4; w += 1) words.push(rand() < 0.35 ? topic[Math.floor(rand() * topic.length)]! : zipf());
      if (rand() < 0.2) {
        const other = Math.floor(rand() * notes);
        words.push(`${vocab[(other * 37) % VOCAB]} ${vocab[(other * 37 + 303) % VOCAB]} ${other}`);
      }
      units.push({ pageId, blockId: `b${b}`, kind: "paragraph", text: words.join(" ") + extra });
    }
  }
  return units;
}

function titlesOf(units: SearchUnit[]): string[] {
  return units.filter((unit) => unit.kind === "title").map((unit) => unit.text);
}

const rss = () => process.memoryUsage().rss;
const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

async function one(notes: number, engine: "rust" | "script"): Promise<void> {
  const rand = rng(notes);
  const all = Array.from({ length: notes }, (_, n) => noteUnits(n, notes, rand));
  const from = new Uint32Array(notes * PAGES);
  const to = new Uint32Array(notes * PAGES);
  for (let k = 0; k < from.length; k += 1) {
    from[k] = k;
    to[k] = Math.floor(rand() * from.length);
  }
  const pageIds = all.flatMap((units) => [...new Set(units.map((unit) => unit.pageId))]);
  const titles = all.flatMap(titlesOf);
  let first = 0;
  let again = 0;
  let pairs = 0;
  let mentions = 0;
  let grown = 0;
  if (engine === "rust") {
    const store = NativeSearch.create();
    if (!store) throw new Error("no native module: bun scripts/build-native.ts");
    const slots = all.map((units) => store.put(units));
    Bun.gc(true);
    const base = rss();
    const siteSlots = () => Uint32Array.from(pageIds, (_, i) => slots[Math.floor(i / PAGES)] ?? NO_SLOT);
    let t = performance.now();
    const r = store.contentRelations(siteSlots(), pageIds, titles, from, to)!;
    first = performance.now() - t;
    pairs = r.related.from.length;
    mentions = r.mentions.from.length;
    // One note edited: a new slot, the old one let go.
    store.remove(slots[7]!);
    slots[7] = store.put(noteUnits(7, notes, rng(99), " edited words here"));
    t = performance.now();
    const r2 = store.contentRelations(siteSlots(), pageIds, titles, from, to)!;
    again = performance.now() - t;
    if (r2.counted !== 1) throw new Error(`counted ${r2.counted} notes again`);
    Bun.gc(true);
    grown = rss() - base;
  } else {
    Bun.gc(true);
    const base = rss();
    const cache = new Map<number, Map<string, { terms: PageTerms; body: string[] }>>();
    const termsOf = (n: number, units: SearchUnit[]) => {
      let known = cache.get(n);
      if (known) return known;
      const byPage = new Map<string, { titles: string[]; body: string[] }>();
      for (const unit of units) {
        let page = byPage.get(unit.pageId);
        if (!page) byPage.set(unit.pageId, (page = { titles: [], body: [] }));
        (unit.kind === "title" ? page.titles : page.body).push(unit.text);
      }
      known = new Map([...byPage].map(([id, page]) => [id, { terms: pageTerms(page.titles, page.body), body: page.body }]));
      cache.set(n, known);
      return known;
    };
    const build = () => {
      const pages: ContentPage[] = pageIds.map((id, i) => {
        const n = Math.floor(i / PAGES);
        const page = termsOf(n, all[n]!).get(id)!;
        return { title: titles[i]!, terms: page.terms, body: () => page.body };
      });
      return contentRelations(pages, { from, to });
    };
    let t = performance.now();
    const r = build();
    first = performance.now() - t;
    pairs = r.related.from.length;
    mentions = r.mentions.from.length;
    all[7] = noteUnits(7, notes, rng(99), " edited words here");
    cache.delete(7);
    t = performance.now();
    build();
    again = performance.now() - t;
    Bun.gc(true);
    grown = rss() - base;
  }
  console.log(JSON.stringify({ notes, pages: notes * PAGES, engine, first: Math.round(first), again: Math.round(again), rss: grown, pairs, mentions }));
}

const args = process.argv.slice(2);
const at = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
if (at("--notes")) {
  await one(Number(at("--notes")), (at("--engine") ?? "rust") as "rust" | "script");
} else {
  console.log("| Notes (pages) | Engine | First build | After one edit | Memory (RSS) | Related pairs | Unlinked mentions |");
  console.log("|---|---|---|---|---|---|---|");
  for (const notes of [2000, 20000, 100000]) {
    for (const engine of ["script", "rust"] as const) {
      const run = Bun.spawnSync(["bun", import.meta.path, "--notes", String(notes), "--engine", engine], { stdout: "pipe", stderr: "inherit" });
      const line = run.stdout.toString().trim().split("\n").pop() ?? "";
      try {
        const r = JSON.parse(line) as { pages: number; first: number; again: number; rss: number; pairs: number; mentions: number };
        console.log(`| ${notes.toLocaleString("en")} (${r.pages.toLocaleString("en")}) | ${engine === "rust" ? "Rust" : "TypeScript"} | ${r.first.toLocaleString("en")} ms | ${r.again.toLocaleString("en")} ms | ${mb(r.rss)} | ${r.pairs.toLocaleString("en")} | ${r.mentions.toLocaleString("en")} |`);
      } catch {
        console.log(`| ${notes} | ${engine} | failed: ${line} |`);
      }
    }
  }
}
