/**
 * A drag from start to end, the same for whatever is dragged: blocks,
 * rows and columns and pages (dnd.ts), vault files and folders
 * (filedrag.ts). One drag is on at a time, and this module holds what it
 * carries; where it may land and what marks the spot is the kind's own.
 *
 * What it takes care of, once for all of them:
 *
 *   - A place answers the drag from dragenter as well as dragover: WebKit
 *     takes the answer to entering a new element from dragenter, so let go
 *     just after crossing into another row and nothing was dropped.
 *   - Whether the pointer left a place: WebKitGTK gives a dragleave no
 *     relatedTarget and sends it after entering the next row, and a row
 *     taken away by a repaint sends one too.
 *   - Holding over something shut opens it after a moment (`holdOpen`).
 *   - The explorer drawn again under the drag (a folder opening, a file
 *     written by another program): `explorerRedrawn` fades the dragged
 *     rows and marks the landing place again, on the new rows. The pointer
 *     may not move again before the drop.
 *   - The end, on a drop or on dragend, heard on the row dragged too: once
 *     a repaint took that row out of the page its dragend reaches nobody
 *     else.
 *   - The explorer scrolls while a drag is held near its top or bottom.
 */
import type { VaultNode } from "../shared/types";
import { hideGhosts } from "./dropghost";

/** A vault file or folder being dragged, as its row shows it. */
export interface DraggedFile {
  path: string;
  name: string;
  kind: VaultNode["kind"];
  icon: string;
  title: string;
}

export type DragPayload =
  /** A block by its handle; `blockIds` when it is one of a picked run. */
  | { type: "block"; blockId: string; blockIds?: string[] }
  | { type: "rows"; blockId: string; from: number; to: number }
  | { type: "columns"; blockId: string; from: number; to: number }
  /** A page by its row; `pageIds` when it is one of several picked (each moves with what is inside it). */
  | { type: "page"; pageId: string; pageIds?: string[] }
  /** Vault files and folders by a row: the picked ones when it is one of them. */
  | { type: "files"; files: DraggedFile[] };

export type DragType = DragPayload["type"];
type Carrying<K extends DragType> = Extract<DragPayload, { type: K }>;

/** How one kind of drag shows while it is on. */
export interface DragLook {
  /** The explorer rows that move, as drawn now, and the class that fades them. */
  faded?: { rows: () => (HTMLElement | null | undefined)[]; as: string };
  /** The explorer was drawn again: marks where the drag would land on the new rows. */
  redraw?(): void;
  /** The pointer is over no place that takes it: forget where it would land. The marks in the explorer and the preview go by themselves. */
  left?(): void;
  /** The drag is over, dropped or called off. */
  ended?(): void;
}

let now: { what: DragPayload; look: DragLook } | null = null;

/** What is being dragged, if anything. */
export function dragging(): DragPayload | null {
  return now?.what ?? null;
}

/** A drag starts (call from its dragstart). */
export function beginDrag(event: DragEvent, what: DragPayload, look: DragLook = {}): void {
  endDrag();
  settled();
  now = { what, look };
  freeMoves = 0;
  event.target?.addEventListener("dragend", endDrag, { once: true });
}

/** The drag is over: call before acting on a drop. Harmless when none is on. */
export function endDrag(): void {
  edgeSince = 0;
  if (!now) return;
  const { look } = now;
  leave();
  now = null;
  if (look.faded) document.querySelectorAll(`.${look.faded.as}`).forEach((row) => row.classList.remove(look.faded!.as));
  look.ended?.();
}

document.addEventListener("dragend", endDrag);

/**
 * Called off (Esc) after its row was drawn again, a drag's "dragend" gets
 * nowhere. It is over at the next press, or once the pointer moves on with
 * no button down. One such "pointermove" proves nothing: Wayland sends one
 * just before the drop, and ending the drag there loses the drop.
 */
const MOVES_ON = 5;
let freeMoves = 0;
document.addEventListener("pointerdown", endDrag, true);
document.addEventListener("dragover", () => void (freeMoves = 0), true);
document.addEventListener(
  "pointermove",
  (event) => {
    freeMoves = now && event.buttons === 0 ? freeMoves + 1 : 0;
    if (freeMoves >= MOVES_ON) endDrag();
  },
  true,
);

/** Fades the dragged rows. */
export function fadeDragged(): void {
  const faded = now?.look.faded;
  if (faded) for (const row of faded.rows()) row?.classList.add(faded.as);
}

/** What was dropped, while it is being carried out. */
let settling: DragLook | null = null;

/**
 * Keeps a drop looking dropped until `done`, for one that takes a moment
 * (files moved on disk): the dragged rows stay faded and the preview
 * where it is, instead of everything going back and then jumping. `redraw`
 * marks the landing place. Call after `endDrag`.
 */
export function settle(look: DragLook, done: Promise<unknown>): void {
  settling = look;
  explorerRedrawn();
  const over = () => settling === look && settled();
  done.then(over, over);
}

function settled(): void {
  const look = settling;
  settling = null;
  if (!look) return;
  clearMarks();
  hideGhosts();
  if (look.faded) document.querySelectorAll(`.${look.faded.as}`).forEach((row) => row.classList.remove(look.faded!.as));
}

/** The explorer was drawn again; under a drag its marks go back on. */
export function explorerRedrawn(): void {
  if (settling) {
    const rows = settling.faded?.rows().filter((row) => !!row) ?? [];
    // Listed in its new place already: the preview has done its work.
    if (!rows.length) settled();
    else {
      for (const row of rows) row!.classList.add(settling.faded!.as);
      settling.redraw?.();
    }
  }
  if (!now) return;
  fadeDragged();
  now.look.redraw?.();
}

/* ------------------------------------------------------------------ *
 * Marks on the explorer's rows
 * ------------------------------------------------------------------ */

const MARKS = ["page--drop", "drop-inside", "drop-no", "drop-root", "drop-parent"];

/** Takes the marks of a landing place off the explorer (the dragged rows stay faded, a preview stays). */
export function clearMarks(): void {
  document.querySelectorAll(MARKS.map((mark) => `.explorer .${mark}`).join(", ")).forEach((el) => el.classList.remove(...MARKS));
  document.querySelectorAll(".explorer [data-drop]").forEach((el) => el.removeAttribute("data-drop"));
}

/** Nothing to land on here: every mark and the preview go. */
export function leave(): void {
  letGo();
  clearMarks();
  hideGhosts();
  now?.look.left?.();
}

/* ------------------------------------------------------------------ *
 * A place that takes drags
 * ------------------------------------------------------------------ */

export interface DropPlace<K extends DragType> {
  over(event: DragEvent, what: Carrying<K>): void;
  drop(event: DragEvent, what: Carrying<K>): void;
}

/** Whether a drag event's pointer is over `host` (its edge counts as outside). */
function inside(host: HTMLElement, event: DragEvent): boolean {
  const box = host.getBoundingClientRect();
  return event.clientX > box.left && event.clientX < box.right && event.clientY > box.top && event.clientY < box.bottom;
}

/** Makes `host` a place for drags of `types`; any other drag passes it by. `capture`: before what is inside it hears of them. */
export function takeDrags<K extends DragType>(host: HTMLElement, types: readonly K[], place: DropPlace<K>, capture = false): void {
  const mine = (): Carrying<K> | null => (now && (types as readonly DragType[]).includes(now.what.type) ? (now.what as Carrying<K>) : null);
  const over = (event: DragEvent) => {
    const what = mine();
    if (what) place.over(event, what);
  };
  host.addEventListener("dragover", over, capture);
  host.addEventListener("dragenter", over, capture);
  host.addEventListener(
    "drop",
    (event) => {
      const what = mine();
      if (what) place.drop(event, what);
    },
    capture,
  );
  host.addEventListener("dragleave", (event) => {
    if (!mine() || !(event.target as Node | null)?.isConnected) return;
    const into = event.relatedTarget as Node | null;
    if (into ? host.contains(into) : inside(host, event)) return;
    leave();
  });
}

/* ------------------------------------------------------------------ *
 * Held over something shut, it opens
 * ------------------------------------------------------------------ */

const HOLD_MS = 650;
let holdTimer = 0;
let heldOver = "";

/** The drag is over `key`, which is shut: `open` runs once it has stayed there a moment. */
export function holdOpen(key: string, open: () => void): void {
  if (heldOver === key) return;
  letGo();
  heldOver = key;
  holdTimer = window.setTimeout(() => now && open(), HOLD_MS);
}

/** The drag is no longer over what it was held over (unless that is `except`). */
export function letGo(except?: string): void {
  if (heldOver === except) return;
  clearTimeout(holdTimer);
  heldOver = "";
}

/* ------------------------------------------------------------------ *
 * The explorer scrolls under a drag
 * ------------------------------------------------------------------ */

/** Since when a drag has been held in an edge zone of the explorer (0: not in one), and which. */
let edgeSince = 0;
let edgeKey = "";

/**
 * Scrolls the explorer while a drag is held near the top or bottom edge
 * of its scrolling part (the open notes group, or the whole explorer),
 * faster the nearer the edge. Only after the pointer has stayed in the
 * edge zone for a moment: a drop on the row at the very edge must not
 * scroll the rows away under the pointer first. Any drag does it, a file
 * from outside too.
 */
export function scrollUnderDrags(host: HTMLElement): void {
  const over = (event: DragEvent) => scrollAtEdge(host, event);
  host.addEventListener("dragover", over, true);
  host.addEventListener("dragenter", over, true);
}

function scrollAtEdge(host: HTMLElement, event: DragEvent): void {
  let el = event.target instanceof Element ? event.target : null;
  const stop = host.parentElement;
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
