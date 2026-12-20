import { heading, table, tableRow } from "../shared/document";
import { parseCsv } from "../plugins/planner/project";
import { escapeHtml } from "../shared/richtext";
import { readSheets, readWorkbook, type Sheet } from "../shared/xlsxread";
import type { Block, NoterDoc } from "../shared/types";
import { blocksFromNative, noteOf } from "./importcommon";
import { nativeFormat, tryNative, unpackRows } from "./native";
import { unzip } from "./zip";

/**
 * A CSV file or an Excel workbook (.xlsx, .xlsm) as a note: a table per
 * sheet, the first row as its header, with the sheet's name as a heading
 * above it when there are several.
 *
 * A sheet that is a task list — the columns a plan has — is still a
 * plan: `looksLikePlan` is how importfile.ts tells, and such a file goes
 * to the plan reader (projectfiles.ts) as it always did.
 *
 * Each reader runs in native code (native/src/importsheet.rs) when the
 * module is there, with the same answer; the `…Script` versions are the
 * readers in script, used without it and held to it by the tests.
 */

/** Rows past this are left out of a table (and the reader told). */
export const MAX_ROWS = 2000;
/** Columns past this are left out too. */
export const MAX_COLUMNS = 100;

function header(rows: string[][]): string[] {
  return (rows[0] ?? []).map((cell) => cell.trim().toLowerCase());
}

/**
 * Whether a sheet is a task list the plan reader should take: a name
 * column, and a column only a plan has (duration, predecessors, WBS,
 * outline level, % complete, resources) or both a start and a finish.
 * The column names are the ones `projectFromRows` (shared/project.ts) reads.
 */
export function looksLikePlan(rows: string[][]): boolean {
  if (rows.length < 2) return false;
  const head = header(rows);
  const has = (...names: string[]) => head.some((cell) => names.includes(cell));
  if (!has("name", "task name", "task", "nume", "activitate")) return false;
  if (has("duration", "duration (days)", "durata", "durată", "predecessors", "predecesori", "depends on", "wbs", "outline number", "outline level", "level", "nivel", "% complete", "percent complete", "resource names", "resources", "resurse")) return true;
  return has("start", "start date", "inceput", "început") && has("finish", "end", "finish date", "end date", "sfarsit", "sfârșit");
}

function tableOf(rows: string[][], label: string, notes: string[]): Block {
  let body = rows;
  if (body.length > MAX_ROWS) {
    notes.push(`${label} has ${body.length.toLocaleString("en")} rows; the first ${MAX_ROWS.toLocaleString("en")} were kept`);
    body = body.slice(0, MAX_ROWS);
  }
  let width = Math.max(1, ...body.map((row) => row.length));
  if (width > MAX_COLUMNS) {
    notes.push(`${label} has ${width} columns; the first ${MAX_COLUMNS} were kept`);
    width = MAX_COLUMNS;
  }
  const block = table(0, 0, "grid");
  block.rows = body.map((row) => tableRow(Array.from({ length: width }, (_, i) => escapeHtml(row[i] ?? "").replace(/\r?\n/g, "<br>"))));
  return block;
}

function decodeText(bytes: Uint8Array): string {
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/^﻿/, "");
  // Not UTF-8 (Excel's "CSV" on Windows is the ANSI code page): read it as that.
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(bytes) : utf8;
}

/** The rows of a CSV file. */
export function csvRows(bytes: Uint8Array): string[][] {
  const native = nativeFormat("csvRows");
  return native ? unpackRows(native(bytes)) : csvRowsScript(bytes);
}

export function csvRowsScript(bytes: Uint8Array): string[][] {
  return parseCsv(decodeText(bytes));
}

/** Whether a CSV file is a task list the plan reader should take (`looksLikePlan` of its rows). */
export function csvIsPlan(bytes: Uint8Array): boolean {
  const native = nativeFormat("csvIsPlan");
  return native ? native(bytes) : looksLikePlan(csvRowsScript(bytes));
}

/** A CSV file as a note holding one table. */
export function readCsv(bytes: Uint8Array, name: string, notes: string[] = []): NoterDoc {
  const native = nativeFormat("csvImport");
  if (!native) return readCsvScript(bytes, name, notes);
  const out = blocksFromNative(native(bytes, name));
  notes.push(...out.notes);
  return noteOf(name, out.blocks);
}

export function readCsvScript(bytes: Uint8Array, name: string, notes: string[] = []): NoterDoc {
  const rows = csvRowsScript(bytes);
  return noteOf(name, rows.length ? [tableOf(rows, name, notes)] : []);
}

/** A workbook's XML parts, out of the zip. */
export function workbookParts(bytes: Uint8Array, name: string): Map<string, string> {
  let entries: Map<string, Uint8Array>;
  try {
    entries = unzip(bytes);
  } catch {
    throw new Error(`${name} is not an Excel workbook (.xlsx).`);
  }
  const decoder = new TextDecoder();
  const parts = new Map<string, string>();
  for (const [part, data] of entries) if (part.endsWith(".xml") || part.endsWith(".rels")) parts.set(part, decoder.decode(data));
  return parts;
}

/** Whether a workbook's task sheet (the one the plan reader would take) is a plan. */
export function workbookIsPlan(bytes: Uint8Array, name: string): boolean {
  const native = nativeFormat("xlsxIsPlan");
  const answer = native ? tryNative(() => native(bytes, name)) : null;
  return answer ?? workbookIsPlanScript(bytes, name);
}

export function workbookIsPlanScript(bytes: Uint8Array, name: string): boolean {
  try {
    return looksLikePlan(readWorkbook(workbookParts(bytes, name)).rows);
  } catch {
    return false;
  }
}

/** The task sheet of a workbook (`readWorkbook`), the one a plan is read from. */
export function readTaskSheet(bytes: Uint8Array, name: string): Sheet {
  const native = nativeFormat("xlsxSheets");
  const json = native ? tryNative(() => native(bytes, name, true)) : null;
  return json ? (JSON.parse(json) as Sheet[])[0]! : readWorkbook(workbookParts(bytes, name));
}

/** A workbook as a note: a table per sheet that has anything in it. */
export function readXlsx(bytes: Uint8Array, name: string, notes: string[] = []): NoterDoc {
  const native = nativeFormat("xlsxImport");
  const json = native ? tryNative(() => native(bytes, name)) : null;
  if (json === null) return readXlsxScript(bytes, name, notes);
  const out = blocksFromNative(json);
  notes.push(...out.notes);
  return noteOf(name, out.blocks);
}

export function readXlsxScript(bytes: Uint8Array, name: string, notes: string[] = []): NoterDoc {
  const sheets: Sheet[] = readSheets(workbookParts(bytes, name)).filter((sheet) => sheet.rows.length);
  const blocks: Block[] = [];
  for (const sheet of sheets) {
    if (sheets.length > 1) blocks.push(heading(escapeHtml(sheet.name), 2));
    blocks.push(tableOf(sheet.rows, sheets.length > 1 ? `Sheet ${sheet.name}` : name, notes));
  }
  return noteOf(name, blocks);
}
