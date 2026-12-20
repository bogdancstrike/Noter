/**
 * The knowledge base's content relations in Rust (native/src/kbtext.rs)
 * against the script (shared/kbcontent.ts): on the same pages, the same
 * related pages with the same integer scores in the same order, the same
 * reasons, the same unlinked mentions and counts. Random corpora mix
 * shared and rare words, stop words, numbers, accents, Greek, letters
 * outside the BMP (where UTF-16 order is not code-point order), titles
 * of several words, titles many pages share, and linked pairs. Then the
 * same through the search store (`kbContent`, the app's path), after
 * notes change. Builds the module first; skipped without Rust.
 */
import { describe, expect, test } from "bun:test";
import { buildNative } from "../../scripts/build-native";
import { contentRelations, pageTerms, type ContentPage, type ContentRelations } from "../shared/kbcontent";
import type { SearchUnit } from "../shared/search";
import { native } from "./native";
import { NativeSearch } from "./nativesearch";

const ready = buildNative(() => {});
const mod = ready ? (native() as { kbTextRelations?: (...args: unknown[]) => RustRelations | null } | null) : null;
const maybe = mod?.kbTextRelations ? test : test.skip;

interface RustRelations {
  relFrom: Uint32Array;
  relTo: Uint32Array;
  relScore: Uint32Array;
  reasons: string[];
  menFrom: Uint32Array;
  menTo: Uint32Array;
  menCount: Uint32Array;
}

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

const COMMON = ["the", "and", "garden", "plan", "meeting", "notes", "project", "team", "review", "week", "și", "pentru", "der", "und", "les", "data", "2024", "42", "ok"];
const RARE = Array.from({ length: 300 }, (_, i) => `term${i.toString(36)}`).concat([
  "compost", "mulch", "greenhouse", "ελληνικά", "λέξη", "grădină", "über", "naïve", "\u{1D49C}lpha", "\u{1D49C}beta", "\uFB01ne", "\uFB01x", "Straße", "ﬀoo", "İstanbul", "ΣΟΦΙΑ",
]);

interface Page {
  title: string;
  titles: string[];
  body: string[];
}

function corpus(seed: number, count: number): { pages: Page[]; from: number[]; to: number[] } {
  const rand = rng(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
  const titles = Array.from({ length: count }, (_, i) => (i % 9 === 0 ? "Overview" : i % 7 === 0 ? `${pick(RARE)} ${pick(RARE)}` : i % 5 === 0 ? "Untitled page" : pick(RARE)));
  const pages: Page[] = titles.map((title, i) => {
    const units = 1 + Math.floor(rand() * 4);
    const body: string[] = [];
    // A topic: a few rare words this page and its neighbours favour.
    const topic = Array.from({ length: 4 }, (_, k) => RARE[(i * 3 + k * 7) % 40]!);
    for (let u = 0; u < units; u += 1) {
      const words: string[] = [];
      const length = Math.floor(rand() * 40);
      for (let w = 0; w < length; w += 1) {
        const r = rand();
        words.push(r < 0.4 ? pick(COMMON) : r < 0.75 ? pick(topic) : r < 0.9 ? pick(RARE) : pick(titles).toUpperCase());
      }
      body.push(words.join(rand() < 0.5 ? " " : ", "));
    }
    return { title, titles: rand() < 0.1 ? [] : [title], body };
  });
  const from: number[] = [];
  const to: number[] = [];
  for (let k = 0; k < count / 4; k += 1) {
    from.push(Math.floor(rand() * count));
    to.push(Math.floor(rand() * count));
  }
  return { pages, from, to };
}

function script(pages: Page[], from: number[], to: number[]): ContentRelations {
  const input: ContentPage[] = pages.map((page) => ({ title: page.title, terms: pageTerms(page.titles, page.body), body: () => page.body }));
  return contentRelations(input, { from, to });
}

function compare(rust: RustRelations, ts: ContentRelations): void {
  expect([...rust.relFrom]).toEqual([...ts.related.from]);
  expect([...rust.relTo]).toEqual([...ts.related.to]);
  expect([...rust.relScore]).toEqual([...ts.related.score]);
  expect(rust.reasons).toEqual([...ts.related.from].map((a, i) => ts.reasons(a, ts.related.to[i]!).join(" ")));
  expect([...rust.menFrom]).toEqual([...ts.mentions.from]);
  expect([...rust.menTo]).toEqual([...ts.mentions.to]);
  expect([...rust.menCount]).toEqual([...ts.mentions.count]);
}

describe("content relations: Rust against the script", () => {
  for (const [seed, count] of [
    [1, 12],
    [2, 60],
    [3, 200],
    [4, 600],
  ] as const) {
    maybe(`the same relations on a random corpus (seed ${seed}, ${count} pages)`, () => {
      const { pages, from, to } = corpus(seed, count);
      const rust = mod!.kbTextRelations!(pages.map((page) => page.title), pages.map((page) => page.titles), pages.map((page) => page.body), Uint32Array.from(from), Uint32Array.from(to))!;
      const ts = script(pages, from, to);
      expect(ts.related.from.length).toBeGreaterThan(0);
      if (count >= 60) expect(ts.mentions.from.length).toBeGreaterThan(0);
      compare(rust, ts);
    });
  }

  maybe("through the search store, the app's path: the same, and again after notes change", () => {
    const store = NativeSearch.create()!;
    const raw = (store as unknown as { raw: { kbContent(...args: unknown[]): RustRelations & { relFrom: Uint32Array }; kbReasons(a: number, b: number): string[] } }).raw;
    const { pages, from, to } = corpus(7, 150);
    // Notes of three pages each; a comment never counts.
    const unitsOf = (list: Page[], base: number): SearchUnit[] =>
      list.flatMap((page, i) => [
        ...page.titles.map((text) => ({ pageId: `pg${base + i}`, blockId: null, kind: "title", text })),
        ...page.body.map((text, u) => ({ pageId: `pg${base + i}`, blockId: `b${u}`, kind: "paragraph", text })),
        { pageId: `pg${base + i}`, blockId: null, kind: "comment", text: "compost mulch greenhouse overview" },
      ]);
    const slots: number[] = [];
    for (let at = 0; at < pages.length; at += 3) slots.push(store.put(unitsOf(pages.slice(at, at + 3), at)));
    const run = (list: Page[]) => {
      const siteSlots = Uint32Array.from(list, (_, i) => slots[Math.floor(i / 3)]!);
      const got = raw.kbContent(siteSlots, list.map((_, i) => `pg${i}`).join("\0"), list.map((page) => page.title).join("\0"), Uint32Array.from(from), Uint32Array.from(to));
      const ts = script(list, from, to);
      const rust: RustRelations = { ...got, reasons: [...got.relFrom].map((a, i) => raw.kbReasons(a, got.relTo[i]!).join(" ")) };
      compare(rust, ts);
      return got as unknown as { counted: number };
    };
    expect(run(pages).counted).toBe(slots.length);
    // One note edited: only it is read again.
    const edited = pages.map((page, i) => (i >= 3 && i < 6 ? { ...page, body: [...page.body, "compost mulch greenhouse watering"] } : page));
    store.remove(slots[1]!);
    slots[1] = store.put(unitsOf(edited.slice(3, 6), 3));
    expect(run(edited).counted).toBe(1);
  });
});
