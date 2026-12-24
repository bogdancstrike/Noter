/**
 * The boxes the explorer's rows lie in, for `rowwindow.ts`: which of a
 * box's rows are near what is in sight, and putting elements in a box in
 * order without moving those already there.
 */
import type { ExplorerRow, RowList } from "./explorertree";

/** One box of rows. */
export interface Strip {
  el: HTMLElement;
  list: RowList;
  /** What is in the box before and after its rows. */
  head?: HTMLElement[];
  tail?: HTMLElement[];
  /** Everything a row shows and its handlers go by, as plain data: when it is the same, so is the row. */
  look(row: ExplorerRow): object;
  draw(row: ExplorerRow): HTMLElement;
}

/** Rows drawn of a box with no layout to go by (a hidden sidebar). */
const UNSEEN = 200;
/** Drag marks laid over the rows (dnd.ts, dropghost.ts): not this module's. */
const OVERLAY = ".tree-drop, .drop-ghost";
/** The empty space that stands for rows not drawn (rowwindow.ts). */
const GAP = ".explorer__gap";

/** How high a row is, and the space under it. */
export interface RowSize {
  row: number;
  space: number;
}
/** The rows from the first to before the second. */
export type Range = [from: number, to: number];

/** The rows of a box within `beyond` pixels of what `host` shows. */
export function rowsNear(host: HTMLElement, strip: Strip, size: RowSize, beyond: number): Range {
  const { own, graft } = strip.list;
  if (!own.length) return [0, 0];
  if (!host.clientHeight) return [0, Math.min(UNSEEN, own.length)];
  let { top, bottom } = host.getBoundingClientRect();
  // The open notes scroll in a box of their own.
  const inner = strip.el.closest<HTMLElement>(".explorer__open")?.getBoundingClientRect();
  if (inner) [top, bottom] = [Math.max(top, inner.top), Math.min(bottom, inner.bottom)];
  const start = strip.el.children[strip.head?.length ?? 0]!.getBoundingClientRect().top;
  const step = size.row + size.space;
  const split = graft ? graft.after.at + 1 : Infinity;
  const between = graft ? graft.el.getBoundingClientRect().height + size.space : 0;
  const at = (y: number) => {
    const down = y - start;
    return Math.floor(down < split * step ? down / step : Math.max(split - 1, (down - between) / step));
  };
  const within = (n: number) => Math.min(own.length, Math.max(0, n));
  const from = within(at(top - beyond));
  return [from, Math.max(from, within(at(bottom + beyond) + 1))];
}

/**
 * Makes `children` the children of `box`, in this order. One already in its place is not moved: it keeps the focus
 * and a press. Where a space and a row changed places, it is the space that moves.
 */
export function arrange(box: HTMLElement, children: HTMLElement[]): void {
  const wanted = new Set<Element>(children);
  for (const child of [...box.children]) if (!wanted.has(child) && !child.matches(OVERLAY)) child.remove();
  let next = box.firstElementChild;
  for (const child of children) {
    const here = child.parentElement === box && !child.matches(GAP);
    while (next && (next.matches(OVERLAY) || (here && next.matches(GAP)))) {
      const after: Element | null = next.nextElementSibling;
      if (next.matches(GAP)) next.remove();
      next = after;
    }
    if (child === next) next = next.nextElementSibling;
    else box.insertBefore(child, next);
  }
}
