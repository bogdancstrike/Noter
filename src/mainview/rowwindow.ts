/**
 * Draws the explorer's rows that are in sight, and a little beyond; empty
 * space of the right height stands for the others (docs/adr/0002,
 * rule 2). A row that still looks the same keeps its element, so a change
 * of one row costs that row, whatever the size of the vault.
 *
 * Rows lie in boxes inside one another (`Strip`): the vault's, the open
 * notes', a note's pages, a page's headings. The rows of a box are all
 * one height, measured from a drawn one.
 */
import { h } from "./dom";
import type { ExplorerRow } from "./explorertree";
import { arrange, rowsNear, type Range, type RowSize, type Strip } from "./rowboxes";

/** Pixels drawn beyond what is in sight, and how near its end they may come before more is drawn. */
const BEYOND = 600;
const SPARE = 250;
/** A row's height until one was measured. */
const GUESS = 26;

interface Drawn {
  el: HTMLElement;
  source: unknown;
  look: string;
}

export class RowWindow {
  private strips: Strip[] = [];
  private readonly drawn = new Map<string, Drawn>();
  private readonly ranges = new Map<HTMLElement, Range>();
  private readonly gaps = new WeakMap<HTMLElement, HTMLElement[]>();
  private readonly sizes = new WeakMap<HTMLElement, RowSize>();
  private brought: string | null = null;

  /** `held`: the rows drawn wherever they are (the tab stop); `scrolled`: rows came or went as the list moved. */
  constructor(
    private readonly host: HTMLElement,
    private readonly held: () => (string | null)[],
    private readonly scrolled: () => void,
  ) {
    const follow = () => this.host.isConnected && this.settle() && this.scrolled();
    host.addEventListener("scroll", follow, { capture: true, passive: true });
    new ResizeObserver(follow).observe(host);
  }

  /** Draws these boxes (one inside another after it), each row that changed anew. */
  draw(strips: Strip[]): void {
    this.strips = strips;
    this.brought = null;
    for (const strip of strips) {
      const [from, to] = this.ranges.get(strip.el) ?? [0, 0];
      this.fill(strip, [from, Math.max(to, from + 1)], true);
    }
    for (const strip of strips) this.measure(strip);
    this.settle();
    this.forget();
  }

  /** Draws the rows that came near what is in sight. True when there were any. */
  settle(): boolean {
    let any = false;
    // A box drawn moves what is below it: looked at again, until all hold.
    for (let turn = 0, more = true; more && turn < 5; turn += 1) {
      more = false;
      for (const strip of this.strips) {
        const now = this.ranges.get(strip.el)!;
        const needed = rowsNear(this.host, strip, this.size(strip), SPARE);
        if (needed[0] >= now[0] && needed[1] <= now[1]) continue;
        this.fill(strip, rowsNear(this.host, strip, this.size(strip), BEYOND));
        any = more = true;
      }
    }
    if (any) this.forget();
    return any;
  }

  /** The element of a row, drawn in its place if it was out of sight. */
  bring(key: string): HTMLElement | null {
    for (const strip of this.strips) {
      const row = strip.list.byKey(key);
      if (!row || strip.list.own[row.at] !== row) continue;
      if (!row.el) {
        this.brought = key;
        this.fill(strip, this.ranges.get(strip.el)!);
        this.forget();
      }
      return row.el;
    }
    return null;
  }

  /** Puts the rows of `range`, and those held, in the box, with space for the others. */
  private fill(strip: Strip, range: Range, changed = false): void {
    const { own, graft } = strip.list;
    const to = Math.min(range[1], own.length);
    const from = Math.min(range[0], to);
    this.ranges.set(strip.el, [from, to]);
    const rows = own.slice(from, to);
    for (const key of new Set([...this.held(), this.brought, this.inUse()])) {
      const row = key === null ? null : strip.list.byKey(key);
      if (row && own[row.at] === row && (row.at < from || row.at >= to)) rows.push(row);
    }
    rows.sort((a, b) => a.at - b.at);

    const pool = this.gaps.get(strip.el) ?? [];
    this.gaps.set(strip.el, pool);
    const size = this.size(strip);
    const wanted = [...(strip.head ?? [])];
    let next = 0;
    let spaces = 0;
    const upTo = (at: number) => {
      const rowsHere = at - next;
      next = at;
      if (rowsHere <= 0) return;
      const gap = (pool[spaces] ??= h("div.explorer__gap", { "aria-hidden": "true" }));
      const height = `${rowsHere * (size.row + size.space) - size.space}px`;
      if (gap.style.height !== height) gap.style.height = height;
      wanted.push(gap);
      spaces += 1;
    };
    let grafted = !graft;
    const passGraft = (at: number) => {
      if (grafted || graft!.after.at >= at) return;
      upTo(graft!.after.at + 1);
      wanted.push(graft!.el);
      grafted = true;
    };
    for (const row of rows) {
      passGraft(row.at);
      upTo(row.at);
      wanted.push(this.elementOf(strip, row, changed));
      next = row.at + 1;
    }
    passGraft(own.length);
    upTo(own.length);
    arrange(strip.el, [...wanted, ...(strip.tail ?? [])]);
  }

  /** The row's element: the one it had while it looks the same. */
  private elementOf(strip: Strip, row: ExplorerRow, changed: boolean): HTMLElement {
    const was = this.drawn.get(row.key);
    if (was && !changed && was.source === row.source) row.el = was.el;
    else {
      const look = JSON.stringify(strip.look(row));
      const same = was && was.source === row.source && was.look === look && !was.el.querySelector(".inline-rename");
      row.el = same ? was.el : strip.draw(row);
      this.drawn.set(row.key, { el: row.el, source: row.source, look });
    }
    // Only some of the rows are in the page: a screen reader is told how many there are.
    set(row.el, "aria-posinset", String(row.nth));
    set(row.el, "aria-setsize", String(row.beside.count));
    return row.el;
  }

  /** The row being typed in or holding the focus. */
  private inUse(): string | null {
    const active = document.activeElement;
    return active && this.host.contains(active) ? (active.closest<HTMLElement>('[role="treeitem"]')?.dataset.key ?? null) : null;
  }

  private size(strip: Strip): RowSize {
    return this.sizes.get(strip.el) ?? { row: GUESS, space: 1 };
  }

  /** Reads how high the rows of a box are; other than thought, its spaces are made again. */
  private measure(strip: Strip): void {
    const el = strip.list.own[this.ranges.get(strip.el)![0]]?.el;
    const row = el?.getBoundingClientRect().height ?? 0;
    if (!row) return;
    const space = parseFloat(getComputedStyle(strip.el).rowGap) || 0;
    const was = this.size(strip);
    this.sizes.set(strip.el, { row, space });
    if (was.row !== row || was.space !== space) this.fill(strip, this.ranges.get(strip.el)!);
  }

  /** Lets go of the rows no longer in the page. */
  private forget(): void {
    const boxes = new Set(this.strips.map((strip) => strip.el));
    for (const el of this.ranges.keys()) if (!boxes.has(el)) this.ranges.delete(el);
    for (const [key, { el }] of this.drawn) {
      if (this.host.contains(el)) continue;
      this.drawn.delete(key);
      for (const strip of this.strips) {
        const row = strip.list.byKey(key);
        if (row?.el === el) row.el = null;
      }
    }
  }
}

function set(el: HTMLElement, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}
