/**
 * The rows the explorer shows, as one ordered list: open notes, folders,
 * files, pages and headings alike. Drawing makes it (vaultview.ts, and
 * sidebar.ts for the pages); the keys, the Shift range, the roving tab
 * stop and the drags read it, so nothing works the tree out again from
 * the HTML. The filter that decides which rows there are is here too.
 *
 * A row is what is shown, not an element: only those about in sight have
 * one (rowwindow.ts). `showRows` makes a list the current one.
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
  /** Its place in its own part of the tree (`RowList.own`). */
  at: number;
  /** Its place among the rows beside it, from 1, and how many they are (`aria-posinset`, `aria-setsize`). */
  nth: number;
  beside: { count: number };
  /** Open, shut, or (null) with nothing to open. */
  expanded: boolean | null;
  /** What it stands for in the Selection; null for a heading. */
  ref: ItemRef | null;
  /** Its element while it is drawn: only the rows about in sight are (rowwindow.ts). `rowElement` draws one that is not. */
  el: HTMLElement | null;
  /** What it was made from: the vault's node, the open note, the page or the heading's block. */
  source?: unknown;
  /** A folder or file: its path. */
  path?: string;
  /** An open note's row, or an open note's file: its tab. */
  noteId?: string;
  /** A page; a heading: the page it is on. */
  pageId?: string;
}

/** Rows shown right after one of another list, in a box of their own: a note's pages, a page's headings. */
interface Graft {
  after: ExplorerRow;
  list: RowList;
  el: HTMLElement;
}

/**
 * A part of the tree, in order: the vault, the open notes, a note's
 * pages, a page's headings. Parts are put together (`graft`, `RowList.of`)
 * without making their rows again, so a page's change costs nothing of
 * the vault.
 */
export class RowList {
  /** The rows of this part alone. */
  readonly own: ExplorerRow[] = [];
  /** What is shown in the middle of it. */
  graft: Graft | null = null;
  private readonly keys = new Map<string, ExplorerRow>();
  private readonly beside = new Map<ExplorerRow | null, { count: number }>();
  private parts: RowList[] = [];
  private whole: ExplorerRow[] | null = null;

  /** `inside`: the row all of it is inside of. */
  constructor(private readonly inside: ExplorerRow | null = null) {}

  /** Several parts, one after the other, as one list. They must be complete. */
  static of(...parts: RowList[]): RowList {
    const list = new RowList();
    list.parts = parts;
    return list;
  }

  /** The next row. Its parent is the nearest row above it at a lower level. */
  add(row: Omit<ExplorerRow, "parent" | "at" | "nth" | "beside">): ExplorerRow {
    let parent = this.own.at(-1) ?? this.inside;
    while (parent && parent !== this.inside && parent.level >= row.level) parent = parent.parent;
    let beside = this.beside.get(parent);
    if (!beside) this.beside.set(parent, (beside = { count: 0 }));
    beside.count += 1;
    const added = { ...row, parent, at: this.own.length, nth: beside.count, beside };
    this.own.push(added);
    this.keys.set(added.key, added);
    this.whole = null;
    return added;
  }

  /** Every row, in the order shown. */
  get rows(): ExplorerRow[] {
    if (this.parts.length) return (this.whole ??= this.parts.flatMap((part) => part.rows));
    const { graft } = this;
    if (!graft) return this.own;
    return [...this.own.slice(0, graft.after.at + 1), ...graft.list.rows, ...this.own.slice(graft.after.at + 1)];
  }

  /** The first row shown. */
  get first(): ExplorerRow | null {
    return this.own[0] ?? this.parts.find((part) => part.first)?.first ?? null;
  }

  byKey(key: string | null): ExplorerRow | null {
    if (key === null) return null;
    const own = this.keys.get(key) ?? this.graft?.list.byKey(key);
    if (own) return own;
    for (const part of this.parts) {
      const row = part.byKey(key);
      if (row) return row;
    }
    return null;
  }

  /** The row an element is, or is in. */
  of(el: Element | null | undefined): ExplorerRow | null {
    return this.byKey(el?.closest?.<HTMLElement>('[role="treeitem"]')?.dataset.key ?? null);
  }

  /** The rows inside `row`, however deep, as shown. */
  under(row: ExplorerRow): ExplorerRow[] {
    const { rows } = this;
    const from = rows.indexOf(row) + 1;
    if (!from) return [];
    const end = rows.findIndex((other, at) => at >= from && other.level <= row.level);
    return rows.slice(from, end === -1 ? undefined : end);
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
let words: string[] = [];

export function explorerFilter(): string {
  return filter;
}

export function setExplorerFilter(text: string): void {
  filter = text;
  words = text.toLowerCase().split(/\s+/);
}

/** Whether the filter narrows anything (blanks alone do not). */
export function filtering(): boolean {
  return !!filter.trim();
}

/** Whether a name passes the filter: every word of it, in any order and case. */
export function passesFilter(name: string): boolean {
  const text = name.toLowerCase();
  return words.every((word) => text.includes(word));
}

/* ------------------------------------------------------------------ *
 * The rows
 * ------------------------------------------------------------------ */

let shown = new RowList();
let draw: (key: string) => HTMLElement | null = (key) => shown.byKey(key)?.el ?? null;

/** The rows shown now, drawn or not. */
export function explorerRows(): RowList {
  return shown;
}

/** Makes `list` the rows shown; `drawRow` draws one of them that is out of sight. */
export function showRows(list: RowList, drawRow?: (key: string) => HTMLElement | null): void {
  shown = list;
  if (drawRow) draw = drawRow;
}

/** A row's element, drawn where it belongs if it was out of sight: for giving it the focus, a name to type, or bringing it into view. */
export function rowElement(key: string | null): HTMLElement | null {
  return key === null ? null : draw(key);
}

/** Shift-click on `row`: the run from `from` (the last row picked or clicked) to it joins the selection. False when there is no such run. */
export function pickRange(row: ExplorerRow, surface: string, from: ItemRef | null = selectionAnchor()): boolean {
  const run = from && shown.between(from, row);
  if (!run) return false;
  select(run.flatMap((entry) => (entry.ref ? [entry.ref] : [])), { from: surface, mode: "range" });
  return true;
}
