/**
 * Opening Word, RTF, PDF, CSV and Excel files through the Bun side's
 * RPC handlers (bun/index.ts), the way File › Open and a drop call them.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realBun } from "../../test/fakes/backend";
import { dialogs } from "../../test/fakes/electrobun-bun";
import { makeDocx } from "../../test/helpers/importfixtures";
import { projectToCsv, starterProject } from "../plugins/planner/project";
import { useImportTools } from "./importfile";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let call: Record<string, (params?: any) => any>;
let scratch: string;

beforeAll(async () => {
  call = (await realBun()).handlers.requests as never;
  scratch = mkdtempSync(join(tmpdir(), "noter-import-rpc-"));
  // No outside programs: what is tested is the app's own readers.
  useImportTools({ which: () => null, run: async () => ({ code: 127, stdout: "", stderr: "" }) });
});
afterAll(() => {
  useImportTools();
  rmSync(scratch, { recursive: true, force: true });
});
afterEach(() => dialogs.reset());

function write(name: string, data: string | Uint8Array): string {
  const path = join(scratch, name);
  writeFileSync(path, data);
  return path;
}

const docx = () => makeDocx(`<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>From Word</w:t></w:r></w:p>`);

describe("File › Open", () => {
  test("the panel offers the new kinds next to notes and plans", async () => {
    dialogs.open.push([""]);
    await call.openFiles({});
    const filter = String((dialogs.calls[0]!.options as { allowedFileTypes: string }).allowedFileTypes);
    for (const ext of ["docx", "doc", "rtf", "pdf", "csv", "xlsx", "xlsm", "md", "noter.html", "mpp"]) expect(filter).toContain(ext);
    // The app's own extension, `.noter` (row 100).
    expect(filter.split(",")).toContain("*.noter");
  });

  test("a .docx opens as a new note with no path, titled after the file", async () => {
    const result = await call.openFile({ path: write("Quarterly.docx", docx()) });
    expect(result).toMatchObject({ cancelled: false, path: null, message: "Opened Quarterly.docx as a new note. Save it to keep it." });
    expect(result.format).toBeUndefined();
    expect(result.doc.title).toBe("Quarterly");
    expect(result.doc.pages[0].blocks[0]).toMatchObject({ kind: "paragraph", html: "<b>From Word</b>" });
  });

  test("several at once: each that reads opens; one that does not is named with why", async () => {
    dialogs.open.push([
      write("a.rtf", "{\\rtf1\\ansi Hello\\par}"),
      write("table.csv", "City,Country\nParis,France\n"),
      write("old.doc", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3])),
    ]);
    const result = await call.openFiles({});
    expect(result.opened.map((o: { doc: { title: string } }) => o.doc.title)).toEqual(["a", "table"]);
    expect(result.opened.every((o: { path: string | null }) => o.path === null)).toBe(true);
    expect(result.message).toContain("Opened 2 notes");
    expect(result.message).toContain("could not read old.doc (Could not open old.doc: Opening old Word files (.doc) needs LibreOffice or catdoc installed");
  });

  test("one file through the panel gets the import's own message, cut-short tables included", async () => {
    const rows = ["n", ...Array.from({ length: 2003 }, (_, i) => String(i))].join("\n");
    dialogs.open.push([write("big.csv", rows)]);
    const result = await call.openFiles({});
    expect(result.message).toBe("Opened big.csv as a new note. Save it to keep it. Big.csv has 2,004 rows; the first 2,000 were kept.");
    expect(result.opened[0].doc.pages[0].blocks[0].rows).toHaveLength(2000);
  });

  test("a plan-shaped CSV still opens as a plan", async () => {
    const result = await call.openFile({ path: write("plan.csv", projectToCsv(starterProject("2026-10-05"))) });
    expect(result).toMatchObject({ cancelled: false, path: null, format: "mspdi", message: "Opened plan.csv as a plan." });
    expect(result.doc.pages[0].blocks[0].kind).toBe("project");
  });

  test("an unreadable file is an error naming it", async () => {
    const result = await call.openFile({ path: write("broken.pdf", "not a pdf") });
    expect(result).toMatchObject({ cancelled: true, doc: null, message: "Could not open broken.pdf: This is not a PDF file." });
  });

  test("the Project file entry stays plan-only: a table CSV is read as a plan there", async () => {
    const result = await call.openProject({ path: write("cities.csv", "Name,Country\nParis,France\n") });
    expect(result.cancelled).toBe(false);
    expect(result.format).toBe("mspdi");
    expect(result.doc.pages[0].blocks[0].kind).toBe("project");
  });
});

describe("a document dropped on the window", () => {
  test("arrives as bytes and opens as a new note", async () => {
    const result = await call.openDocument({ bytes: Buffer.from(docx()).toString("base64"), name: "Dropped.docx" });
    expect(result).toMatchObject({ cancelled: false, path: null, message: "Opened Dropped.docx as a new note. Save it to keep it." });
    expect(result.doc.title).toBe("Dropped");
  });

  test("a task list dropped is a plan; garbage is an error that names the file", async () => {
    const plan = await call.openDocument({ bytes: Buffer.from(projectToCsv(starterProject("2026-10-05"))).toString("base64"), name: "p.csv" });
    expect(plan.format).toBe("mspdi");
    const bad = await call.openDocument({ bytes: Buffer.from("junk").toString("base64"), name: "junk.xlsx" });
    expect(bad).toMatchObject({ cancelled: true, doc: null, message: "junk.xlsx is not an Excel workbook (.xlsx)." });
  });
});
