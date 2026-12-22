import {
  clipBlocks,
  clipColumns,
  clipItems,
  clipLabel,
  clipOfColumns,
  clipOfRows,
  clipRows,
  insertColumns,
  insertItems,
  insertRows,
  moveColumns,
  moveRows,
  removeColumns,
  removeRows,
  type Clip,
} from "../shared/clip";
import { BLOCK_LABEL, copyBlocks, findBlock, paragraph } from "../shared/document";
import { descendantCount, hasChildren, isFolder, levelOf, subtree, type PagePlacement } from "../shared/pagetree";
import { iconSvg } from "../shared/icons";
import { pageDropRefusal, pageRoots } from "../shared/treemoves";
import type { Block, DocPage, TableBlock } from "../shared/types";
import { h, toast } from "./dom";
import { childAt, hideGhosts, showGhosts, type Ghost } from "./dropghost";
import { allNotes, blockRange, collapsedPages, currentPage, dropEmptyTable, edit, noteLabel, pages, paint, state, tablePick, tabs } from "./state";

/**
 * Drag and drop, for everything in the document that has a handle.
 *
 * Four things can be picked up — a block by its gutter handle, rows or
 * columns of a table by their grips, and a page by its row in the
 * sidebar — and each can be put down in more places than the one it
 * came from, turning into whatever the place holds. Rows dropped in a
 * table go in as rows, in a list as items, between two blocks as a
 * table of their own, and on a page in the sidebar at the end of that
 * page. A page dropped between blocks pours its blocks in there. The
 * conversions are the clipboard's (`shared/clip.ts`), so a drop and a
 * cut-and-paste always agree.
 *
 * A drop moves; with Ctrl or Alt held it copies. Either way it is one
 * step on the undo stack.
 *
 * This is the browser's own drag and drop rather than pointer events,
 * because a drag has to cross from the sheet to the sidebar and back.
 * The payload stays in this module — the data transfer only carries a
 * type of our own, so a drop on some text field never pastes anything
 * — and a file dragged in from outside, which carries no payload, is
 * left to the window's own handler that opens it.
 */

export const DRAG_MIME = "application/x-noter-drag";

export type DragPayload =
  /** A block by its handle; `blockIds` when it is one of a picked run. */
  | { type: "block"; blockId: string; blockIds?: string[] }
  | { type: "rows"; blockId: string; from: number; to: number }
  | { type: "columns"; blockId: string; from: number; to: number }
  /** A page by its row; `pageIds` when it is one of several picked (each moves with what is inside it). */
  | { type: "page"; pageId: string; pageIds?: string[] };

type DropTarget =
  | { kind: "blocks"; at: number }
  | { kind: "table"; blockId: string; at: number }
  | { kind: "list"; blockId: string; at: number }
  | { kind: "pages"; at: number }
  | { kind: "tree"; pageId: string; placement: PagePlacement }
  /** The note's own row: the note's top level, at its end. */
  | { kind: "tree-root" }
  /** Another open note's row: the end of that note. */
  | { kind: "note"; sessionId: string }
  | { kind: "page"; pageId: string };

const TREE_MARKS = ["page--drop", "drop-before", "drop-after", "drop-inside", "drop-root", "drop-parent"];

function clearTreeMarks(): void {
  sideHost?.querySelectorAll(".page--drop, .drop-before, .drop-after, .drop-inside, .drop-root, .drop-parent").forEach((row) => row.classList.remove(...TREE_MARKS));
  sideHost?.querySelectorAll("[data-drop]").forEach((row) => row.removeAttribute("data-drop"));
}

/** Why the last place aimed at refused the dragged pages: said in a toast if they are let go there. */
let refusal = "";

/* ------------------------------------------------------------------ *
 * The tree's drop marker: one element that glides to where the page
 * would land — a line at the right depth (before / after), or an
 * outline round a page (into it) — with a label saying so in words.
 * The rows below move apart there and the dragged pages are drawn in the
 * gap (dropghost.ts), so the tree looks as it will after the drop.
 * A spot the page cannot go (into itself, too deep) shows in red.
 * ------------------------------------------------------------------ */

let marker: HTMLElement | null = null;
let markerLabel: HTMLElement | null = null;
let expandTimer = 0;
let expandFor = "";

function treeMarker(tree: HTMLElement): HTMLElement {
  if (!marker || marker.parentElement !== tree) {
    marker?.remove();
    markerLabel = h("span.tree-drop__label");
    marker = h("div.tree-drop", { "aria-hidden": "true" }, markerLabel);
    tree.appendChild(marker);
    // Start where it is drawn, then glide from there.
    marker.style.transition = "none";
    requestAnimationFrame(() => marker && (marker.style.transition = ""));
  }
  return marker;
}

/** Takes the line or outline away, leaving the preview in the gap. */
function hideMarkerLine(): void {
  marker?.remove();
  marker = null;
  markerLabel = null;
  clearTimeout(expandTimer);
  expandFor = "";
}

function hideTreeMarker(): void {
  hideMarkerLine();
  hideGhosts();
}

/** Where a page row at `level` (0: the note's top level) starts. */
const indentOf = (level: number) => 6 + level * 14;

/** The dragged pages as they will look in front of `before` (null: at the end), at `level`. */
function pageGhosts(before: HTMLElement | null, level: number): Ghost[] {
  if (payload?.type !== "page") return [];
  const list = state.doc.pages;
  return pageRoots(list, payload.pageIds ?? [payload.pageId]).map((id) => {
    const page = list.find((entry) => entry.id === id)!;
    const under = descendantCount(list, id);
    return {
      before,
      left: indentOf(level) + 14,
      icon: iconSvg(isFolder(page) ? "lucide:folder" : "lucide:file-text", 14),
      title: page.title || "Untitled page",
      ...(under ? { note: `${under} inside` } : {}),
    };
  });
}

/** Fades the dragged rows, with the pages under them: all of it moves. */
function fadeDragged(): void {
  if (payload?.type !== "page") return;
  for (const id of payload.pageIds ?? [payload.pageId]) {
    for (const page of subtree(state.doc.pages, id)) document.getElementById(`tree-${page.id}`)?.classList.add("is-dragged");
  }
}

/** The row a page dropped at `level`, above or below `row`, would be inside of. */
function parentRow(row: HTMLElement): HTMLElement | null {
  const own = Number(row.getAttribute("aria-level") ?? "1");
  let above = row.previousElementSibling as HTMLElement | null;
  while (above) {
    if (above.matches(".tree__row") && Number(above.getAttribute("aria-level") ?? "1") < own) return above;
    above = above.previousElementSibling as HTMLElement | null;
  }
  return null;
}

const titleOf = (pageId: string) => state.doc.pages.find((page) => page.id === pageId)?.title || "Untitled";

/**
 * After the tree is drawn again under a held drag (a folded page opening):
 * the marker for where it lands and the faded dragged row, on the new rows.
 * The pointer may not move again before the drop, so the drop still lands
 * where the marker said.
 */
function redrawTreeMarks(): void {
  if (!payload || payload.type !== "page") return;
  fadeDragged();
  if (target?.kind !== "tree") return;
  const row = sideHost?.querySelector<HTMLElement>(`.page[data-page="${CSS.escape(target.pageId)}"]`);
  if (row) showTreeMarker(row, target.placement, true);
}

/** Draws the marker for dropping on `row` with `placement`. */
function showTreeMarker(row: HTMLElement, placement: PagePlacement, ok: boolean, why = ""): void {
  const tree = row.closest<HTMLElement>(".tree");
  if (!tree) return;
  const el = treeMarker(tree);
  const pageId = row.dataset.page!;
  const into = placement === "inside" || placement === "first";
  // The page's own depth in its note (`aria-level` counts the vault's folders above it too).
  const level = Number(row.style.getPropertyValue("--level") || "0") + (into ? 1 : 0);
  // The row it lands under: "after" and "inside" go below everything
  // under the page that is showing, "first" just below the page; the open
  // page's headings stay with it.
  let bottomRow = row;
  if (placement !== "before") {
    const own = Number(row.getAttribute("aria-level") ?? "1");
    let next = row.nextElementSibling as HTMLElement | null;
    while (next) {
      if (next.matches(".tree__row")) {
        if (placement === "first" || Number(next.getAttribute("aria-level") ?? "1") <= own) break;
      } else if (!next.matches(".outline")) break;
      bottomRow = next;
      next = next.nextElementSibling as HTMLElement | null;
    }
  }
  el.className = `tree-drop tree-drop--${placement === "inside" ? "box" : "line"}${ok ? "" : " tree-drop--no"}`;
  if (placement === "inside") {
    el.style.top = `${row.offsetTop}px`;
    el.style.height = `${row.offsetHeight}px`;
    el.style.left = `${4 + (level - 1) * 14}px`;
  } else {
    const y = placement === "before" ? row.offsetTop : bottomRow.offsetTop + bottomRow.offsetHeight;
    el.style.top = `${y - 1}px`;
    el.style.height = "2px";
    el.style.left = `${indentOf(level)}px`;
  }
  if (ok) {
    const after = bottomRow.nextElementSibling as HTMLElement | null;
    showGhosts(tree, pageGhosts(placement === "before" ? row : after?.matches(".tree__row, .outline") ? after : null, level));
    // The directory it will be in, lit: the depth alone is hard to read.
    if (placement !== "inside") (placement === "first" ? row : parentRow(row))?.classList.add("drop-parent");
  } else hideGhosts();
  const title = titleOf(pageId);
  const many = payload?.type === "page" && (payload.pageIds?.length ?? 0) > 1 ? `${payload.pageIds!.length} pages ` : "";
  markerLabel!.textContent = !ok
    ? `Can't go here${why ? ` — ${why}` : ""}`
    : many
      ? `${many}${placement === "inside" ? "into" : placement === "first" ? "first in" : placement} “${title}”`
      : placement === "first"
      ? `First in “${title}”`
      : placement === "inside"
      ? `Into “${title}”`
      : placement === "before"
        ? `Before “${title}”`
        : `After “${title}”`;

  // Holding over a folded page opens it, so you can drop deeper.
  if (placement === "inside" && ok && row.getAttribute("aria-expanded") === "false") {
    if (expandFor !== pageId) {
      clearTimeout(expandTimer);
      expandFor = pageId;
      expandTimer = window.setTimeout(() => {
        pages.toggleCollapsed(pageId, false);
        redrawTreeMarks();
      }, 650);
    }
  } else if (expandFor && expandFor !== pageId) {
    clearTimeout(expandTimer);
    expandFor = "";
  }
}

/* ------------------------------------------------------------------ *
 * Copy or move: the modifiers as the keyboard really left them
 *
 * WebKitGTK gives a drop (and the drag's moves) the modifier state of the
 * last key event, and a keyup carries the state from before the key went
 * up: after Alt is released (Alt Shift ↑ in the tree, Alt Tab back into
 * the window) every later drop says Alt is held, so a plain drag copied.
 * The state is followed here instead: a Ctrl or Alt key going down or up
 * sets it, any other key or a pointer press reads it off the event (those
 * are right), and the drop asks this rather than its own flags.
 * ------------------------------------------------------------------ */

export interface HeldKeys {
  ctrl: boolean;
  alt: boolean;
}

/** The modifiers held after `event` (a key or a pointer event), given those held before it. */
export function heldAfter(held: HeldKeys, event: { type: string; key?: string; ctrlKey: boolean; altKey: boolean; metaKey?: boolean }): HeldKeys {
  if (event.type === "keydown" || event.type === "keyup") {
    const down = event.type === "keydown";
    if (event.key === "Control" || event.key === "Meta") return { ...held, ctrl: down };
    if (event.key === "Alt" || event.key === "AltGraph") return { ...held, alt: down };
  }
  return { ctrl: event.ctrlKey || !!event.metaKey, alt: event.altKey };
}

let held: HeldKeys = { ctrl: false, alt: false };
const follow = (event: KeyboardEvent | MouseEvent) => {
  held = heldAfter(held, event as KeyboardEvent & MouseEvent);
};

/** Whether a drop now copies (Ctrl or Alt held) rather than moves. */
function copying(): boolean {
  return held.ctrl || held.alt;
}

let payload: DragPayload | null = null;
let target: DropTarget | null = null;
let line: HTMLElement | null = null;
let docHost: HTMLElement;
let sideHost: HTMLElement;

/** Starts a drag from a handle. `image` is what follows the pointer. */
export function startDrag(event: DragEvent, what: DragPayload, image?: Element | null): void {
  if (!event.dataTransfer) return;
  payload = what;
  event.dataTransfer.effectAllowed = "copyMove";
  event.dataTransfer.setData(DRAG_MIME, what.type);
  if (image instanceof HTMLElement) event.dataTransfer.setDragImage(image, 12, 12);
  document.body.classList.add("dragging", `dragging--${what.type}`);
}

export function dragging(): DragPayload | null {
  return payload;
}

function finish(): void {
  edgeSince = 0;
  payload = null;
  target = null;
  refusal = "";
  line?.remove();
  line = null;
  clearTreeMarks();
  hideTreeMarker();
  document.querySelectorAll(".is-dragged").forEach((row) => row.classList.remove("is-dragged"));
  document.body.classList.remove("dragging", "dragging--block", "dragging--rows", "dragging--columns", "dragging--page");
}

export function mountDnd(sheet: HTMLElement, sidebar: HTMLElement): void {
  docHost = sheet;
  sideHost = sidebar;
  for (const host of [sheet, sidebar]) {
    host.addEventListener("dragover", (event) => over(event, host), true);
    // WebKit takes the answer to the drag's entering a new element from
    // dragenter, not from a dragover after it: let go just after crossing
    // into another row and nothing was dropped, unless dragenter says yes too.
    host.addEventListener("dragenter", (event) => over(event, host), true);
    host.addEventListener("drop", (event) => drop(event), true);
    host.addEventListener("dragleave", (event) => {
      if (!payload) return;
      // A row taken away by a repaint is not the pointer leaving (it may
      // not have moved): the target stays.
      if (!(event.target as Node | null)?.isConnected) return;
      const into = event.relatedTarget as Node | null;
      if (into && host.contains(into)) return;
      // WebKitGTK gives no relatedTarget, and leaves the old row after
      // entering the new one: only a pointer outside the host has left it.
      if (!into && inside(host, event)) return;
      target = null;
      showLine(null);
      clearTreeMarks();
      hideTreeMarker();
    });
  }
  document.addEventListener("dragend", finish);
  // Not the drag's own events: those carry the stale state this works around.
  for (const type of ["keydown", "keyup", "pointerdown", "mousedown", "dragstart"]) document.addEventListener(type, follow as EventListener, true);
}

/** Whether a drag event's pointer is over `host` (its edge counts as outside). */
function inside(host: HTMLElement, event: DragEvent): boolean {
  const box = host.getBoundingClientRect();
  return event.clientX > box.left && event.clientX < box.right && event.clientY > box.top && event.clientY < box.bottom;
}

/* ------------------------------------------------------------------ *
 * Where it would land
 * ------------------------------------------------------------------ */

function over(event: DragEvent, host: HTMLElement): void {
  // A long explorer scrolls under any drag held near its top or bottom edge (files and folders too).
  if (host === sideHost) sideAutoScroll(event);
  if (!payload) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.dataTransfer) event.dataTransfer.dropEffect = copying() ? "copy" : "move";
  clearTreeMarks();
  if (host === docHost) hideTreeMarker();
  target = host === docHost ? sheetTarget(event) : sideTarget(event);
  if (host === docHost) autoScroll(event);
}

/** Where a pointer falls in a run of boxes stacked one way: the gap it is nearest. */
function gapIndex(rects: DOMRect[], at: number, vertical: boolean): number {
  for (let i = 0; i < rects.length; i += 1) {
    const r = rects[i]!;
    if (at < (vertical ? r.top + r.height / 2 : r.left + r.width / 2)) return i;
  }
  return rects.length;
}

/** The line a drop would land on: across at `y`, or down at `x`. */
function showLine(box: { x: number; y: number; w: number; h: number } | null): void {
  if (!box) {
    line?.remove();
    line = null;
    return;
  }
  if (!line) {
    line = document.createElement("div");
    line.className = "dnd-line";
    document.body.appendChild(line);
  }
  Object.assign(line.style, {
    left: `${box.x}px`,
    top: `${box.y}px`,
    width: `${box.w}px`,
    height: `${box.h}px`,
  });
}

function across(rects: DOMRect[], index: number, frame: DOMRect): void {
  const y = index < rects.length ? rects[index]!.top : rects[rects.length - 1]!.bottom;
  showLine({ x: frame.left, y: y - 1.5, w: frame.width, h: 3 });
}

function sheetTarget(event: DragEvent): DropTarget | null {
  const under = event.target as Element | null;
  const blockEl = under?.closest?.<HTMLElement>("[data-block]");

  // Rows and columns go into a table or a list when they are over one.
  if (payload && (payload.type === "rows" || payload.type === "columns") && blockEl) {
    const blockId = blockEl.dataset.block!;
    const tableEl = under!.closest<HTMLElement>(".tbl");
    if (tableEl) {
      const frame = tableEl.getBoundingClientRect();
      if (payload.type === "rows") {
        const rows = [...tableEl.querySelectorAll<HTMLElement>("tr[data-row]")].map((row) =>
          row.getBoundingClientRect(),
        );
        if (rows.length) {
          const at = gapIndex(rows, event.clientY, true);
          across(rows, at, frame);
          return { kind: "table", blockId, at };
        }
      } else {
        const columns = [...tableEl.querySelectorAll<HTMLElement>("[data-colgrip]")].map((grip) =>
          grip.getBoundingClientRect(),
        );
        if (columns.length) {
          const at = gapIndex(columns, event.clientX, false);
          const x = at < columns.length ? columns[at]!.left : columns[columns.length - 1]!.right;
          showLine({ x: x - 1.5, y: frame.top, w: 3, h: frame.height });
          return { kind: "table", blockId, at };
        }
      }
    }
    const listEl = under!.closest<HTMLElement>(".list");
    if (listEl) {
      const items = [...listEl.querySelectorAll<HTMLElement>(".list__item")].map((item) =>
        item.getBoundingClientRect(),
      );
      if (items.length) {
        const at = gapIndex(items, event.clientY, true);
        across(items, at, listEl.getBoundingClientRect());
        return { kind: "list", blockId, at };
      }
    }
  }

  // Otherwise it goes between two blocks.
  const shells = [...docHost.querySelectorAll<HTMLElement>(".sheet__blocks > .blk")];
  if (!shells.length) return null;
  const rects = shells.map((shell) => shell.getBoundingClientRect());
  const at = gapIndex(rects, event.clientY, true);
  const frame = docHost.querySelector(".sheet__blocks")!.getBoundingClientRect();
  across(rects, at, frame);
  return { kind: "blocks", at };
}

function sideTarget(event: DragEvent): DropTarget | null {
  const under = event.target as Element | null;
  const rows = [...sideHost.querySelectorAll<HTMLElement>(".page[data-page]")];
  if (!rows.length || !payload) return null;
  if (payload.type === "page") {
    // In the tree: the top quarter of a row puts the page before it, the
    // bottom quarter after it, the middle inside it. On the note's own
    // row, or below the last row: the note's top level, at its end.
    showLine(null);
    refusal = "";
    const moving = payload.pageIds?.length ? payload.pageIds : [payload.pageId];
    fadeDragged();
    const why = (pageId: string, placement: PagePlacement) => pageDropRefusal(state.doc.pages, moving, { targetId: pageId, placement }) ?? "";
    const toTop = (note: HTMLElement): DropTarget => {
      hideMarkerLine();
      note.classList.add("drop-root");
      note.dataset.drop = moving.length > 1 ? `${moving.length} pages to the top level` : "To the top level";
      // Previewed where it lands: at the end of the note's pages.
      const tree = rows[0]!.closest<HTMLElement>(".tree");
      if (tree) showGhosts(tree, pageGhosts(null, 0));
      return { kind: "tree-root" };
    };
    // The note's row (in Open notes, or in the vault): the top level.
    const noteRow = under?.closest?.<HTMLElement>(".vault__row");
    if (noteRow) {
      if (noteRow.classList.contains("vault__row--on")) return toTop(noteRow);
      hideTreeMarker();
      // Another open note's row: to the end of that note.
      const sessionId = noteRow.dataset.session ?? (noteRow.dataset.path ? allNotes().find((note) => note.path === noteRow.dataset.path)?.id : undefined);
      const other = sessionId && sessionId !== tabs.activeId() ? allNotes().find((note) => note.id === sessionId) : undefined;
      if (other) {
        noteRow.classList.add("drop-root");
        const count = moving.length > 1 ? `${moving.length} pages` : "";
        noteRow.dataset.drop = `${copying() ? "Copy" : "Move"}${count ? ` ${count}` : ""} to ${noteLabel(other)}`;
        return { kind: "note", sessionId: other.id };
      }
      // A folder, or a note that is not open: pages stay in their note.
      refusal = "Pages go to open notes only: open the other note first, or use Copy page and Paste";
      return null;
    }
    // In the tree, what is at the pointer in the layout, not what the preview's gap moved there.
    const tree = under?.closest?.<HTMLElement>(".tree");
    const child = tree ? childAt(tree, event.clientY) : undefined;
    const at = child === undefined ? under : (child ?? tree!);
    // The open page's headings are not a place for pages.
    if (at?.closest?.(".outline")) {
      hideTreeMarker();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
      return null;
    }
    const row = at?.closest?.<HTMLElement>(".page[data-page]") ?? null;
    if (!row) {
      // Below the last row: after the last top-level page (the top level, at its end).
      const topLevel = new Set(state.doc.pages.filter((page) => levelOf(page) === 0).map((page) => page.id));
      const last = [...rows].reverse().find((entry) => topLevel.has(entry.dataset.page!)) ?? rows.at(-1)!;
      const bottom = rows.at(-1)!.getBoundingClientRect().bottom;
      if ((child !== null && event.clientY < bottom) || under?.closest?.(".explorer__group")) {
        hideTreeMarker();
        return null;
      }
      showTreeMarker(last, "after", true);
      return { kind: "tree-root" };
    }
    if (row.dataset.page === payload.pageId && moving.length === 1) {
      hideTreeMarker();
      return null;
    }
    // Its place in the layout: the row itself may be on its way to or from the gap.
    const top = child ? tree!.getBoundingClientRect().top + row.offsetTop : row.getBoundingClientRect().top;
    const y = (event.clientY - top) / (child ? row.offsetHeight : row.getBoundingClientRect().height);
    // The bottom of a page whose sub-pages show puts it in first (the line stays by the pointer, not under the whole branch).
    const index = state.doc.pages.findIndex((page) => page.id === row.dataset.page);
    const showingChildren = index !== -1 && hasChildren(state.doc.pages, index) && !collapsedPages().has(row.dataset.page!);
    const placement: PagePlacement = y < 0.28 ? "before" : y > 0.72 ? (showingChildren ? "first" : "after") : "inside";
    const refused = why(row.dataset.page!, placement);
    showTreeMarker(row, placement, !refused, refused);
    // The marker says why; the pointer shows no drop there.
    if (refused && event.dataTransfer) event.dataTransfer.dropEffect = "none";
    return refused ? null : { kind: "tree", pageId: row.dataset.page!, placement };
  }
  showLine(null);
  const row = under?.closest?.<HTMLElement>(".page[data-page]");
  if (!row) return null;
  row.classList.add("page--drop");
  return { kind: "page", pageId: row.dataset.page! };
}

/** Since when a drag has been held in an edge zone of the explorer (0: not in one), and which. */
let edgeSince = 0;
let edgeKey = "";

/**
 * Scrolls the explorer while a drag is held near the top or bottom edge
 * of its scrolling part (the open notes group, or the whole explorer),
 * faster the nearer the edge. Only after the pointer has stayed in the
 * edge zone for a moment: a drop on the row at the very edge must not
 * scroll the rows away under the pointer first.
 */
function sideAutoScroll(event: DragEvent): void {
  let el = event.target instanceof Element ? event.target : null;
  const stop = sideHost.parentElement;
  while (el && el !== stop) {
    if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 1) {
      const overflow = getComputedStyle(el).overflowY;
      if (overflow === "auto" || overflow === "scroll") break;
    }
    el = el.parentElement;
  }
  const frame = el instanceof HTMLElement && el !== stop ? el.getBoundingClientRect() : null;
  const edge = frame ? Math.min(28, frame.height / 5) : 0;
  const up = !!frame && event.clientY < frame.top + edge && el!.scrollTop > 0;
  const down = !!frame && event.clientY > frame.bottom - edge && el!.scrollTop + el!.clientHeight < el!.scrollHeight;
  if (!up && !down) {
    edgeSince = 0;
    return;
  }
  const key = `${up ? "up" : "down"}`;
  const now = performance.now();
  if (!edgeSince || edgeKey !== key) {
    edgeSince = now;
    edgeKey = key;
    return;
  }
  if (now - edgeSince < 600) return;
  const box = el as HTMLElement;
  if (up) box.scrollTop -= Math.ceil((frame!.top + edge - event.clientY) / 3) + 2;
  else box.scrollTop += Math.ceil((event.clientY - (frame!.bottom - edge)) / 3) + 2;
}

function autoScroll(event: DragEvent): void {
  const frame = docHost.getBoundingClientRect();
  const edge = 56;
  if (event.clientY < frame.top + edge) docHost.scrollTop -= 16;
  else if (event.clientY > frame.bottom - edge) docHost.scrollTop += 16;
}

/* ------------------------------------------------------------------ *
 * Putting it down
 * ------------------------------------------------------------------ */

function drop(event: DragEvent): void {
  if (!payload) return;
  event.preventDefault();
  event.stopPropagation();
  const what = payload;
  const where = target;
  const copy = copying();
  const why = refusal;
  finish();
  if (!where) {
    if (why && what.type === "page") toast(why, "error");
    return;
  }
  try {
    land(what, where, copy);
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
  }
}

function pageOf(blockId: string): DocPage | undefined {
  return findBlock(state.doc, blockId)?.page;
}

/** Puts blocks into the page in front before `before`, or at the end when it is gone. */
function insertBefore(page: DocPage, before: Block | undefined, blocks: Block[]): void {
  const at = before ? page.blocks.indexOf(before) : -1;
  page.blocks.splice(at === -1 ? page.blocks.length : at, 0, ...blocks);
}

function keepOne(page: DocPage): void {
  if (!page.blocks.length) page.blocks.push(paragraph());
}

function land(what: DragPayload, where: DropTarget, copy: boolean): void {
  const page = currentPage();

  if (what.type === "page") {
    landPage(what.pageId, where, copy, what.pageIds);
    return;
  }

  if (what.type === "block") {
    const sites = (what.blockIds ?? [what.blockId])
      .map((id) => findBlock(state.doc, id))
      .filter((site): site is NonNullable<typeof site> => !!site);
    if (!sites.length) return;
    const moved = sites.map((site) => site.block);
    const label =
      moved.length === 1 ? `the ${BLOCK_LABEL[moved[0]!.kind].toLowerCase()}` : `${moved.length} blocks`;
    const takeAway = () => {
      for (const site of sites) {
        const at = site.page.blocks.indexOf(site.block);
        if (at !== -1) site.page.blocks.splice(at, 1);
      }
      for (const site of sites) keepOne(site.page);
    };
    if (where.kind === "blocks") {
      // Dropping a run back inside or right next to itself moves nothing.
      const indices = moved.map((block) => page.blocks.indexOf(block));
      const first = Math.min(...indices);
      const last = Math.max(...indices);
      const inPlace = indices.every((at) => at !== -1) && last - first + 1 === moved.length;
      if (!copy && inPlace && where.at >= first && where.at <= last + 1) return;
      // The block to land before must be one that stays put.
      let at = where.at;
      while (!copy && page.blocks[at] && moved.includes(page.blocks[at]!)) at += 1;
      const before = page.blocks[at];
      const landing = copy ? copyBlocks(moved) : moved;
      edit(() => {
        if (!copy) takeAway();
        insertBefore(page, before, landing);
      }, "doc", "sidebar");
      if (landing.length > 1) blockRange.set(landing[0]!.id, landing[landing.length - 1]!.id, false);
      else blockRange.clear(false);
      state.blockId = landing[landing.length - 1]!.id;
      paint("doc", "chrome");
      return;
    }
    if (where.kind === "page") {
      const into = state.doc.pages.find((entry) => entry.id === where.pageId);
      if (!into) return;
      const landing = copy ? copyBlocks(moved) : moved;
      edit(() => {
        if (!copy) takeAway();
        into.blocks.push(...landing);
      }, "doc", "sidebar");
      blockRange.clear(false);
      paint("doc");
      toast(`${copy ? "Copied" : "Moved"} ${label} to ${into.title || "the page"}`, "ok");
    }
    return;
  }

  landRows(what, where, copy);
}

/** Rows or columns of a table, wherever they were dropped. */
function landRows(
  what: Extract<DragPayload, { type: "rows" | "columns" }>,
  where: DropTarget,
  copy: boolean,
): void {
  const site = findBlock(state.doc, what.blockId);
  if (!site || site.block.kind !== "table") return;
  const source = site.block;
  const a = Math.min(what.from, what.to);
  const b = Math.max(what.from, what.to);
  const rows = what.type === "rows";
  const clip: Clip = rows ? clipOfRows(source, a, b) : clipOfColumns(source, a, b);
  const takeAway = () => {
    if (copy) return;
    if (rows) removeRows(source, a, b);
    else removeColumns(source, a, b);
    dropEmptyTable(source);
  };

  if (where.kind === "table") {
    const into = findBlock(state.doc, where.blockId)?.block;
    if (!into || into.kind !== "table") return;
    // Within one table a move is a reorder; everywhere else it is an insert.
    if (into === source && !copy) {
      // Dropped back on itself: nothing moves, so nothing to undo.
      if (where.at >= a && where.at <= b + 1) return;
      let landed = a;
      edit(() => {
        landed = rows ? moveRows(source, a, b, where.at) : moveColumns(source, a, b, where.at);
      }, "doc");
      tablePick.set({ blockId: source.id, axis: rows ? "row" : "column", from: landed, to: landed + (b - a) });
      return;
    }
    // A copy within one table leaves nothing to take away, and taking
    // rows out of another table does not move this one's.
    const at = where.at;
    edit(() => {
      if (rows) insertRows(into, at, clipRows(clip));
      else insertColumns(into, at, clipColumns(clip));
      takeAway();
    }, "doc", "sidebar");
    state.blockId = into.id;
    tablePick.set({ blockId: into.id, axis: rows ? "row" : "column", from: at, to: at + (b - a) });
    return;
  }

  if (where.kind === "list") {
    const into = findBlock(state.doc, where.blockId)?.block;
    if (!into || into.kind !== "list") return;
    const items = clipItems(clip);
    if (!items.length) {
      toast(`There is nothing in ${clipLabel(clip)} a list can hold`, "error");
      return;
    }
    edit(() => {
      insertItems(into, where.at, items);
      takeAway();
    }, "doc", "sidebar");
    state.blockId = into.id;
    paint("chrome");
    return;
  }

  if (where.kind === "blocks") {
    const page = currentPage();
    const before = page.blocks[where.at];
    const [made] = clipBlocks(clip) as [TableBlock];
    edit(() => {
      takeAway();
      insertBefore(page, before, [made]);
    }, "doc", "sidebar");
    state.blockId = made.id;
    paint("chrome");
    toast(`${clipLabel(clip)[0]!.toUpperCase()}${clipLabel(clip).slice(1)} made a new table`, "ok");
    return;
  }

  if (where.kind === "page") {
    const into = state.doc.pages.find((entry) => entry.id === where.pageId);
    if (!into) return;
    const [made] = clipBlocks(clip) as [TableBlock];
    edit(() => {
      takeAway();
      into.blocks.push(made);
    }, "doc", "sidebar");
    toast(`${copy ? "Copied" : "Moved"} ${clipLabel(clip)} to ${into.title || "the page"}`, "ok");
  }
}

/** A page: reordered among the pages, or poured into the one in front. */
function landPage(pageId: string, where: DropTarget, copy: boolean, pageIds?: string[]): void {
  const source = state.doc.pages.find((entry) => entry.id === pageId);
  if (!source) return;

  const ids = pageIds?.length ? pageIds : [pageId];
  if (where.kind === "tree-root" || where.kind === "tree") {
    const targetId = where.kind === "tree" ? where.pageId : null;
    const placement = where.kind === "tree" ? where.placement : "after";
    // Ctrl-drag: copies of the branches go there and the originals stay; either way one undo step.
    const refused = copy ? pages.copyTo(ids, targetId, placement) : pages.placeMany(ids, targetId, placement);
    if (refused) toast(refused, "error");
    return;
  }

  if (where.kind === "note") {
    pages.sendToNote(ids, where.sessionId, copy);
    return;
  }

  if (where.kind === "pages") {
    const pages = state.doc.pages;
    const before = pages[where.at];
    if (!copy && (before === source || pages[where.at - 1] === source)) return;
    edit((doc) => {
      let moving = source;
      if (copy) {
        moving = JSON.parse(JSON.stringify(source)) as DocPage;
        moving.id = `${source.id}c${Math.random().toString(36).slice(2, 6)}`;
        moving.blocks = copyBlocks(moving.blocks);
      } else {
        doc.pages.splice(doc.pages.indexOf(source), 1);
      }
      const at = before && before !== source ? doc.pages.indexOf(before) : -1;
      doc.pages.splice(at === -1 ? doc.pages.length : at, 0, moving);
    }, "sidebar", "doc");
    return;
  }

  if (where.kind === "blocks") {
    const page = currentPage();
    if (page === source) {
      toast("A page cannot be dropped into itself", "error");
      return;
    }
    const before = page.blocks[where.at];
    const blocks = copy ? copyBlocks(source.blocks) : source.blocks;
    edit((doc) => {
      insertBefore(page, before, blocks);
      if (!copy) doc.pages.splice(doc.pages.indexOf(source), 1);
    }, "doc", "sidebar");
    toast(
      copy
        ? `Copied the blocks of ${source.title || "the page"} in here`
        : `Merged ${source.title || "the page"} in here`,
      "ok",
    );
  }
}
