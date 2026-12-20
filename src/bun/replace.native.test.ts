/**
 * Replace across notes' search in Rust (native/src/replace.rs) against
 * the planner in script (shared/replace.ts, shared/replaceplan.ts):
 *
 * - every match at the same UTF-16 positions, for plain text and the
 *   regular expressions it takes, with and without case and whole
 *   words, on unicode, emoji, combining marks, CRLF, overlapping and
 *   empty matches and regex special characters, and random patterns;
 * - link targets and rich text read alike;
 * - each note's count equal to the planner's, and never 0 where the
 *   planner finds a match, on notes as the app writes them and on
 *   hand-made ones;
 * - the whole plan over a library (scope, mask, open notes left out, the
 *   cap on matches) the same with the native search as without.
 *
 * Builds the module first when Rust is there; without it these tests
 * are skipped (the planner then reads every file).
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildNative } from "../../scripts/build-native";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { compileReplacer, findMatches, htmlText } from "../shared/replace";
import { markdownLinkRanges, planDocReplace, planMarkdownReplace, type ReplaceSpec } from "../shared/replaceplan";
import { escapeHtml, sanitizeHtml } from "../shared/richtext";
import type { SearchOptions } from "../shared/search";
import { parseMask } from "../shared/glob";
import { fromHtml, toHtml } from "../shared/serialize";
import type { Block, NoterDoc } from "../shared/types";
import { nativeFunction } from "./native";
import { nativeCounts, nativeQuery, UNDECIDED, useNativeReplace } from "./replacenative";
import { planReplaceInRecords } from "./replacerpc";
import { WorkspaceStore } from "./workspace";

const ready = buildNative(() => {});
type Query = ReturnType<typeof nativeQuery>;
const findNative = ready ? nativeFunction<(text: string, query: Query) => Uint32Array | null>("findMatchesUtf16") : null;
const countSources = ready ? nativeFunction<(query: Query, sources: string[], markdown: boolean[]) => Uint32Array | null>("replaceCountSources") : null;
const linkRanges = ready ? nativeFunction<(text: string, markdown: boolean) => Uint32Array>("linkRangesUtf16") : null;
const visibleText = ready ? nativeFunction<(html: string, includeLinks: boolean) => string | null>("htmlVisibleText") : null;
const maybe = findNative && countSources && linkRanges && visibleText ? test : test.skip;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
afterEach(() => useNativeReplace(null));

const spec = (query: string, options: Partial<SearchOptions> = {}, extra: Partial<ReplaceSpec> = {}): ReplaceSpec => ({
  query,
  replacement: "X",
  options: { caseSensitive: false, wholeWord: false, regex: false, ...options },
  ...extra,
});

/** The planner's matches as [start, end] pairs, or null when the pattern does not compile. */
function scriptPairs(text: string, s: ReplaceSpec): number[] | null {
  const replacer = compileReplacer(s.query, s.options);
  if ("error" in replacer) return null;
  return findMatches(text, replacer, s.replacement).flatMap((match) => [match.start, match.end]);
}

function nativePairs(text: string, s: ReplaceSpec): number[] | null {
  const found = findNative!(text, nativeQuery(s));
  return found ? [...found] : null;
}

const TEXTS = [
  "",
  "kernel",
  "The kernel, the Kernel and the KERNEL; kernels and subkernel_x kernel_ 1kernel",
  "café CAFÉ cafe\u0301 Cafe\u0301 naïve NAÏVE",
  "Straße STRASSE straẞe ß ẞ",
  "ΟΔΟΣ οδος οδοσ Σίσυφος",
  "İstanbul ISTANBUL istanbul ı i",
  "k K \u212A s S \u017F",
  "emoji 🎉 party🎉time 👩‍👩‍👧 family 😀😀 😀x😀",
  "e\u0301 a\u0308 o\u0302\u0323 combining",
  "line one\r\nline two\r\n\r\nline three\rline four\u2028five\u2029six",
  "aaaa aaaaa abab ababab",
  "a.b*c+d?e(f)g[h]i{j}k|l^m$n\\o/p",
  "日本語のテキスト 中文 한국어 日本",
  "مرحبا بالعالم עברית",
  "tab\there nbsp\u00a0here bom\ufeffhere nel\u0085here",
  "x86_64 v2.0 1,234.56 ٣٤٥ Ⅻ ½ 2024-05-01",
  "[[Kernel]] [[kernel|the kernel]] [kernel](kernel.md) https://kernel.org",
];

const PLAIN = ["kernel", "Kernel", "KERNEL", "e", "é", "cafe\u0301", "straße", "STRASSE", "ß", "ς", "σ", "k", "s", "😀", "🎉", "👩", "aa", "ab", "a", ".", "*", "a.b", "(f)", "[h]", "\\", "|l^", "$n", "\r\n", "\n", "line", " ", "日本", "i", "İ", "ı", "x"];

const REGEX = [
  "kern.l",
  "k\\w+",
  "\\d+",
  "\\D+",
  "\\s+",
  "\\S+",
  "\\w+",
  "\\W",
  "^line",
  "four$",
  "a*",
  "a+?",
  "(ab)+",
  "(?:ab){2,}",
  "a{2}",
  "a{1,3}?",
  "[a-c]+",
  "[^a-z\\s]+",
  "[\\d.]+",
  "[\\-_]",
  "\\.",
  "\\$n",
  "\\\\",
  "\\[\\w\\]",
  "\\u00e9|e\\u0301",
  "\\u{1F600}",
  "\\uD83D\\uDE00",
  "\\x41|\\x61",
  "x?",
  "(?:)",
  "\\r\\n|\\r|\\n",
  ".",
  "[^]",
  "(?<w>k)ernel",
  "\\p{L}+",
  "\\p{Lu}",
  "\\p{N}",
  "\\bkernel\\b",
  "kernel|kernels|subkernel",
  "kernels|kernel",
  "(a|ab)(c|bcd)?",
  "(?=k)",
  "(?<=the )kernel",
  "(a)\\1",
  "[\\W]",
];

describe("matches: the same positions as the planner's", () => {
  maybe("plain text, every option, on tricky text", () => {
    for (const text of TEXTS) {
      for (const query of PLAIN) {
        for (const caseSensitive of [false, true]) {
          for (const wholeWord of [false, true]) {
            const s = spec(query, { caseSensitive, wholeWord });
            const native = nativePairs(text, s);
            expect(native).not.toBeNull();
            expect({ text, query, caseSensitive, wholeWord, at: native }).toEqual({ text, query, caseSensitive, wholeWord, at: scriptPairs(text, s) });
          }
        }
      }
    }
  });

  maybe("regular expressions: the same, or left to the planner", () => {
    let supported = 0;
    for (const text of TEXTS) {
      for (const query of REGEX) {
        for (const caseSensitive of [false, true]) {
          for (const wholeWord of [false, true]) {
            const s = spec(query, { caseSensitive, wholeWord, regex: true });
            const native = nativePairs(text, s);
            if (native === null) continue; // not supported: the planner reads the files
            supported += 1;
            expect({ text, query, caseSensitive, wholeWord, at: native as number[] | null }).toEqual({ text, query, caseSensitive, wholeWord, at: scriptPairs(text, s) });
          }
        }
      }
    }
    expect(supported).toBeGreaterThan(TEXTS.length * 100);
    // Lookaround and backreferences are not taken.
    for (const query of ["(?=k)", "(?<=the )kernel", "(a)\\1", "\\k<x>(?<x>a)"]) expect(nativePairs("kernel", spec(query, { regex: true }))).toBeNull();
  });

  maybe("random patterns on random text", () => {
    let seed = 20261220;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const atoms = ["a", "b", "é", "e\u0301", "😀", "ß", "K", "s", ".", "\\d", "\\w", "\\s", "\\W", "[a-c]", "[^b]", "[é😀]", "\\.", "(a|b)", "(?:ab|a)", "x", " ", "\\n", "^", "$", "[\\s\\d]", "\\p{L}", "_", "1"];
    const quantifiers = ["", "", "", "*", "+", "?", "{2}", "{1,2}", "*?", "+?"];
    const alphabet = ["a", "b", "A", "B", "é", "É", "e\u0301", "😀", "ß", "ẞ", "K", "\u212A", "s", "\u017F", " ", "\n", "\r", "_", "1", ".", "x", "c"];
    let compared = 0;
    for (let round = 0; round < 1500; round += 1) {
      let pattern = "";
      const length = 1 + random(4);
      for (let i = 0; i < length; i += 1) pattern += atoms[random(atoms.length)]! + quantifiers[random(quantifiers.length)]!;
      if (random(5) === 0) pattern += `|${atoms[random(atoms.length)]}`;
      const text = Array.from({ length: random(40) }, () => alphabet[random(alphabet.length)]).join("");
      const s = spec(pattern, { regex: true, caseSensitive: random(2) === 0, wholeWord: random(3) === 0 });
      const expected = scriptPairs(text, s);
      if (expected === null) continue; // JavaScript rejects it: the planner says why
      const native = nativePairs(text, s);
      if (native === null) continue;
      compared += 1;
      expect({ pattern, text, options: s.options, at: native }).toEqual({ pattern, text, options: s.options, at: expected });
    }
    expect(compared).toBeGreaterThan(700);
  });
});

describe("link targets and rich text", () => {
  maybe("Markdown link targets are the planner's", () => {
    const texts = [
      ...TEXTS,
      "[a](b) ![c](<d e.png>) [f]( g \"t\") <mailto:x@y.z> <A+b.c:x> [[t|a]] [[t]] [[a\nb]]\n   [ref]: dest\n    [no]: x\r [r2]:\tq\u2028[r3]: z",
      "HTTPS://X.Y ftp://f file:///tmp/x éhttp://x _http://y http://a(b) \u017Ftp://no",
      "😀[[😀|😀]] [😀](😀.md) https://😀.example/😀",
    ];
    for (const text of texts) {
      const expected = markdownLinkRanges(text).flat();
      expect({ text, ranges: [...linkRanges!(text, true)] }).toEqual({ text, ranges: expected });
    }
  });

  maybe("rich text reads as the planner reads it, wherever the native side reads it at all", () => {
    const html = [
      "",
      "plain",
      "a <b>bold</b> <i>it</i> &amp; &lt;x&gt; &quot;q&quot; &#39;s &nbsp;",
      "<a href=\"#wiki:Page\">Page</a> and <a class=\"mention\" href=\"#wiki:P%20x\">@P x</a>",
      "<span class=\"badge badge-blue\">tag</span><mark class=\"hl-yellow\">m</mark><code>c</code><sub>2</sub><sup>3</sup>",
      "<strong>s</strong><em>e</em><del>d</del><ins>i</ins><kbd>k</kbd><var>v</var><samp>p</samp><strike>x</strike>",
      "line<br>next<br/>third",
      "&#65;&#x42;&#X43;&#128512;&#x1F600;&#0;&unknown;&AMP;&Nbsp;",
      "&#x0000041; &#x00000041; &#123456789; &#1114112; &#xD800; &amp",
      "q > r, a<b>c</b>d",
      "<!-- c -->x",
      "a < b",
      "<3 <span>x</span>",
      "<div>block</div>",
      "<script>alert(1)</script>shown",
      "<b title=\"x>y\">z</b>",
      "<b title='open>x",
      "<unknown>u</unknown>",
      "<span>bare</span> <span class=\"cmt\" data-c=\"t1\">anchored</span>",
      "émoji 😀 <b>😀</b>&#x1F389;",
    ];
    for (const raw of html) {
      for (const includeLinks of [false, true]) {
        const native = visibleText!(raw, includeLinks);
        if (native === null) continue; // the planner reads the note
        // What the planner reads: the note's html after reading (sanitized).
        expect({ raw, includeLinks, text: native }).toEqual({ raw, includeLinks, text: htmlText(sanitizeHtml(raw)).text });
      }
    }
    // Typed text as the editor writes it (escaped, in kept tags) is always read natively.
    for (const text of TEXTS) {
      const written = sanitizeHtml(`<b>${escapeHtml(text)}</b> <a href="#wiki:${encodeURIComponent(text)}">${escapeHtml(text)}</a><br>${escapeHtml(text)}`);
      expect({ written, text: visibleText!(written, false) }).toEqual({ written, text: htmlText(written).text });
    }
  });
});

/* ------------------------------------------------------------------ *
 * Notes
 * ------------------------------------------------------------------ */

function trickyDoc(seed: number): NoterDoc {
  const doc = emptyDoc(`Note ${seed}`);
  const texts = TEXTS.slice(1);
  const pick = (n: number) => texts[(seed * 7 + n * 13) % texts.length]!;
  const quote: Block = { kind: "quote", id: `q${seed}`, html: `<i>${pick(1)}</i>`, cite: pick(2) };
  const list: Block = { kind: "list", id: `l${seed}`, style: "bullet", items: [0, 1, 2].map((i) => ({ id: `li${i}`, html: `<b>${pick(3 + i)}</b> &amp; [[${pick(6)}]]`, indent: 0, done: false })) };
  const table: Block = {
    kind: "table",
    id: `t${seed}`,
    header: true,
    style: "grid",
    rows: [0, 1].map((r) => ({ id: `r${r}`, cells: [0, 1].map((c) => ({ id: `c${c}`, html: pick(7 + r * 2 + c) })) })),
  };
  const code: Block = { kind: "code", id: `k${seed}`, text: `[[kernel]] ${pick(11)}`, language: "text" };
  const page = newPage(pick(12).slice(0, 30), [paragraph(`${pick(0)} <a href="#wiki:Kernel">kernel link</a>`), quote, list, table, code]);
  page.threads = [{ id: "th1", anchor: { blockId: "", field: 0, start: 0, end: 0, quote: "" }, comments: [{ id: "c1", author: "A", at: "", text: pick(13) }] }];
  page.comments = [{ id: "cm1", text: `kernel remark ${pick(14)}`, at: "" }];
  doc.pages = [page, newPage("", [paragraph(pick(15))]), newPage("Kernel page", [])];
  return doc;
}

function plannedCount(source: string, markdown: boolean, s: ReplaceSpec): number {
  if (markdown) {
    const fields = planMarkdownReplace(source, s);
    if ("error" in fields) throw new Error(fields.error);
    return fields.reduce((sum, field) => sum + field.matches.length, 0);
  }
  const doc = fromHtml(source);
  if (!doc) return 0;
  const fields = planDocReplace(doc, s);
  if ("error" in fields) throw new Error(fields.error);
  return fields.reduce((sum, field) => sum + field.matches.length, 0);
}

const SPECS: ReplaceSpec[] = [
  ...PLAIN.slice(0, 20).flatMap((query) => [spec(query), spec(query, { caseSensitive: true }), spec(query, { wholeWord: true }), spec(query, {}, { includeLinks: true })]),
  ...["k\\w+", "\\d+", "(ab)+", "a*", "\\p{L}+", "[^a-z\\s]+", "kernel|kernels", "\\bkernel\\b"].flatMap((query) => [spec(query, { regex: true }), spec(query, { regex: true, caseSensitive: true }), spec(query, { regex: true, wholeWord: true })]),
];

describe("counts per note", () => {
  maybe("equal to the planner's on notes as the app writes them, and Markdown files", () => {
    const sources: string[] = [];
    const markdown: boolean[] = [];
    for (let seed = 0; seed < 12; seed += 1) {
      sources.push(toHtml(trickyDoc(seed)));
      markdown.push(false);
      sources.push(`# Kernel ${seed}\n\n${TEXTS.join("\n\n")}\n\n[kernel](kernel.md) [[Kernel|kernel]] <https://kernel.org>\n[ref]: kernel.md\n`);
      markdown.push(true);
    }
    sources.push(JSON.stringify(trickyDoc(99)));
    markdown.push(false);
    for (const s of SPECS) {
      const counts = countSources!(nativeQuery(s), sources, markdown);
      if (!counts) continue;
      const expected = sources.map((source, at) => plannedCount(source, markdown[at]!, s));
      // With link targets replaced too, a note with a link is the planner's (an href is read as the sanitizer leaves it).
      const got = [...counts].map((count, at) => (count === UNDECIDED && s.includeLinks && !markdown[at] ? expected[at] : count));
      expect({ query: s.query, options: s.options, links: s.includeLinks, counts: got }).toEqual({ query: s.query, options: s.options, links: s.includeLinks, counts: expected });
    }
  });

  maybe("never 0 where the planner finds a match, on notes written by hand", () => {
    const note = (pages: unknown) => `<html><body><script type="application/json" id="noter-document">${JSON.stringify({ title: "kernel", pages })}</script></body></html>`;
    const sources = [
      note([{ title: "", blocks: [{ kind: "paragraph", html: "<div>ker</div>nel" }] }]),
      note([{ title: "x", blocks: [{ kind: "paragraph", html: "ker<script>x</script>nel" }] }]),
      note([{ title: "x", blocks: [{ kind: "paragraph", html: "ker<span>nel</span> <3 <span>kernel</span>" }] }]),
      note([{ title: "x", blocks: [{ kind: "paragraph", html: "k&#x00000065;rnel &#107;ernel" }] }]),
      note([{ title: "x", blocks: [{ kind: "list", items: [{ html: "kernel" }, null, 5] }, { kind: "table", rows: [{ cells: [{ html: "kernel" }] }, { cells: "x" }] }] }]),
      note([{ title: "x", threads: [{ id: "bad id!", comments: [{ text: "kernel" }] }, { id: "t", comments: [{ text: " " }] }], comments: [{ text: "kernel" }, { text: "" }] }]),
      note([7, null, { title: 5, blocks: [{ kind: "heading", html: "<b title=\"a>b\">kernel</b>" }] }]),
      note([]),
      `<html><script type="application/json" id="noter-document">{"title":"kernel","elements":[]}</script></html>`,
      `<html><script id='noter-document' type="application/json">{"pages":[{"title":"\\ud800 kernel"}]}</script></html>`,
      `  {"pages":[{"title":"Kernel"}]}  `,
      "<html>no note here: kernel</html>",
      `<SCRIPT ID="noter-document">{"pages":[{"title":"Kernel"}]}</SCRIPT>`,
    ];
    for (const query of ["kernel", "page", "nel", "ker"]) {
      const s = spec(query);
      const counts = countSources!(nativeQuery(s), sources, sources.map(() => false))!;
      sources.forEach((source, at) => {
        const planned = plannedCount(source, false, s);
        const counted = counts[at]!;
        if (counted === UNDECIDED) return;
        if (planned > 0) expect({ source, query, counted: counted > 0 }).toEqual({ source, query, counted: true });
        expect(counted).toBeGreaterThanOrEqual(planned);
      });
    }
  });
});

/* ------------------------------------------------------------------ *
 * The whole plan
 * ------------------------------------------------------------------ */

function library(count: number): { root: string; store: WorkspaceStore } {
  const root = mkdtempSync(join(tmpdir(), "noter-replace-native-"));
  dirs.push(root);
  const put = (rel: string, content: string) => {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  for (let i = 0; i < count; i += 1) {
    const folder = `Area ${i % 4}/Topic ${i % 3}`;
    if (i % 5 === 0) put(`${folder}/md ${i}.md`, `# Kernel ${i}\n\n${TEXTS[i % TEXTS.length]}\n\n[kernel](kernel.md) [[Kernel ${i + 1}|kernel]] kernel\n`);
    else put(`${folder}/note ${i}.noter.html`, toHtml(trickyDoc(i)));
  }
  const store = new WorkspaceStore(() => ({ roots: [root] }), undefined, null);
  store.refresh();
  return { root, store };
}

function bothPlans(store: WorkspaceStore, params: Parameters<typeof planReplaceInRecords>[2]) {
  useNativeReplace(false);
  const script = planReplaceInRecords(store.records(), store.workspace(), params);
  useNativeReplace(true);
  const native = planReplaceInRecords(store.records(), store.workspace(), params);
  useNativeReplace(null);
  // Each note's mtime is the one its file had when read: the same file, the same time.
  return { script: JSON.parse(JSON.stringify(script)), native: JSON.parse(JSON.stringify(native)) };
}

describe("the plan over a library", () => {
  maybe("is the same with the native search as without, for every kind of query and scope", () => {
    const { root, store } = library(60);
    const records = store.records();
    const someNote = records.find((record) => record.path.endsWith(".noter.html"))!;
    const params = [
      ...SPECS.slice(0, 40).map((s) => ({ spec: s, exclude: [], mask: parseMask("") })),
      { spec: spec("kernel"), exclude: [someNote.path], mask: parseMask("") },
      { spec: spec("kernel"), exclude: [], mask: parseMask("*.md") },
      { spec: spec("kernel"), exclude: [], mask: parseMask("Area 1/**") },
      { spec: spec("kernel"), exclude: [], mask: parseMask(""), refs: [{ kind: "note" as const, note: someNote.entry.note }] },
      { spec: spec("kernel"), exclude: [], mask: parseMask(""), refs: [{ kind: "page" as const, note: someNote.entry.note, pageId: someNote.entry.pages[0]!.pageId }] },
      { spec: spec("(?<=the )kernel", { regex: true }), exclude: [], mask: parseMask("") },
      { spec: spec("(", { regex: true }), exclude: [], mask: parseMask("") },
      { spec: spec(""), exclude: [], mask: parseMask("") },
    ];
    // The native search is the one used (not a silent fallback).
    const counts = nativeCounts(spec("kernel"), [{ path: someNote.path, markdown: false }]);
    expect(counts && counts[0]).toBeGreaterThan(0);
    for (const param of params) {
      const { script, native } = bothPlans(store, param as never);
      expect({ query: param.spec.query, plan: native }).toEqual({ query: param.spec.query, plan: script });
    }
    void root;
  });

  maybe("stops at the same note when the matches reach the cap", () => {
    const { store } = library(400);
    for (const s of [spec("e"), spec("kernel"), spec("\\w", { regex: true }), spec("a", { wholeWord: false, caseSensitive: true })]) {
      const { script, native } = bothPlans(store, { spec: s, exclude: [], mask: parseMask("") });
      expect(native.truncated).toBe(script.truncated);
      if (s.query === "e") expect(script.truncated).toBe(true);
      expect(native).toEqual(script);
    }
  });
});
