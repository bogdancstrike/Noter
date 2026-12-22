/**
 * The rows the explorer shows, as one ordered list: open notes, folders,
 * files, pages and headings alike. Drawing makes it (vaultview.ts, and
 * sidebar.ts for the pages); the keys, the Shift range, the roving tab
 * stop and the drags read it, so nothing works the tree out again from
 * the HTML. The filter that decides which rows there are is here too.
 *
 * A list belongs to one drawing: `RowList.add` is called for each row in
 * the order drawn, and `showRows` makes the list the current one once the
 * tree is on screen.
 */
import { sameRef, type ItemRef } from "../shared/itemref";
import { select, selectionAnchor } from "./selection";

export interface ExplorerRow {
  /** An open note ("Open notes"), a vault folder or file, a page of the note in front, a heading of its open page. */
  kind: "note" | "folder" | "file" | "page" | "heading";
  /** Names the row across repaints (its `data-key`): `note:` session, `file:` path, `page:` id, `heading:` block id. */
  key: string;
  /** Its level in the whole tree (`aria-level`): 1 at the top. */
  level: number;
  /** How far in it is drawn in its own part of the tree: a page's level in its note, a file's in the vault. */
  depth: number;
  /** The row it is inside of; null at the top. */
  parent: ExplorerRow | null;
  /** Open, shut, or (null) with nothing to open. */
  expanded: boolean | null;
  /** What it stands for in the Selection; null for a heading. */
  ref: ItemRef | null;
  el: HTMLElement;
  /** A folder or file: its path. */
  path?: string;
  /** An open note's row, or an open note's file: its tab. */
  noteId?: string;
  /** A page; a heading: the page it is on. */
  pageId?: string;
}

export class RowList {
  readonly rows: ExplorerRow[] = [];
  private readonly keys = new Map<string, ExplorerRow>();
  private readonly els = new Map<Element, ExplorerRow>();

  /** The next row drawn. Its parent is the nearest row above it at a lower level. */
  add(row: Omit<ExplorerRow, "parent">): ExplorerRow {
    let parent = this.rows.at(-1) ?? null;
    while (parent && parent.level >= row.level) parent = parent.parent;
    const added = { ...row, parent };
    this.rows.push(added);
    this.keys.set(added.key, added);
    this.els.set(added.el, added);
    return added;
  }

  byKey(key: string | null): ExplorerRow | null {
    return key === null ? null : (this.keys.get(key) ?? null);
  }

  /** The row an element is, or is in. */
  of(el: Element | null | undefined): ExplorerRow | null {
    const item = el?.closest?.('[role="treeitem"]');
    return item ? (this.els.get(item) ?? null) : null;
  }

  /** The rows inside `row`, however deep, as shown. */
  under(row: ExplorerRow): ExplorerRow[] {
    const from = this.rows.indexOf(row) + 1;
    if (!from) return [];
    const end = this.rows.findIndex((other, at) => at >= from && other.level <= row.level);
    return this.rows.slice(from, end === -1 ? undefined : end);
  }

  /** The row after `row` (after everything inside it, with `past`), or null at the end. */
  after(row: ExplorerRow, past = false): ExplorerRow | null {
    const at = this.rows.indexOf(row);
    return at === -1 ? null : (this.rows[at + 1 + (past ? this.under(row).length : 0)] ?? null);
  }

  /**
   * The run a Shift-click takes: the rows of `to`'s own kind from the one
   * standing for `from` to `to`, whichever is higher. Null when `from` is
   * not shown.
   *
   * Pages run with pages, files with files and folders, never both: an
   * open note's pages lie among the vault's files, so a run of files over
   * it would pick them too, and the picks would then lose Move and
   * Duplicate (which take one kind) while Delete took a note's file and
   * its pages at once. Ctrl-click mixes them where that is meant.
   */
  between(from: ItemRef, to: ExplorerRow): ExplorerRow[] | null {
    const vault = (row: ExplorerRow) => row.kind === "folder" || row.kind === "file";
    const kin = this.rows.filter((row) => (vault(to) ? vault(row) : row.kind === to.kind));
    const start = kin.findIndex((row) => !!row.ref && sameRef(row.ref, from));
    const end = kin.indexOf(to);
    if (start === -1 || end === -1) return null;
    return kin.slice(Math.min(start, end), Math.max(start, end) + 1);
  }
}

/* ------------------------------------------------------------------ *
 * The filter: one box for files and pages (vaultview.ts draws it)
 * ------------------------------------------------------------------ */

let filter = "";

export function explorerFilter(): string {
  return filter;
}

export function setExplorerFilter(text: string): void {
  filter = text;
}

/** Whether the filter narrows anything (blanks alone do not). */
export function filtering(): boolean {
  return !!filter.trim();
}

/** Whether a name passes the filter: every word of it, in any order and case. */
export function passesFilter(name: string): boolean {
  const text = name.toLowerCase();
  return filter.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

/* ------------------------------------------------------------------ *
 * The rows
 * ------------------------------------------------------------------ */

let shown = new RowList();

/** The rows on screen now. */
export function explorerRows(): RowList {
  return shown;
}

export function showRows(list: RowList): void {
  shown = list;
}

/** Shift-click on `row`: the run from `from` (the last row picked or clicked) to it joins the selection. False when there is no such run. */
export function pickRange(row: ExplorerRow, surface: string, from: ItemRef | null = selectionAnchor()): boolean {
  const run = from && shown.between(from, row);
  if (!run) return false;
  select(run.flatMap((entry) => (entry.ref ? [entry.ref] : [])), { from: surface, mode: "range" });
  return true;
}
