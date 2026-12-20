/**
 * The native note reader (native/src/note/, Rust) against `fromHtml`
 * (src/shared/serialize.ts): on the same text both must give the same
 * document — the same keys in the same order, the same values — or null
 * alike, ids made fresh while reading aside (random on both sides,
 * matched one to one). Where the Rust reader declines, the script reads
 * the note (that is allowed; a difference is not). The corpora: every
 * `.noter.html` in the repository, notes with every block kind, the note
 * templates, generated vaults, older document versions, truncated and
 * corrupted files, a huge note, Unicode edge cases, and thousands of
 * documents made at random from every field the normaliser reads.
 * Skipped without Rust (the app then reads notes in script).
 */
import { describe, expect, test } from "bun:test";
import { projectBlock } from "../plugins/planner/planblock";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildNative } from "../../scripts/build-native";
import { corrupt, prefixes } from "../../test/helpers/nativediff";
import { everyKindNotes, generatedVault, PNG } from "../../test/helpers/notecorpus";
import { BASE_OPS, BASE_SCOPES, BASE_VIEWS } from "../shared/bases";
import { CANVAS_APPSTATE_KEYS } from "../shared/canvas";
import { emptyDiagram, makeCaption, makeEntity, makeLegend, makeLink, makeNode, makeZone, endpointOn } from "../shared/diagram";
import { canvasBlock, diagramBlock, emptyDoc, image, newPage, paragraph, sequenceBlock } from "../shared/document";import { DEFAULT_COLUMNS } from "../shared/kanban";
import { NOTE_TEMPLATES, templateSource } from "../shared/notetemplates";
import { makeRack } from "../shared/rack";
import { fromHtml, toHtml } from "../shared/serialize";
import * as T from "../shared/types";
import type { NoterDoc } from "../shared/types";
import { isNativeFallback } from "./native";
import { asNoteText, docDifference, RandomDocs } from "./notenative.parity";
import { nativeNoteReader, readNoteBytes, readNotePath, readNotePaths, readNoteText } from "./notenative";

const root = resolve(import.meta.dir, "..", "..");
const ready = buildNative(() => {});
const reader = ready ? nativeNoteReader() : null;
const maybe = reader ? test : test.skip;
const NOW = new Date("2026-03-04T05:06:07Z");

type Outcome = "same" | "declined" | string;

/** What the two readers do with `text`: the same document, a decline, or where they differ. */
function compare(text: string): Outcome {
  let script: unknown;
  let threw = false;
  try {
    script = fromHtml(text);
  } catch {
    threw = true;
  }
  let answer: string;
  try {
    answer = reader!.noteReadText(text);
  } catch (error) {
    if (isNativeFallback(error)) return "declined";
    throw error;
  }
  if (threw) return `script throws, native read ${answer.slice(0, 200)}`;
  const found = docDifference(script, JSON.parse(answer), text);
  return found ? `${found}\n  in ${JSON.stringify(text.slice(0, 400))}` : "same";
}

function tally(texts: string[]): { same: number; declined: number; differences: string[] } {
  const out = { same: 0, declined: 0, differences: [] as string[] };
  for (const text of texts) {
    const outcome = compare(text);
    if (outcome === "same") out.same += 1;
    else if (outcome === "declined") out.declined += 1;
    else out.differences.push(outcome);
  }
  return out;
}

function noteFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".") || entry.name === "target") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) noteFiles(path, out);
    else if (/\.noter\.(html|json)$/i.test(entry.name)) out.push(path);
  }
  return out;
}

/** A note with every diagram element kind, every edge of a link, a sequence, a canvas. */
function drawingNote(): NoterDoc {
  const diagram = emptyDiagram();
  const a = makeNode({ id: "nA", label: "A", icon: "lucide:server", status: "major" });
  const b = makeEntity({ id: "enB", name: "Users", note: "a note" });
  diagram.elements.push(a, b, makeCaption({ text: "words" }), makeZone({ security: "57" }), makeRack({ title: "Rack", items: [{ id: "r1", label: "srv", kind: "server", unit: 1, size: 2, color: null }, { id: "r1", label: "dup", kind: "switch", unit: 2, size: 1, color: "#f00" }] }), makeLegend({}));
  diagram.elements.push(makeLink(endpointOn("nA", "top"), { ...endpointOn("enB"), anchor: { x: 0.25, y: 2 }, field: b.fields[0]!.id }, { label: "calls", cable: "usb", marks: [{ id: "m1", kind: "glyph", t: 0.3, side: -1, size: 3, color: null, text: "lock", glyph: "lock", icon: null, reverse: true }] }));
  const doc = emptyDoc("Drawings");
  doc.pages = [newPage("Diagram", [diagramBlock(diagram, "A diagram"), sequenceBlock(undefined, "Seq"), canvasBlock({ elements: [{ id: "e1", type: "image", fileId: "f1", x: 1 }, { id: "e2", type: "text", text: "hi", isDeleted: true }], appState: { viewBackgroundColor: "#fff", zoom: { value: 1 }, name: "n" }, files: { f1: { id: "f1", mimeType: "image/png", dataURL: PNG, created: 5 }, f2: { id: "f2", mimeType: "image/png", dataURL: PNG, created: 1 } } } as never, "C", "<svg><rect/></svg>")])];
  return doc;
}

describe("the native note reader", () => {
  maybe("holds the same lists of allowed values as the script", () => {
    const rust = JSON.parse(reader!.noteConstants()) as Record<string, string[]>;
    const script: Record<string, readonly string[]> = {
      ...Object.fromEntries(Object.keys(rust).filter((name) => Array.isArray((T as unknown as Record<string, unknown>)[name])).map((name) => [name, (T as unknown as Record<string, readonly string[]>)[name]!])),
      BASE_OPS,
      BASE_SCOPES,
      BASE_VIEWS,
      DEFAULT_COLUMNS,
      CANVAS_APPSTATE_KEYS,
      DIAGRAM_LANGUAGES: ["mermaid", "plantuml", "puml", "uml", "structurizr", "c4"],
    };
    for (const name of Object.keys(rust)) expect([name, rust[name]]).toEqual([name, [...(script[name] ?? [])]]);
    expect(T.DOC_VERSION).toBe(3);
  });

  maybe("reads every note in the repository as the script does", () => {
    const files = noteFiles(root);
    expect(files.length).toBeGreaterThan(0);
    const result = tally(files.map((path) => readFileSync(path, "utf8")));
    expect(result.differences).toEqual([]);
  });

  maybe("reads notes with every block kind, the templates and generated vaults alike", () => {
    const docs: NoterDoc[] = [...everyKindNotes().map((note) => note.doc), drawingNote(), ...generatedVault(500).map((note) => note.doc)];
    for (const template of NOTE_TEMPLATES) docs.push(templateSource(template, NOW));
    const texts = docs.flatMap((doc) => [toHtml(doc, NOW), toHtml(doc, NOW, { comments: true })]);
    const result = tally(texts);
    expect(result.differences).toEqual([]);
    // Only notes with a project plan are left to the script.
    const withPlan = (text: string) => text.includes('"kind":"project"');
    expect(result.declined).toBe(texts.filter(withPlan).length);
  });

  maybe("reads older versions, bare documents and odd shapes alike", () => {
    const texts = [
      `{"title":"v1","elements":[{"kind":"node","id":"a","x":"10","label":"A","icon":"cloud"},{"kind":"node","id":"a"},{"kind":"link","from":{"nodeId":"a"},"to":{"x":5}}]}`,
      `{"title":"v1 page","page":{"width":2000,"height":"30","grid":1},"elements":[]}`,
      `{"version":2,"title":"v2","pages":[{"id":"pg1","title":"One","blocks":[{"kind":"paragraph","id":"p","html":"x"}]},{"title":"","level":9},{"id":"pg1","level":-3}]}`,
      `{"pages":[]}`,
      `{"pages":{}}`,
      `{"title":null,"pages":[null,1,"x",[],{"blocks":null},{"blocks":[null,1,"x",[],{"kind":5}]}]}`,
      `{"title":"x","pages":[{"blocks":[{"kind":"link"}]}],"print":[1]}`,
      `[]`,
      `null`,
      `"text"`,
      `{}`,
      `{"title":"bare","pages":[{"id":"pgA"}]}`,
      `  \n{"title":"padded","pages":[{"id":"pgB"}]}\n  `,
    ];
    const wrapped = texts.flatMap((text) => [text, asNoteText(JSON.parse(text))]);
    const result = tally(wrapped);
    expect(result.differences).toEqual([]);
    // Only the bare texts that are not an object, which the script finds no document in.
    expect(result.declined).toBe(3);
  });

  maybe("drops an analytics block (a kind Noter no longer has) from an old note, alike", () => {
    const old = {
      version: 3,
      title: "Old",
      pages: [
        {
          id: "pgA",
          title: "Stats",
          blocks: [
            { kind: "paragraph", id: "p1", html: "before" },
            { kind: "analytics", id: "anl1", scope: "vault", section: "health", caption: "Health" },
            { kind: "paragraph", id: "p2", html: "after" },
          ],
        },
      ],
    };
    const text = asNoteText(old);
    expect(tally([text, JSON.stringify(old)]).differences).toEqual([]);
    const native = readNoteText(text)!;
    expect(native.pages[0]!.blocks.map((block) => block.id)).toEqual(["p1", "p2"]);
    expect(fromHtml(text)!.pages[0]!.blocks.map((block) => block.id)).toEqual(["p1", "p2"]);
  });

  maybe("finds the document as the script's pattern does", () => {
    const doc = `{"title":"T","pages":[{"id":"pgA"}]}`;
    const texts = [
      `<script id="noter-document">${doc}</script>`,
      `<SCRIPT TYPE="application/json" ID='NOTER-DOCUMENT'>${doc}</SCRIPT>`,
      `<script>var a = 1;</script><script data-x="1" id="noter-document" class=y>${doc}</script>`,
      `<script id="noter-document" >${doc}</script > </script>`,
      `<script id="noter-document">${doc}`,
      `<scriptx id="noter-document">${doc}</script>`,
      `<script id="noter-documents">${doc}</script>`,
      `<script id="other"></script><p>${doc}</p>`,
      `<p>no document</p>`,
      ``,
      `<script id=noter-document>${doc}</script>`,
      `<script title=">" id="noter-document">${doc}</script>`,
    ];
    const result = tally(texts);
    expect(result.differences).toEqual([]);
  });

  maybe("reads truncated and corrupted files alike (or leaves them to the script)", () => {
    const html = toHtml(drawingNote(), NOW);
    const bytes = new TextEncoder().encode(html);
    const texts = [...prefixes(bytes, 120), ...corrupt(bytes, 7, 150)].map((cut) => new TextDecoder().decode(cut));
    const result = tally(texts);
    expect(result.differences).toEqual([]);
    expect(result.same).toBeGreaterThan(100);
  });

  maybe("reads Unicode edge cases alike", () => {
    const doc = emptyDoc("Ünïcödé 😀 مرحبا");
    const long = "😀".repeat(30);
    doc.pages = [
      { ...newPage("日本語 👩‍👩‍👧", [paragraph("Straße İstanbul ﬁ \u2028 \u0000 \u001f \u007f \ufeff"), paragraph(`${"é".repeat(5000)}`)]), folderKind: `${"x".repeat(39)}😀tail` },
      { ...newPage("Folder", []), folderKind: long },
    ];
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({ id: "n1" }), makeLink(endpointOn("n1"), endpointOn("n1"), { fromPort: `${"a".repeat(59)}😀`, toPort: long, weight: `${"b".repeat(23)}😀` }));
    doc.pages.push(newPage("D", [diagramBlock(diagram)]));
    const texts = [toHtml(doc, NOW), asNoteText({ title: "\ud83d\ude00", pages: [{ title: "x\u2029y" }] }), `<script id="noter-document">{"title":"\\ud800 lone","pages":[]}</script>`];
    const result = tally(texts);
    expect(result.differences).toEqual([]);
    // A text with a lone surrogate never reaches Rust, and reads as the script reads it.
    const lone = `{"title":"\ud800","pages":[]}`;
    expect(docDifference(fromHtml(lone), readNoteText(lone), lone)).toBeNull();
  });

  maybe("reads thousands of documents made at random alike", () => {
    const random = new RandomDocs(20261220);
    const texts: string[] = [];
    for (let i = 0; i < 5000; i += 1) texts.push(asNoteText(random.doc(), i % 7 === 0));
    const result = tally(texts);
    expect(result.differences.slice(0, 5)).toEqual([]);
    // Declines are the rare value Rust cannot carry exactly (a date only `new Date` reads, a cut surrogate pair).
    expect(result.declined).toBeLessThan(texts.length * 0.15);
  });

  maybe("reads a huge note alike", () => {
    const doc = emptyDoc("Huge");
    doc.pages = generatedVault(3000).flatMap((note) => note.doc.pages);
    const pic = `data:image/png;base64,${Buffer.alloc(30_000, 7).toString("base64")}`;
    for (let i = 0; i < doc.pages.length; i += 4) doc.pages[i]!.blocks.push({ ...image(pic, `pic ${i}`), id: `imHuge${i}` });
    const html = toHtml(doc, NOW);
    expect(html.length).toBeGreaterThan(20_000_000);
    expect(compare(html)).toBe("same");
  });

  maybe("reads from bytes and from files, many at once, as from text", () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-notenative-"));
    const docs = [everyKindNotes()[1]!.doc, drawingNote(), emptyDoc("Plan")];
    docs[2]!.pages = [newPage("Plan", [projectBlock(undefined, "P")])];
    const paths = docs.map((doc, i) => {
      const path = join(dir, `n${i}.noter.html`);
      writeFileSync(path, toHtml(doc, NOW));
      return path;
    });
    writeFileSync(join(dir, "latin1.noter.html"), Buffer.from([0x7b, 0xe9, 0x7d]));
    paths.push(join(dir, "latin1.noter.html"), join(dir, "missing.noter.html"));
    const many = readNotePaths(paths);
    for (let i = 0; i < 2; i += 1) expect(docDifference(fromHtml(readFileSync(paths[i]!, "utf8")), many[i], readFileSync(paths[i]!, "utf8"))).toBeNull();
    // A plan, a file that is not UTF-8 and a missing file are the caller's to read.
    expect(many.slice(2)).toEqual([undefined, undefined, undefined]);
    for (const path of paths.slice(0, 4)) {
      const text = readFileSync(path, "utf8");
      expect(docDifference(fromHtml(text), readNotePath(path), text)).toBeNull();
      expect(docDifference(fromHtml(text), readNoteBytes(readFileSync(path)), text)).toBeNull();
    }
    expect(() => readNotePath(join(dir, "missing.noter.html"))).toThrow();
  });
});
