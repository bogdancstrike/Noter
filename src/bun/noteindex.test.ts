/**
 * The Rust note index (native/src/note/index.rs) against the TypeScript
 * pipeline the workspace store ran for `.noter.html` notes (`docUnits` →
 * `indexNote` → `outlineOf`): from the same document, the store's record
 * must be the same JSON — outline, search units, title, every page entry
 * (tags, properties, headings, block ids, links, mentions, embeds,
 * threads, features, words, dates) — key for key, in order. Where Rust
 * declines, the script indexes the note (allowed; a difference is not).
 * The corpora: every `.noter.html` in the repository, notes with every
 * block kind, the templates, generated vaults, older document versions,
 * Unicode edge cases, hand-made link and item cases, and thousands of
 * documents made at random. Then the store: a vault indexed in Rust holds
 * the same records, search results and graph as one indexed in script.
 * Skipped without Rust.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildNative } from "../../scripts/build-native";
import { everyKindNotes, generatedVault, PNG } from "../../test/helpers/notecorpus";
import { emptyDiagram, endpointOn, makeCaption, makeEntity, makeLegend, makeLink, makeNode, makeZone } from "../shared/diagram";
import { canvasBlock, diagramBlock, emptyDoc, image, newPage, paragraph, sequenceBlock } from "../shared/document";
import { NOTE_TEMPLATES, templateSource } from "../shared/notetemplates";
import { makeRack } from "../shared/rack";
import { toHtml } from "../shared/serialize";
import type { NoterDoc } from "../shared/types";
import { workspaceGraph } from "../shared/workspaceindex";
import { asNoteText, RandomDocs } from "./notenative.parity";
import { compareIndex, nativeIndexer, RandomIndexDocs, tallyIndex } from "./noteindex.parity";
import { WorkspaceStore } from "./workspace";

const root = resolve(import.meta.dir, "..", "..");
const ready = buildNative(() => {});
const indexer = ready ? nativeIndexer() : null;
const maybe = indexer ? test : test.skip;
const NOW = new Date("2026-03-04T05:06:07Z");

function noteFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".") || entry.name === "target") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) noteFiles(path, out);
    else if (/\.noter\.(html|json)$/i.test(entry.name)) out.push(path);
  }
  return out;
}

/** A note with every diagram element kind, a sequence and a drawing with words and links. */
function drawingNote(): NoterDoc {
  const diagram = emptyDiagram();
  const a = makeNode({ id: "nA", label: "A [[Linked]] @Someone", icon: "lucide:server" });
  const b = makeEntity({ id: "enB", name: "Users #people", note: "a note with [[Other#Page]]" });
  diagram.elements.push(a, b, makeCaption({ text: "words @Caption" }), makeZone({ label: "Zone [[Z]]" }), makeRack({ title: "Rack", items: [{ id: "r1", label: "srv", kind: "server", unit: 1, size: 2, color: null }] }), makeLegend({}));
  diagram.elements.push(makeLink(endpointOn("nA"), endpointOn("enB"), { label: "calls [[Api]]" }), makeLink(endpointOn("nA"), endpointOn("enB"), { label: " " }));
  const scene = {
    elements: [
      { id: "e1", type: "text", text: "hi [[Canvas link]] @Person", x: 1 },
      { id: "e2", type: "text", text: "gone", isDeleted: true },
      { id: "e3", type: "frame", name: "Frame [[F]]" },
      { id: "e4", type: "rectangle", link: "[[Linked shape]]" },
      { id: "e5", type: "text", originalText: "orig @Who", text: "wrapped" },
      { id: "e1", type: "rectangle" },
      { id: "e6", type: "ellipse" },
    ],
    appState: { viewBackgroundColor: "#fff" },
    files: {},
  };
  const doc = emptyDoc("Drawings");
  doc.pages = [
    newPage("Diagram", [diagramBlock(diagram, "A diagram [[Cap]]"), sequenceBlock(undefined, "Seq [[S]]"), canvasBlock(scene as never, "C", "<svg><rect/></svg>"), image(PNG, "alt [[Img]]")]),
    { ...newPage("Other", [paragraph('<a href="#nA">to a shape</a> <a href="#pgNope">x</a>')]), level: 1 },
  ];
  return doc;
}

/** Notes made by hand around what the index reads: links, items, embeds, threads, properties. */
function handMadeNotes(): string[] {
  const docs: unknown[] = [];
  const page = (id: string, blocks: unknown[], extra: Record<string, unknown> = {}) => ({ id, title: id.slice(2), blocks, ...extra });
  const p = (id: string, html: string) => ({ kind: "paragraph", id, html });
  docs.push({
    title: " Linked ",
    pages: [
      page("pgA", [
        p("b1", '<a href="#pgB">B</a> <a href="#b3">to b3</a> <a href="#pgA">self</a> <a href="#b1">own block</a> <a href="#wiki:Other%20note">w</a> <a href="#wiki:%E0%A4">bad</a>'),
        p("b2", '<a href="Other.noter.html">rel</a> <a href="./sub/x.md#pg9">sub</a> <a href="../../up.markdown">up</a> <a href="/abs/n.noter.json#pgQ">abs</a> <a href="x.txt">no</a> <a href="https://x.y/a.md">web</a>'),
        p("b4", '<a href="file:///home/me/Note.noter.html#pg1">f</a> <a href="FILE:///C:/x/y%20z.md">w</a> <a class="mention" href="#pgB">Bee</a> <a href="#pgB">@Bee</a> <a href="#pgB" class="x mention">m</a>'),
        p("b5", "[[Other]] [[Other|alias]] [[Note#Page]] [[folder/Note.md#Heading]] [[#Page]] [[Note#^blk]] [[]] [[a\nb]] #tag #Tag #a/b (#paren x#no #123 #1/2"),
        p("b6", '<span class="tag">Chip one</span> <span class="x tag">#chip/two</span> &amp; &lt;b&gt; &#39;q&#39; &nbsp; &unknown;'),
        { kind: "heading", id: "h1", level: 2, html: "  The <b>heading</b>  " },
        { kind: "heading", id: "h2", level: 1, html: "<br>" },
        { kind: "embed", id: "em1", pageId: "pgB", blockId: null },
        { kind: "embed", id: "em2", pageId: null, blockId: "b3" },
        { kind: "embed", id: "em3", pageId: "pgA", blockId: null },
        { kind: "embed", id: "em4", pageId: "pgGone", blockId: "gone" },
      ], {
        properties: [
          { key: "Tags", value: ["one", " two ", "One", "a/b"] },
          { key: "status", value: "Done" },
          { key: "1", value: "one" },
          { key: "Status", value: "later" },
          { key: "created", value: "2024-05-06" },
          { key: "updated", value: "May 6, 2024" },
          { key: "0", value: 0 },
        ],
        threads: [
          { id: "th1", anchor: { blockId: "b1", field: 0, start: 0, end: 1, quote: "q" }, comments: [{ id: "c1", author: "A", at: "x", text: "see [[Thread link]]" }] },
          { id: "th2", anchor: { blockId: "", field: 0, start: 0, end: 1, quote: "q" }, comments: [{ id: "c2", author: "A", at: "x", text: "loose" }], resolved: { by: "B", at: "y" } },
        ],
        comments: [{ id: "pc1", text: "page [[Comment link]]", at: "z" }],
      }),
      page("pgB", [p("b3", "in B"), p("b1", "same id as A's [[Dup]]")], { level: 1, folderKind: "module" }),
      page("pgC", [], { level: 2, title: "" }),
      page("pgD", [p("bd", "#solo")], { level: 1, properties: [{ key: "tags", value: "x, y  z,,#w" }] }),
    ],
  });
  docs.push({
    title: "Boards",
    pages: [
      page("pgA", [
        {
          kind: "board",
          id: "bd1",
          title: "  ",
          columns: [{ id: "todo", title: "To do [[Col link]]" }],
          cards: [
            { id: "k1", title: "Call @Alice Smith about [[Plan]]", column: "todo", description: '<a class="mention" href="#pgB">@Alice</a> and @Bob', subtasks: [{ id: "s1", text: "sub @Carol", done: false }], comments: [], labels: ["#lbl"] },
            { id: "k2", title: "@ space @@x (@Paren) \"@Quote", column: "todo", description: "", subtasks: [], comments: [{ id: "cc", text: "card comment [[CC]]", at: "x" }] },
            { id: "k1", title: "dup id", column: "todo" },
          ],
        },
        { kind: "board", id: "bd2", title: "Empty board [[Board link]]", columns: [], cards: [] },
      ]),
      page("pgB", [p("bb", "x")]),
    ],
  });
  docs.push({ title: "", pages: [{ id: "pgOnly", title: "", blocks: [] }] });
  docs.push({ title: "Constructor", pages: [{ id: "pgA", title: "A", blocks: [p("b1", "a &constructor; b"), { kind: "board", id: "bd", title: "T", columns: [], cards: [{ id: "k", title: "a &constructor; b", column: "todo" }] }] }] });
  docs.push({ title: "Proto", pages: [{ id: "pgA", title: "A", properties: [{ key: "__PROTO__", value: "x" }], blocks: [] }] });
  docs.push({ title: "Unassigned", pages: [{ id: "pgA", title: "A \u{1FAE9}\u0378", blocks: [] }] });
  docs.push({ title: "Unicode Σ", pages: [{ id: "pgA", title: "ΣΑΣ straße İstanbul ﬁ ǅ 😀", properties: [{ key: "İD", value: "x" }, { key: "ΣΑΣ", value: "y" }, { key: "tags", value: ["ΣΑΣ", "σας", "İ", "i̇"] }], blocks: [p("b1", "ΣΑΣ σας #ΣΑΣ #σας Ⅻ ٣ e\u0301 \u2028 \ufeff [[ΣΑΣ#Ⅻ]] @Ünï")] }] });
  return docs.map((doc) => asNoteText(doc));
}

describe("the Rust note index against the TypeScript pipeline", () => {
  maybe("every note in the repository indexes the same", () => {
    const files = noteFiles(root);
    expect(files.length).toBeGreaterThan(0);
    for (const path of files) {
      const found = compareIndex(indexer!, readFileSync(path, "utf8"), path);
      if (found.kind === "differs") throw new Error(found.detail);
    }
  });

  maybe("notes with every block kind, the templates and generated vaults index the same", () => {
    const docs: NoterDoc[] = [...everyKindNotes().map((note) => note.doc), drawingNote(), ...generatedVault(500).map((note) => note.doc)];
    for (const template of NOTE_TEMPLATES) docs.push(templateSource(template, NOW));
    const texts = docs.flatMap((doc) => [toHtml(doc, NOW), toHtml(doc, NOW, { comments: true })]);
    const result = tallyIndex(indexer!, texts);
    expect(result.differences).toEqual([]);
    // Only notes with a project plan (which the reader leaves to the script) are declined.
    expect(result.declined).toBe(texts.filter((text) => text.includes('"kind":"project"')).length);
  });

  maybe("the hand-made link, item, property and Unicode cases index the same", () => {
    const texts = handMadeNotes();
    const result = tallyIndex(indexer!, texts);
    expect(result.differences).toEqual([]);
    // `&constructor;`, a `__proto__` key and characters newer than Rust's tables are the script's.
    expect(result.declined).toBe(3);
    for (const path of ["/v/Title.noter.html", "/v/ .noter.html", "/a/b/c/d.NOTER.HTML", "relative.noter.html"]) expect(tallyIndex(indexer!, texts, path).differences).toEqual([]);
  });

  maybe("older versions, bare documents and odd shapes index the same", () => {
    const texts = [
      `{"title":"v1","elements":[{"kind":"node","id":"a","x":"10","label":"A [[L]]","icon":"cloud"},{"kind":"link","from":{"nodeId":"a"},"to":{"x":5},"label":"to"}]}`,
      `{"version":2,"title":"v2","pages":[{"id":"pg1","title":"One","blocks":[{"kind":"paragraph","id":"p","html":"x"}]},{"title":"","level":9},{"id":"pg1","level":-3}]}`,
      `{"pages":[]}`,
      `{"title":null,"pages":[null,1,"x",[],{"blocks":null},{"blocks":[null,1,"x",[],{"kind":5}]}]}`,
      `{"title":"bare","pages":[{"id":"pgA"}]}`,
    ];
    const result = tallyIndex(indexer!, texts.flatMap((text) => [text, asNoteText(JSON.parse(text))]));
    expect(result.differences).toEqual([]);
    expect(result.same).toBe(texts.length * 2);
  });

  maybe("thousands of documents made at random index the same", () => {
    const shapes = new RandomDocs(20261221);
    const links = new RandomIndexDocs(127);
    const texts: string[] = [];
    for (let i = 0; i < 2500; i += 1) texts.push(asNoteText(shapes.doc(), i % 7 === 0));
    for (let i = 0; i < 4000; i += 1) texts.push(asNoteText(links.doc()));
    const result = tallyIndex(indexer!, texts);
    expect(result.differences.slice(0, 3)).toEqual([]);
    // Declines: the reader's own (a project plan, a value it cannot carry), `&constructor;`, `file:` links the URL parser may rewrite.
    expect(result.declined).toBeLessThan(texts.length * 0.3);
    expect(result.same).toBeGreaterThan(texts.length * 0.7);
  });

  maybe("a huge note indexes the same", () => {
    const doc = emptyDoc("Huge");
    doc.pages = generatedVault(3000).flatMap((note) => note.doc.pages);
    for (let i = 0; i < doc.pages.length; i += 4) doc.pages[i]!.blocks.push({ ...image(PNG, `pic ${i}`), id: `imHuge${i}` });
    expect(compareIndex(indexer!, toHtml(doc, NOW)).kind).toBe("same");
  });
});

describe("the workspace store with the Rust note index", () => {
  maybe("a vault indexed in Rust holds the same records, results and graph as one indexed in script", async () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-noteindex-"));
    const docs: NoterDoc[] = [...everyKindNotes().map((note) => note.doc), drawingNote(), ...generatedVault(200).map((note) => note.doc)];
    const texts = [...docs.map((doc, i) => toHtml(doc, NOW, { comments: i % 3 === 0 })), ...handMadeNotes()];
    const links = new RandomIndexDocs(9);
    for (let i = 0; i < 150; i += 1) texts.push(asNoteText(links.doc()));
    texts.forEach((text, i) => {
      const folder = join(dir, `f${i % 9}`);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `n${i}.noter.html`), text);
    });
    writeFileSync(join(dir, "latin1.noter.html"), Buffer.from([0x7b, 0xe9, 0x7d]));
    writeFileSync(join(dir, "empty.noter.html"), "<p>no document</p>");
    const read = (flag: string) => {
      const before = process.env.NOTER_NATIVE_NOTE_INDEX;
      process.env.NOTER_NATIVE_NOTE_INDEX = flag;
      try {
        const store = new WorkspaceStore(() => ({ roots: [dir] }));
        const stats = store.refresh()!;
        return { store, stats };
      } finally {
        if (before === undefined) delete process.env.NOTER_NATIVE_NOTE_INDEX;
        else process.env.NOTER_NATIVE_NOTE_INDEX = before;
      }
    };
    const rust = read("1");
    const script = read("0");
    expect(rust.stats.read).toBe(script.stats.read);
    expect(rust.stats.failed).toBe(script.stats.failed);
    // Ids a file is missing are made fresh on each read: compare notes whose ids are all in the file.
    const byPath = (store: WorkspaceStore) => new Map(store.records().map((record) => [record.path, record]));
    const a = byPath(rust.store);
    const b = byPath(script.store);
    expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
    let compared = 0;
    for (const [path, record] of a) {
      const other = b.get(path)!;
      const source = readFileSync(path, "utf8");
      const items = [...JSON.stringify(record.entry).matchAll(/"item":"([^"]*)"/g)].map((match) => match[1]!);
      if (record.entry.pages.some((page) => !source.includes(page.pageId) || page.blockIds.some((id) => !source.includes(id))) || items.some((id) => !source.includes(id))) continue;
      const plain = (r: typeof record) => JSON.stringify({ outline: r.outline, units: r.units, entry: { ...r.entry, mtime: 0 } });
      expect(plain(record)).toBe(plain(other));
      compared += 1;
    }
    // (Pages left empty get a paragraph with a fresh id: those notes are held to the script above, one by one.)
    expect(compared).toBeGreaterThan(100);
    // Most notes indexed in Rust: their units are in the native search.
    expect(rust.store.nativeStats()!.notes).toBeGreaterThan(a.size * 0.8);
    // Search and the graph over both stores.
    const plainOptions = { caseSensitive: false, wholeWord: false, regex: false };
    for (const query of ["link", "the", "Σας", "[[", "@"]) {
      const x = rust.store.search(query, plainOptions);
      const y = script.store.search(query, plainOptions);
      expect([x.matchCount, x.fileCount]).toEqual([y.matchCount, y.fileCount]);
    }
    const graph = (store: WorkspaceStore) => {
      const built = workspaceGraph(store.workspace(), { refs: [] });
      return [built.nodes.length, built.edges.length, store.workspace().unresolved];
    };
    expect(graph(rust.store)).toEqual(graph(script.store));
    // A change is indexed again in Rust.
    const target = join(dir, "f0", "n0.noter.html");
    writeFileSync(target, asNoteText({ title: "Changed", pages: [{ id: "pgNew", title: "New", blocks: [{ kind: "paragraph", id: "bx", html: "#fresh [[Somewhere]]" }] }] }));
    const again = rust.store.refresh()!;
    expect(again.read).toBe(1);
    const changed = rust.store.records().find((record) => record.path === target)!;
    expect(changed.entry.pages[0]!.tags).toEqual(["fresh"]);
    expect(changed.entry.pages[0]!.links.map((link) => link.text)).toEqual(["[[Somewhere]]"]);
    expect(changed.units.map((unit) => unit.text)).toEqual(["New", "#fresh [[Somewhere]]"]);
  });
});
