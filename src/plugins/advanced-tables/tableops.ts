/**
 * Table operations for the advanced-tables plugin (after Obsidian's
 * Advanced Tables): rows and columns in, out and around, sorting,
 * transposing and tidying. Pure: each takes rows and returns new rows
 * (or null when the operation is not possible) and never changes its
 * input. Cell words are compared by their plain text. DOM-free, tested
 * in tableops.test.ts.
 */
import { tableRow } from "../../shared/document";
import { newId } from "../../shared/diagram";
import { plainText } from "../../shared/richtext";
import type { TableCell, TableRow } from "../../shared/types";

export type Rows = readonly TableRow[];

/** The widest row's number of cells. */
export function width(rows: Rows): number {
  return rows.reduce((most, row) => Math.max(most, row.cells.length), 0);
}

export function cellText(cell: TableCell | undefined): string {
  return cell ? plainText(cell.html) : "";
}

/** Where a cell is: its row and column, or null. */
export function locate(rows: Rows, cellId: string | null): { row: number; col: number } | null {
  if (!cellId) return null;
  for (const [row, entry] of rows.entries()) {
    const col = entry.cells.findIndex((cell) => cell.id === cellId);
    if (col !== -1) return { row, col };
  }
  return null;
}

const emptyCell = (): TableCell => ({ id: newId("td"), html: "" });

/** Every row padded with empty cells to the same width (copies). */
export function squared(rows: Rows): TableRow[] {
  const size = width(rows);
  return rows.map((row) => ({ ...row, cells: [...row.cells, ...Array.from({ length: size - row.cells.length }, emptyCell)] }));
}

/** An empty row inserted at `at` (0 puts it first). */
export function insertRow(rows: Rows, at: number): TableRow[] {
  const out = squared(rows);
  out.splice(Math.max(0, Math.min(at, out.length)), 0, tableRow(Array.from({ length: Math.max(1, width(rows)) }, () => "")));
  return out;
}

/** An empty column inserted at `at` in every row. */
export function insertColumn(rows: Rows, at: number): TableRow[] {
  return squared(rows).map((row) => {
    const cells = [...row.cells];
    cells.splice(Math.max(0, Math.min(at, cells.length)), 0, emptyCell());
    return { ...row, cells };
  });
}

/** Drops a row; null for the last one left. */
export function deleteRow(rows: Rows, at: number): TableRow[] | null {
  if (rows.length <= 1 || at < 0 || at >= rows.length) return null;
  return rows.filter((_, index) => index !== at);
}

/** Drops a column; null for the last one left. */
export function deleteColumn(rows: Rows, at: number): TableRow[] | null {
  if (width(rows) <= 1 || at < 0 || at >= width(rows)) return null;
  return squared(rows).map((row) => ({ ...row, cells: row.cells.filter((_, index) => index !== at) }));
}

/** Moves a row by `delta`; a header row neither moves nor is passed. Null when it would leave the table. */
export function moveRow(rows: Rows, at: number, delta: number, header = false): TableRow[] | null {
  const to = at + delta;
  const first = header ? 1 : 0;
  if (at < first || to < first || to >= rows.length) return null;
  const out = [...rows];
  const [row] = out.splice(at, 1);
  out.splice(to, 0, row!);
  return out;
}

/** Moves a column by `delta`. Null when it would leave the table. */
export function moveColumn(rows: Rows, at: number, delta: number): TableRow[] | null {
  const to = at + delta;
  if (at < 0 || to < 0 || to >= width(rows)) return null;
  return squared(rows).map((row) => {
    const cells = [...row.cells];
    const [cell] = cells.splice(at, 1);
    cells.splice(to, 0, cell!);
    return { ...row, cells };
  });
}

/** A number written in a cell: "1,234.5", "$12", "45 %", "-3"; null when it is not one. */
export function parseNumber(text: string): number | null {
  const clean = text.replace(/\s/g, "").replace(/^[$€£¥]|[$€£¥%]$/g, "").replace(/,(?=\d{3}(\D|$))/g, "");
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(clean)) return null;
  return Number(clean);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Compares two cell texts: numbers as numbers, words naturally, empty cells last. */
export function compareCells(a: string, b: string): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  const x = parseNumber(a);
  const y = parseNumber(b);
  if (x !== null && y !== null) return x - y;
  return collator.compare(a, b);
}

/** Sorts the rows by one column (a header row stays first). Stable; empty cells last either way. */
export function sortByColumn(rows: Rows, col: number, options: { descending?: boolean; header?: boolean } = {}): TableRow[] {
  const head = options.header ? rows.slice(0, 1) : [];
  const body = options.header ? rows.slice(1) : [...rows];
  const sign = options.descending ? -1 : 1;
  const sorted = [...body].sort((a, b) => {
    const x = cellText(a.cells[col]);
    const y = cellText(b.cells[col]);
    if (!x || !y) return compareCells(x, y);
    return sign * compareCells(x, y);
  });
  return [...head, ...sorted];
}

/** Rows become columns. */
export function transpose(rows: Rows): TableRow[] {
  const square = squared(rows);
  return Array.from({ length: width(rows) }, (_, col) => ({ id: newId("tr"), cells: square.map((row) => row.cells[col]!) }));
}

const rowKey = (row: TableRow) => JSON.stringify(row.cells.map((cell) => cellText(cell)));

/** Drops rows whose words repeat an earlier row's (the header is never dropped). */
export function dedupeRows(rows: Rows, header = false): TableRow[] {
  const seen = new Set<string>();
  return rows.filter((row, index) => {
    if (header && index === 0) return true;
    const key = rowKey(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Drops rows and columns with no words in them; keeps at least one cell. */
export function removeEmpty(rows: Rows): TableRow[] {
  const square = squared(rows);
  const keepCols = Array.from({ length: width(rows) }, (_, col) => square.some((row) => cellText(row.cells[col]) !== ""));
  let out = square.filter((row) => row.cells.some((cell) => cellText(cell) !== ""));
  out = out.map((row) => ({ ...row, cells: row.cells.filter((_, col) => keepCols[col]) }));
  return out.length && out[0]!.cells.length ? out : [tableRow([""])];
}

/** A cell's markup with no spaces, no-break spaces or line breaks at its ends. */
export function trimHtml(html: string): string {
  const edge = "(?:\\s|&nbsp;|&#160;|\\u00a0|<br\\s*/?>)+";
  return html.replace(new RegExp(`^${edge}`, "i"), "").replace(new RegExp(`${edge}$`, "i"), "");
}

/** Every cell trimmed. */
export function trimCells(rows: Rows): TableRow[] {
  return rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, html: trimHtml(cell.html) })) }));
}

/** Empty cells take the words of the cell above (below the header). */
export function fillDown(rows: Rows, header = false): TableRow[] {
  const out = squared(rows);
  for (let row = header ? 2 : 1; row < out.length; row++) {
    out[row]!.cells = out[row]!.cells.map((cell, col) => (cellText(cell) === "" ? { ...cell, html: out[row - 1]!.cells[col]!.html } : cell));
  }
  return out;
}

/** The numbers in a column (below the header) added up, and how many there were. */
export function columnSum(rows: Rows, col: number, header = false): { sum: number; count: number } {
  let sum = 0;
  let count = 0;
  for (const row of rows.slice(header ? 1 : 0)) {
    const value = parseNumber(cellText(row.cells[col]));
    if (value === null) continue;
    sum += value;
    count += 1;
  }
  // Rounded so 0.1 + 0.2 reads 0.3.
  return { sum: Math.round(sum * 1e9) / 1e9, count };
}

/**
 * Keeps the rows whose cell in `col` (any cell, when `col` is null)
 * matches: contains `query` (case ignored), or matches it as a /regex/.
 * `keep: false` removes the matching rows instead. The header stays.
 */
export function filterRows(rows: Rows, col: number | null, query: string, options: { keep?: boolean; header?: boolean } = {}): TableRow[] {
  const keep = options.keep ?? true;
  const regex = /^\/(.+)\/([a-z]*)$/.exec(query.trim());
  let test: (text: string) => boolean;
  if (regex) {
    const pattern = new RegExp(regex[1]!, regex[2]!.replace(/[gy]/g, ""));
    test = (text) => pattern.test(text);
  } else {
    const needle = query.toLowerCase();
    test = (text) => text.toLowerCase().includes(needle);
  }
  const start = options.header ? 1 : 0;
  const head = rows.slice(0, start).map((row) => ({ ...row, cells: [...row.cells] }));
  const body = rows.slice(start).filter((row) => {
    const texts = col === null ? row.cells.map(cellText) : [cellText(row.cells[col])];
    return texts.some(test) === keep;
  });
  return [...head, ...body.map((row) => ({ ...row, cells: [...row.cells] }))];
}

/**
 * Splits column `col` at `separator` into as many columns as the most
 * pieces any cell has; the header's cell is split the same way (or named
 * "<name> 2", "<name> 3" when it does not split). Pieces are trimmed.
 */
export function splitColumn(rows: Rows, col: number, separator: string, header = false): TableRow[] | null {
  if (!separator) return null;
  const pieces = rows.map((row) => cellText(row.cells[col]).split(separator).map((piece) => piece.trim()));
  const most = Math.max(...pieces.slice(header ? 1 : 0).map((list) => list.length), 1);
  if (most < 2) return null;
  return squared(rows).map((row, index) => {
    let parts = pieces[index]!;
    if (header && index === 0 && parts.length < most) parts = [parts.join(separator), ...Array.from({ length: most - 1 }, (_, i) => `${parts.join(separator)} ${i + 2}`)];
    const made = Array.from({ length: most }, (_, i) => ({ id: newId("td"), html: escapeCell(parts[i] ?? "") }));
    const cells = [...row.cells];
    cells.splice(col, 1, ...made);
    return { ...row, cells };
  });
}

/** Joins column `col` and the one after it with `joiner` (their words; formatting is dropped). */
export function mergeColumns(rows: Rows, col: number, joiner: string): TableRow[] | null {
  if (col + 1 >= width(rows)) return null;
  return squared(rows).map((row) => {
    const left = cellText(row.cells[col]);
    const right = cellText(row.cells[col + 1]);
    const text = left && right ? `${left}${joiner}${right}` : left || right;
    const cells = [...row.cells];
    cells.splice(col, 2, { id: row.cells[col]!.id, html: escapeCell(text) });
    return { ...row, cells };
  });
}

function escapeCell(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
