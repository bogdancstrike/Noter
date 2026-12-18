import { ICONS } from "../shared/icons";
import { DEVICE_SIZE, defaultNodeSize, dropRect, type Size } from "../shared/studiogeom";
import { SHAPE_LABEL } from "../shared/types";
import { canvasPointAt, setDropPreview, viewCentre } from "./canvas";
import { addPaletteItem, diagram, type PaletteItem } from "./diagramops";
import { h } from "./dom";
import { paint, state } from "./state";

/**
 * Dragging things off the studio's palette onto the canvas.
 *
 * Done with pointer events rather than HTML5 drag and drop. WebKitGTK
 * (the app's webview) does not reliably pass a custom MIME type through
 * to `dragover`, and HTML5 drag gives no say over the picture that
 * follows the pointer. Here a press on a palette item that travels a
 * few pixels becomes a drag: a ghost follows the pointer, the canvas
 * outlines where the item would land (snapped to the grid), and letting
 * go over the canvas puts it there. A press that does not travel is
 * still the item's ordinary click. Escape cancels a drag.
 */

/** How far the pointer must travel before a press becomes a drag. */
const THRESHOLD = 4;

interface Pending {
  item: PaletteItem;
  source: HTMLElement;
  pointerId: number;
  startX: number;
  startY: number;
  ghost: HTMLElement | null;
}

let pending: Pending | null = null;

/** Set when a drag ends, so the click that follows the release is swallowed. */
let swallowClick = false;

/** A short name for an item: the ghost's caption and the menus' wording. */
export function itemLabel(item: PaletteItem): string {
  if (item.kind === "shape") return SHAPE_LABEL[item.shape];
  if (item.kind === "icon") return ICONS[item.icon]?.name ?? "Icon";
  return { node: "Node", text: "Text", zone: "Zone", entity: "Entity", rack: "Rack", legend: "Legend" }[item.tool];
}

/** Roughly how big the item will be, for the drop preview. */
function itemSize(item: PaletteItem): Size {
  if (item.kind === "shape") return defaultNodeSize(item.shape);
  if (item.kind === "icon") return ICONS[item.icon]?.role ? DEVICE_SIZE : defaultNodeSize(state.dia.shape);
  switch (item.tool) {
    case "node":
      return state.dia.icon && ICONS[state.dia.icon]?.role ? DEVICE_SIZE : defaultNodeSize(state.dia.shape);
    case "text":
      return { w: 240, h: 60 };
    case "zone":
      return { w: 300, h: 200 };
    case "entity":
      return { w: 200, h: 100 };
    case "rack":
      return { w: 260, h: 520 };
    case "legend":
      return { w: 220, h: 120 };
  }
}

/**
 * Puts a palette item at the middle of what the canvas shows: the
 * keyboard and right-click way to add one, and what "Add to canvas" does.
 */
export function addAtViewCentre(item: PaletteItem): void {
  if (!diagram()) return;
  // Clicked again straight away: step the next one down and right, so
  // they do not pile up on one spot.
  const centre = selectionIsJustAdded() && lastCentre ? { x: lastCentre.x + 30, y: lastCentre.y + 30 } : viewCentre();
  const id = addPaletteItem(item, centre);
  lastAdded = id;
  lastCentre = centre;
  if (id) paint("palette", "canvas", "inspector");
}

/** The element the last palette click added, while it is still the only thing selected. */
let lastAdded: string | null = null;
let lastCentre: { x: number; y: number } | null = null;

/**
 * True when the selection is just what the previous palette click
 * added: a second click then adds another rather than restyling it.
 */
export function selectionIsJustAdded(): boolean {
  return lastAdded !== null && state.dia.selection.size === 1 && state.dia.selection.has(lastAdded);
}

/** Which palette item each draggable button stands for (read by the palette's right-click menu). */
const items = new WeakMap<Element, PaletteItem>();

/** The palette item a DOM node belongs to, if it is (inside) one. */
export function paletteItemAt(node: Element | null): PaletteItem | null {
  for (let at = node; at; at = at.parentElement) {
    const item = items.get(at);
    if (item) return item;
  }
  return null;
}

/** Makes a palette button draggable onto the canvas. Its own click is left alone. */
export function makeDraggable(source: HTMLElement, item: PaletteItem): void {
  items.set(source, item);
  source.setAttribute("draggable", "false");
  source.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || pending) return;
    pending = { item, source, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, ghost: null };
    try {
      source.setPointerCapture(event.pointerId);
    } catch {
      // A synthetic pointer cannot be captured; the window listeners still see it.
    }
  });
  // The click after a drag is the drag's, not the button's.
  source.addEventListener(
    "click",
    (event) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}

function onMove(event: PointerEvent): void {
  const drag = pending;
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!drag.ghost) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < THRESHOLD) return;
    drag.ghost = ghostFor(drag);
    document.body.appendChild(drag.ghost);
    document.body.classList.add("studio-dragging");
  }
  event.preventDefault();
  drag.ghost.style.transform = `translate(${event.clientX + 12}px, ${event.clientY + 12}px)`;
  const d = diagram();
  const point = canvasPointAt(event.clientX, event.clientY);
  drag.ghost.classList.toggle("studio-ghost--over", !!point);
  setDropPreview(d && point ? dropRect(point, itemSize(drag.item), d.canvas) : null);
}

function onUp(event: PointerEvent): void {
  const drag = pending;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const point = drag.ghost ? canvasPointAt(event.clientX, event.clientY) : null;
  const dragged = !!drag.ghost;
  end();
  if (!dragged) return;
  swallowClick = true;
  // The click, if any, comes straight after; if none does, forget it.
  setTimeout(() => (swallowClick = false), 0);
  if (!point) return;
  const id = addPaletteItem(drag.item, point);
  // A dropped item counts as just added: a palette click next adds
  // another beside it rather than restyling the one just dropped.
  lastAdded = id;
  lastCentre = point;
  if (id) paint("palette", "canvas", "inspector");
}

/** Drops the drag without placing anything. */
function end(): void {
  const drag = pending;
  pending = null;
  if (!drag) return;
  try {
    drag.source.releasePointerCapture(drag.pointerId);
  } catch {
    // Not captured, or already released.
  }
  drag.ghost?.remove();
  document.body.classList.remove("studio-dragging");
  setDropPreview(null);
}

/** The small card that follows the pointer: the item's own picture and name. */
function ghostFor(drag: Pending): HTMLElement {
  const picture = drag.source.querySelector("svg, img");
  return h(
    "div.studio-ghost",
    { role: "presentation", "aria-hidden": "true" },
    picture ? h("span.studio-ghost__art", { html: picture.outerHTML }) : null,
    h("span.studio-ghost__label", { text: itemLabel(drag.item) }),
  );
}

/** Call once at boot: the drag follows the pointer anywhere in the window. */
export function mountStudioDrag(): void {
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", () => end());
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || !pending?.ghost) return;
      event.preventDefault();
      event.stopPropagation();
      end();
    },
    true,
  );
}
