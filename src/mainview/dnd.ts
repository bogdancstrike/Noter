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
import { descendantCount, isFolder, subtree, type PagePlacement } from "../shared/pagetree";
import { iconSvg } from "../shared/icons";
import { pageDropRefusal, pageLanding, pageRoots, vaultBaseName, vaultDropRefusal, vaultMovers, vaultPasteFolder } from "../shared/treemoves";
import type { Block, DocPage, TableBlock } from "../shared/types";
import { h, toast } from "./dom";
import { beginDrag, clearMarks, endDrag, fadeDragged, holdOpen, letGo, scrollUnderDrags, takeDrags, type DragPayload } from "./draglife";
import { explorerRows, type ExplorerRow } from "./explorertree";
import { childAt, hideGhosts, showGhosts, type Ghost } from "./dropghost";
import { moveFiles } from "./vaultfiles";
import { allNotes, blockRange, currentPage, dropEmptyTable, edit, noteLabel, pages, paint, state, tablePick, tabs } from "./state";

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
 * The payload stays in the window (draglife.ts, which runs every drag
 * from start to end) — the data transfer only carries a type of our own,
 * so a drop on some text field never pastes anything — and a file
 * dragged in from outside, which carries no payload, is left to the
 * window's own handler that opens it.
 *
 * Vault files dragged in the explorer are filedrag.ts.
 */
export { dragging } from "./draglife";

export const DRAG_MIME = "application/x-noter-drag";

/** What this module drags; vault files are filedrag.ts's. */
type Dragged = Exclude<DragPayload, { type: "files" }>;
type DraggedPage = Extract<DragPayload, { type: "page" }>;

const DRAGGED = ["block", "rows", "columns", "page"] as const;

type DropTarget =
  | { kind: "blocks"; at: number }
  | { kind: "table"; blockId: string; at: number }
  | { kind: "list"; blockId: string; at: number }
  | { kind: "tree"; pageId: string; placement: PagePlacement }
  /** The note's own row: the note's top level, at its end. */
  | { kind: "tree-root" }
  /** Another open note's row: the end of that note. */
  | { kind: "note"; sessionId: string }
  /** A vault folder: the note's file goes there (every page of it was dragged). */
  | { kind: "folder"; file: string; into: string }
  | { kind: "page"; pageId: string };

/** Why the last place aimed at refused the dragged pages: said in a toast if they are let go there. */
let refusal = "";
const PAGES_STAY = "Pages go to open notes only: open the other note first, or use Copy page and Paste. To move the whole note, drag its own row";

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
  letGo();
}

function hideTreeMarker(): void {
  hideMarkerLine();
  hideGhosts();
}

/** The pages a drag moves: the picked ones when the dragged one is among them, else it alone. */
const movingIds = (what: DraggedPage) => (what.pageIds?.length ? what.pageIds : [what.pageId]);

/** The dragged pages as they will look in front of `before` (null: at the end), at `level`. */
function pageGhosts(ids: string[], before: HTMLElement | null, level: number): Ghost[] {
  const list = state.doc.pages;
  return pageRoots(list, ids).map((id) => {
    const page = list.find((entry) => entry.id === id)!;
    const under = descendantCount(list, id);
    return {
      before,
      depth: level,
      icon: iconSvg(isFolder(page) ? "lucide:folder" : "lucide:file-text", 14),
      title: page.title || "Untitled page",
      ...(under ? { note: `${under} inside` } : {}),
    };
  });
}

/** The dragged pages' rows, with the pages under them: all of it moves. */
function pageRows(ids: string[]): (HTMLElement | null)[] {
  return ids.flatMap((id) => subtree(state.doc.pages, id)).map((page) => document.getElementById(`tree-${page.id}`));
}

const titleOf = (pageId: string) => state.doc.pages.find((page) => page.id === pageId)?.title || "Untitled";

/** The tree was drawn again under a held drag: the drop still lands where the marker said, so it is drawn on the new rows. */
function redrawTreeMarks(ids: string[]): void {
  if (target?.kind !== "tree") return;
  const row = explorerRows().byKey(`page:${target.pageId}`);
  if (row) showTreeMarker(row, target.placement, ids);
}

/** Draws the marker for dropping the pages `ids` on `row` with `placement`; `why` says it can't go there. */
function showTreeMarker(row: ExplorerRow, placement: PagePlacement, ids: string[], why = ""): void {
  const ok = !why;
  const tree = row.el.closest<HTMLElement>(".tree");
  if (!tree) return;
  const el = treeMarker(tree);
  const pageId = row.pageId!;
  const into = placement === "inside" || placement === "first";
  const level = row.depth + (into ? 1 : 0);
  // The row it lands under: "after" and "inside" go below everything
  // under the page that is showing, "first" just below the page; the open
  // page's headings stay with it.
  const list = explorerRows();
  const under = placement === "before" ? [] : list.under(row);
  const last = (placement === "first" ? under.filter((entry) => entry.kind === "heading" && entry.pageId === pageId) : under).at(-1) ?? row;
  // The tree's own child: a heading's row is in the page's outline.
  const bottomRow = last.kind === "heading" ? last.el.closest<HTMLElement>(".outline")! : last.el;
  el.className = `tree-drop tree-drop--${placement === "inside" ? "box" : "line"}${ok ? "" : " tree-drop--no"}`;
  // The outline is as deep as the page it goes round, a line as deep as what lands there.
  el.style.setProperty("--level", String(placement === "inside" ? row.depth : level));
  if (placement === "inside") {
    el.style.top = `${row.el.offsetTop}px`;
    el.style.height = `${row.el.offsetHeight}px`;
  } else {
    const y = placement === "before" ? row.el.offsetTop : bottomRow.offsetTop + bottomRow.offsetHeight;
    el.style.top = `${y - 1}px`;
    el.style.height = "2px";
  }
  if (ok) {
    const after = list.after(last);
    showGhosts(tree, pageGhosts(ids, placement === "before" ? row.el : after?.kind === "page" ? after.el : null, level));
    // The directory it will be in, lit: the depth alone is hard to read.
    const dir = placement === "first" ? row : row.parent;
    if (placement !== "inside" && dir?.kind === "page") dir.el.classList.add("drop-parent");
  } else hideGhosts();
  const title = titleOf(pageId);
  const many = ids.length > 1 ? `${ids.length} pages ` : "";
  markerLabel!.textContent = !ok
    ? `Can't go here — ${why}`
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
  // (Moving on within the same row does not start the wait again.)
  if (placement === "inside" && ok && row.expanded === false) holdOpen(row.key, () => pages.toggleCollapsed(pageId, false));
  else letGo(row.key);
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

let target: DropTarget | null = null;
let line: HTMLElement | null = null;
let docHost: HTMLElement;

/** Starts a drag from a handle. `image` is what follows the pointer. */
export function startDrag(event: DragEvent, what: Dragged, image?: Element | null): void {
  if (!event.dataTransfer) return;
  beginDrag(event, what, {
    ...(what.type === "page" ? { faded: { rows: () => pageRows(movingIds(what)), as: "is-dragged" }, redraw: () => redrawTreeMarks(movingIds(what)) } : {}),
    left: () => {
      target = null;
      showLine(null);
      hideTreeMarker();
    },
    ended: () => {
      refusal = "";
      document.body.classList.remove("dragging", `dragging--${what.type}`);
    },
  });
  event.dataTransfer.effectAllowed = "copyMove";
  event.dataTransfer.setData(DRAG_MIME, what.type);
  if (image instanceof HTMLElement) event.dataTransfer.setDragImage(image, 12, 12);
  document.body.classList.add("dragging", `dragging--${what.type}`);
}

export function mountDnd(sheet: HTMLElement, sidebar: HTMLElement): void {
  docHost = sheet;
  scrollUnderDrags(sidebar);
  for (const host of [sheet, sidebar]) takeDrags(host, DRAGGED, { over: (event, what) => over(event, host, what), drop }, true);
  // Not the drag's own events: those carry the stale state this works around.
  for (const type of ["keydown", "keyup", "pointerdown", "mousedown", "dragstart"]) document.addEventListener(type, follow as EventListener, true);
}

/* ------------------------------------------------------------------ *
 * Where it would land
 * ------------------------------------------------------------------ */

function over(event: DragEvent, host: HTMLElement, what: Dragged): void {
  event.preventDefault();
  event.stopPropagation();
  if (event.dataTransfer) event.dataTransfer.dropEffect = copying() ? "copy" : "move";
  clearMarks();
  if (host === docHost) hideTreeMarker();
  target = host === docHost ? sheetTarget(event, what) : sideTarget(event, what);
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

function sheetTarget(event: DragEvent, what: Dragged): DropTarget | null {
  const under = event.target as Element | null;
  const blockEl = under?.closest?.<HTMLElement>("[data-block]");

  // Rows and columns go into a table or a list when they are over one.
  if ((what.type === "rows" || what.type === "columns") && blockEl) {
    const blockId = blockEl.dataset.block!;
    const tableEl = under!.closest<HTMLElement>(".tbl");
    if (tableEl) {
      const frame = tableEl.getBoundingClientRect();
      if (what.type === "rows") {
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

function sideTarget(event: DragEvent, what: Dragged): DropTarget | null {
  const under = event.target as Element | null;
  const list = explorerRows();
  const rows = list.rows.filter((entry) => entry.kind === "page");
  if (!rows.length) return null;
  if (what.type === "page") {
    // In the tree: before, after or inside the row (`pagePlacementAt`).
    // On the note's own row, or below the last row: the note's top level, at its end.
    showLine(null);
    refusal = "";
    const moving = movingIds(what);
    fadeDragged();
    const why = (pageId: string, placement: PagePlacement) => pageDropRefusal(state.doc.pages, moving, { targetId: pageId, placement }) ?? "";
    const toTop = (note: HTMLElement): DropTarget => {
      hideMarkerLine();
      note.classList.add("drop-root");
      note.dataset.drop = moving.length > 1 ? `${moving.length} pages to the top level` : "To the top level";
      // Previewed where it lands: at the end of the note's pages.
      const tree = rows[0]!.el.closest<HTMLElement>(".tree");
      if (tree) showGhosts(tree, pageGhosts(moving, null, 0));
      return { kind: "tree-root" };
    };
    // A vault folder (or a file in it). Pages are not files: they stay in
    // their note. But the whole of a note is its file, which goes there;
    // for a note of one page that is what dragging its page means.
    const toFolder = (into: string, at: HTMLElement): DropTarget | null => {
      hideTreeMarker();
      const file = state.path;
      const whole = !!file && !copying() && new Set(moving.flatMap((id) => subtree(state.doc.pages, id).map((page) => page.id))).size === state.doc.pages.length;
      const mark = at.classList.contains("explorer__group--vault") ? at : (list.byKey(`file:${into}`)?.el ?? at);
      if (!whole) {
        refusal = PAGES_STAY;
        mark.classList.add("drop-no");
        mark.dataset.drop = "Pages stay in their note";
        return null;
      }
      if (vaultDropRefusal([file], into) || !vaultMovers([file], into).length) return null;
      mark.classList.add("drop-inside");
      mark.dataset.drop = `Move the note into ${vaultBaseName(into)}`;
      return { kind: "folder", file, into };
    };
    const heading = under?.closest?.<HTMLElement>(".explorer__group--vault");
    if (heading?.dataset.path) return toFolder(heading.dataset.path, heading);
    // The note's row (in Open notes, or in the vault): the top level.
    const found = list.of(under);
    if (found && found.kind !== "page" && found.kind !== "heading") {
      const noteRow = found.el;
      if (found.noteId === tabs.activeId()) return toTop(noteRow);
      hideTreeMarker();
      // Another open note's row: to the end of that note.
      const other = allNotes().find((note) => note.id === found.noteId);
      if (other) {
        noteRow.classList.add("drop-root");
        const count = moving.length > 1 ? `${moving.length} pages` : "";
        noteRow.dataset.drop = `${copying() ? "Copy" : "Move"}${count ? ` ${count}` : ""} to ${noteLabel(other)}`;
        return { kind: "note", sessionId: other.id };
      }
      if (found.path) return toFolder(vaultPasteFolder(found.path, found.kind === "folder"), noteRow);
      refusal = PAGES_STAY;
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
    const row = list.of(at);
    if (row?.kind !== "page") {
      // Below the last row: after the last top-level page (the top level, at its end).
      const last = [...rows].reverse().find((entry) => entry.depth === 0) ?? rows.at(-1)!;
      // With another row right after the pages (the next open note, a file),
      // the space below them is the gap that pushed it down: the gap closes,
      // and the row is back under the pointer to be dropped on.
      const end = rows.at(-1)!;
      if (child === null && list.after(end, true)) {
        hideTreeMarker();
        return null;
      }
      const bottom = end.el.getBoundingClientRect().bottom;
      if ((child !== null && event.clientY < bottom) || under?.closest?.(".explorer__group")) {
        hideTreeMarker();
        return null;
      }
      showTreeMarker(last, "after", moving);
      return { kind: "tree-root" };
    }
    if (row.pageId === what.pageId && moving.length === 1) {
      hideTreeMarker();
      return null;
    }
    // Its place in the layout: the row itself may be on its way to or from the gap.
    const top = child ? tree!.getBoundingClientRect().top + row.el.offsetTop : row.el.getBoundingClientRect().top;
    const y = (event.clientY - top) / (child ? row.el.offsetHeight : row.el.getBoundingClientRect().height);
    const placement = pageLanding(state.doc.pages, moving, row.pageId!, y, row.expanded === true);
    const refused = why(row.pageId!, placement);
    showTreeMarker(row, placement, moving, refused);
    // The marker says why; the pointer shows no drop there.
    if (refused && event.dataTransfer) event.dataTransfer.dropEffect = "none";
    return refused ? null : { kind: "tree", pageId: row.pageId!, placement };
  }
  showLine(null);
  const row = list.of(under);
  if (row?.kind !== "page") return null;
  row.el.classList.add("page--drop");
  return { kind: "page", pageId: row.pageId! };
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

function drop(event: DragEvent, what: Dragged): void {
  event.preventDefault();
  event.stopPropagation();
  const where = target;
  const copy = copying();
  const why = refusal;
  endDrag();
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

function land(what: Dragged, where: DropTarget, copy: boolean): void {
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
  what: Extract<Dragged, { type: "rows" | "columns" }>,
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

  if (where.kind === "folder") {
    void moveFiles([where.file], where.into);
    return;
  }

  if (where.kind === "note") {
    pages.sendToNote(ids, where.sessionId, copy);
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
