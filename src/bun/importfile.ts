import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { projectDoc } from "../plugins/planner/planblock";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { paragraph } from "../shared/document";import { projectFromRows } from "../plugins/planner/project";
import { escapeHtml } from "../shared/richtext";
import type { NoterDoc, SaveFormat } from "../shared/types";
import { noteOf, stemOf } from "./importcommon";
import { readDocx } from "./importdocx";
import { pdfTextToDoc, readPdf, splitPdftotext } from "./importpdf";
import { readRtf } from "./importrtf";
import { csvIsPlan, csvRows, readCsv, readTaskSheet, readXlsx, workbookIsPlan } from "./importsheet";

/**
 * Opening a document Noter did not write — Word (.docx, .doc), RTF,
 * PDF, CSV and Excel — as a new note.
 *
 * This is the one place that knows which extension goes to which reader
 * and that runs programs outside the app; the readers themselves
 * (importdocx, importrtf, importpdf, importsheet) are pure functions of
 * a file's bytes. Outside programs are only ever a help:
 *
 *   .doc  LibreOffice (`soffice --convert-to docx`), else `catdoc`, else an error naming them
 *   .rtf  the built-in reader, LibreOffice when that finds nothing
 *   .pdf  `pdftotext`, else the built-in reader
 *
 * A CSV or a workbook whose columns are a task list still opens as a plan.
 */

export const DOCUMENT_EXTENSIONS = [".docx", ".doc", ".rtf", ".pdf"];
export const TABLE_EXTENSIONS = [".csv", ".tsv", ".xlsx", ".xlsm"];

/** Whether a file opens through here (by its name). */
export function isImportable(name: string): boolean {
  const ext = extname(name).toLowerCase();
  return DOCUMENT_EXTENSIONS.includes(ext) || TABLE_EXTENSIONS.includes(ext);
}

export interface Imported {
  doc: NoterDoc;
  /** "mspdi" when the file turned out to be a plan. */
  format?: SaveFormat;
  /** Things worth saying: a table cut short, pictures left out, the tool that read it. */
  notes: string[];
}

/* ------------------------------------------------------------------ *
 * Outside programs (replaceable, for tests)
 * ------------------------------------------------------------------ */

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface ImportTools {
  /** The full path of a program, or null when it is not installed. */
  which(program: string): string | null;
  run(command: string[], timeoutMs: number): Promise<RunResult>;
}

const LIBREOFFICE_PATHS = [
  "/Applications/LibreOffice.app/Contents/MacOS/soffice",
  "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
  "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
];

export const systemTools: ImportTools = {
  which(program) {
    const found = Bun.which(program);
    if (found) return found;
    if (program === "soffice") return LIBREOFFICE_PATHS.find((path) => existsSync(path)) ?? null;
    return null;
  },
  async run(command, timeoutMs) {
    try {
      const child = Bun.spawn(command, { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
      const timer = setTimeout(() => child.kill(), timeoutMs);
      try {
        const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
        return { code, stdout, stderr };
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      return { code: -1, stdout: "", stderr: error instanceof Error ? error.message : String(error) };
    }
  },
};

let tools: ImportTools = systemTools;

/** Swaps the outside programs (tests); with no argument, the real ones again. */
export function useImportTools(replacement?: ImportTools): void {
  tools = replacement ?? systemTools;
}

const CONVERT_TIMEOUT = 90_000;

function libreOffice(): string | null {
  return tools.which("soffice") ?? tools.which("libreoffice");
}

/** Has LibreOffice turn a file into a .docx; null when it is missing or fails. */
async function convertToDocx(path: string): Promise<Uint8Array | null> {
  const soffice = libreOffice();
  if (!soffice) return null;
  const out = mkdtempSync(join(tmpdir(), "noter-lo-"));
  try {
    // Its own profile, so a LibreOffice already open does not block it.
    const profile = `file://${join(out, "profile").replace(/\\/g, "/")}`;
    const result = await tools.run([soffice, `-env:UserInstallation=${profile}`, "--headless", "--convert-to", "docx", "--outdir", out, path], CONVERT_TIMEOUT);
    const target = join(out, `${stemOf(basename(path))}.docx`);
    if (result.code !== 0 || !existsSync(target)) return null;
    return new Uint8Array(readFileSync(target));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** Runs `fn` on the bytes written to a scratch file under the file's own name. */
async function withScratch<T>(bytes: Uint8Array, name: string, fn: (path: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "noter-import-"));
  const path = join(dir, basename(name) || "document");
  try {
    writeFileSync(path, bytes);
    return await fn(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Plain text as a note, a paragraph per line. */
function textNote(text: string, name: string): NoterDoc {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return noteOf(name, lines.map((line) => paragraph(escapeHtml(line))));
}

function startsWith(bytes: Uint8Array, text: string): boolean {
  for (let i = 0; i < text.length; i += 1) if (bytes[i] !== text.charCodeAt(i)) return false;
  return true;
}

function blank(doc: NoterDoc): boolean {
  return doc.pages.every((page) => page.blocks.every((block) => block.kind === "paragraph" && !block.html.trim()));
}

/* ------------------------------------------------------------------ *
 * Per format
 * ------------------------------------------------------------------ */

async function importDoc(bytes: Uint8Array, name: string, notes: string[]): Promise<NoterDoc> {
  // Often a .doc is really RTF or a .docx under the old name.
  if (startsWith(bytes, "{\\rtf")) return readRtf(bytes, name, notes);
  if (startsWith(bytes, "PK")) return readDocx(bytes, name, notes);
  return withScratch(bytes, name, async (path) => {
    const docx = await convertToDocx(path);
    if (docx) return readDocx(docx, name, notes);
    const catdoc = tools.which("catdoc");
    if (catdoc) {
      const result = await tools.run([catdoc, "-w", "-d", "utf-8", path], 30_000);
      if (result.code === 0 && result.stdout.trim()) {
        notes.push("read as plain text (install LibreOffice to keep headings, lists and tables)");
        return textNote(result.stdout, name);
      }
    }
    throw new Error(
      libreOffice() || catdoc
        ? `${name} could not be read: it may be damaged or protected.`
        : "Opening old Word files (.doc) needs LibreOffice or catdoc installed. Install one of them, or save the file as .docx.",
    );
  });
}

async function importRtf(bytes: Uint8Array, name: string, notes: string[]): Promise<NoterDoc> {
  let doc: NoterDoc | null = null;
  let problem: unknown = null;
  try {
    doc = readRtf(bytes, name, notes);
  } catch (error) {
    problem = error;
  }
  if (doc && !blank(doc)) return doc;
  // The built-in reader found nothing: LibreOffice reads more of RTF.
  const converted = await withScratch(bytes, name, convertToDocx);
  if (converted) return readDocx(converted, name, notes);
  if (doc) return doc;
  throw problem instanceof Error ? problem : new Error(`${name} could not be read.`);
}

async function importPdf(bytes: Uint8Array, name: string, notes: string[]): Promise<NoterDoc> {
  const pdftotext = tools.which("pdftotext");
  if (pdftotext) {
    const result = await withScratch(bytes, name, (path) => tools.run([pdftotext, "-enc", "UTF-8", path, "-"], 60_000));
    if (result.code === 0 && result.stdout.trim()) return pdfTextToDoc(splitPdftotext(result.stdout), name);
  }
  return readPdf(bytes, name);
}

function importCsv(bytes: Uint8Array, name: string, notes: string[]): { doc: NoterDoc; format?: SaveFormat } {
  if (csvIsPlan(bytes)) return { doc: projectDoc(projectFromRows(csvRows(bytes), stemOf(name))), format: "mspdi" };
  return { doc: readCsv(bytes, name, notes) };
}

function importWorkbook(bytes: Uint8Array, name: string, notes: string[]): { doc: NoterDoc; format?: SaveFormat } {
  if (workbookIsPlan(bytes, name)) {
    const sheet = readTaskSheet(bytes, name);
    return { doc: projectDoc(projectFromRows(sheet.rows, stemOf(name), sheet.levels)), format: "mspdi" };
  }
  return { doc: readXlsx(bytes, name, notes) };
}

/**
 * A file's bytes as a note. Throws with a message fit to show (it names
 * the file) when the file cannot be read.
 */
export async function importBytes(bytes: Uint8Array, name: string): Promise<Imported> {
  const ext = extname(name).toLowerCase();
  const notes: string[] = [];
  try {
    switch (ext) {
      case ".docx":
        return { doc: readDocx(bytes, name, notes), notes };
      case ".doc":
        return { doc: await importDoc(bytes, name, notes), notes };
      case ".rtf":
        return { doc: await importRtf(bytes, name, notes), notes };
      case ".pdf":
        return { doc: await importPdf(bytes, name, notes), notes };
      case ".csv":
        return { ...importCsv(bytes, name, notes), notes };
      case ".tsv":
        // A table, never a plan (as the Rust reader has it).
        return { doc: readCsv(bytes, name, notes), notes };
      case ".xlsx":
      case ".xlsm":
        return { ...importWorkbook(bytes, name, notes), notes };
      default:
        throw new Error(`Noter does not open ${ext || "files without an extension"} files.`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.includes(name) ? message : `Could not open ${name}: ${message}`);
  }
}

/** The same from a path. */
export function importPath(path: string): Promise<Imported> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(path));
  } catch (error) {
    return Promise.reject(new Error(`Could not open ${basename(path)}: ${error instanceof Error ? error.message : String(error)}`));
  }
  return importBytes(bytes, basename(path));
}

/** The toast after an import: what opened, and anything worth knowing. */
export function importMessage(name: string, imported: Imported): string {
  const opened = imported.format === "mspdi" ? `Opened ${name} as a plan.` : `Opened ${name} as a new note. Save it to keep it.`;
  return imported.notes.length ? `${opened} ${imported.notes.map((note) => note[0]!.toUpperCase() + note.slice(1)).join(". ")}.` : opened;
}
