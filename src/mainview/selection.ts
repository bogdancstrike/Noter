/**
 * The Selection: one app-wide set of picked things (docs/PLATFORM.md,
 * service 2), whatever surface picked them.
 *
 * The Pages tree's Ctrl/Shift-click and select mode, the Files tree's
 * Ctrl/Shift-click, and later graph node picks, search-result picks and
 * board cards all write here, as ItemRefs. The selection bar, the
 * right-click menus, the command palette's "Selection" group and every
 * surface's highlight read it. So a selection made in one place can be
 * acted on from another, and mixes pages and files freely.
 *
 * The contract
 * ------------
 * - `select(refs, { from, mode })` changes it:
 *     - "replace": the selection becomes `refs`;
 *     - "add": `refs` join it (already picked ones stay);
 *     - "toggle": each of `refs` flips in or out;
 *     - "range": `refs` is a run of rows the surface worked out from
 *       `selectionAnchor()` to the row clicked; they join the selection
 *       and the anchor stays where it was.
 *   Every other mode moves the anchor to the last ref given.
 * - `from` names the surface, so a surface can tell its own changes
 *   (which it has drawn already) from others'.
 * - Listeners (`onSelection`) run synchronously after every change that
 *   changed something, with the new selection and who made it.
 * - Identity is `sameRef` (shared/itemref.ts): a file picked in Files
 *   and the same note open in a tab are one thing.
 * - The open page is not "the selection": it is the focus. Actions are
 *   given both (actions.ts).
 * - Select mode (checkboxes on the rows, a click ticks instead of
 *   opening) is part of the selection's state, so the bar can show
 *   "Tick pages to select" while nothing is ticked yet.
 *
 * DOM-free, so it is tested on its own.
 */
import { sameRef, type ItemRef } from "../shared/itemref";

/** A surface that picks things: "pages", "files", "graph", "search", "board", "palette"… */
export type Surface = string;

export type SelectMode = "replace" | "add" | "toggle" | "range";

export interface SelectOptions {
  from: Surface;
  mode?: SelectMode;
}

export type SelectionListener = (refs: readonly ItemRef[], from: Surface) => void;

let picked: ItemRef[] = [];
let anchor: ItemRef | null = null;
let source: Surface | null = null;
let ticking = false;
const listeners = new Set<SelectionListener>();

function changed(from: Surface): void {
  for (const listener of [...listeners]) {
    try {
      listener(picked, from);
    } catch (error) {
      console.error("a selection listener failed", error);
    }
  }
}

function indexOfRef(list: readonly ItemRef[], ref: ItemRef): number {
  return list.findIndex((entry) => sameRef(entry, ref));
}

/** The refs, each thing once. Only refs that name the same page, block and item are compared: thousands of tasks are picked at once. */
function distinct(refs: readonly ItemRef[]): ItemRef[] {
  const alike = new Map<string, ItemRef[]>();
  return refs.filter((ref) => {
    const { kind, pageId = "", blockId = "", item = "" } = ref as { kind: string; pageId?: string; blockId?: string; item?: string };
    const key = JSON.stringify([kind, pageId, blockId, item]);
    const seen = alike.get(key);
    if (seen && indexOfRef(seen, ref) !== -1) return false;
    if (seen) seen.push(ref);
    else alike.set(key, [ref]);
    return true;
  });
}

function sameList(a: readonly ItemRef[], b: readonly ItemRef[]): boolean {
  return a.length === b.length && a.every((ref, at) => sameRef(ref, b[at]!));
}

/** Changes the selection (see the contract above). */
export function select(refs: readonly ItemRef[], options: SelectOptions): void {
  const mode = options.mode ?? "replace";
  const before = picked;
  let next: ItemRef[];
  switch (mode) {
    case "replace":
      next = distinct(refs);
      break;
    case "add":
    case "range":
      next = distinct([...picked, ...refs]);
      break;
    case "toggle":
      next = [...picked];
      for (const ref of refs) {
        const at = indexOfRef(next, ref);
        if (at === -1) next.push(ref);
        else next.splice(at, 1);
      }
      break;
  }
  if (mode !== "range" && refs.length) anchor = refs[refs.length - 1]!;
  picked = next;
  if (sameList(before, next)) return;
  source = next.length ? options.from : null;
  changed(options.from);
}

/** What is picked now, in the order it was picked. */
export function selection(): readonly ItemRef[] {
  return picked;
}

/** Whether `ref` is picked. */
export function isSelected(ref: ItemRef): boolean {
  return indexOfRef(picked, ref) !== -1;
}

/** The surface that made the last change to a non-empty selection, or null. */
export function selectionSource(): Surface | null {
  return source;
}

/** Where a Shift-click range starts: the last ref picked with any mode but "range". */
export function selectionAnchor(): ItemRef | null {
  return anchor;
}

/** Moves the range anchor without changing the selection (a plain click on a row). */
export function setSelectionAnchor(ref: ItemRef | null): void {
  anchor = ref;
}

/** Empties the selection and leaves select mode. */
export function clearSelection(from: Surface = "app"): void {
  const had = picked.length > 0 || ticking;
  picked = [];
  source = null;
  ticking = false;
  if (had) changed(from);
}

/**
 * Drops the refs `keep` says no longer exist (a page deleted or undone
 * away, a note closed), without telling listeners: surfaces call it
 * while they draw.
 */
export function pruneSelection(keep: (ref: ItemRef) => boolean): void {
  picked = picked.filter(keep);
  if (anchor && !keep(anchor)) anchor = null;
  if (!picked.length) source = null;
}

/** Whether select mode is on: a checkbox on every row, a click ticks. */
export function selectModeOn(): boolean {
  return ticking;
}

/** Turns select mode on or off; off also empties the selection. */
export function setSelectMode(on: boolean, from: Surface = "app"): void {
  if (!on) {
    clearSelection(from);
    return;
  }
  if (ticking) return;
  ticking = true;
  changed(from);
}

/** Called after every change. Returns a function that stops it. */
export function onSelection(listener: SelectionListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
