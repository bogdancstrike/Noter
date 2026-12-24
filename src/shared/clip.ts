import { blockMarkup, pageMarkup } from "./blocks";
import { blockSummary, copyBlocks, list, listItem, table } from "./document";
import { newId } from "./diagram";
import { escapeHtml, fromPlainText, plainText } from "./richtext";
import type {
  Block,
  DocPage,
  ListBlock,
  ListItem,
  ListStyle,
  TableBlock,
  TableCell,
  TableRow,
  TableStyle,
} from "./types";

/* ------------------------------------------------------------------ *
 * What is on the clipboard, and what it turns into where it lands.
 *
 * A clip is one of five things: whole blocks, full rows of a table,
 * full columns of one, items of a list, or a whole page. Each keeps its
 * own shape while it is held, and is only turned into something else
 * at the moment it is pasted or dropped — rows into a list become
 * items, items into a table become rows, a column dropped between two
 * paragraphs becomes a table of its own. The same conversions serve
 * the keyboard, the block menu and drag-and-drop, which is why they
 * live here, apart from any of them, and why none of this touches the
 * DOM.
 *
 * Everything handed out is a fresh copy with fresh ids, so one clip
 * can be pasted as often as one likes.
 * ------------------------------------------------------------------ */

export type Clip =
  | { kind: "blocks"; blocks: Block[] }
  | { kind: "rows"; rows: TableRow[]; header: boolean; style: TableStyle }
  | { kind: "columns"; columns: TableCell[][]; header: boolean; style: TableStyle }
  | { kind: "items"; items: ListItem[]; style: ListStyle }
  | { kind: "page"; page: DocPage };

function detach<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** How a toast or a menu names what is held: "2 rows", "the page". */
export function clipLabel(clip: Clip): string {
  const count = (n: number, one: string, many: string) => (n === 1 ? `the ${one}` : `${n} ${many}`);
  switch (clip.kind) {
    case "blocks":
      return clip.blocks.length === 1 ? "the block" : `${clip.blocks.length} blocks`;
    case "rows":
      return count(clip.rows.length, "row", "rows");
    case "columns":
      return count(clip.columns.length, "column", "columns");
    case "items":
      return count(clip.items.length, "item", "items");
    case "page":
      return "the page";
  }
}

/* ------------------------------------------------------------------ *
 * Taking a clip
 * ------------------------------------------------------------------ */

export function clipOfBlocks(blocks: Block[]): Clip {
  return { kind: "blocks", blocks: detach(blocks) };
}

export function clipOfPage(page: DocPage): Clip {
  return { kind: "page", page: detach(page) };
}

/** Rows `from` to `to` inclusive. The header travels as a header. */
export function clipOfRows(block: TableBlock, from: number, to: number): Clip {
  const [a, b] = ordered(from, to);
  return {
    kind: "rows",
    rows: detach(block.rows.slice(a, b + 1)),
    header: block.header && a === 0,
    style: block.style,
  };
}

/** Columns `from` to `to` inclusive, each as its cells from the top down. */
export function clipOfColumns(block: TableBlock, from: number, to: number): Clip {
  const [a, b] = ordered(from, to);
  const columns: TableCell[][] = [];
  for (let c = a; c <= b; c += 1) {
    columns.push(block.rows.map((row) => detach(row.cells[c] ?? { id: "", html: "" })));
  }
  return { kind: "columns", columns, header: block.header, style: block.style };
}

export function clipOfItems(block: ListBlock, from: number, to: number): Clip {
  const [a, b] = ordered(from, to);
  return { kind: "items", items: detach(block.items.slice(a, b + 1)), style: block.style };
}

function ordered(a: number, b: number): [number, number] {
  return a <= b ? [a, b] : [b, a];
}

/* ------------------------------------------------------------------ *
 * Turning a clip into what the target holds
 * ------------------------------------------------------------------ */

function cell(html: string): TableCell {
  return { id: newId("td"), html };
}

function row(cells: string[]): TableRow {
  return { id: newId("tr"), cells: cells.map(cell) };
}

/** What a block reads as on one line of a table or a list. */
function blockLine(block: Block): string {
  switch (block.kind) {
    case "heading":
    case "paragraph":
    case "quote":
      return block.html;
    case "code":
      return fromPlainText(block.text);
    default:
      return escapeHtml(blockSummary(block));
  }
}

/** Blocks as table rows: a table gives its rows, a list its items, text a line each. */
function rowsOfBlocks(blocks: Block[]): TableRow[] {
  const rows: TableRow[] = [];
  for (const block of blocks) {
    if (block.kind === "table") {
      for (const source of block.rows) rows.push(row(source.cells.map((entry) => entry.html)));
    } else if (block.kind === "list") {
      for (const item of block.items) rows.push(row([item.html]));
    } else if (block.kind !== "divider") {
      const line = blockLine(block);
      if (plainText(line)) rows.push(row([line]));
    }
  }
  return rows;
}

/** Transposes columns into rows. Short columns are padded with blanks. */
function rowsOfColumns(columns: TableCell[][]): TableRow[] {
  const height = Math.max(0, ...columns.map((column) => column.length));
  return Array.from({ length: height }, (_, r) =>
    row(columns.map((column) => column[r]?.html ?? "")),
  );
}

/** As table rows, whatever the clip is. */
export function clipRows(clip: Clip): TableRow[] {
  switch (clip.kind) {
    case "rows":
      return clip.rows.map((source) => row(source.cells.map((entry) => entry.html)));
    case "columns":
      return rowsOfColumns(clip.columns);
    case "items":
      return clip.items.map((item) => row([item.html]));
    case "blocks":
      return rowsOfBlocks(clip.blocks);
    case "page":
      return rowsOfBlocks(clip.page.blocks);
  }
}

/** As table columns, each from the top down. Only a column clip has any shape to keep. */
export function clipColumns(clip: Clip): TableCell[][] {
  if (clip.kind === "columns") return clip.columns.map((column) => column.map((entry) => cell(entry.html)));
  // Anything else goes in as a single column, a row of it per line.
  return [clipRows(clip).map((source) => cell(joinCells(source.cells)))];
}

/** A row's cells run together on one line, for a list item. */
function joinCells(cells: TableCell[]): string {
  return cells
    .map((entry) => entry.html)
    .filter((html) => plainText(html))
    .join(" — ");
}

function itemsOfBlocks(blocks: Block[]): ListItem[] {
  const items: ListItem[] = [];
  for (const block of blocks) {
    if (block.kind === "list") {
      for (const item of block.items) items.push({ ...listItem(item.html, item.indent), done: item.done });
    } else if (block.kind === "table") {
      for (const source of block.rows) {
        const line = joinCells(source.cells);
        if (line) items.push(listItem(line));
      }
    } else if (block.kind !== "divider") {
      const line = blockLine(block);
      if (plainText(line)) items.push(listItem(line));
    }
  }
  return items;
}

/** As list items: a row becomes one item, a column one item per cell. */
export function clipItems(clip: Clip): ListItem[] {
  switch (clip.kind) {
    case "items":
      return clip.items.map((item) => ({ ...listItem(item.html, item.indent), done: item.done }));
    case "rows":
      return clip.rows.map((source) => joinCells(source.cells)).filter(Boolean).map((html) => listItem(html));
    case "columns":
      return clip.columns
        .flat()
        .map((entry) => entry.html)
        .filter((html) => plainText(html))
        .map((html) => listItem(html));
    case "blocks":
      return itemsOfBlocks(clip.blocks);
    case "page":
      return itemsOfBlocks(clip.page.blocks);
  }
}

/** As blocks of their own: rows and columns make a table, items a list. */
export function clipBlocks(clip: Clip): Block[] {
  switch (clip.kind) {
    case "blocks":
      return copyBlocks(clip.blocks);
    case "page":
      return copyBlocks(clip.page.blocks);
    case "items": {
      const block = list(clip.style, []);
      block.items = clipItems(clip);
      return [block];
    }
    case "rows":
    case "columns": {
      const block = table(0, 0, clip.style);
      block.rows = padRows(clipRows(clip));
      block.header = clip.header;
      return [block];
    }
  }
}

/* ------------------------------------------------------------------ *
 * Changing a table
 * ------------------------------------------------------------------ */

export function tableWidth(block: TableBlock): number {
  return Math.max(0, ...block.rows.map((entry) => entry.cells.length));
}

/** Evens out the rows so every one has as many cells as the widest. */
function padRows(rows: TableRow[], width = 0): TableRow[] {
  const wide = Math.max(width, ...rows.map((entry) => entry.cells.length));
  for (const entry of rows) while (entry.cells.length < wide) entry.cells.push(cell(""));
  return rows;
}

/**
 * Puts rows in at `at`. A row wider than the table widens the table,
 * and a narrower one is padded, so the grid stays a grid.
 */
export function insertRows(block: TableBlock, at: number, rows: TableRow[]): void {
  if (!rows.length) return;
  const width = Math.max(tableWidth(block), ...rows.map((entry) => entry.cells.length));
  padRows(block.rows, width);
  padRows(rows, width);
  const index = Math.max(0, Math.min(block.rows.length, at));
  block.rows.splice(index, 0, ...rows);
}

/**
 * Puts columns in at `at`. A column taller than the table adds rows
 * under it, and a shorter one is padded with blank cells.
 */
export function insertColumns(block: TableBlock, at: number, columns: TableCell[][]): void {
  if (!columns.length) return;
  const height = Math.max(block.rows.length, ...columns.map((column) => column.length));
  const width = tableWidth(block);
  while (block.rows.length < height) {
    block.rows.push(row(Array.from({ length: width }, () => "")));
  }
  padRows(block.rows, width);
  const index = Math.max(0, Math.min(width, at));
  block.rows.forEach((entry, r) => {
    entry.cells.splice(index, 0, ...columns.map((column) => column[r] ?? cell("")));
  });
}

export function removeRows(block: TableBlock, from: number, to: number): void {
  const [a, b] = ordered(from, to);
  block.rows.splice(a, b - a + 1);
}

export function removeColumns(block: TableBlock, from: number, to: number): void {
  const [a, b] = ordered(from, to);
  for (const entry of block.rows) entry.cells.splice(a, b - a + 1);
}

/**
 * Moves rows `from`..`to` so they land before what was row `at`. A
 * target inside the moving run leaves the table as it was. Returns the
 * index the run starts at afterwards.
 */
export function moveRows(block: TableBlock, from: number, to: number, at: number): number {
  const [a, b] = ordered(from, to);
  if (at >= a && at <= b + 1) return a;
  const moving = block.rows.splice(a, b - a + 1);
  const index = at > b ? at - moving.length : at;
  block.rows.splice(index, 0, ...moving);
  return index;
}

/** The same for columns. */
export function moveColumns(block: TableBlock, from: number, to: number, at: number): number {
  const [a, b] = ordered(from, to);
  if (at >= a && at <= b + 1) return a;
  const count = b - a + 1;
  const index = at > b ? at - count : at;
  for (const entry of block.rows) {
    const moving = entry.cells.splice(a, count);
    entry.cells.splice(index, 0, ...moving);
  }
  return index;
}

export function isEmptyTable(block: TableBlock): boolean {
  return !block.rows.length || tableWidth(block) === 0;
}

/**
 * The cells of a spreadsheet's text, row by row. A cell with a line break, a
 * tab or a quote in it comes in quotes, its own quotes doubled.
 */
function sheetCells(text: string): string[][] {
  const source = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  const rows: string[][] = [[]];
  const cell = /"((?:[^"]|"")*)"(?=[\t\n]|$)|[^\t\n]*/y;
  for (let at = 0; ; at += 1) {
    cell.lastIndex = at;
    const [whole, quoted] = cell.exec(source)!;
    rows.at(-1)!.push(quoted === undefined ? whole : quoted.replaceAll('""', '"'));
    at += whole.length;
    if (at >= source.length) return rows;
    if (source[at] === "\n") rows.push([]);
  }
}

/**
 * Tab-separated text spread into a table, the way a spreadsheet pastes:
 * starting at one cell and growing the table where it runs off the
 * edge. Returns false when the text is not a grid at all — no tab in
 * it — so an ordinary paste can go ahead instead.
 */
export function spreadGrid(block: TableBlock, atRow: number, atColumn: number, text: string): boolean {
  if (!text.includes("\t")) return false;
  const grid = sheetCells(text);
  const needRows = atRow + grid.length;
  const needColumns = atColumn + Math.max(...grid.map((line) => line.length));
  const width = Math.max(tableWidth(block), needColumns);
  while (block.rows.length < needRows) block.rows.push(row([]));
  padRows(block.rows, width);
  grid.forEach((line, r) => {
    line.forEach((value, c) => {
      block.rows[atRow + r]!.cells[atColumn + c]!.html = fromPlainText(value.trim());
    });
  });
  return true;
}

/* ------------------------------------------------------------------ *
 * Changing a list
 * ------------------------------------------------------------------ */

export function insertItems(block: ListBlock, at: number, items: ListItem[]): void {
  const index = Math.max(0, Math.min(block.items.length, at));
  block.items.splice(index, 0, ...items);
}

/* ------------------------------------------------------------------ *
 * The clip as other applications see it
 *
 * What goes on the system clipboard alongside our own marker: plain
 * text, tab-separated where it is a grid so a spreadsheet takes it
 * cell by cell, and HTML for anything that reads rich text.
 * ------------------------------------------------------------------ */

function tsv(rows: TableRow[]): string {
  return rows
    .map((entry) => entry.cells.map((value) => plainText(value.html).replace(/\t/g, " ")).join("\t"))
    .join("\n");
}

export function clipText(clip: Clip): string {
  switch (clip.kind) {
    case "rows":
    case "columns":
      return tsv(clipRows(clip));
    case "items":
      return clip.items.map((item) => `${"  ".repeat(item.indent)}${plainText(item.html)}`).join("\n");
    case "blocks":
      return blocksText(clip.blocks);
    case "page":
      return [clip.page.title, blocksText(clip.page.blocks)].filter(Boolean).join("\n\n");
  }
}

function blocksText(blocks: Block[]): string {
  return blocks
    .map((block) => {
      if (block.kind === "table") return tsv(block.rows);
      if (block.kind === "list") return block.items.map((item) => `${"  ".repeat(item.indent)}- ${plainText(item.html)}`).join("\n");
      if (block.kind === "code") return block.text;
      return blockSummary(block);
    })
    .filter(Boolean)
    .join("\n\n");
}

function tableHtml(rows: TableRow[], header: boolean): string {
  const line = (entry: TableRow, head: boolean) =>
    `<tr>${entry.cells.map((value) => (head ? `<th>${value.html}</th>` : `<td>${value.html}</td>`)).join("")}</tr>`;
  return `<table>${rows.map((entry, index) => line(entry, header && index === 0)).join("")}</table>`;
}

export function clipHtml(clip: Clip): string {
  switch (clip.kind) {
    case "rows":
      return tableHtml(clip.rows, clip.header);
    case "columns":
      return tableHtml(clipRows(clip), clip.header);
    case "items":
      return `<ul>${clip.items.map((item) => `<li>${item.html}</li>`).join("")}</ul>`;
    case "blocks":
      return clip.blocks.map((block) => blockMarkup(block)).join("\n");
    case "page":
      return pageMarkup(clip.page);
  }
}
