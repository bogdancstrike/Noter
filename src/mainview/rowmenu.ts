/**
 * A right-click menu for an explorer row (A27).
 *
 * The menu hangs from the pointer's x, just below the row (or just above
 * it when there is more room there), so it never covers the name of the
 * row it acts on; and while it is open that row carries a context
 * outline (`.is-context`), so it is plain which one that is. The mark is
 * kept by key, not by element, because opening a menu often repaints the
 * sidebar (dropping a selection does): the explorer calls
 * `markContextRow` after each paint.
 */
import { placePopup } from "../shared/popplace";
import { menuAt, menuIsOpen, type MenuEntry } from "./dom";

/** The `data-key` of the row whose menu is open. */
let contextKey: string | null = null;
let watcher: MutationObserver | null = null;

/** Puts the context outline back on the row whose menu is open, after a repaint of `root`. */
export function markContextRow(root: ParentNode): void {
  if (!contextKey) return;
  root.querySelector(`[data-key="${CSS.escape(contextKey)}"]`)?.classList.add("is-context");
}

function unmark(): void {
  contextKey = null;
  watcher?.disconnect();
  watcher = null;
  for (const row of document.querySelectorAll(".is-context")) row.classList.remove("is-context");
}

/**
 * Opens `entries` for `row`. `x` is the pointer's x for a right-click;
 * from the keyboard (the Menu key, Shift F10) leave it out and the menu
 * lines up a little in from the row's left edge.
 */
export function openRowMenu(given: HTMLElement, entries: MenuEntry[], x?: number): void {
  unmark();
  // Dropping a selection repaints the tree: measure the row as it is drawn now.
  const key = given.dataset.key ?? null;
  const row = given.isConnected || !key ? given : (document.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? given);
  const box = row.getBoundingClientRect();
  const left = x ?? box.left + 24;
  menuAt(left, box.bottom + 2, entries);
  if (!menuIsOpen()) return;
  // menuAt flips up over the point when there is no room below, which
  // would cover the row: place it again against the whole row instead.
  const pop = [...document.querySelectorAll<HTMLElement>("body > .pop:not(.pop--sub)")].at(-1);
  if (pop) {
    const spot = placePopup(
      { left, top: box.top, bottom: box.bottom },
      { width: pop.offsetWidth, height: pop.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      2,
    );
    pop.style.left = `${spot.left}px`;
    pop.style.top = `${spot.top}px`;
    if (spot.maxHeight < pop.offsetHeight) {
      pop.style.boxSizing = "border-box";
      pop.style.maxHeight = `${spot.maxHeight}px`;
      pop.style.overflowY = "auto";
    }
  }
  contextKey = key;
  row.classList.add("is-context");
  // The mark goes when the menu does, however it closes (a choice, Esc, a click away).
  watcher = new MutationObserver(() => {
    if (!menuIsOpen()) unmark();
  });
  watcher.observe(document.body, { childList: true });
}
