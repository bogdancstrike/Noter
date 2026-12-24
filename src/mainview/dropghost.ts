import { h } from "./dom";

/**
 * The preview of a drop in the explorer, shared by the page tree
 * (dnd.ts) and the vault's files (filedrag.ts): the rows below the
 * landing spot move apart and what is dragged is drawn in the gap, at the
 * depth and in the place it will take.
 *
 * The rows move by a transform only, so their layout (`offsetTop`) stays
 * what it was. Where the pointer is must be read from that layout, with
 * `childAt`, never from the element under it: otherwise a row that moves
 * out from under the pointer changes the target, which moves the row back,
 * and the preview flickers.
 */

export interface Ghost {
  /** The child of the tree it lands in front of; null: after the last one. */
  before: HTMLElement | null;
  /** How deep it will be in that tree: the style turns it into an indent, as it does the rows'. */
  depth: number;
  icon: string;
  title: string;
  /** Said dimly after the title ("3 inside"). */
  note?: string;
}

/** At most this many rows are drawn at one spot; the last says how many more. */
const MOST = 3;

let host: HTMLElement | null = null;
let drawn: HTMLElement[] = [];
let shown = "";
/** Numbers for the rows, to tell whether a preview is the one already drawn. */
const numbers = new WeakMap<HTMLElement, number>();
let count = 0;

function numberOf(el: HTMLElement | null): number {
  if (!el) return 0;
  if (!numbers.has(el)) numbers.set(el, (count += 1));
  return numbers.get(el)!;
}

/** A tree's own rows, without the markers drawn over them. */
function childrenOf(tree: HTMLElement): HTMLElement[] {
  return ([...tree.children] as HTMLElement[]).filter((el) => !el.matches(".drop-ghost, .tree-drop"));
}

/**
 * The tree's child at a height on screen, where it is without the
 * preview's gap. Null: below the last one. Undefined: the tree has no
 * layout to go by.
 */
export function childAt(tree: HTMLElement, clientY: number): HTMLElement | null | undefined {
  if (!tree.offsetHeight) return undefined;
  const y = clientY - tree.getBoundingClientRect().top;
  return childrenOf(tree).find((el) => y < el.offsetTop + el.offsetHeight + 1) ?? null;
}

/** Folds what lands at one spot into at most `MOST` rows. */
function atMost(spot: Ghost[]): Ghost[] {
  if (spot.length <= MOST) return spot;
  const more = spot.length - MOST + 1;
  return [...spot.slice(0, MOST - 1), { ...spot[MOST - 1]!, icon: "", title: `and ${more} more`, note: "" }];
}

/**
 * Draws `ghosts` in `tree` (whose rows are its children, and which is
 * their offset parent). A gap opens only from `openFrom` pixels down: rows
 * at or above the pointer stay put, and a landing spot up there is a line
 * with the name on it.
 */
export function showGhosts(tree: HTMLElement, ghosts: Ghost[], openFrom = 0): void {
  const rows = childrenOf(tree);
  // The rows drawn change as the tree scrolls (rowwindow.ts): new ones are moved too.
  const key = `${rows.length},${numberOf(rows[0] ?? null)},${numberOf(rows.at(-1) ?? null)}|${openFrom}|${ghosts.map((g) => `${numberOf(g.before)},${g.depth},${g.title},${g.note ?? ""}`).join("|")}`;
  if (host === tree && tree.isConnected && shown === key && drawn.every((el) => el.isConnected)) return;
  if (host && host !== tree) hideGhosts();
  drawn.forEach((el) => el.remove());
  drawn = [];
  host = tree;
  shown = key;

  const height = rows.find((el) => el.matches('[role="treeitem"]'))?.offsetHeight ?? 0;
  const step = height + 1;
  let shift = 0;
  const drawSpot = (before: HTMLElement | null, y: number) => {
    const all = ghosts.filter((ghost) => ghost.before === before);
    if (!all.length) return;
    const open = y >= openFrom;
    const spot = open ? atMost(all) : [{ ...all[0]!, note: all.length > 1 ? `and ${all.length - 1} more` : all[0]!.note }];
    spot.forEach((ghost, i) => {
      const el = h(
        `div.drop-ghost${open ? "" : ".drop-ghost--line"}`,
        { "aria-hidden": "true", style: { top: `${open ? y + shift + i * step : y - 1}px`, "--level": String(ghost.depth), height: open ? `${height}px` : "2px" } },
        h(
          "span.drop-ghost__name",
          {},
          ghost.icon ? h("span.drop-ghost__icon", { html: ghost.icon }) : null,
          h("span.drop-ghost__title", { text: ghost.title }),
          ghost.note ? h("span.drop-ghost__note", { text: ghost.note }) : null,
        ),
      );
      drawn.push(el);
    });
    if (open) shift += spot.length * step;
  };
  for (const row of rows) {
    drawSpot(row, row.offsetTop);
    const moved = shift ? `translateY(${shift}px)` : "";
    if (row.style.transform !== moved) row.style.transform = moved;
  }
  const last = rows.at(-1);
  drawSpot(null, last ? last.offsetTop + last.offsetHeight + 1 : 0);
  // Room for the rows moved down, so they don't cover what follows the tree.
  tree.style.paddingBottom = "";
  if (shift) tree.style.paddingBottom = `${(parseFloat(getComputedStyle(tree).paddingBottom) || 0) + shift}px`;
  tree.append(...drawn);
}

export function hideGhosts(): void {
  drawn.forEach((el) => el.remove());
  drawn = [];
  shown = "";
  if (host) {
    for (const row of childrenOf(host)) row.style.transform = "";
    host.style.paddingBottom = "";
  }
  host = null;
}
