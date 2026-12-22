/**
 * Where each page is scrolled. The sheet is taken down and drawn anew on
 * every change of its blocks, which would leave it at its top; and each
 * page is read at its own place, so another one starts at its top and one
 * gone back to is where it was left.
 */

/** Frames given to a page to grow tall enough again (code, drawings and pictures draw a little late). */
const FRAMES = 12;

const places = new Map<string, number>();
let shown: string | null = null;
let turn = 0;

/** Before the sheet is taken down: notes its place; the function returned puts `page` at its own, once it is drawn. */
export function keepScroll(host: HTMLElement, page: string): () => void {
  if (shown !== null) places.set(shown, host.scrollTop);
  shown = page;
  const top = places.get(page) ?? 0;
  const mine = (turn += 1);
  return () => {
    host.scrollTop = top;
    let reached = host.scrollTop;
    const settle = (frames: number) => {
      // Drawn again, or scrolled by something else meanwhile: that place counts.
      if (mine !== turn || !frames || Math.abs(host.scrollTop - reached) > 1 || Math.abs(reached - top) <= 1) return;
      host.scrollTop = top;
      reached = host.scrollTop;
      requestAnimationFrame(() => settle(frames - 1));
    };
    if (Math.abs(reached - top) > 1) requestAnimationFrame(() => settle(FRAMES));
  };
}
