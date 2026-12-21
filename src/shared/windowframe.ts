/**
 * Window geometry for resizing the frameless window from its edges.
 *
 * The view draws its own frame, so the desktop's resize borders are
 * gone; `layout.ts` puts thin grips on the edges and corners, and while
 * one is dragged it turns the pointer's travel into a new window frame
 * with `resizeFrame`, which the back end applies. Both sides use
 * `MIN_WINDOW`, so the window never shrinks past a usable size.
 */

export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Which edge or corner a grip is on: compass points, as CSS cursors name them. */
export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const RESIZE_EDGES: ResizeEdge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

/** The smallest window the layout still works in. */
export const MIN_WINDOW = { width: 640, height: 420 } as const;

/**
 * The frame after dragging `edge` by (dx, dy) screen pixels from `start`.
 * The opposite edge stays put: dragging the left edge past the minimum
 * width stops the window rather than pushing it to the right.
 */
export function resizeFrame(
  start: Frame,
  edge: ResizeEdge,
  dx: number,
  dy: number,
  min: { width: number; height: number } = MIN_WINDOW,
): Frame {
  let { x, y, width, height } = start;
  if (edge.includes("e")) width = Math.max(min.width, start.width + dx);
  if (edge.includes("w")) {
    width = Math.max(min.width, start.width - dx);
    x = start.x + start.width - width;
  }
  if (edge.includes("s")) height = Math.max(min.height, start.height + dy);
  if (edge.includes("n")) {
    height = Math.max(min.height, start.height - dy);
    y = start.y + start.height - height;
  }
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}
