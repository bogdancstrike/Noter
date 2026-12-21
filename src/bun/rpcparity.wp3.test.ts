/**
 * RPC parity, work package 3 (docs/TAURI-MIGRATION.md): opening,
 * importing and exporting the formats Noter does not write itself —
 * Word, RTF, PDF, CSV, Excel, MS Project (XML and .mpp), Markdown,
 * JSON Canvas, folders of Markdown, pictures, PlantUML — each request
 * sent to the TypeScript handler and to the Rust one (native/src/rpc/wp3)
 * through the view's shims (shared/rpcshims.ts), on two homes seeded
 * alike (test/helpers/rpcparity.ts).
 *
 * The programs outside the app run for real where they are installed
 * (pdftotext, LibreOffice, catdoc, WeasyPrint); the bundled tools are
 * stand-ins in a scratch app folder this file runs from (tools/pdf's
 * WeasyPrint copies the page it is given, tools/mpp's reader copies the
 * file it is given), and PlantUML is a small jar built here. A note
 * made by opening a file carries fresh ids on each side: answers are
 * compared with ids numbered by first appearance.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { projectBlock, projectDoc } from "../plugins/planner/planblock";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { diagramBlock, emptyDoc, heading, image, newPage, paragraph, table } from "../shared/document";import { docxEntries } from "../shared/docx";
import { BUILTIN_PRESETS } from "../shared/exportpresets";
import { toMspdi } from "../plugins/planner/mspdi";
import { projectToCsv } from "../plugins/planner/project";
import { toHtml } from "../shared/serialize";
import type { NoterDoc } from "../shared/types";
import { tablesXlsxEntries } from "../shared/xlsx";
import { projectXlsxEntries } from "../plugins/planner/planxlsx";
import { makePdf, PNG } from "../../test/helpers/importfixtures";
import { parity, rpcNative, snapshot, type CheckOptions, type Parity } from "../../test/helpers/rpcparity";
import { zip } from "./zip";

/** The requests this file checks; the coverage test in rpcparity.test.ts leaves them to it. */
const COVERS = ["importFile", "openDocument", "openProject", "readForImport", "pickVaultSource", "pickImage", "projectTools", "renderPlantUml", "exportFile", "exportImage", "exportMarkdown", "exportCanvas", "exportRendered"];

const available = rpcNative() !== null;
const run = available ? test : test.skip;
const has = (program: string) => Bun.which(program) !== null;
const withTool = (program: string) => (available && has(program) ? test : test.skip);

/* ------------------------------------------------------------------ *
 * The scratch app folder: the bundled tools, stand-ins
 * ------------------------------------------------------------------ */

const APP = mkdtempSync(join(tmpdir(), "noter-wp3-app-"));

function put(path: string, data: string | Uint8Array, mode?: number): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  if (mode) chmodSync(path, mode);
}

put(join(APP, "tools/pdf/pyproject.toml"), '[project]\nname = "noter-pdf-standin"\nversion = "0"\n');
// WeasyPrint: the page copied as the "PDF" (so the files compare), or the real one for pages that ask.
put(
  join(APP, "tools/pdf/.venv/bin/weasyprint"),
  `#!/bin/sh\nif grep -q REALPDF "$1"; then exec weasyprint "$@"; fi\ncp "$1" "$2"\n`,
  0o755,
);
put(join(APP, "tools/mpp/convert.py"), "# stand-in: .venv/bin/python does the work\n");
// The .mpp reader: `python -I convert.py <source> <target>`; a file saying NOTPLAN is not a plan (code 2).
put(
  join(APP, "tools/mpp/.venv/bin/python"),
  `#!/bin/sh\nif grep -q NOTPLAN "$3"; then echo "WARNING: chatter" >&2; echo "SLF4J: more" >&2; echo "This is not a project file MPXJ can read." >&2; exit 2; fi\ncp "$3" "$4"\n`,
  0o755,
);

/** A PlantUML stand-in: an SVG for a diagram, a syntax error (code 200) for "boom", no picture for "blank". */
function buildPlantUml(): string | null {
  if (!has("javac") || !has("jar") || !has("java")) return null;
  const dir = join(APP, "plantuml");
  put(
    join(dir, "Main.java"),
    `public class Main {
  public static void main(String[] args) throws Exception {
    String in = new String(System.in.readAllBytes(), "UTF-8");
    if (in.contains("boom")) { System.err.print("ERROR\\n2\\nSyntax Error? (Assumed diagram type: sequence)\\nError line 2 in standard input\\n"); System.exit(200); }
    if (in.contains("blank")) { System.out.print("<?xml version=\\"1.0\\"?>"); return; }
    String dark = String.join(" ", args).contains("--dark-mode") ? "dark" : "light";
    System.out.print("<?xml version=\\"1.0\\"?><svg xmlns=\\"http://www.w3.org/2000/svg\\" width=\\"10\\" height=\\"10\\"><script>alert(1)</script><text>" + dark + " " + in.length() + "</text></svg>");
  }
}
`,
  );
  const javac = Bun.spawnSync(["javac", "-d", dir, join(dir, "Main.java")]);
  if (javac.exitCode !== 0) return null;
  const jarPath = join(dir, "plantuml.jar");
  const jar = Bun.spawnSync(["jar", "--create", "--file", jarPath, "--main-class", "Main", "-C", dir, "Main.class"]);
  return jar.exitCode === 0 ? jarPath : null;
}

const PLANTUML_JAR = available ? buildPlantUml() : null;
const plantTest = PLANTUML_JAR ? test : test.skip;
const savedJar = process.env.NOTER_PLANTUML_JAR;
if (PLANTUML_JAR) process.env.NOTER_PLANTUML_JAR = PLANTUML_JAR;

/* ------------------------------------------------------------------ *
 * The files both homes start with
 * ------------------------------------------------------------------ */

function note(title: string, ...blocks: NoterDoc["pages"][number]["blocks"]): NoterDoc {
  const doc = emptyDoc(title);
  doc.pages = [newPage("First page", blocks)];
  return doc;
}

// Made once: the same bytes (and ids) on both sides.
const PICTURE = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;
const RICH = note("Rich ✓", heading("A heading", 1), paragraph("Some <b>bold</b> words"), table(2, 2), image(PICTURE, "a dot"));
RICH.pages.push(newPage("Second", [paragraph("second page"), diagramBlock()]));
const PLAN = projectDoc(projectBlock().project);
const PLAN_XML = toMspdi(PLAN.pages[0]!.blocks.find((b) => b.kind === "project")!.project as never, "plan.xml");
const DOCX = zip(docxEntries(RICH));
const TEXT_PDF = makePdf([
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [3 0 R] >>",
  "<< /Type /Page /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ["", "BT /F1 12 Tf 72 720 Td (Built in) Tj ET"],
]);
const BLANK_PDF = makePdf(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] >>", "<< /Type /Page >>"]);
const PLAN_CSV = projectToCsv(PLAN.pages[0]!.blocks.find((b) => b.kind === "project")!.project as never);
const BIG_CSV = `name,amount,note\n${Array.from({ length: 60_000 }, (_, i) => `row ${i},${i * 3},"note, ${i}"`).join("\n")}\n`;
const CANVAS = JSON.stringify({
  nodes: [
    { id: "a", type: "text", text: "Hello", x: 0, y: 0, width: 200, height: 60 },
    { id: "b", type: "text", text: "World", x: 300, y: 0, width: 200, height: 60 },
  ],
  edges: [{ id: "e", fromNode: "a", toNode: "b" }],
});

const ALPHA_HTML = toHtml(note("Alpha", paragraph("hello")));

function seed(home: string): void {
  const files: Record<string, string | Uint8Array> = {
    "Noter/keep.txt": "the Noter folder, so panels start there",
    "docs/report.docx": DOCX,
    "docs/Résumé ✓.docx": DOCX,
    "docs/corrupt.docx": "PK\u0003\u0004 this is not really a zip archive",
    "docs/empty.docx": "",
    "docs/letter.rtf": "{\\rtf1\\ansi{\\fonttbl\\f0 Helvetica;}\\f0 Dear {\\b friend},\\par second line\\par}",
    "docs/old.doc": "{\\rtf1\\ansi An RTF file under the old name.\\par}",
    "docs/zipped.doc": DOCX,
    "docs/text.pdf": TEXT_PDF,
    "docs/scan.pdf": BLANK_PDF,
    "docs/fake.pdf": "nope",
    "docs/table.csv": "fruit,count\napple,3\npear,\"1,5\"\n",
    "docs/plan.csv": PLAN_CSV,
    "docs/big.csv": BIG_CSV,
    "docs/sheet.xlsx": zip(tablesXlsxEntries([{ name: "Fruit", header: true, rows: [["fruit", "count"], ["apple", "3"]] }])),
    "docs/plan.xlsx": zip(projectXlsxEntries(PLAN.pages[0]!.blocks.find((b) => b.kind === "project")!.project as never)),
    "docs/bad.xlsx": "not a workbook",
    "docs/plan.xml": PLAN_XML,
    "docs/other.xml": "<root><child/></root>",
    "docs/notproject.xml": '<?xml version="1.0"?>\n<Project xmlns="http://schemas.microsoft.com/project"><Tasks></Tasks></Wrong>',
    "docs/broken.xml": '<?xml version="1.0"?>\n<Project xmlns="http://schemas.microsoft.com/project"><Tasks><Task>',
    "docs/plan.mpp": PLAN_XML,
    "docs/notplan.mpp": "NOTPLAN: some other binary file",
    "docs/notes.txt": "plain words",
    "docs/noext": "no extension",
    "docs/page.html": "<html><head><title>Ignored</title></head><body><h1>Hi there</h1><p>From the web.</p></body></html>",
    "docs/empty.html": "",
    "docs/a.noter.html": ALPHA_HTML,
    "vault/Home.md": "# Home\n\nSee [[Other]] and ![[pic.png|120]].\n\n![a b](img/b%20c.png \"title\")\n\n<img src=\"img/b c.png\" width=\"3\">\n\n![[board.canvas]]\n\n![[missing.png]]\n",
    "vault/Other.md": "---\ntags: [x]\n---\n# Other\n\nBack to [[Home]].\n",
    "vault/pic.png": PNG,
    "vault/img/b c.png": PNG,
    "vault/board.canvas": CANVAS,
    "vault/Sub/Sub.md": "# Sub\n\nThe folder's own note.\n",
    "vault/Sub/deep.md": "Deep text with ![[pic.png]].\n",
    "vault/notes.txt": "not Markdown",
    "single/Note ✓.md": "# Note\n\n- one\n- two\n\n![[dot.png]]\n",
    "single/dot.png": PNG,
    "single/board.canvas": CANVAS,
    "single/bad.canvas": "{ not json",
    "single/list.canvas": "[1, 2]",
    "emptyvault/readme.txt": "no Markdown here",
    "pics/dot.png": PNG,
    "pics/Ünï.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>',
    "pics/x.txt": "not a picture",
  };
  for (const [rel, data] of Object.entries(files)) put(join(home, rel), data);
  // Over the 12 MB a note may carry.
  put(join(home, "pics/huge.png"), new Uint8Array(13 * 1024 * 1024));
  mkdirSync(join(home, "out"), { recursive: true });
}

const cwd = process.cwd();
process.chdir(APP);
let p: Parity;
if (available) p = await parity(seed, { env: PLANTUML_JAR ? { NOTER_PLANTUML_JAR: PLANTUML_JAR } : {} });

afterAll(() => {
  process.chdir(cwd);
  if (savedJar === undefined) delete process.env.NOTER_PLANTUML_JAR;
  else process.env.NOTER_PLANTUML_JAR = savedJar;
  rmSync(APP, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ *
 * Comparing
 * ------------------------------------------------------------------ */

/** A value with every id a note was given numbered by first appearance (each side makes its own). */
function maskIds(value: unknown): unknown {
  let text = JSON.stringify(value) ?? "null";
  const ids = [...new Set([...text.matchAll(/"(?:id|pageId|blockId)":"([^"]+)"/g)].map((m) => m[1]!))].filter((id) => id.length >= 6);
  ids.forEach((id, n) => (text = text.split(id).join(`<id${n}>`)));
  return JSON.parse(text);
}

/** Each side's files, with ids made at render time (a contents list's, a new note's) numbered by first appearance. */
function files(home: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(snapshot(home)).map(([rel, text]) => {
      const ids = [...new Set([...text.matchAll(/(?:"(?:id|pageId|blockId)":"|\bid="|href="#)([a-z]+[0-9a-z]{6,})"/g)].map((m) => m[1]!))];
      let clean = text;
      ids.forEach((id, n) => (clean = clean.split(id).join(`<id${n}>`)));
      return [rel, clean];
    }),
  );
}

/** `check` with ids masked: the answers, what each asked of the host, and every file left behind. */
/**
 * What only the Rust side answers: where an imported file came from and a
 * CSV's style (`source`, `meta`), for plugins' file types to save it back
 * (src/mainview/filetypes.ts). The Electrobun twin does not save back.
 */
function withoutRustOnly(answer: unknown): unknown {
  if (Array.isArray(answer)) return answer.map(withoutRustOnly);
  if (!answer || typeof answer !== "object") return answer;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(answer)) if (!((key === "source" || key === "meta") && "doc" in answer)) out[key] = withoutRustOnly(value);
  return out;
}

async function check(method: string, params: unknown = {}, options: CheckOptions = {}) {
  const { ts, rust } = await p.both(method, params, options);
  expect(maskIds(withoutRustOnly(rust.answer))).toEqual(maskIds(ts.answer) as never);
  expect(rust.host).toEqual(ts.host as never);
  expect(files(p.rustHome)).toEqual(files(p.tsHome));
  return ts.answer as Record<string, unknown>;
}

const b64 = (data: string | Uint8Array) => Buffer.from(data).toString("base64");

/* ------------------------------------------------------------------ *
 * Opening documents and plans
 * ------------------------------------------------------------------ */

describe("RPC parity (WP3): opening documents", () => {
  run("Word, with its headings, table and picture; under a Unicode name", async () => {
    const answer = await check("openFile", { path: "~/docs/report.docx" });
    expect(answer.path).toBeNull();
    expect(JSON.stringify(answer.doc)).toContain("data:image/png;base64");
    await check("openFile", { path: "~/docs/Résumé ✓.docx" });
  });

  run("a damaged or empty .docx says why", async () => {
    expect((await check("openFile", { path: "~/docs/corrupt.docx" })).cancelled).toBe(true);
    await check("openFile", { path: "~/docs/empty.docx" });
  });

  run("RTF; a .doc that is RTF or a .docx under the old name", async () => {
    await check("openFile", { path: "~/docs/letter.rtf" });
    await check("openFile", { path: "~/docs/old.doc" });
    await check("openFile", { path: "~/docs/zipped.doc" });
  });

  withTool("pdftotext")("PDF read by pdftotext; a scan with no text; a file that is not a PDF", async () => {
    await check("openFile", { path: "~/docs/text.pdf" });
    await check("openFile", { path: "~/docs/scan.pdf" });
    await check("openFile", { path: "~/docs/fake.pdf" });
  });

  run("CSV as a table, CSV as a plan, a large CSV", async () => {
    await check("openFile", { path: "~/docs/table.csv" });
    expect((await check("openFile", { path: "~/docs/plan.csv" })).format).toBe("mspdi");
    await check("openFile", { path: "~/docs/big.csv" });
  });

  run("Excel as tables, Excel as a plan, a file that is not a workbook", async () => {
    await check("openFile", { path: "~/docs/sheet.xlsx" });
    expect((await check("openFile", { path: "~/docs/plan.xlsx" })).format).toBe("mspdi");
    await check("openFile", { path: "~/docs/bad.xlsx" });
  });

  run("MS Project XML keeps its path; XML that is not a plan, a broken plan", async () => {
    expect((await check("openFile", { path: "~/docs/plan.xml" })).path).toBe("~/docs/plan.xml");
    await check("openFile", { path: "~/docs/other.xml" });
    await check("openFile", { path: "~/docs/broken.xml" });
    await check("openFile", { path: "~/docs/notproject.xml" });
  });

  run(".mpp through the bundled reader; a file it does not take", async () => {
    await check("openFile", { path: "~/docs/plan.mpp" });
    await check("openFile", { path: "~/docs/notplan.mpp" });
  });

  run("wrong extensions and missing files", async () => {
    await check("openFile", { path: "~/docs/notes.txt" });
    await check("openFile", { path: "~/docs/noext" });
    await check("openFile", { path: "~/docs/gone.docx" });
    await check("openFile", { path: "~/docs/gone.md" });
  });

  run("several at once: what reads opens, the rest are named (documents and plans say why)", async () => {
    await check("openFiles", { paths: ["~/docs/report.docx", "~/docs/corrupt.docx", "~/docs/broken.xml", "~/single/Note ✓.md", "~/docs/notes.txt", "~/docs/plan.csv"] });
    await check("openFiles", { paths: ["~/docs/letter.rtf"] });
    await check("openFiles", { paths: ["~/docs/corrupt.docx", "~/single/bad.canvas"] });
    await check("openFiles", { paths: ["~/single/bad.canvas", "~/docs/a.noter.html"] });
    await check("openFiles", {}, { open: [["~/docs/table.csv", "~/vault"]] });
  });

  run("a document dropped on the window", async () => {
    await check("openDocument", { bytes: b64(DOCX), name: "dropped.docx" });
    await check("openDocument", { bytes: b64(PLAN_CSV), name: "/some/where/plan.csv" });
    await check("openDocument", { bytes: b64("PK garbage"), name: "broken.docx" });
    await check("openDocument", { bytes: b64("hello"), name: "notes.txt" });
    await check("openDocument", { bytes: "", name: "" });
  });
});

describe("RPC parity (WP3): plans", () => {
  run("from a path: XML, .mpp, CSV, Excel; failures", async () => {
    await check("openProject", { path: "~/docs/plan.xml" });
    await check("openProject", { path: "~/docs/plan.mpp" });
    await check("openProject", { path: "~/docs/plan.csv" });
    await check("openProject", { path: "~/docs/plan.xlsx" });
    await check("openProject", { path: "~/docs/notplan.mpp" });
    await check("openProject", { path: "~/docs/broken.xml" });
    await check("openProject", { path: "~/docs/sheet.xlsx" });
    await check("openProject", { path: "~/docs/report.docx" });
  });

  run("from the panel, and the panel cancelled", async () => {
    await check("openProject", {}, { open: [["~/docs/plan.xml"]] });
    await check("openProject", {}, { open: [[]] });
  });

  run("dropped bytes", async () => {
    await check("openProject", { bytes: b64(PLAN_XML), name: "dropped.xml" });
    await check("openProject", { bytes: b64(PLAN_XML), name: "dropped.mpp" });
    await check("openProject", { bytes: b64("NOTPLAN"), name: "x.mpp" });
    await check("openProject", { bytes: b64(PLAN_XML) });
  });

  run("what reading .mpp needs", async () => {
    const answer = await check("projectTools");
    expect(answer.reader).toBe(true);
  });

  run("saved back as MS Project XML, its name inside; a note with no plan", async () => {
    await check("saveFile", { doc: PLAN, path: "~/out/saved plan.xml", format: "mspdi" });
    expect(readFileSync(join(p.rustHome, "out/saved plan.xml"), "utf8")).toContain("<Name>saved plan.xml</Name>");
    await check("saveFileAs", { doc: PLAN, directory: "~/out", filename: "Copy.mpp", format: "mspdi" });
    await check("saveFileAs", { doc: { ...PLAN, title: "Títle & <co>" }, directory: "~/out/new", format: "mspdi" });
    await check("saveFile", { doc: RICH, path: "~/out/none.xml", format: "mspdi" });
    await check("saveFileAs", { doc: PLAN, format: "mspdi" }, { open: [[]] });
  });
});

/* ------------------------------------------------------------------ *
 * HTML import, Markdown, canvases and folders
 * ------------------------------------------------------------------ */

describe("RPC parity (WP3): importing", () => {
  run("an HTML page, a note, an empty page, a missing file, the panel", async () => {
    await check("importFile", { path: "~/docs/page.html" });
    await check("importFile", { path: "~/docs/a.noter.html" });
    await check("importFile", { path: "~/docs/empty.html" });
    await check("importFile", { path: "~/docs/gone.html" });
    await check("importFile", {}, { open: [["~/docs/page.html"]] });
    await check("importFile", {}, { open: [[]] });
  });

  run("one Markdown file with its pictures; a canvas; canvases that do not read", async () => {
    await check("openFile", { path: "~/single/Note ✓.md" });
    await check("openFile", { path: "~/single/board.canvas" });
    await check("openFile", { path: "~/single/bad.canvas" });
    await check("openFile", { path: "~/single/list.canvas" });
  });

  run("a folder of Markdown: pages, folders, links, pictures, an embedded canvas", async () => {
    const answer = await check("openFile", { path: "~/vault" });
    expect(answer.path).toBeNull();
    await check("openFile", { path: "~/emptyvault" });
  });

  run("into an open note: a note, Markdown, a canvas, a folder; what does not read", async () => {
    await check("readForImport", { path: "~/docs/a.noter.html" });
    await check("readForImport", { path: "~/vault/Home.md" });
    await check("readForImport", { path: "~/single/board.canvas" });
    await check("readForImport", { path: "~/vault" });
    await check("readForImport", { path: "~/docs/page.html" });
    await check("readForImport", { path: "~/single/bad.canvas" });
    await check("readForImport", { path: "~/emptyvault" });
    await check("readForImport", { path: "~/docs/gone.md" });
  });

  run("the panels for each kind of source, answered and cancelled", async () => {
    for (const kind of ["markdown", "canvas", "note", "importable", "folder"]) {
      await check("pickVaultSource", { kind }, { open: [["~/vault/Home.md"]] });
      await check("pickVaultSource", { kind }, { open: [[]] });
    }
  });

  run("a picture read into the note; too big; not a picture; missing; the panel", async () => {
    await check("pickImage", { path: "~/pics/dot.png" });
    await check("pickImage", { path: "~/pics/Ünï.svg" });
    await check("pickImage", { path: "~/pics/huge.png" });
    await check("pickImage", { path: "~/pics/x.txt" });
    await check("pickImage", { path: "~/pics/gone.png" });
    await check("pickImage", {}, { open: [["~/pics/dot.png"]] });
    await check("pickImage", {}, { open: [[]] });
  });
});

/* ------------------------------------------------------------------ *
 * Exports
 * ------------------------------------------------------------------ */

describe("RPC parity (WP3): exports", () => {
  run("every format, written by name in the folder", async () => {
    for (const format of ["html", "svg", "json", "docx", "pdf"]) {
      await check("exportFile", { doc: RICH, format, directory: "~/out/exports" });
    }
    for (const format of ["mspdi", "xlsx", "csv"]) {
      await check("exportFile", { doc: PLAN, format, directory: "~/out/exports", filename: "Plan.noter.html" });
    }
    expect(readFileSync(join(p.rustHome, "out/exports/Plan.xml"), "utf8")).toContain("<Name>Plan.xml</Name>");
  });

  run("with a preset; a plan export of a note without one; the panel cancelled", async () => {
    const preset = BUILTIN_PRESETS[1]!;
    for (const format of ["pdf", "docx", "html"]) {
      await check("exportFile", { doc: RICH, format, directory: "~/out/preset", filename: `with ${format}`, preset, project: "Apollo" });
    }
    await check("exportFile", { doc: RICH, format: "svg", directory: "~/out/preset", preset });
    await check("exportFile", { doc: RICH, format: "mspdi", directory: "~/out/noplan" });
    await check("exportFile", { doc: RICH, format: "html" }, { open: [[]] });
    await check("exportFile", { doc: RICH, format: "html" }, { open: [["~/out/picked"]] });
  });

  run("PDF with the review comments when the setting says so", async () => {
    await check("updateSettings", { printComments: true });
    await check("exportFile", { doc: RICH, format: "pdf", directory: "~/out/comments" });
    // The stand-in WeasyPrint copies the page it prints.
    expect(readFileSync(join(p.rustHome, "out/comments/Rich ✓.pdf"), "utf8")).toContain("noter-document");
    await check("updateSettings", { printComments: false });
  });

  withTool("weasyprint")("a real PDF by WeasyPrint", async () => {
    const real = note("Real", paragraph("REALPDF and some words"));
    const { ts, rust } = await p.both("exportFile", { doc: real, format: "pdf", directory: "~/out/real" });
    expect(rust.answer).toEqual(ts.answer as never);
    for (const home of [p.tsHome, p.rustHome]) expect(readFileSync(join(home, "out/real/Real.pdf")).subarray(0, 5).toString()).toBe("%PDF-");
    for (const home of [p.tsHome, p.rustHome]) rmSync(join(home, "out/real"), { recursive: true });
  });

  run("what a plugin's file type rendered: text, bytes, a zip, HTML to print, an error, a cancelled folder", async () => {
    await check("exportRendered", { rendered: { text: "\uFEFFa;b\r\n1;2\r\n" }, extension: ".csv", filename: "Prices", directory: "~/out/typed" });
    await check("exportRendered", { rendered: { text: "x" }, extension: "tsv", filename: "Named.TSV", directory: "~/out/typed" });
    await check("exportRendered", { rendered: { base64: "AAECAw==" }, extension: ".bin", filename: "raw", directory: "~/out/typed" });
    await check("exportRendered", { rendered: { entries: [{ name: "word/document.xml", text: "<w:document/>" }, { name: "media/a.png", base64: "AAE=" }] }, extension: ".docx", filename: "Report", directory: "~/out/typed" });
    await check("exportRendered", { rendered: { pdf: "<html><body>printed</body></html>" }, extension: ".pdf", filename: "Printed", directory: "~/out/typed" });
    await check("exportRendered", { rendered: { error: "There is no table to write." }, extension: ".csv", filename: "none", directory: "~/out/typed" });
    await check("exportRendered", { rendered: { text: "x" }, extension: ".csv", filename: "n" }, { open: [[]] });
  });

  run("pictures the view drew, with their Markdown; a PNG that is not one", async () => {
    await check("exportImage", { data: '<svg xmlns="http://www.w3.org/2000/svg"/>', format: "svg", directory: "~/out/img", filename: "Plan.SVG" });
    await check("exportImage", { data: '<?xml version="1.0"?><svg/>', format: "svg", directory: "~/out/img", filename: "kept" });
    await check("exportImage", { data: PICTURE, format: "png", directory: "~/out/img", markdown: "- a shape" });
    await check("exportImage", { data: "data:image/jpeg;base64,AAAA", format: "png", directory: "~/out/img" });
    await check("exportImage", { data: "<html>page</html>", format: "html", directory: "~/out/img", filename: "page.htm " });
    await check("exportImage", { data: "<svg/>", format: "svg", directory: "~/out/missing-folder" });
    await check("exportImage", { data: "<svg/>", format: "svg" }, { open: [[]] });
  });

  run("Markdown: a folder (twice: a new name), one file (twice), a name given; the panel cancelled", async () => {
    await check("exportMarkdown", { doc: RICH, mode: "vault", directory: "~/out/md" });
    await check("exportMarkdown", { doc: RICH, mode: "vault", directory: "~/out/md" });
    await check("exportMarkdown", { doc: RICH, mode: "vault", directory: "~/out/md", filename: "Named" });
    await check("exportMarkdown", { doc: RICH, mode: "file", directory: "~/out/md" });
    await check("exportMarkdown", { doc: RICH, mode: "file", directory: "~/out/md" });
    await check("exportMarkdown", { doc: RICH, mode: "file", directory: "~/out/md/new", filename: "x.md" });
    await check("exportMarkdown", { doc: RICH, mode: "file" }, { open: [[]] });
  });

  run("a drawing as a canvas (twice: a new name); a note with no drawing", async () => {
    await check("exportCanvas", { doc: RICH, directory: "~/out/canvas" });
    await check("exportCanvas", { doc: RICH, directory: "~/out/canvas" });
    await check("exportCanvas", { doc: RICH, directory: "~/out/canvas", filename: "Board.canvas" });
    await check("exportCanvas", { doc: PLAN, directory: "~/out/canvas" });
    await check("exportCanvas", { doc: RICH }, { open: [[]] });
  });

  run("the Markdown read back: what was exported opens the same on both sides", async () => {
    await check("openFile", { path: "~/out/md/Rich ✓" });
  });
});

/* ------------------------------------------------------------------ *
 * PlantUML
 * ------------------------------------------------------------------ */

describe("RPC parity (WP3): PlantUML", () => {
  run("an empty diagram draws nothing", async () => {
    await check("renderPlantUml", { source: "  \n", dark: false });
  });

  plantTest("drawn by the jar (sanitized), in both schemes; a syntax error; no picture; the cache", async () => {
    const light = await check("renderPlantUml", { source: "Alice -> Bob: hi", dark: false });
    expect(String(light.svg)).not.toContain("<script");
    expect(String(light.svg)).toContain("light");
    expect(String((await check("renderPlantUml", { source: "Alice -> Bob: hi", dark: true })).svg)).toContain("dark");
    expect((await check("renderPlantUml", { source: "@startuml\nboom\n@enduml", dark: false })).message).toContain("Syntax Error");
    await check("renderPlantUml", { source: "boom", dark: false });
    await check("renderPlantUml", { source: "blank", dark: false });
    await check("renderPlantUml", { source: "Alice -> Bob: hi", dark: false });
  });
});

describe("RPC parity (WP3): the requests this file covers", () => {
  run("every one is ported and checked here", () => {
    const ported = rpcNative()!.rpcPorted();
    for (const name of COVERS) expect(ported).toContain(name);
    for (const name of COVERS) expect(p.checked.has(name) || (name === "renderPlantUml" && !PLANTUML_JAR)).toBe(true);
    expect(existsSync(APP)).toBe(true);
  });
});
