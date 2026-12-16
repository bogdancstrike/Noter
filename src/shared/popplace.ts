/**
 * Where a popup goes next to the thing that opened it: pure geometry, so
 * it can be tested without a window.
 *
 * The popup hangs below its anchor (a button, or the line the caret is
 * on), or above it when there is more room there. It never covers the
 * anchor and never rises over the window's chrome (`view.top`, e.g. the
 * bottom of the title and menu bar): when it is taller than the room on
 * the chosen side, its height is capped to that room and it scrolls.
 */

export interface AnchorBox {
  left: number;
  top: number;
  bottom: number;
}

export interface ViewBox {
  width: number;
  height: number;
  /** The first row a popup may use (below the window's own bars). Default 0. */
  top?: number;
}

export interface PopupPlacement {
  left: number;
  top: number;
  /** The popup's height: its own when it fits, else the room on its side (it scrolls). */
  maxHeight: number;
  side: "below" | "above";
}

/**
 * Places a `width` × `height` popup against `anchor` inside `view`.
 * `gap` separates it from the anchor; `margin` keeps it off the edges.
 */
export function placePopup(
  anchor: AnchorBox,
  size: { width: number; height: number },
  view: ViewBox,
  gap = 4,
  margin = 6,
): PopupPlacement {
  const ceiling = Math.max(margin, view.top ?? 0);
  const floor = view.height - margin;
  const below = Math.max(0, floor - (anchor.bottom + gap));
  const above = Math.max(0, anchor.top - gap - ceiling);
  // Below is the natural side; above only when below is too short for
  // the whole popup and above has more room.
  const side = size.height <= below || below >= above ? "below" : "above";
  const room = side === "below" ? below : above;
  const height = Math.min(size.height, room);
  const top = side === "below" ? anchor.bottom + gap : anchor.top - gap - height;
  const left = Math.max(margin, Math.min(anchor.left, view.width - size.width - margin));
  return { left, top, maxHeight: height, side };
}
