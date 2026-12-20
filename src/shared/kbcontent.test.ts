/**
 * The knowledge base's content relations in script (shared/kbcontent.ts):
 * terms, the deterministic logarithm, related pages with their reasons,
 * unlinked mentions, and what is left out. The Rust engine is held to
 * the same results by src/bun/kbcontent.native.test.ts.
 */
import { describe, expect, test } from "bun:test";
import { compareCodePoints, contentRelations, isTerm, lnDet, MIN_SCORE, pageTerms, titleWords, type ContentPage } from "./kbcontent";
import { STOP_WORDS } from "./stopwords";

function pagesOf(list: [string, string][]): ContentPage[] {
  return list.map(([title, body]) => ({ title, terms: pageTerms([title], [body]), body: () => [body] }));
}

const none = { from: [], to: [] };

function relatedOf(r: ReturnType<typeof contentRelations>, p: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < r.related.from.length; i += 1) if (r.related.from[i] === p) out.push(r.related.to[i]!);
  return out;
}

describe("terms", () => {
  test("three to forty letters, not a number, not a stop word, in eight languages", () => {
    expect(isTerm("garden")).toBe(true);
    expect(isTerm("x86")).toBe(true);
    for (const word of ["the", "și", "und", "les", "para", "della", "não", "het", "ab", "2024", "a".repeat(41)]) expect(isTerm(word)).toBe(false);
    expect(STOP_WORDS.size).toBeGreaterThan(500);
  });

  test("a page's terms count its text and its title apart", () => {
    const terms = pageTerms(["Garden plans"], ["The garden needs compost. Compost!"]);
    expect([...terms.title]).toEqual([
      ["garden", 1],
      ["plans", 1],
    ]);
    expect([...terms.body]).toEqual([
      ["garden", 1],
      ["needs", 1],
      ["compost", 2],
    ]);
  });

  test("the logarithm is Math.log's to 1e-12, exact at 1", () => {
    for (const x of [1, 1.5, 2, 3, 10, 0.25, 12345.678, 1e-6, 2.5e9]) expect(Math.abs(lnDet(x) - Math.log(x))).toBeLessThan(1e-12);
    expect(lnDet(1)).toBe(0);
  });

  test("code-point order, as Rust sorts strings", () => {
    const words = ["\u{1D49C}x", "\uFB01x", "zeta", "alpha"];
    expect([...words].sort(compareCodePoints)).toEqual(["alpha", "zeta", "\uFB01x", "\u{1D49C}x"]);
  });
});

describe("related by content", () => {
  const garden = pagesOf([
    ["Tomatoes", "Growing tomatoes needs compost, mulch and steady watering in the greenhouse."],
    ["Peppers", "Peppers like compost and mulch; the greenhouse keeps them warm with steady watering."],
    ["Taxes", "File the quarterly taxes before the deadline; keep the receipts and invoices."],
    ["Invoices", "Invoices and receipts go to the accountant before the quarterly deadline."],
    ["Lonely", "Nothing here is shared with anything else at all whatsoever."],
  ]);

  test("pages that share rare words are related, both ways, with the same score", () => {
    const r = contentRelations(garden, none);
    expect(relatedOf(r, 0)).toEqual([1]);
    expect(relatedOf(r, 1)).toEqual([0]);
    expect(relatedOf(r, 2)).toEqual([3]);
    expect(relatedOf(r, 3)).toEqual([2]);
    expect(relatedOf(r, 4)).toEqual([]);
    const score = (a: number, b: number) => r.related.score[[...r.related.from].findIndex((f, i) => f === a && r.related.to[i] === b)];
    expect(score(0, 1)).toBe(score(1, 0));
    expect(score(0, 1)!).toBeGreaterThanOrEqual(MIN_SCORE);
  });

  test("the reason is the shared key terms", () => {
    const r = contentRelations(garden, none);
    expect([...r.reasons(0, 1)].sort()).toEqual(["compost", "greenhouse", "mulch", "steady", "watering"]);
    expect(r.reasons(0, 4)).toEqual([]);
  });

  test("pages already linked (either way) are not related again", () => {
    expect(relatedOf(contentRelations(garden, { from: [1], to: [0] }), 0)).toEqual([]);
  });

  test("a page with no text known relates nothing", () => {
    const pages = [...garden.slice(0, 2), { title: "Ghost", terms: null, body: () => [] }];
    expect(relatedOf(contentRelations(pages, none), 2)).toEqual([]);
  });
});

describe("unlinked mentions", () => {
  test("a title named in another page's text, as whole words, case aside", () => {
    const r = contentRelations(
      pagesOf([
        ["Project Falcon", "The plan for the launch."],
        ["Weekly notes", "We talked about project falcon twice: Project Falcon is late."],
        ["Falcon", "A bird."],
        ["Other", "Nothing about it, only projects and falcons."],
      ]),
      none,
    );
    const found = [...r.mentions.from].map((from, i) => [from, r.mentions.to[i], r.mentions.count[i]]);
    expect(found).toEqual([
      [1, 0, 2],
      [1, 2, 2],
    ]);
  });

  test("linked pairs, untitled pages and titles many pages share are left out", () => {
    expect(titleWords("Untitled page")).toBeNull();
    expect(titleWords("The")).toBeNull();
    expect(titleWords("a b c d e f g h i")).toBeNull();
    expect(titleWords("Project Falcon")).toEqual(["project", "falcon"]);
    const linked = contentRelations(pagesOf([["Falcon", "x"], ["Notes", "the falcon flew"]]), { from: [0], to: [1] });
    expect(linked.mentions.from.length).toBe(0);
    const shared = contentRelations(pagesOf([["Overview", "x"], ["Overview", "y"], ["Overview", "z"], ["Overview", "w"], ["Notes", "see the overview"]]), none);
    expect(shared.mentions.from.length).toBe(0);
  });
});
