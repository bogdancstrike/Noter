import { snapTo, type Point, type Rect } from "./diagram";
import type { DiagramCanvas, NodeShape } from "./types";

/**
 * The diagram studio's geometry, kept free of the DOM so it can be
 * tested: where a pointer lands in the drawing, where a dropped shape
 * goes, how far an arrow key nudges, and how a selection is aligned and
 * spread out. `mainview/canvas.ts`, `studiodrag.ts`, `studiomenus.ts`
 * and the inspector all go through these.
 */

/** The on-screen box of the drawing: its client rect and the zoom it is drawn at. */
export interface View {
  left: number;
  top: number;
  zoom: number;
}

/**
 * A client (window) point as a point in the drawing. The canvas is a
 * scrolled stage with the SVG drawn at `zoom`, so the SVG's own client
 * rect already carries the scroll; only the zoom has to come off.
 */
export function clientToDiagram(clientX: number, clientY: number, view: View): Point {
  const zoom = view.zoom > 0 ? view.zoom : 1;
  return { x: (clientX - view.left) / zoom, y: (clientY - view.top) / zoom };
}

/** The inverse of `clientToDiagram`: where a drawing point sits in the window. */
export function diagramToClient(point: Point, view: View): Point {
  return { x: view.left + point.x * view.zoom, y: view.top + point.y * view.zoom };
}

export interface Size {
  w: number;
  h: number;
}

/** The size a new node of a shape is drawn at (the node tool and a drop alike). */
export function defaultNodeSize(shape: NodeShape): Size {
  return shape === "circle" ? { w: 120, h: 120 } : { w: 180, h: 90 };
}

/** The size a dropped network device is drawn at: an icon with its name under it. */
export const DEVICE_SIZE: Size = { w: 120, h: 100 };

/**
 * Where a box of `size` dropped with its middle at `point` puts its
 * top-left corner: on the grid when the canvas snaps, and never off the
 * top or the left of the page.
 */
export function dropTopLeft(point: Point, size: Size, canvas: DiagramCanvas): Point {
  return {
    x: Math.max(0, snapTo(point.x - size.w / 2, canvas)),
    y: Math.max(0, snapTo(point.y - size.h / 2, canvas)),
  };
}

/** The box a drop at `point` would fill: what the drop preview outlines. */
export function dropRect(point: Point, size: Size, canvas: DiagramCanvas): Rect {
  return { ...dropTopLeft(point, size, canvas), w: size.w, h: size.h };
}

/**
 * How far one press of an arrow key moves the selection.
 *
 * - With the grid snapping, a step is one grid pitch (Shift: five), so
 *   what sat on the grid stays on it.
 * - Without it, a step is 1 px (Shift: 10 px).
 * - Alt is always 1 px: the fine adjustment past the grid.
 */
export function nudgeStep(keys: { shift: boolean; alt: boolean }, canvas: DiagramCanvas): number {
  if (keys.alt) return 1;
  const grid = canvas.snap && canvas.grid > 0 ? canvas.grid : 0;
  if (grid) return keys.shift ? grid * 5 : grid;
  return keys.shift ? 10 : 1;
}

/** The (dx, dy) an arrow key asks for, or null for any other key. */
export function arrowDelta(key: string, step: number): Point | null {
  switch (key) {
    case "ArrowLeft":
      return { x: -step, y: 0 };
    case "ArrowRight":
      return { x: step, y: 0 };
    case "ArrowUp":
      return { x: 0, y: -step };
    case "ArrowDown":
      return { x: 0, y: step };
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ *
 * Align and distribute
 *
 * Both take the boxes as plain rects and hand back where each one's
 * top-left corner should go, in the same order, so the caller decides
 * what moving an element means (a box moves; a locked one does not).
 * ------------------------------------------------------------------ */

export type AlignHow = "left" | "centre" | "right" | "top" | "middle" | "bottom";

export const ALIGN_LABEL: Record<AlignHow, string> = {
  left: "Left edges",
  centre: "Centres",
  right: "Right edges",
  top: "Top edges",
  middle: "Middles",
  bottom: "Bottom edges",
};

/** Lines every box up on the edge or centre of the box around them all. */
export function alignRects(rects: Rect[], how: AlignHow): Point[] {
  if (rects.length < 2) return rects.map((rect) => ({ x: rect.x, y: rect.y }));
  const left = Math.min(...rects.map((rect) => rect.x));
  const right = Math.max(...rects.map((rect) => rect.x + rect.w));
  const top = Math.min(...rects.map((rect) => rect.y));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.h));
  return rects.map((rect) => {
    switch (how) {
      case "left":
        return { x: left, y: rect.y };
      case "right":
        return { x: right - rect.w, y: rect.y };
      case "centre":
        return { x: Math.round((left + right) / 2 - rect.w / 2), y: rect.y };
      case "top":
        return { x: rect.x, y: top };
      case "bottom":
        return { x: rect.x, y: bottom - rect.h };
      case "middle":
        return { x: rect.x, y: Math.round((top + bottom) / 2 - rect.h / 2) };
    }
  });
}

/**
 * Spreads the boxes so the gaps between them are equal along one axis.
 * The first and last (by position) stay where they are; it takes three
 * boxes to have anything to spread.
 */
export function distributeRects(rects: Rect[], axis: "x" | "y"): Point[] {
  const out = rects.map((rect) => ({ x: rect.x, y: rect.y }));
  if (rects.length < 3) return out;
  const size = axis === "x" ? "w" : "h";
  const order = rects.map((_, index) => index).sort((a, b) => rects[a]![axis] - rects[b]![axis]);
  const first = rects[order[0]!]!;
  const last = rects[order[order.length - 1]!]!;
  const span = last[axis] + last[size] - first[axis];
  const used = rects.reduce((total, rect) => total + rect[size], 0);
  const gap = (span - used) / (rects.length - 1);
  let cursor = first[axis];
  for (const index of order) {
    out[index]![axis] = Math.round(cursor);
    cursor += rects[index]![size] + gap;
  }
  return out;
}

/**
 * The topmost box within `reach` of a point, from a list in drawing
 * order (last on top): what the pointer is "near" for showing a shape's
 * connection handles, which sit just outside its edge.
 */
export function nearestBox<T extends { id: string } & Rect>(boxes: T[], point: Point, reach: number): T | null {
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const box = boxes[index]!;
    if (
      point.x >= box.x - reach &&
      point.x <= box.x + box.w + reach &&
      point.y >= box.y - reach &&
      point.y <= box.y + box.h + reach
    ) {
      return box;
    }
  }
  return null;
}
