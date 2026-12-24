/**
 * The explorer holds still under the pointer, though a change may draw
 * any of its rows again (vaultview.ts `render`):
 *
 *   - Not between a press and its release. A click is a press and a
 *     release on the same element, and a drag starts from the element
 *     pressed: a row swapped for its twin in between loses both. A redraw
 *     asked for meanwhile (a field left, a save, a file written by another
 *     program) is done once the button is up.
 *   - Not scrolled away. The list stays where it was: by the row just
 *     clicked, which stays under the pointer when rows come or go above it
 *     (a note joins Open notes, another's pages fold away), else by the
 *     first row in sight.
 */
import { dragging } from "./draglife";
import { explorerRows, rowElement, type ExplorerRow } from "./explorertree";

let pressed = false;
let pressedAt = -Infinity;
let waiting: (() => void) | null = null;

/** This long after a press, what it brings (a note opened) keeps the row pressed where it is. */
const FOLLOWS_PRESS_MS = 2000;

function released(): void {
  pressed = false;
  const draw = waiting;
  waiting = null;
  draw?.();
}

/** Once the event at hand, and the click it may bring, are done with. */
const releasedSoon = () => {
  if (pressed) setTimeout(released, 0);
};

document.addEventListener(
  "pointerdown",
  (event) => {
    if (event.button !== 0 || !(event.target as Element | null)?.closest?.(".vault__tree")) return;
    pressed = true;
    pressedAt = performance.now();
  },
  true,
);
for (const type of ["pointerup", "pointercancel", "dragstart", "dragend"]) document.addEventListener(type, releasedSoon, true);
// Let go outside the window: heard of when the pointer is back.
document.addEventListener("pointermove", (event) => event.buttons === 0 && releasedSoon(), true);
window.addEventListener("blur", releasedSoon);
// The click has its element: what it does may draw at once.
window.addEventListener("click", () => (pressed = false), true);

/** Whether a redraw must wait for the button to come up; `draw` is then done at that time (the last one asked for). */
export function waitForRelease(draw: () => void): boolean {
  if (pressed) waiting = draw;
  else waiting = null;
  return pressed;
}

/** Whether the pointer was pressed in the explorer just now: what changes is likely what it asked for. */
export function justPressed(): boolean {
  return performance.now() - pressedAt < FOLLOWS_PRESS_MS;
}

/** Whether a row is in sight in `host`, under its sticky head (`top` pixels). */
export function inSight(host: HTMLElement, el: HTMLElement, top = 0): boolean {
  const frame = host.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  return box.height > 0 && box.top >= frame.top + top - 1 && box.bottom <= frame.bottom + 1;
}

/**
 * Notes where `host` is scrolled, before it is drawn again; the function
 * returned puts it back, on the new rows. `focusKey` is the row last
 * clicked, `top` the height of what sticks over the list.
 */
export function holdPlace(host: HTMLElement, focusKey: string | null, top: number): () => void {
  const scrolled = host.scrollTop;
  // The open notes scroll in a box of their own: a row there says nothing about this one.
  const usable = (row: ExplorerRow | null | undefined): row is ExplorerRow & { el: HTMLElement } => !!row?.el?.isConnected && !row.el.closest(".explorer__open") && inSight(host, row.el, top);
  const list = explorerRows();
  const clicked = justPressed() && !dragging() ? list.byKey(focusKey) : null;
  const anchor = usable(clicked) ? clicked : scrolled > 0 ? list.rows.find(usable) : undefined;
  const was = anchor?.el.getBoundingClientRect().top ?? 0;
  return () => {
    host.scrollTop = scrolled;
    const now = anchor && rowElement(anchor.key);
    if (now) host.scrollTop += now.getBoundingClientRect().top - was;
  };
}
