import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { projectToCsv, starterProject } from "../plugins/planner/project";
import type { Block, HeadingBlock, ParagraphBlock } from "../shared/types";
import { makeDocx, makePdf, makeWorkbook } from "../../test/helpers/importfixtures";
import { importBytes, importMessage, importPath, isImportable, useImportTools, type ImportTools, type RunResult } from "./importfile";
import { toXlsx } from "./xlsx";

const utf8 = (text: string) => new TextEncoder().encode(text);
const first = (doc: { pages: { blocks: Block[] }[] }) => doc.pages[0]!.blocks;
const texts = (blocks: Block[]) => blocks.map((b) => (b as ParagraphBlock).html ?? b.kind);

/** Outside programs that are not there, or answer as told; every command run is kept. */
function stubTools(installed: Record<string, (command: string[]) => RunResult | Promise<RunResult>>): ImportTools & { ran: string[][] } {
  const ran: string[][] = [];
  return {
    ran,
    which: (program) => (program in installed ? `/usr/bin/${program}` : null),
    async run(command) {
      ran.push(command);
      const program = basename(command[0]!);
      return installed[program] ? installed[program]!(command) : { code: 127, stdout: "", stderr: "not found" };
    },
  };
}

/** LibreOffice as a stub: writes `docx` where --outdir says, named after the source. */
function fakeSoffice(docx: Uint8Array) {
  return (command: string[]): RunResult => {
    const outdir = command[command.indexOf("--outdir") + 1]!;
    const source = command[command.length - 1]!;
    writeFileSync(join(outdir, basename(source).replace(/\.[^.]+$/, ".docx")), docx);
    return { code: 0, stdout: "", stderr: "" };
  };
}

const OLE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;

afterEach(() => useImportTools());

describe("which files open through here", () => {
  test("Word, RTF, PDF, CSV and Excel, whatever the case; not notes, Markdown or plans", () => {
    for (const name of ["a.docx", "B.DOC", "c.rtf", "d.Pdf", "e.csv", "f.xlsx", "g.xlsm"]) expect(isImportable(name)).toBe(true);
    for (const name of ["a.html", "b.md", "c.mpp", "d.xml", "e.txt", "docx"]) expect(isImportable(name)).toBe(false);
  });
});

describe(".doc", () => {
  test("LibreOffice converts it to .docx, read by the Word reader, in a scratch folder that is cleaned up", async () => {
    let scratch = "";
    const tools = stubTools({
      soffice: (command) => {
        scratch = command[command.indexOf("--outdir") + 1]!;
        expect(command).toContain("--headless");
        expect(command.some((part) => part.startsWith("-env:UserInstallation=file://"))).toBe(true);
        return fakeSoffice(makeDocx(p("Converted")))(command);
      },
    });
    useImportTools(tools);
    const imported = await importBytes(OLE, "Old letter.doc");
    expect(imported.doc.title).toBe("Old letter");
    expect(texts(first(imported.doc))).toEqual(["Converted"]);
    expect(imported.notes).toEqual([]);
    expect(existsSync(scratch)).toBe(false);
  });

  test("without LibreOffice, catdoc's text, a paragraph per line, and a note saying what was lost", async () => {
    const tools = stubTools({
      catdoc: () => ({ code: 0, stdout: "First paragraph\n\n  Second <one> \n", stderr: "" }),
    });
    useImportTools(tools);
    const imported = await importBytes(OLE, "old.doc");
    expect(texts(first(imported.doc))).toEqual(["First paragraph", "Second &lt;one&gt;"]);
    expect(imported.notes[0]).toContain("install LibreOffice");
    expect(tools.ran[0]!.slice(1, 4)).toEqual(["-w", "-d", "utf-8"]);
  });

  test("LibreOffice failing falls through to catdoc", async () => {
    useImportTools(
      stubTools({
        soffice: () => ({ code: 1, stdout: "", stderr: "crashed" }),
        catdoc: () => ({ code: 0, stdout: "From catdoc", stderr: "" }),
      }),
    );
    expect(texts(first((await importBytes(OLE, "x.doc")).doc))).toEqual(["From catdoc"]);
  });

  test("with neither installed, the error says what to install", async () => {
    useImportTools(stubTools({}));
    await expect(importBytes(OLE, "old.doc")).rejects.toThrow("Could not open old.doc: Opening old Word files (.doc) needs LibreOffice or catdoc installed");
  });

  test("with the tools there but the file unreadable, the error says so", async () => {
    useImportTools(stubTools({ catdoc: () => ({ code: 1, stdout: "", stderr: "bad" }) }));
    await expect(importBytes(OLE, "broken.doc")).rejects.toThrow("broken.doc could not be read");
  });

  test("a .doc that is really RTF or really a .docx needs no tools", async () => {
    useImportTools(stubTools({}));
    expect(texts(first((await importBytes(utf8("{\\rtf1\\ansi Hi\\par}"), "rtf.doc")).doc))).toEqual(["Hi"]);
    expect(texts(first((await importBytes(makeDocx(p("Zip")), "zip.doc")).doc))).toEqual(["Zip"]);
  });
});

describe(".rtf", () => {
  test("the built-in reader, with no outside program run", async () => {
    const tools = stubTools({ soffice: fakeSoffice(makeDocx(p("never"))) });
    useImportTools(tools);
    expect(texts(first((await importBytes(utf8("{\\rtf1\\ansi {\\b Hi}\\par}"), "a.rtf")).doc))).toEqual(["<b>Hi</b>"]);
    expect(tools.ran).toEqual([]);
  });

  test("LibreOffice when the reader finds nothing, or the file does not start like RTF", async () => {
    useImportTools(stubTools({ soffice: fakeSoffice(makeDocx(p("Rescued"))) }));
    expect(texts(first((await importBytes(utf8("{\\rtf1{\\*\\weird all of it}}"), "a.rtf")).doc))).toEqual(["Rescued"]);
    expect(texts(first((await importBytes(utf8("garbage"), "b.rtf")).doc))).toEqual(["Rescued"]);
  });

  test("an empty RTF stays an empty note without LibreOffice; not RTF at all is an error", async () => {
    useImportTools(stubTools({}));
    expect(texts(first((await importBytes(utf8("{\\rtf1}"), "empty.rtf")).doc))).toEqual([""]);
    await expect(importBytes(utf8("garbage"), "bad.rtf")).rejects.toThrow("bad.rtf is not an RTF file");
  });
});

describe(".pdf", () => {
  const pdf = () =>
    makePdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] >>",
      "<< /Type /Page /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      ["", "BT /F1 12 Tf 72 720 Td (Built in) Tj ET"],
    ]);

  test("pdftotext when installed: UTF-8 to stdout, pages at form feeds", async () => {
    const tools = stubTools({ pdftotext: () => ({ code: 0, stdout: "Page one\n\fPage two\n\f", stderr: "" }) });
    useImportTools(tools);
    const imported = await importBytes(pdf(), "Paper.pdf");
    expect(texts(first(imported.doc))).toEqual(["Page one", "divider", "Page two"]);
    expect(tools.ran[0]!.slice(1, 3)).toEqual(["-enc", "UTF-8"]);
    expect(tools.ran[0]!.at(-1)).toBe("-");
  });

  test("the built-in reader when pdftotext is missing, fails, or finds nothing", async () => {
    useImportTools(stubTools({}));
    expect(texts(first((await importBytes(pdf(), "a.pdf")).doc))).toEqual(["Built in"]);
    useImportTools(stubTools({ pdftotext: () => ({ code: 1, stdout: "", stderr: "Syntax Error" }) }));
    expect(texts(first((await importBytes(pdf(), "a.pdf")).doc))).toEqual(["Built in"]);
    useImportTools(stubTools({ pdftotext: () => ({ code: 0, stdout: "\f", stderr: "" }) }));
    expect(texts(first((await importBytes(pdf(), "a.pdf")).doc))).toEqual(["Built in"]);
  });

  test("no text anywhere: an error naming the file and what would help", async () => {
    useImportTools(stubTools({}));
    const blank = makePdf(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] >>", "<< /Type /Page >>"]);
    await expect(importBytes(blank, "scan.pdf")).rejects.toThrow(/No text could be read from scan\.pdf.*pdftotext/);
    await expect(importBytes(utf8("nope"), "fake.pdf")).rejects.toThrow("Could not open fake.pdf: This is not a PDF file.");
  });
});

describe("CSV and Excel", () => {
  test("a table of anything is a note; a task list is still a plan", async () => {
    const table = await importBytes(utf8("City,Country\nParis,France\n"), "cities.csv");
    expect(table.format).toBeUndefined();
    expect(first(table.doc)[0]!.kind).toBe("table");

    const plan = await importBytes(utf8(projectToCsv(starterProject("2026-10-05"))), "plan.csv");
    expect(plan.format).toBe("mspdi");
    expect(first(plan.doc)[0]!.kind).toBe("project");
    expect(importMessage("plan.csv", plan)).toBe("Opened plan.csv as a plan.");
  });

  test("workbooks the same: Noter's own plan export is a plan, other sheets are tables", async () => {
    const plan = await importBytes(toXlsx(starterProject("2026-10-05")), "plan.xlsx");
    expect(plan.format).toBe("mspdi");
    expect(first(plan.doc)[0]!.kind).toBe("project");

    const book = makeWorkbook([{ name: "S", rows: [`<row r="1"><c r="A1" t="inlineStr"><is><t>Fruit</t></is></c></row>`] }]);
    const table = await importBytes(book, "fruit.xlsm");
    expect(table.format).toBeUndefined();
    expect(first(table.doc)[0]!.kind).toBe("table");
  });
});

describe("messages and errors", () => {
  test("the toast says it is a new note, and adds what the reader noted", () => {
    const doc = { version: 3, title: "x", print: {} as never, pages: [] };
    expect(importMessage("a.docx", { doc, notes: [] })).toBe("Opened a.docx as a new note. Save it to keep it.");
    expect(importMessage("a.csv", { doc, notes: ["a.csv has 3 rows; the first 2 were kept", "something else"] })).toBe(
      "Opened a.csv as a new note. Save it to keep it. A.csv has 3 rows; the first 2 were kept. Something else.",
    );
  });

  test("an unknown kind, a broken .docx and a missing file each name the file", async () => {
    await expect(importBytes(utf8("x"), "a.odt")).rejects.toThrow("Could not open a.odt: Noter does not open .odt files.");
    await expect(importBytes(utf8("x"), "bad.docx")).rejects.toThrow("bad.docx is not a Word document (.docx).");
    await expect(importPath("/no/such/dir/gone.pdf")).rejects.toThrow("Could not open gone.pdf");
  });

  test("from a path: read, routed by its extension", async () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-import-"));
    try {
      writeFileSync(join(dir, "Memo.docx"), makeDocx(`<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Memo</w:t></w:r></w:p>`, { styles: `<w:style w:styleId="Title"><w:name w:val="Title"/></w:style>` }));
      const imported = await importPath(join(dir, "Memo.docx"));
      expect(imported.doc.title).toBe("Memo");
      expect((first(imported.doc)[0] as HeadingBlock).level).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
