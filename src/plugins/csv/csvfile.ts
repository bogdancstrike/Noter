/**
 * A CSV file as a note and back, for the csv plugin's file type: whether
 * the first row is a header (as Python's csv.Sniffer guesses it), the
 * table a CSV file is written from, the text written (the delimiter,
 * byte order mark and line ends it came with), and a base's rows.
 * Pure, DOM-free; tested in csvfile.test.ts.
 */
import { runBase } from "../../shared/bases";
import { plainText } from "../../shared/richtext";
import type { BaseBlock, Block, NoterDoc, TableBlock } from "../../shared/types";
import type { Rows } from "./csv";

const NUMBER = /^[-+]?(\d{1,3}([,.\s]\d{3})*|\d+)([.,]\d+)?%?$/;
const DATE = /^\d{4}-\d{2}-\d{2}([T ][\d:.]+Z?)?$|^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/;

function kindOf(value: string): "number" | "date" | "text" | "empty" {
  const text = value.trim();
  if (!text) return "empty";
  if (NUMBER.test(text)) return "number";
  if (DATE.test(text)) return "date";
  return "text";
}

/**
 * Whether the first row names the columns: its cells are all there and
 * different, and the columns below them vote — a column of numbers or
 * dates under a word, or of texts all one length under a name of another
 * length, says "header"; a column like its first cell says "data".
 */
export function looksLikeHeader(rows: Rows): boolean {
  if (rows.length < 2) return false;
  const head = rows[0]!.map((cell) => cell.trim());
  if (head.some((cell) => !cell) || new Set(head.map((cell) => cell.toLowerCase())).size !== head.length) return false;
  if (head.some((cell) => kindOf(cell) !== "text")) return false;
  const body = rows.slice(1, 51);
  let votes = 0;
  head.forEach((name, col) => {
    const cells = body.map((row) => (row[col] ?? "").trim()).filter(Boolean);
    if (!cells.length) return;
    const kinds = new Set(cells.map(kindOf));
    if (kinds.size === 1 && !kinds.has("text")) {
      votes += 1; // numbers or dates under a word
      return;
    }
    const lengths = new Set(cells.map((cell) => cell.length));
    if (lengths.size === 1) votes += lengths.has(name.length) ? -1 : 1;
    else if (cells.some((cell) => cell.toLowerCase() === name.toLowerCase())) votes -= 1;
  });
  // Text columns of every length vote neither way: a row of distinct words over text is a header.
  return votes >= 0;
}

/** A table's cells as plain text, row by row. */
export function tableRows(block: TableBlock): Rows {
  return block.rows.map((row) => row.cells.map((cell) => plainText(cell.html)));
}

/** The note's first table (the one a CSV file is written from), or null. */
export function firstTable(doc: NoterDoc): TableBlock | null {
  for (const page of doc.pages) for (const block of page.blocks) if (block.kind === "table") return block;
  return null;
}

/** How many tables the note has (a CSV holds one). */
export function tableCount(doc: NoterDoc): number {
  return doc.pages.reduce((count, page) => count + page.blocks.filter((block: Block) => block.kind === "table").length, 0);
}

export interface CsvStyle {
  delimiter?: string;
  /** Starts with a UTF-8 byte order mark (Excel reads accents right with one). */
  bom?: boolean;
  /** Windows line ends. */
  crlf?: boolean;
}

function quote(value: string, delimiter: string): string {
  return /["\r\n]/.test(value) || value.includes(delimiter) || /^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Rows as CSV text in a style (RFC 4180 quoting, the line end after every row). */
export function csvText(rows: Rows, style: CsvStyle = {}): string {
  const delimiter = style.delimiter || ",";
  const end = style.crlf ? "\r\n" : "\n";
  const body = rows.map((row) => row.map((value) => quote(value, delimiter)).join(delimiter)).join(end);
  return `${style.bom ? "\uFEFF" : ""}${body}${rows.length ? end : ""}`;
}

/** A base's rows as a table: the title, then a column per property shown. */
export function baseRows(doc: NoterDoc, base: BaseBlock, hostPageId: string | null): Rows {
  const result = runBase(doc, base, { hostPageId });
  const seen = new Set<string>();
  const rows: Rows = [["Title", ...result.columns.map((column) => column.label)]];
  for (const group of result.groups) {
    for (const row of group.rows) {
      if (seen.has(row.pageId)) continue;
      seen.add(row.pageId);
      rows.push([row.title, ...row.cells]);
    }
  }
  return rows;
}

/** The style a CSV file was read in, from what the back end's reader found out (`meta`). */
export function styleOf(meta: Record<string, unknown>, extension = ".csv"): CsvStyle {
  const delimiter = typeof meta.delimiter === "string" && meta.delimiter ? meta.delimiter : extension === ".tsv" ? "\t" : ",";
  return { delimiter, bom: meta.bom === true, crlf: meta.crlf === true };
}
