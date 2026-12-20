/**
 * The Rust site builder (native/src/site, native/src/render) against the
 * script one (shared/sitebuilder.ts `buildSite`, shared/blocks.ts
 * `pageMarkup`): every file of every site, byte for byte, over every
 * block kind and its edge cases (test/helpers/sitecorpus.ts), the sample
 * note, the demo vault and a generated vault of 2,000 pages; the
 * sanitiser, plain text, search text and slugs on tricky and random
 * markup. Builds the module first when Rust is there; without it the
 * Rust tests are skipped (the app then builds sites in script).
 *
 * One thing is not compared as is: project plans name their SVG markers
 * from a counter in gantt.ts that every drawing moves on (`ng1-ah`,
 * `ng2-ah`, …), so two script builds differ there too; `sameIds` makes
 * those names equal before comparing.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildNative } from "../../scripts/build-native";
import { writeDemoVault } from "../../scripts/demo-vault";
import { everyKindNotes, generatedVault, TRICKY_HTML } from "../../test/helpers/sitecorpus";
import { pageMarkup } from "../shared/blocks";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { plainText, sanitizeHtml } from "../shared/richtext";
import { toHtml } from "../shared/serialize";
import { buildSite, GRAPH_MAX_NODES, NAV_INLINE_MAX, searchText, slugify, type SiteNote, type SiteOptions } from "../shared/sitebuilder";
import type { NoterDoc } from "../shared/types";
import { nativeModule } from "./native";
import { buildSelection, buildSiteBytes, buildSiteRust, loadGrammars, nativeNote, textOf, type BuiltBytes } from "./sitebuild";
import { readForImport } from "./vault";
import { publishHandlers } from "./publishrpc";
import { LIVE_RELOAD, stopSite } from "./siteserver";
import { readFileSync, existsSync } from "node:fs";

const root = resolve(import.meta.dir, "..", "..");
const ready = buildNative(() => {});
const native = ready ? nativeModule() : null;
const maybe = native?.buildSite ? test : test.skip;

const scratch = mkdtempSync(join(tmpdir(), "noter-sitebuild-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Project plans' marker names come from a counter (see the header). */
const sameIds = (text: string) => text.replace(/\bng[0-9a-z]+-(ah|crit|hot)\b/g, "ng-$1");

const bytes = (content: string | Uint8Array) => (typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content.buffer, content.byteOffset, content.byteLength));

/** Every file the same: path, order, encoding and bytes (UTF-8, as both are written). */
function expectSame(script: ReturnType<typeof buildSite>, rust: BuiltBytes, { ignoreBuiltAt = false } = {}): void {
  expect(rust.files.map((file) => file.path)).toEqual(script.files.map((file) => file.path));
  script.files.forEach((file, index) => {
    const other = rust.files[index]!;
    expect(`${file.path} ${other.encoding ?? "text"}`).toBe(`${file.path} ${file.encoding ?? "text"}`);
    let a = bytes(file.content).toString("utf8");
    let b = bytes(other.content).toString("utf8");
    if (ignoreBuiltAt && file.path === "site.json") {
      a = a.replace(/"builtAt": "[^"]*"/, "");
      b = b.replace(/"builtAt": "[^"]*"/, "");
    }
    if (sameIds(a) !== sameIds(b)) {
      let at = 0;
      while (a[at] === b[at]) at += 1;
      // The first difference, readable.
      expect({ path: file.path, rust: b.slice(Math.max(0, at - 120), at + 120) }).toEqual({ path: file.path, rust: a.slice(Math.max(0, at - 120), at + 120) });
    }
  });
  expect(rust.manifest).toEqual(ignoreBuiltAt ? { ...script.manifest, builtAt: rust.manifest.builtAt } : script.manifest);
}

function both(notes: SiteNote[], options: SiteOptions, ignoreBuiltAt = false): BuiltBytes {
  const script = buildSite(notes, options);
  const rust = buildSiteRust(notes, options);
  expect(rust).not.toBeNull();
  expect(rust!.engine).toBe("rust");
  expectSame(script, rust!, { ignoreBuiltAt });
  return rust!;
}

const BUILT_AT = new Date("2026-02-03T04:05:06.789Z");

/** Tag soup, deterministic: tags, attributes, quotes, entities and text in any order. */
function fuzz(count: number): string[] {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const parts = ["<", ">", "</", "/>", "b", "i", "span", "a", "script", "svg", "style", "br", "div", "p", "li", "mark", "code", "pre", "class=", "href=", "data-c=", '"', "'", "c-red", "tag", "hl-amber", "full", "cmt", "#pgGuide", "javascript:", "&", "&amp;", "&lt;", "&#39;", "&nbsp;", ";", " ", "  ", "\n", "\t", "\u00a0", "\ufeff", "\u0085", "x", "é", "😀", "ש", "<!--", "-->", "=", "#", "?", "data:image/png;base64,AA==", "src=", "/", ".", "mention", "BR", "SCRIPT", "SvG", "<br>"];
  return Array.from({ length: count }, () => Array.from({ length: 1 + Math.floor(rand() * 30) }, () => parts[Math.floor(rand() * parts.length)]).join(""));
}

describe("the parts", () => {
  maybe("sanitizeHtml and plainText: the same on tricky and random markup", () => {
    const texts = [TRICKY_HTML, ...TRICKY_HTML.split(" "), ...fuzz(4000), "", " ", "&", "<b>", "</b>", "<br><br>", "x<br> "];
    expect(native!.sanitizeHtmlMany!(texts)).toEqual(texts.map(sanitizeHtml));
    expect(native!.plainTextMany!(texts)).toEqual(texts.map(plainText));
  });

  maybe("searchText and slugify: the same", () => {
    const texts = [...fuzz(3000), "Café déjà vu — ﬁnal İstanbul", "日本語", "!!!", "", "  a  b  ", "A".repeat(80) + " b", "x-".repeat(40), "<svg a>x</svg>y<SCRIPT>z</script >w</script><style>q</STYLE>", "<svgx>keep</svgx>", "a <> b <c d> e"];
    const got = native!.siteTextMany!(texts);
    expect(got.map((pair) => pair[0])).toEqual(texts.map(searchText));
    expect(got.map((pair) => pair[1])).toEqual(texts.map(slugify));
  });

  maybe("every block kind: each page's markup the same as pageMarkup", async () => {
    const notes = everyKindNotes();
    await loadGrammars(notes);
    for (const note of notes) {
      const lean = JSON.parse(nativeNote(note));
      const rust = native!.renderPages!(JSON.stringify(lean.doc));
      const script = note.doc.pages.map((page) => pageMarkup({ ...page, showTitle: false }, note.doc));
      expect(rust.map(sameIds)).toEqual(script.map(sameIds));
    }
  });
});

describe("whole sites, byte for byte", () => {
  maybe("every block kind, several notes: plain and as a knowledge base, every theme and look", async () => {
    const notes = everyKindNotes();
    await loadGrammars(notes);
    both(notes, { title: "Everything", builtAt: BUILT_AT });
    both(notes, { title: "  ", knowledgeBase: true, builtAt: BUILT_AT, description: "A <wiki> & more" });
    both(notes, { title: "Book", theme: "book", accent: "#AbCdEf", headingFont: "slab", bodyFont: "humanist", knowledgeBase: true, builtAt: BUILT_AT });
    both(notes, { title: "Minimal", theme: "minimal", accent: "red", builtAt: BUILT_AT });
    // No date: the footer has none, the manifest's is now.
    both(notes, { title: "Undated", knowledgeBase: true }, true);
  });

  maybe("one note: its pages at the top; a lone page; nothing at all", async () => {
    const notes = everyKindNotes();
    await loadGrammars(notes);
    both([notes[0]!], { title: "One", knowledgeBase: true, builtAt: BUILT_AT });
    both([{ title: "Lone", doc: { ...emptyDoc("Lone"), pages: [newPage("Only", [paragraph("x")])] } }], { title: "", builtAt: BUILT_AT });
    both([], { title: "", knowledgeBase: true, builtAt: BUILT_AT });
    both([notes[2]!], { title: "Cover only", knowledgeBase: true, builtAt: BUILT_AT });
  });

  maybe("the sample note and the demo vault", async () => {
    const demo = join(scratch, "demo");
    writeDemoVault(demo, { now: new Date("2026-01-15T10:00:00Z") });
    const paths: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir).sort()) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(noter\.html|md)$/.test(name)) paths.push(path);
      }
    };
    walk(demo);
    paths.push(join(root, "examples", "sample.noter.html"));
    const notes = paths.map((path) => ({ title: "", doc: readForImport(path).doc })).map((note) => ({ ...note, title: note.doc.title }));
    expect(notes.length).toBeGreaterThan(5);
    await loadGrammars(notes);
    const demoSite = both(notes, { title: "Demo", knowledgeBase: true, builtAt: BUILT_AT });
    // A knowledge base lists related pages by content under the backlinks, with the words they share.
    const relatedPage = demoSite.files.map((file) => (file.encoding ? "" : textOf(file.content))).find((html) => html.includes(`<aside class="site-related" aria-label="Related pages">`));
    expect(relatedPage).toMatch(/<h2>Related pages<\/h2><ul><li><a href="[^"]+">[^<]+<\/a> <span class="site-related-why">[^<]+<\/span><\/li>/);
    both([notes[notes.length - 1]!], { title: "Sample", builtAt: BUILT_AT });
  });

  maybe(`a generated vault of 2,000 pages: the navigation in assets/nav.js (past ${NAV_INLINE_MAX}), the graph drawn for the ${GRAPH_MAX_NODES} most linked`, () => {
    const notes = generatedVault(2000);
    const rust = both(notes, { title: "Generated", knowledgeBase: true, builtAt: BUILT_AT });
    const page = textOf(rust.files.find((file) => file.path.endsWith("/index.html") && file.path !== "index.html")!.content);
    expect(page).toContain(`data-page="`);
    expect(page).toContain(`assets/nav.js"></script>`);
    expect(page).not.toContain(`<li><details`);
    const nav = textOf(rust.files.find((file) => file.path === "assets/nav.js")!.content);
    expect(nav.startsWith("window.NOTER_NAV=[[")).toBe(true);
    const graph = textOf(rust.files.find((file) => file.path === "graph.html")!.content);
    expect(graph).toContain(`Drawn here: the ${GRAPH_MAX_NODES} most linked pages.`);
    expect(graph.match(/class="ngraph__node"/g)).toHaveLength(GRAPH_MAX_NODES);
  });
});

describe("random sites", () => {
  maybe("60 random sites: titles that collide, levels that jump, covers, links to anything, markup of any kind", () => {
    let seed = 99;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const pick = <T,>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
    const titles = ["Intro", "intro", "INTRO", "", "Assets", "site", "Café", "日本", "!!", "a/b", "x".repeat(70), "Ünïcode 😀", "Search", "index", "  spaced  "];
    const soup = fuzz(400);
    for (let n = 0; n < 60; n += 1) {
      const ids: string[] = [];
      const notes: SiteNote[] = Array.from({ length: 1 + Math.floor(rand() * 4) }, (_, note) => {
        const pages = Array.from({ length: Math.floor(rand() * 7) }, (_, at) => {
          const id = `pg${n}x${note}x${at}`;
          ids.push(id, `b${id}`);
          const link = () => `<a href="#${pick([...ids, "pgMissing", "nope", "top", ""])}">${pick(titles)}</a>`;
          const blocks = rand() < 0.1 ? [] : [{ ...paragraph(`${pick(soup)} ${link()} ${pick(soup)} ${link()}`), id: `b${id}` }, { ...paragraph(pick(soup)), id: `c${id}` }];
          return { ...newPage(pick(titles), blocks), id, level: Math.floor(rand() * 5), role: rand() < 0.1 ? ("cover" as const) : ("content" as const) };
        });
        return { title: pick(titles), doc: { ...emptyDoc(pick(titles)), pages } };
      });
      both(notes, { title: pick(titles), knowledgeBase: rand() < 0.7, builtAt: BUILT_AT });
    }
  });
});

describe("the fallback", () => {
  test("without Rust, or when it fails, the script builds the same site", async () => {
    // A lone surrogate: JavaScript keeps it, the Rust parser refuses the note.
    const notes: SiteNote[] = [{ title: "Odd \ud800 title", doc: { ...emptyDoc("Odd"), pages: [newPage("Page \ud800", [paragraph("x")])] } }];
    const built = buildSiteBytes(notes, { title: "Odd", builtAt: BUILT_AT });
    expect(built.engine).toBe("script");
    expect(built.files.map((file) => file.content)).toEqual(buildSite(notes, { title: "Odd", builtAt: BUILT_AT }).files.map((file) => file.content));
  });

  maybe("with Rust, the Rust build", () => {
    expect(buildSiteBytes(everyKindNotes().slice(0, 2), { title: "x", builtAt: BUILT_AT }).engine).toBe("rust");
  });
});

describe("a selection, read in the Bun process", () => {
  test("a folder's notes from disk, an open note's live copy instead of its file, pages with their subtrees", async () => {
    const folder = join(scratch, "vault");
    mkdirSync(join(folder, "deeper"), { recursive: true });
    const alpha: NoterDoc = { ...emptyDoc("Alpha"), pages: [{ ...newPage("Alpha page", [paragraph("alpha on disk")]), id: "pgA" }, { ...newPage("Alpha child", [paragraph("child")], "content", 1), id: "pgA2" }] };
    writeFileSync(join(folder, "Alpha.noter.html"), toHtml(alpha));
    writeFileSync(join(folder, "deeper", "Beta.md"), "# Beta\n\nbeta text\n");
    const live: NoterDoc = { ...alpha, pages: [{ ...alpha.pages[0]!, blocks: [paragraph("alpha, unsaved")] }, alpha.pages[1]!] };

    const whole = await buildSelection({ refs: [{ kind: "folder", path: folder }], open: [{ noteId: "n1", path: join(folder, "Alpha.noter.html"), doc: live }] }, { knowledgeBase: true, builtAt: BUILT_AT.toISOString() });
    expect(whole.title).toBe("vault");
    expect(whole.sources.sort()).toEqual([join(folder, "Alpha.noter.html"), join(folder, "deeper", "Beta.md"), "n1"].sort());
    const text = whole.built!.files.map((file) => textOf(file.content)).join("\n");
    expect(text).toContain("alpha, unsaved");
    expect(text).not.toContain("alpha on disk");
    expect(text).toContain("beta text");

    const pages = await buildSelection({ refs: [{ kind: "page", note: { path: join(folder, "Alpha.noter.html"), noteId: "" }, pageId: "pgA" }] }, {});
    expect(pages.title).toBe("Alpha page");
    expect(pages.built!.manifest.pages.map((page) => page.title)).toEqual(["Alpha page", "Alpha child"]);
    expect((await buildSelection({ refs: [{ kind: "folder", path: join(scratch, "nothing-here") }] }, {})).built).toBeNull();
    const gone = await buildSelection({ refs: [{ kind: "note", note: { path: join(scratch, "gone.noter.html"), noteId: "" } }] }, {});
    expect(gone.built).toBeNull();
    expect(gone.warnings[0]).toStartWith(`Could not read ${join(scratch, "gone.noter.html")}`);
  });
});

describe("serving and publishing what was built here", () => {
  test("serveSelection: built and served from bytes (the live-reload script put in when a page is asked for); a site stopped meanwhile stays stopped", async () => {
    const folder = join(scratch, "served");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "Gamma.noter.html"), toHtml({ ...emptyDoc("Gamma"), pages: [{ ...newPage("Gamma page", [paragraph("gamma text"), { kind: "image", id: "im1", src: "data:image/png;base64,iVBORw0KGgo=", alt: "", caption: "", width: 100, align: "center", radius: 0, border: false }]), id: "pgG" }] }));
    const made = await publishHandlers.serveSelection({ selection: { refs: [{ kind: "folder", path: folder }] }, options: { knowledgeBase: true } });
    try {
      expect(made.site).not.toBeNull();
      expect(made.engine).toBe(native?.buildSite ? "rust" : "script");
      expect(made.pages).toBe(1);
      const page = await (await fetch(`${made.site!.url}gamma-page/index.html`)).text();
      expect(page).toContain("gamma text");
      expect(page).toContain(LIVE_RELOAD);
      const media = page.match(/src="\.\.\/(assets\/media\/[0-9a-f]+\.png)"/)![1]!;
      const png = new Uint8Array(await (await fetch(`${made.site!.url}${media}`)).arrayBuffer());
      expect([...png.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      expect((await fetch(`${made.site!.url}graph.html`)).status).toBe(200);
    } finally {
      stopSite(made.site!.id);
    }
    const stopped = await publishHandlers.serveSelection({ selection: { refs: [{ kind: "folder", path: folder }] }, options: {}, id: made.site!.id });
    expect(stopped.site).toBeNull();
  });

  test("publishSite with a selection: asks about a folder with other files before building, then writes the bytes", async () => {
    const source = join(scratch, "pub-src");
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, "Delta.noter.html"), toHtml({ ...emptyDoc("Delta"), pages: [{ ...newPage("Delta page", [paragraph("delta ü text")]), id: "pgD" }] }));
    const out = join(scratch, "pub-out");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "mine.txt"), "x");
    const selection = { refs: [{ kind: "folder" as const, path: source }] };
    const ask = await publishHandlers.publishSite({ selection, options: { title: "Pub" }, folder: out });
    expect(ask.needsConfirm).toBe(true);
    expect(existsSync(join(out, "index.html"))).toBe(false);
    const done = await publishHandlers.publishSite({ selection, options: { title: "Pub", builtAt: BUILT_AT.toISOString() }, folder: out, overwrite: true });
    expect(done.cancelled).toBe(false);
    expect(done.pages).toBe(1);
    expect(readFileSync(join(out, "delta-page", "index.html"), "utf8")).toContain("delta ü text");
    expect(JSON.parse(readFileSync(join(out, "site.json"), "utf8")).builtAt).toBe(BUILT_AT.toISOString());
    expect(readFileSync(join(out, "mine.txt"), "utf8")).toBe("x");
    const nothing = await publishHandlers.publishSite({ selection: { refs: [{ kind: "note", note: { path: join(source, "gone.md"), noteId: "" } }] }, options: {}, folder: out });
    expect(nothing).toMatchObject({ cancelled: true, pages: 0, message: "There is nothing to publish." });
    expect(nothing.warnings![0]).toContain("gone.md");
  });
});
