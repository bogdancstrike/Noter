/**
 * Notes for the differential tests of the Rust note reader and note index
 * (src/bun/notenative.test.ts, noteindex.test.ts) and the note benchmark
 * (scripts/bench-notes.ts):
 *
 * - `everyKindNotes()`: every block kind, and the edge cases of each —
 *   nested lists, header rows, code in several languages and in none,
 *   callouts and badges, embeds of pages and blocks (missing, looping,
 *   too deep), links to pages, blocks and missing pages, pictures as
 *   data URIs, Unicode, right-to-left text and emoji, markup to sanitise
 *   and text to escape, empty pages, cover pages, titles that collide.
 * - `generatedVault(pages)`: a deterministic vault of that many pages,
 *   notes of five pages each, linking to each other, mostly text with
 *   some code, tables, pictures and embeds.
 */
import { baseBlock, canvasBlock, code, contents, contentsEntry, cover, coverField, diagramBlock, divider, embedBlock, emptyDoc, graphBlock, heading, image, list, newPage, paragraph, quote, sequenceBlock, table, timeline, timelineBar, timelineRow } from "../../src/shared/document";
import { emptyDiagram, makeNode } from "../../src/shared/diagram";
import { projectBlock } from "../../src/plugins/planner/planblock";
import { addCard, boardBlock as newBoard } from "../../src/shared/kanban";
import type { Block, BoardBlock, DocPage, ListBlock, NoterDoc } from "../../src/shared/types";

/** A note of the corpus: its title and document. */
export interface CorpusNote {
  title: string;
  doc: NoterDoc;
}

/** A 1×1 PNG. */
export const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SVG_URI = "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2210%22%20height%3D%2210%22%3E%3Ctext%3E%C3%A9%20%26amp%3B%3C%2Ftext%3E%3C%2Fsvg%3E";
const CLEAN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#09f"/></svg>`;

function page(id: string, title: string, blocks: Block[], level = 0, patch: Partial<DocPage> = {}): DocPage {
  return { ...newPage(title, blocks, "content", level), id, ...patch };
}

function withId<T extends Block>(block: T, id: string): T {
  return { ...block, id };
}

function listOf(style: ListBlock["style"], items: [string, number, boolean?][]): ListBlock {
  return { ...list(style), items: items.map(([html, indent, done], index) => ({ id: `li${index}`, html, indent, done: !!done })) };
}

/** Markup a paste could bring: everything the sanitiser keeps, renames, drops or escapes. */
export const TRICKY_HTML = [
  `<b>bold</b> <strong>strong</strong> <em>em</em> <i>i</i> <u>u</u> <s>s</s> <del>del</del> <ins>ins</ins> <var>v</var> <kbd>k</kbd> <samp>s</samp> <sub>2</sub><sup>3</sup>`,
  `<a href="#pgGuide">a page</a>, <a href="#blQuote">a block</a>, <a href="#pgGone">a missing page</a>, <a href="#nowhere">an anchor</a>, <a href='#pgInstall'>single quotes</a>`,
  `<a href="javascript:alert(1)">bad</a> <a href=" https://example.com/a?b=1&c=2 ">spaced</a> <a HREF="HTTP://X.COM">caps</a> <a href="mailto:a@b.c">mail</a> <a href="file:///tmp/x">file</a> <a href="/abs">abs</a> <a href="./rel">rel</a> <a href="#pgGuide" class="mention">@Guide</a>`,
  `<span class="c-red tag tag-blue badge junk">kept classes</span> <span class="nothing">dropped span</span> <span>bare</span> <mark class="hl-amber">hl</mark> <mark class="hl-nope">mark</mark> <code class="full x">code</code>`,
  `<span class="cmt" data-c="th_1-x">anchored</span> <span class="cmt" data-c="bad id!">not an anchor</span>`,
  `<script>evil()</script>after <style>b{}</style> <svg><g/></svg>gone <iframe src=x></iframe> <object>o</object> <title>t</title> <head>h</head>`,
  `<div>div one</div><div>div two</div><p>para</p><h3>h3</h3><li>li</li><tr>tr</tr> <img src="x"> <hr> <br><br>`,
  `Tom &amp; Jerry & co, &copy; &#169; &#x1F600; &nosuch; &toolongentityname; a<b>b<i>c</b>d</i> <b>unclosed`,
  `😀 emoji 👩‍👩‍👧 مرحبا بالعالم שלום עולם 日本語 Ελληνικά Straße İstanbul ﬁ`,
  `<!-- a comment --> <font color="red">font</font> <a title="a>b" href="#pgGuide">gt in quotes</a> <a href="#pgGuide" title='x"y'>q</a> <B>CAPS</B> <BR> trailing <br><br>`,
  `  leading and trailing spaces  `,
  `x < y > z "quoted" 'single'`,
].join(" ");

function boardBlock(): BoardBlock {
  const board = newBoard("Release board");
  board.id = "bdBoard";
  const [todo, doing, done] = board.columns;
  const a = addCard(board, todo!.id, "Write the docs");
  a.deadline = "2026-03-01";
  a.subtasks = [
    { id: "st1", title: "Outline", done: true, children: [{ id: "st2", title: "Sections", done: false, children: [] }] },
    { id: "st3", title: "Draft", done: true, children: [] },
  ];
  addCard(board, doing!.id, "Ship <it> & \"tell\"");
  addCard(board, done!.id, "");
  return board;
}

/** Every block kind and its edge cases, in a few notes (one of them is only a cover). */
export function everyKindNotes(): CorpusNote[] {
  const diagram = emptyDiagram();
  diagram.elements.push(makeNode({ x: 10, y: 10, label: "A node" }) as never);
  const blocks: Block[] = [
    withId(heading("Intro <b>bold</b> &amp; more", 1), "hIntro"),
    withId(paragraph(TRICKY_HTML), "pTricky"),
    withId(paragraph(""), "pEmpty"),
    withId(paragraph("<script>x</script>"), "pDropped"),
    withId(heading("Second level", 2), "hSecond"),
    withId(heading("   ", 3), "hBlank"),
    withId(heading("Third <i>level</i> 😀", 3), "hThird"),
    listOf("bullet", [["one", 0], ["two <b>b</b>", 1], ["three", 2], ["four", 3], ["back", 1], ["out", 0], ["deep again", 3], ["clamped", 7], ["negative", -2]]),
    listOf("ordered", [["first", 0], ["second", 0], ["nested", 1]]),
    listOf("todo", [["done", 0, true], ["not done", 0], ["sub done", 1, true]]),
    listOf("plain", [["plain", 0], ["indented", 1]]),
    { ...table(3, 3, "grid"), header: true, rows: [0, 1, 2].map((r) => ({ id: `r${r}`, cells: [0, 1, 2].map((c) => ({ id: `c${r}${c}`, html: r === 1 && c === 1 ? `<span class="para">x</span><span class="indent">y</span> & z` : `r${r}c${c}` })) })) },
    { ...table(2, 2, "records"), header: false },
    { ...table(0, 0, "flat"), header: true, rows: [] },
    withId(quote("A <b>quote</b> & stuff", "Someone <famous>"), "blQuote"),
    withId(quote("No cite"), "blQuote2"),
    code(`const x = 1 < 2 && "a" > 'b';\nconsole.log(x);`, "ts"),
    code(`def f(x):\n    return x * 2  # <comment>`, "python"),
    code(`fn main() { println!("{}", 1 & 2); }`, "rust"),
    code(`SELECT * FROM t WHERE a < 3;`, "sql"),
    code(`echo "$HOME" && ls | grep x`, "bash"),
    code(`plain text with <tags> & "quotes"`, ""),
    code(`some text`, "no-such-language"),
    code(``, "ts"),
    { ...code(`graph TD; A-->B`, "mermaid"), svg: CLEAN_SVG },
    code(`graph TD; A-->B`, "mermaid"),
    { ...code(`@startuml\nA -> B\n@enduml`, "PlantUML"), svg: `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" onload="x()"><script>bad()</script><a href="javascript:x">l</a></svg>` },
    divider(),
    withId(cover("Cover <b>title</b>", "A subtitle & more", [coverField("Owner", "Ana <x>"), coverField("", ""), coverField("Date", "")]), "cvInline"),
    { ...cover("No stripe"), id: "cvPlain", stripe: "" },
    { ...contents("Contents"), id: "ctToc", entries: [contentsEntry("Intro", 0, "1", "pgEvery"), contentsEntry("Second <level>", 1, "", "hSecond"), { ...contentsEntry("Deep", 5, "", ""), number: "1.2.3" }, contentsEntry("Neg", -1, "9", "")] },
    { ...timeline(["Jan", "Feb", "Mar <q>"]), id: "tlA", marker: 1, labelWidth: 150.5, rows: [timelineRow("Row & one", [timelineBar("bar", 0, 1, "#f00"), timelineBar("over", 2, 9, "red\"x"), timelineBar("under", -3, -1)]), timelineRow("Empty row")] },
    { ...timeline([]), id: "tlEmpty" },
    { ...image(PNG, "A pixel & <alt>"), id: "imPng", caption: "Caption <here>", width: 33.5, radius: 4.5, align: "left", border: true },
    { ...image(SVG_URI, "svg"), id: "imSvg" },
    { ...image("https://example.com/x.png", "remote"), id: "imRemote", align: "right" },
    { ...image("", "empty"), id: "imEmpty" },
    { ...image(PNG, "again"), id: "imPng2" },
    { ...image("data:image/svg+xml,%E0%A4%A", "bad percent"), id: "imBad" },
    { ...image("data:application/pdf;base64,AAAA", "not a picture"), id: "imPdf" },
    boardBlock(),
    { ...embedBlock("pgGuide"), id: "emPage" },
    { ...embedBlock("pgGuide", "blGuideText"), id: "emBlock" },
    { ...embedBlock("pgGone"), id: "emMissingPage" },
    { ...embedBlock("pgGuide", "blGone"), id: "emMissingBlock" },
    { ...embedBlock(null), id: "emUnset" },
    { ...embedBlock("pgEvery"), id: "emSelf" },
    { ...embedBlock("pgChain1"), id: "emChain" },
    { ...embedBlock("pgInstall", "hInstallHead"), id: "emHeading" },
    { ...embedBlock("pgPlans", "pjPlan"), id: "emPlan" },
    { ...embedBlock("pgPlans", "bsBase"), id: "emBase" },
    { ...embedBlock("pgPlans", "dgDiagram"), id: "emDiagram" },
    { ...embedBlock("pgGuide", "emBack"), id: "emLoop" },
    withId(diagramBlock(diagram, "A diagram & caption"), "dgInline"),
    withId(sequenceBlock(undefined, "A sequence"), "sqSeq"),
    withId(canvasBlock(undefined, "A canvas", CLEAN_SVG), "cvCanvas"),
    withId(canvasBlock(undefined, ""), "cvEmpty"),
    withId(graphBlock(null, "links"), "grGraph"),
    withId(baseBlock({ title: "All pages" }), "bsInline"),
  ];
  const chain = (n: number) => page(`pgChain${n}`, `Chain ${n}`, [{ ...embedBlock(`pgChain${n + 1}`), id: `emChain${n}` }, withId(paragraph(`chain ${n}`), `pChain${n}`)], 1);
  const wiki: NoterDoc = {
    ...emptyDoc("Everything"),
    pages: [
      { ...newPage("Cover", [withId(cover("The book", "sub", [coverField("By", "me")]), "cvCover")], "cover", 0), id: "pgCover" },
      page("pgEvery", "Every kind ünïcödé", blocks),
      page("pgGuide", "Guide", [withId(paragraph('Then <a href="#pgInstall">install</a>, see <a href="#hSecond">the second heading</a> and <a href="#pgOther">the other note</a>.'), "blGuideText"), { ...embedBlock("pgEvery", "emLoop"), id: "emBack" }], 1),
      page("pgInstall", "Install", [withId(heading("Install head", 1), "hInstallHead"), paragraph('Back to the <a href="#pgGuide">guide</a>, twice: <a href="#pgGuide">again</a>; <a href="#pgInstall">myself</a>.')], 2),
      page("pgEmpty", "An empty page", [], 1),
      page("pgFolder", "A folder", [], 0, { folderKind: "Project" }),
      page("pgChild", "Child of the folder", [paragraph("child")], 1),
      page("pgPlans", "Plans", [withId(projectBlock(undefined, "The plan"), "pjPlan"), withId(baseBlock({ title: "Base" }), "bsBase"), withId(diagramBlock(emptyDiagram(), "D"), "dgDiagram")], 0, { orientation: "landscape" }),
      page("pgLand", "Landscape embed", [{ ...embedBlock("pgPlans", "pjPlan"), id: "emLand" }], 0, { orientation: "landscape" }),
      chain(1),
      chain(2),
      chain(3),
      chain(4),
      chain(5),
      chain(6),
      page("pgDup1", "Intro", [paragraph("one")]),
      page("pgDup2", "Intro", [paragraph("two")]),
      page("pgReserved", "Assets", [paragraph("reserved name")]),
      page("pgIndex", "index", [paragraph("reserved")]),
      page("pgSymbols", "!!! ???", [paragraph("symbols only")]),
      page("pgLong", "A very long title that goes on and on and on well past the sixty characters a slug may keep", [paragraph("long")]),
      page("pgCafe", "Café déjà vu — ﬁnal İstanbul", [paragraph("accents")]),
      page("pgJapanese", "日本語のページ", [paragraph("日本語")]),
      page("pgRtl", "مرحبا", [paragraph('<span dir="rtl">مرحبا</span> שלום')], 1),
      page("pgUntitled", "", [paragraph("no title")]),
    ],
  };
  const other: NoterDoc = {
    ...emptyDoc("Other note"),
    pages: [
      page("pgOther", "Other", [paragraph('Links back to <a href="#pgGuide">the guide</a> and <a href="#hInstallHead">its heading</a>; <a href="#pgCover">the cover</a>.'), { ...image(PNG, "same picture"), id: "imOther" }]),
      page("pgOther2", "Other child", [paragraph("x")], 3),
    ],
  };
  const onlyCover: NoterDoc = { ...emptyDoc("Only a cover"), pages: [{ ...newPage("Cover", [cover("c")], "cover"), id: "pgOnlyCover" }] };
  const noTitle: NoterDoc = { ...emptyDoc(""), pages: [page("pgNoTitle", "Page of a note with no title", [paragraph("x")])] };
  return [
    { title: "Everything", doc: wiki },
    { title: "Other note", doc: other },
    { title: "Only a cover", doc: onlyCover },
    { title: "", doc: noTitle },
    { title: "Everything", doc: { ...other, pages: other.pages.map((p) => ({ ...p, id: `${p.id}b` })) } },
  ];
}

/* ------------------------------------------------------------------ *
 * A generated vault
 * ------------------------------------------------------------------ */

const WORDS = "the of and to in is that for it as with was on be by this are from at or an have not which but all were can when there use each how about many then them these some her would make like into time has look two more write see number way could people than first water been call who oil its now find long down day did get come made may part".split(" ");

/** A small deterministic random source (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A vault of `pages` pages: notes of five (an overview and four under it), linking across notes. */
export function generatedVault(pages: number, seed = 42): CorpusNote[] {
  const rand = random(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
  const words = (n: number) => Array.from({ length: n }, () => pick(WORDS)).join(" ");
  const noteCount = Math.ceil(pages / 5);
  const pageId = (note: number, at: number) => `pg${note}x${at}`;
  const notes: CorpusNote[] = [];
  let made = 0;
  for (let n = 0; n < noteCount; n += 1) {
    const docPages: DocPage[] = [];
    for (let p = 0; p < 5 && made < pages; p += 1, made += 1) {
      const link = () => {
        const to = rand() < 0.7 ? pageId(n, Math.floor(rand() * 5)) : pageId(Math.floor(rand() * noteCount), Math.floor(rand() * 5));
        return `<a href="#${to}">${words(2)}</a>`;
      };
      const blocks: Block[] = [
        withId(heading(words(3), 1), `h${n}x${p}a`),
        withId(paragraph(`${words(12)} <b>${words(2)}</b> ${link()} ${words(10)} <i>${words(3)}</i> ${link()}.`), `p${n}x${p}a`),
        listOf("bullet", [[words(4), 0], [`${words(3)} ${link()}`, 1], [words(5), 0]]),
        withId(heading(words(2), 2), `h${n}x${p}b`),
        withId(paragraph(`${words(20)} &amp; ${words(8)} <code>${words(1)}</code>.`), `p${n}x${p}b`),
      ];
      const r = rand();
      if (r < 0.15) blocks.push(code(`${words(4)}\n${words(6)}`, ""));
      else if (r < 0.2) blocks.push(code(`const ${pick(WORDS)}x = ${Math.floor(rand() * 100)};`, "ts"));
      if (rand() < 0.2) blocks.push({ ...table(3, 3, "grid"), rows: [0, 1, 2].map((row) => ({ id: `r${row}`, cells: [0, 1, 2].map((c) => ({ id: `c${c}`, html: words(2) })) })) });
      if (rand() < 0.05) blocks.push({ ...image(PNG, words(2)), id: `im${n}x${p}` });
      if (rand() < 0.05) blocks.push({ ...embedBlock(pageId(n, 0)), id: `em${n}x${p}` });
      if (rand() < 0.1) blocks.push(quote(words(10), words(2)));
      docPages.push(page(pageId(n, p), `${words(2)} ${n}.${p}`, blocks, p === 0 ? 0 : 1));
    }
    notes.push({ title: `Note ${n} ${words(1)}`, doc: { ...emptyDoc(`Note ${n}`), pages: docPages } });
  }
  return notes;
}
