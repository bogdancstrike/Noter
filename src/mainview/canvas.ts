import {
  alignSnap,
  anchorOnEdge,
  anchorPoint,
  centre,
  entityMetrics,
  fieldRowY,
  fitEntity,
  freeEndpoint,
  growCanvas,
  isBox,
  isLinkable,
  linkGeometry,
  linkableById,
  rectOf,
  round,
  snapTo,
  wrapText,
  fitCaption,
  groupsIn,
  type BoxElement,
  type Guide,
  type LinkableElement,
  type Point,
  type Rect,
} from "../shared/diagram";
import { escapeHtml } from "../shared/encode";
import { FONT_STACK, gridFill, sceneBody, sceneDefs } from "../shared/render";
import { nextPort } from "../shared/network";
import { clientToDiagram, diagramToClient, nearestBox, type View } from "../shared/studiogeom";
import {
  keepRackPitch,
  rackFits,
  rackItemRect,
  rackMetrics,
  rackNearestFit,
  rackUnitAt,
} from "../shared/rack";
import type {
  Anchor,
  Diagram,
  DiagramElement,
  Endpoint,
  LinkElement,
  Port,
  RackElement,
  RackItem,
} from "../shared/types";
import {
  addCaption,
  addEntity,
  addLink,
  addNode,
  addPaletteItem,
  addRack,
  addToSelection,
  addZone,
  diagram,
  isLocked,
  selectOnly,
  selected,
  toggleSelected,
} from "./diagramops";
import { begin, commit, live, paint, state } from "./state";

/**
 * The diagram canvas.
 *
 * Drawing is done by the shared renderer, so the picture here is the
 * picture the file gets. This module adds what only makes sense while
 * editing: selection handles, ports, rubber bands and in-place text.
 */

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
type Handle = (typeof HANDLES)[number];

type Drag =
  | {
      kind: "move";
      start: Point;
      /** Where each moving box sat when the drag began. */
      origin: Map<string, Point>;
      /** The loose ends and midpoints of any moving link. */
      ends: Map<string, { from: Point; to: Point; points: Point[] }>;
      /** The box around the lot, which is what snaps to the grid. */
      bounds: Rect;
      /** Set once anything has actually moved; a plain click moves nothing. */
      moved: boolean;
    }
  | { kind: "resize"; id: string; handle: Handle; start: Point; box: Rect; moved: boolean }
  | { kind: "marquee"; start: Point; now: Point }
  | { kind: "pan"; startX: number; startY: number; left: number; top: number }
  | { kind: "link"; from: Endpoint; anchor: Point; now: Point; over: string | null }
  | { kind: "endpoint"; linkId: string; end: "from" | "to"; start: Point; now: Point; over: string | null; moved: boolean }
  /** Dragging one of a link's midpoints, or a fresh one off a segment. */
  | { kind: "waypoint"; linkId: string; index: number; start: Point; now: Point; moved: boolean }
  /**
   * A device being slid to another slot of its rack, or into another
   * rack. `grab` is how many units below the device's top the pointer
   * took hold of it, so it does not jump to put its top under the pointer.
   */
  | { kind: "rackitem"; itemId: string; rackId: string; grab: number; moved: boolean };

let scroller: HTMLElement;
let stage: HTMLElement;
let svg: SVGSVGElement;
let editor: HTMLTextAreaElement;

let drag: Drag | null = null;
let spaceHeld = false;

/** Alignment lines the drag is currently sitting on. */
let guides: Guide[] = [];

/** Held to drag freely, past the grid and past the alignment guides. */
let freeDrag = false;

/** Last place the pointer was over the page, so a paste lands there. */
let hover: Point | null = null;

/**
 * The shape the pointer is near, whose connection handles are showing
 * though it is not selected: hover a box and drag from a dot to link it.
 */
let near: string | null = null;

/** Where a palette item being dragged in would land (see studiodrag.ts). */
let dropPreview: Rect | null = null;

/** Shows (or, with null, clears) the outline of where a drop would land. */
export function setDropPreview(rect: Rect | null): void {
  const same =
    rect === dropPreview ||
    (rect && dropPreview && rect.x === dropPreview.x && rect.y === dropPreview.y && rect.w === dropPreview.w && rect.h === dropPreview.h);
  if (same) return;
  dropPreview = rect;
  paint("canvas");
}

/** The drawing's on-screen origin and zoom, for converting client points. */
function view(): View {
  const box = svg.getBoundingClientRect();
  return { left: box.left, top: box.top, zoom: state.dia.zoom };
}

/**
 * A client point as a drawing point, or null when it is not over the
 * visible part of the canvas (a drop there would land out of sight).
 */
export function canvasPointAt(clientX: number, clientY: number): Point | null {
  if (!scroller || !diagram()) return null;
  const frame = scroller.getBoundingClientRect();
  if (clientX < frame.left || clientX > frame.right || clientY < frame.top || clientY > frame.bottom) return null;
  return clientToDiagram(clientX, clientY, view());
}

/** The middle of what is on screen, in drawing coordinates: where a click-to-add lands. */
export function viewCentre(): Point {
  const d = diagram();
  if (!scroller || !d) return { x: 120, y: 90 };
  const frame = scroller.getBoundingClientRect();
  const point = clientToDiagram(frame.left + frame.width / 2, frame.top + frame.height / 2, view());
  // A canvas smaller than the window: its own middle, not the window's.
  return {
    x: Math.max(0, Math.min(point.x, d.canvas.width)),
    y: Math.max(0, Math.min(point.y, d.canvas.height)),
  };
}

/** Where a drawing point is in the window: for a menu opened from the keyboard. */
export function clientPointOf(point: Point): Point {
  return diagramToClient(point, view());
}

/** Scrolls the view so a point of the drawing sits in its middle (Reveal at a shape). */
export function centreOnPoint(point: Point): void {
  if (!scroller) return;
  const at = clientPointOf(point);
  const box = scroller.getBoundingClientRect();
  scroller.scrollBy({ left: at.x - (box.left + box.width / 2), top: at.y - (box.top + box.height / 2) });
}

/** The element a DOM event happened on, if any. */
export function elementOfEvent(event: Event): DiagramElement | null {
  const d = diagram();
  return d ? elementAt(d, event as MouseEvent) : null;
}

/** Where a pasted copy should go, in diagram coordinates. */
export function pasteAnchor(): Point | null {
  const d = diagram();
  if (!d || !hover) return null;
  return snapPoint(d, hover);
}

/* ------------------------------------------------------------------ *
 * Mounting
 * ------------------------------------------------------------------ */

export function mountCanvas(host: HTMLElement): void {
  host.innerHTML =
    `<div id="canvas-scroll"><div id="canvas-stage">` +
    `<svg id="scene" xmlns="http://www.w3.org/2000/svg"></svg>` +
    `<textarea id="inline" spellcheck="false" hidden></textarea>` +
    `</div></div>`;
  scroller = host.querySelector("#canvas-scroll") as HTMLElement;
  stage = host.querySelector("#canvas-stage") as HTMLElement;
  svg = host.querySelector("#scene") as unknown as SVGSVGElement;
  editor = host.querySelector("#inline") as HTMLTextAreaElement;

  svg.addEventListener("mousedown", onMouseDown);
  // A press redraws the scene (the selection changes), so the release
  // lands on a new element and WebKit sends no click, nor the dblclick
  // after it: the second release (detail 2) stands in when none came.
  let doubled = false;
  svg.addEventListener("dblclick", (event) => {
    doubled = true;
    onDoubleClick(event);
  });
  svg.addEventListener("mouseup", (event) => {
    if (event.button !== 0 || event.detail !== 2) return;
    doubled = false;
    window.setTimeout(() => {
      if (!doubled && svg.isConnected) onDoubleClick(event);
    }, 0);
  });
  svg.addEventListener("mousemove", (event) => {
    hover = pagePoint(event);
    trackNear(hover);
  });
  svg.addEventListener("mouseleave", () => {
    hover = null;
    trackNear(null);
  });
  scroller.addEventListener("wheel", onWheel, { passive: false });

  // Palette items are dragged in with pointer events (studiodrag.ts), not
  // HTML5 drag and drop: WebKitGTK hands a custom MIME type to dragover
  // unreliably, and a shape button was never a drag source at all.
  window.addEventListener("mousemove", onMouseMove);
  window.addEventListener("mouseup", onMouseUp);
  window.addEventListener("keydown", (event) => {
    if (event.code === "Space" && !typingSomewhere()) spaceHeld = true;
    if (event.key === "Alt" && drag) freeDrag = true;
  });
  window.addEventListener("keyup", (event) => {
    if (event.code === "Space") spaceHeld = false;
    if (event.key === "Alt") freeDrag = false;
  });

  editor.addEventListener("blur", () => stopEditing(true));
  editor.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      stopEditing(false);
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      stopEditing(true);
    }
    event.stopPropagation();
  });
}

/**
 * Notes which shape the pointer is near, and repaints when that changes
 * so its connection dots come and go. Only while nothing is being
 * dragged, and only with the tools that draw links from a dot.
 */
function trackNear(point: Point | null): void {
  const d = diagram();
  let next: string | null = null;
  if (d && point && !drag && (state.dia.tool === "select" || state.dia.tool === "link")) {
    const boxes = d.elements.filter((element): element is LinkableElement => isLinkable(element));
    next = nearestBox(boxes, point, 22 / state.dia.zoom)?.id ?? null;
  }
  if (next === near) return;
  near = next;
  paint("canvas");
}

function typingSomewhere(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}

/* ------------------------------------------------------------------ *
 * Painting
 * ------------------------------------------------------------------ */

export function paintCanvas(): void {
  const d = diagram();
  if (!d || !scroller) return;
  const zoom = state.dia.zoom;
  const width = d.canvas.width * zoom;
  const height = d.canvas.height * zoom;
  svg.setAttribute("viewBox", `0 0 ${d.canvas.width} ${d.canvas.height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("font-family", FONT_STACK);
  stage.style.width = `${width}px`;
  stage.style.height = `${height}px`;

  svg.innerHTML =
    sceneDefs(d) +
    `<rect x="0" y="0" width="${d.canvas.width}" height="${d.canvas.height}" fill="${escapeHtml(d.canvas.background)}" />` +
    (d.canvas.showGrid
      ? `<rect x="0" y="0" width="${d.canvas.width}" height="${d.canvas.height}" fill="${gridFill(d)}" />`
      : "") +
    sceneBody(d, { interactive: true }) +
    overlay(d);

  if (state.dia.editing) placeEditor();
}

/** Selection outlines, handles, ports and whatever the drag is drawing. */
function overlay(d: Diagram): string {
  const parts: string[] = [];
  const scale = 1 / state.dia.zoom;
  const picked = selected();

  // A group shows one frame around the lot, so it reads as one thing.
  for (const group of groupsIn(d, state.dia.selection)) {
    const members = d.elements.filter((element) => element.group === group);
    const rects = members.map((element) => rectOf(element, d));
    if (!rects.length) continue;
    const x = Math.min(...rects.map((rect) => rect.x));
    const y = Math.min(...rects.map((rect) => rect.y));
    const w = Math.max(...rects.map((rect) => rect.x + rect.w)) - x;
    const h = Math.max(...rects.map((rect) => rect.y + rect.h)) - y;
    parts.push(
      `<rect x="${round(x - 8 * scale)}" y="${round(y - 8 * scale)}" width="${round(w + 16 * scale)}" ` +
        `height="${round(h + 16 * scale)}" rx="${round(8 * scale)}" fill="none" stroke="#8b5cf6" ` +
        `stroke-width="${round(1.4 * scale)}" stroke-dasharray="${round(2 * scale)} ${round(4 * scale)}" />`,
    );
  }

  for (const element of picked) {
    if (element.kind === "link") {
      const geometry = linkGeometry(element, d);
      const a = geometry.points[0]!;
      const b = geometry.points[geometry.points.length - 1]!;
      parts.push(
        `<path d="${geometry.points.map((p, i) => `${i ? "L" : "M"} ${round(p.x)} ${round(p.y)}`).join(" ")}" ` +
          `fill="none" stroke="#3b82f6" stroke-width="${round(3 * scale)}" opacity="0.35" />`,
        waypointHandles(element, scale),
        endpointHandle(element.id, "from", a, scale),
        endpointHandle(element.id, "to", b, scale),
      );
      continue;
    }
    const box = rectOf(element, d);
    parts.push(
      `<rect x="${round(box.x - 2 * scale)}" y="${round(box.y - 2 * scale)}" width="${round(box.w + 4 * scale)}" ` +
        `height="${round(box.h + 4 * scale)}" fill="none" stroke="#3b82f6" stroke-width="${round(1.4 * scale)}" ` +
        `stroke-dasharray="${round(5 * scale)} ${round(3 * scale)}" pointer-events="none" />`,
    );
    if (isLocked(element)) parts.push(lockMark(box, scale));
    if (picked.length === 1) {
      if (!isLocked(element)) for (const handle of HANDLES) parts.push(handleMark(element.id, handle, box, scale));
      if (isLinkable(element)) parts.push(ports(element, scale));
    }
  }

  // The shape under the pointer offers its dots too, so a link can be
  // started without selecting the shape first.
  const nearby = near && !state.dia.selection.has(near) && !drag ? linkableById(d, near) : undefined;
  if (nearby) parts.push(ports(nearby, scale, true));

  if (dropPreview) {
    const box = dropPreview;
    parts.push(
      `<rect x="${round(box.x)}" y="${round(box.y)}" width="${round(box.w)}" height="${round(box.h)}" ` +
        `rx="${round(6 * scale)}" fill="#3b82f6" fill-opacity="0.08" stroke="#3b82f6" ` +
        `stroke-width="${round(1.6 * scale)}" stroke-dasharray="${round(6 * scale)} ${round(4 * scale)}" />`,
    );
  }

  if (drag?.kind === "marquee") {
    const box = normalized(drag.start, drag.now);
    parts.push(
      `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="#3b82f6" fill-opacity="0.08" ` +
        `stroke="#3b82f6" stroke-width="${round(scale)}" stroke-dasharray="${round(4 * scale)} ${round(3 * scale)}" />`,
    );
  }

  for (const guide of guides) {
    const line =
      guide.axis === "x"
        ? `x1="${round(guide.at)}" y1="${round(guide.from - 16 * scale)}" x2="${round(guide.at)}" y2="${round(guide.to + 16 * scale)}"`
        : `x1="${round(guide.from - 16 * scale)}" y1="${round(guide.at)}" x2="${round(guide.to + 16 * scale)}" y2="${round(guide.at)}"`;
    parts.push(
      `<line ${line} stroke="#f43f5e" stroke-width="${round(scale)}" ` +
        `stroke-dasharray="${round(4 * scale)} ${round(3 * scale)}" />`,
    );
  }

  if (drag?.kind === "link" || drag?.kind === "endpoint") {
    const from = drag.kind === "link" ? drag.anchor : otherEnd(d, drag.linkId, drag.end);
    if (from) {
      parts.push(
        `<line x1="${round(from.x)}" y1="${round(from.y)}" x2="${round(drag.now.x)}" y2="${round(drag.now.y)}" ` +
          `stroke="#3b82f6" stroke-width="${round(1.6 * scale)}" stroke-dasharray="${round(6 * scale)} ${round(4 * scale)}" />`,
        `<circle cx="${round(drag.now.x)}" cy="${round(drag.now.y)}" r="${round(4 * scale)}" fill="#3b82f6" />`,
      );
    }
    const over = drag.over;
    if (over) {
      const target = d.elements.find((element) => element.id === over);
      if (target && isBox(target)) {
        parts.push(
          `<rect x="${target.x - 3}" y="${target.y - 3}" width="${target.w + 6}" height="${target.h + 6}" rx="6" ` +
            `fill="none" stroke="#22c55e" stroke-width="${round(2 * scale)}" />`,
        );
      }
      if (target && isLinkable(target)) parts.push(landingMarks(target, drag.now, scale));
    }
  }

  return `<g class="overlay" pointer-events="none">${parts.join("")}</g>`;
}

function handleMark(id: string, handle: Handle, box: Rect, scale: number): string {
  const point = handlePoint(box, handle);
  const size = 7 * scale;
  return (
    `<rect data-handle="${handle}" data-for="${id}" x="${round(point.x - size / 2)}" y="${round(point.y - size / 2)}" ` +
    `width="${round(size)}" height="${round(size)}" rx="${round(1.5 * scale)}" fill="#ffffff" stroke="#3b82f6" ` +
    `stroke-width="${round(1.4 * scale)}" pointer-events="all" class="handle handle--${handle}" />`
  );
}

function endpointHandle(linkId: string, end: "from" | "to", point: Point, scale: number): string {
  return (
    `<circle data-endpoint="${end}" data-for="${linkId}" cx="${round(point.x)}" cy="${round(point.y)}" ` +
    `r="${round(5 * scale)}" fill="#ffffff" stroke="#3b82f6" stroke-width="${round(1.6 * scale)}" pointer-events="all" />`
  );
}

/**
 * The midpoints a link is dragged through, and a ghost on each leg
 * between them: drag a solid one to move it, a hollow one to add one.
 * Alt-clicking a solid one takes it out again.
 */
function waypointHandles(link: LinkElement, scale: number): string {
  const via = link.points ?? [];
  const parts: string[] = [];
  via.forEach((point, index) => {
    const size = 8 * scale;
    parts.push(
      `<rect data-waypoint="${index}" data-for="${link.id}" x="${round(point.x - size / 2)}" ` +
        `y="${round(point.y - size / 2)}" width="${round(size)}" height="${round(size)}" ` +
        `rx="${round(2 * scale)}" fill="#3b82f6" stroke="#ffffff" stroke-width="${round(1.4 * scale)}" ` +
        `pointer-events="all" class="waypoint" transform="rotate(45 ${round(point.x)} ${round(point.y)})" />`,
    );
  });

  // Ghosts sit on the straight run between the ends and the midpoints,
  // which is where a new one would be inserted.
  const d = diagram();
  if (!d) return parts.join("");
  const geometry = linkGeometry(link, d);
  const chain = [geometry.points[0]!, ...via, geometry.points[geometry.points.length - 1]!];
  for (let i = 0; i < chain.length - 1; i += 1) {
    const a = chain[i]!;
    const b = chain[i + 1]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) < 34) continue;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    parts.push(
      `<circle data-addpoint="${i}" data-for="${link.id}" cx="${round(mid.x)}" cy="${round(mid.y)}" ` +
        `r="${round(4.5 * scale)}" fill="#ffffff" fill-opacity="0.85" stroke="#3b82f6" ` +
        `stroke-width="${round(1.2 * scale)}" stroke-dasharray="${round(2 * scale)} ${round(2 * scale)}" ` +
        `pointer-events="all" class="waypoint waypoint--ghost" />`,
    );
  }
  return parts.join("");
}

/**
 * What dropping here would attach to: the field row under the pointer
 * on an entity, or the exact spot on the edge it would land on.
 */
function landingMarks(target: LinkableElement, point: Point, scale: number): string {
  const spot = landingSpot(target, point, freeDrag);
  if (spot.kind === "field" && target.kind === "entity") {
    const { header, row } = entityMetrics(target);
    const top = target.y + header + spot.index * row;
    return (
      `<rect x="${round(target.x + 1)}" y="${round(top)}" width="${round(target.w - 2)}" ` +
        `height="${round(row)}" fill="#22c55e" fill-opacity="0.18" />`
    );
  }
  if (spot.kind === "anchor") {
    const at = anchorPoint({ x: target.x, y: target.y, w: target.w, h: target.h }, spot.anchor);
    return (
      `<circle cx="${round(at.x)}" cy="${round(at.y)}" r="${round(5 * scale)}" fill="#22c55e" ` +
      `stroke="#ffffff" stroke-width="${round(1.6 * scale)}" />`
    );
  }
  return "";
}

/** A small padlock at a locked box's top-right corner. */
function lockMark(box: Rect, scale: number): string {
  const size = 14 * scale;
  const x = box.x + box.w - size / 2;
  const y = box.y - size / 2;
  return (
    `<g transform="translate(${round(x)} ${round(y)}) scale(${round(scale)})">` +
    `<circle cx="7" cy="7" r="8" fill="#ffffff" stroke="#3b82f6" stroke-width="1.2" />` +
    `<rect x="3.5" y="6.5" width="7" height="5" rx="1" fill="#3b82f6" />` +
    `<path d="M5 6.5V5a2 2 0 0 1 4 0v1.5" fill="none" stroke="#3b82f6" stroke-width="1.3" />` +
    `</g>`
  );
}

function ports(node: LinkableElement, scale: number, faint = false): string {
  // The dots stand just off the edge: on it they would sit over the
  // edge's resize handle and take every press meant for it.
  const out = 14 * scale;
  const points: [Port, Point][] = [
    ["top", { x: node.x + node.w / 2, y: node.y - out }],
    ["right", { x: node.x + node.w + out, y: node.y + node.h / 2 }],
    ["bottom", { x: node.x + node.w / 2, y: node.y + node.h + out }],
    ["left", { x: node.x - out, y: node.y + node.h / 2 }],
  ];
  return points
    .map(
      ([port, point]) =>
        `<circle data-port="${port}" data-node="${node.id}" cx="${round(point.x)}" cy="${round(point.y)}" ` +
        `r="${round(4.5 * scale)}" fill="#3b82f6" stroke="#ffffff" stroke-width="${round(1.5 * scale)}" ` +
        `${faint ? 'fill-opacity="0.6" ' : ""}pointer-events="all" class="port" />`,
    )
    .join("");
}

function handlePoint(box: Rect, handle: Handle): Point {
  const midX = box.x + box.w / 2;
  const midY = box.y + box.h / 2;
  switch (handle) {
    case "nw":
      return { x: box.x, y: box.y };
    case "n":
      return { x: midX, y: box.y };
    case "ne":
      return { x: box.x + box.w, y: box.y };
    case "e":
      return { x: box.x + box.w, y: midY };
    case "se":
      return { x: box.x + box.w, y: box.y + box.h };
    case "s":
      return { x: midX, y: box.y + box.h };
    case "sw":
      return { x: box.x, y: box.y + box.h };
    case "w":
      return { x: box.x, y: midY };
  }
}

function anchorOf(d: Diagram, nodeId: string | null, port: Port, fallback: Point): Point {
  const node = linkableById(d, nodeId);
  if (!node) return fallback;
  const box = { x: node.x, y: node.y, w: node.w, h: node.h };
  if (port === "top") return { x: box.x + box.w / 2, y: box.y };
  if (port === "bottom") return { x: box.x + box.w / 2, y: box.y + box.h };
  if (port === "left") return { x: box.x, y: box.y + box.h / 2 };
  if (port === "right") return { x: box.x + box.w, y: box.y + box.h / 2 };
  return centre(box);
}

function otherEnd(d: Diagram, linkId: string, end: "from" | "to"): Point | null {
  const link = d.elements.find((element) => element.id === linkId);
  if (!link || link.kind !== "link") return null;
  const geometry = linkGeometry(link, d);
  return end === "from" ? geometry.points[geometry.points.length - 1]! : geometry.points[0]!;
}

function normalized(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}

/* ------------------------------------------------------------------ *
 * Pointer
 * ------------------------------------------------------------------ */

function pagePoint(event: MouseEvent): Point {
  return clientToDiagram(event.clientX, event.clientY, view());
}

function snapPoint(d: Diagram, point: Point): Point {
  return { x: snapTo(point.x, d.canvas), y: snapTo(point.y, d.canvas) };
}

function elementAt(d: Diagram, event: MouseEvent): DiagramElement | null {
  const target = (event.target as Element).closest?.("[data-id]") as HTMLElement | null;
  if (!target) return null;
  const id = target.dataset.id!;
  return d.elements.find((element) => element.id === id) ?? null;
}

/** The rack under the pointer, whatever part of it the pointer is on. */
function rackUnder(d: Diagram, event: MouseEvent): RackElement | null {
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  const group = hit?.closest?.('[data-kind="rack"]') as HTMLElement | null;
  const found = group ? d.elements.find((element) => element.id === group.dataset.id) : undefined;
  return found && found.kind === "rack" ? found : null;
}

/**
 * The one device a slot dragged to lands on, when it is the same height
 * and alone there: the two can swap without disturbing anything.
 */
function swapPartner(rack: RackElement, item: RackItem, unit: number): RackItem | null {
  if (rackFits(rack, unit, item.size, item.id)) return null;
  const under = rack.items.filter(
    (other) => other !== item && other.unit <= unit + item.size - 1 && other.unit + other.size - 1 >= unit,
  );
  const other = under.length === 1 ? under[0]! : null;
  return other && other.size === item.size ? other : null;
}

/** Where a device from another rack would fit in this one, nearest `unit`. */
function nearestFitFor(rack: RackElement, item: RackItem, unit: number): number | null {
  for (let step = 0; step <= rack.units; step += 1) {
    for (const at of step ? [unit + step, unit - step] : [unit]) {
      if (rackFits(rack, at, item.size)) return at;
    }
  }
  return null;
}

function nodeUnder(event: MouseEvent): string | null {
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  const group = hit?.closest?.('[data-kind="node"], [data-kind="entity"]') as HTMLElement | null;
  return group?.dataset.id ?? null;
}

/* ------------------------------------------------------------------ *
 * Where a link lands
 *
 * Dropping an end in the middle of a box means "wherever suits" and
 * leaves the port on auto; dropping it near an edge pins it to that
 * exact spot, and dropping it on an entity's field row ties it to the
 * row. Alt always means the whole box.
 * ------------------------------------------------------------------ */

/** How far in from an edge still counts as aiming at that edge. */
const EDGE_BAND = 0.24;

/** Stops per side when an anchor is snapped, so two links can line up. */
const ANCHOR_STOPS = 8;

type LandingSpot =
  | { kind: "auto" }
  | { kind: "anchor"; anchor: Anchor }
  | { kind: "field"; index: number; side: Exclude<Port, "auto"> };

function landingSpot(target: LinkableElement, point: Point, loose: boolean): LandingSpot {
  const box: Rect = { x: target.x, y: target.y, w: target.w, h: target.h };
  if (loose) return { kind: "auto" };

  if (target.kind === "entity") {
    const { header, row } = entityMetrics(target);
    const index = Math.floor((point.y - target.y - header) / row);
    if (index >= 0 && index < target.fields.length) {
      return {
        kind: "field",
        index,
        side: point.x < target.x + target.w / 2 ? "left" : "right",
      };
    }
    return { kind: "auto" };
  }

  const fx = box.w > 0 ? (point.x - box.x) / box.w : 0.5;
  const fy = box.h > 0 ? (point.y - box.y) / box.h : 0.5;
  const toEdge = Math.min(fx, 1 - fx, fy, 1 - fy);
  if (toEdge > EDGE_BAND) return { kind: "auto" };
  return { kind: "anchor", anchor: anchorOnEdge(box, point, ANCHOR_STOPS) };
}

/** The endpoint a drop at `point` over `over` should become. */
function landing(d: Diagram, over: string | null, point: Point, loose: boolean): Endpoint {
  const target = linkableById(d, over);
  if (!target) {
    const at = snapPoint(d, point);
    return freeEndpoint(at.x, at.y);
  }
  const spot = landingSpot(target, point, loose);
  if (spot.kind === "field" && target.kind === "entity") {
    return {
      nodeId: target.id,
      port: spot.side,
      anchor: null,
      field: target.fields[spot.index]!.id,
      x: 0,
      y: 0,
    };
  }
  if (spot.kind === "anchor") {
    return { nodeId: target.id, port: "auto", anchor: spot.anchor, field: null, x: 0, y: 0 };
  }
  return { nodeId: target.id, port: "auto", anchor: null, field: null, x: 0, y: 0 };
}

function onMouseDown(event: MouseEvent): void {
  const d = diagram();
  if (!d || event.button === 2) return;
  if (state.dia.editing) stopEditing(true);
  const point = pagePoint(event);
  freeDrag = event.altKey;
  guides = [];

  // Panning: middle button, the hand tool, or space held down.
  if (event.button === 1 || state.dia.tool === "pan" || spaceHeld) {
    drag = {
      kind: "pan",
      startX: event.clientX,
      startY: event.clientY,
      left: scroller.scrollLeft,
      top: scroller.scrollTop,
    };
    event.preventDefault();
    return;
  }

  const target = event.target as HTMLElement;

  if (target.dataset?.handle) {
    const element = d.elements.find((item) => item.id === target.dataset.for);
    if (element && isBox(element) && !isLocked(element)) {
      drag = {
        kind: "resize",
        id: element.id,
        handle: target.dataset.handle as Handle,
        start: point,
        box: { x: element.x, y: element.y, w: element.w, h: element.h },
        moved: false,
      };
    }
    return;
  }

  if (target.dataset?.endpoint) {
    drag = {
      kind: "endpoint",
      linkId: target.dataset.for!,
      end: target.dataset.endpoint as "from" | "to",
      start: point,
      now: point,
      over: null,
      moved: false,
    };
    return;
  }

  // A midpoint: drag it about, or alt-click to take it out.
  if (target.dataset?.waypoint) {
    const link = d.elements.find((item) => item.id === target.dataset.for);
    if (!link || link.kind !== "link") return;
    const index = Number(target.dataset.waypoint);
    if (event.altKey) {
      begin();
      link.points.splice(index, 1);
      settle();
      return;
    }
    drag = { kind: "waypoint", linkId: link.id, index, start: point, now: point, moved: false };
    return;
  }

  // A ghost on a leg: dropping a new midpoint there and dragging it.
  if (target.dataset?.addpoint) {
    const link = d.elements.find((item) => item.id === target.dataset.for);
    if (!link || link.kind !== "link") return;
    const index = Number(target.dataset.addpoint);
    begin();
    link.points.splice(index, 0, snapPoint(d, point));
    drag = { kind: "waypoint", linkId: link.id, index, start: point, now: point, moved: true };
    paint("canvas", "inspector");
    return;
  }

  if (target.dataset?.port) {
    const port = target.dataset.port as Port;
    const nodeId = target.dataset.node!;
    drag = {
      kind: "link",
      from: { nodeId, port, anchor: null, field: null, x: 0, y: 0 },
      anchor: anchorOf(d, nodeId, port, point),
      now: point,
      over: null,
    };
    paint("canvas");
    return;
  }

  const hit = elementAt(d, event);

  // A device in a rack that is already picked: slide it to another slot.
  const deviceEl = (event.target as Element).closest?.("[data-rack-item]") as HTMLElement | null;
  if (
    deviceEl &&
    hit?.kind === "rack" &&
    state.dia.tool === "select" &&
    !event.shiftKey &&
    state.dia.selection.size === 1 &&
    state.dia.selection.has(hit.id)
  ) {
    const item = hit.items.find((entry) => entry.id === deviceEl.dataset.rackItem);
    if (item) {
      // The undo step is taken when the device first moves, so a click
      // on one leaves nothing to undo.
      drag = {
        kind: "rackitem",
        itemId: item.id,
        rackId: hit.id,
        grab: item.unit + item.size - 1 - rackUnitAt(hit, point.y),
        moved: false,
      };
      return;
    }
  }

  /* Placing tools drop one element and hand control back to Select. */
  if (
    state.dia.tool === "node" ||
    state.dia.tool === "text" ||
    state.dia.tool === "zone" ||
    state.dia.tool === "entity" ||
    state.dia.tool === "rack"
  ) {
    const at = snapPoint(d, point);
    const tool = state.dia.tool;
    const id =
      tool === "node"
        ? addNode(at.x, at.y)
        : tool === "text"
          ? addCaption(at.x, at.y)
          : tool === "entity"
            ? addEntity(at.x, at.y)
            : tool === "rack"
              ? addRack(at.x, at.y)
              : addZone(at.x, at.y);
    state.dia.tool = "select";
    paint("palette", "canvas", "inspector");
    // A rack is filled from the inspector, not named on the spot.
    if (id && tool !== "rack") startEditing(id);
    return;
  }

  // The link tool draws from a node when it starts on one, and from
  // thin air when it does not: a line can float free at either end.
  if (state.dia.tool === "link") {
    const at = snapPoint(d, point);
    const onNode = hit && isLinkable(hit);
    drag = {
      kind: "link",
      from: onNode ? landing(d, hit.id, point, event.altKey) : freeEndpoint(at.x, at.y),
      anchor: onNode ? point : at,
      now: point,
      over: null,
    };
    paint("canvas");
    return;
  }

  if (!hit) {
    if (!event.shiftKey) state.dia.selection.clear();
    drag = { kind: "marquee", start: point, now: point };
    paint("canvas", "inspector");
    return;
  }

  if (event.shiftKey) toggleSelected(hit.id);
  else if (!state.dia.selection.has(hit.id)) selectOnly(hit.id);

  const origin = new Map<string, Point>();
  const ends = new Map<string, { from: Point; to: Point; points: Point[] }>();
  for (const element of selected()) {
    // A locked box is picked like any other but stays where it is.
    if (isLocked(element)) continue;
    if (isBox(element)) {
      origin.set(element.id, { x: element.x, y: element.y });
      continue;
    }
    ends.set(element.id, carriedBy(element));
  }
  // A link between two moving boxes keeps its shape: its midpoints are
  // absolute, so they have to travel with the boxes they run between.
  for (const element of d.elements) {
    if (element.kind !== "link" || ends.has(element.id) || !element.points.length) continue;
    const attached = [element.from.nodeId, element.to.nodeId];
    if (attached.every((id) => id && origin.has(id))) ends.set(element.id, carriedBy(element));
  }
  if (origin.size || ends.size) {
    const bounds = movingBounds(d, origin, ends);
    // The undo step is taken on the first real move (see onMouseMove), so
    // a click that only selects leaves the history alone — and does not
    // redraw the canvas under a double-click in progress.
    drag = { kind: "move", start: point, origin, ends, bounds, moved: false };
  }
}

/** What a link takes with it when it moves: its loose ends and midpoints. */
function carriedBy(link: LinkElement): { from: Point; to: Point; points: Point[] } {
  return {
    from: { x: link.from.x, y: link.from.y },
    to: { x: link.to.x, y: link.to.y },
    points: link.points.map((point) => ({ x: point.x, y: point.y })),
  };
}

/** The box around everything a move drag is carrying. */
function movingBounds(
  d: Diagram,
  origin: Map<string, Point>,
  ends: Map<string, { from: Point; to: Point }>,
): Rect {
  const rects: Rect[] = [];
  for (const element of d.elements) {
    if (origin.has(element.id) || ends.has(element.id)) rects.push(rectOf(element, d));
  }
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    x,
    y,
    w: Math.max(...rects.map((rect) => rect.x + rect.w)) - x,
    h: Math.max(...rects.map((rect) => rect.y + rect.h)) - y,
  };
}

/** Every box the drag is not carrying: what it can line up against. */
function guideTargets(d: Diagram, moving: Set<string>): Rect[] {
  return d.elements
    .filter((element) => isBox(element) && !moving.has(element.id))
    .map((element) => rectOf(element, d));
}

const SNAP_RANGE = 7;
/** Screen pixels a press on a handle may tremble and still be a click. */
const STILL = 3;

/**
 * Whether a press on a handle (a box's, a link's end or midpoint) has
 * become a drag: its undo step is taken then, so a click on one changes nothing.
 */
function dragged(press: Extract<Drag, { start: Point; moved: boolean }>, point: Point): boolean {
  if (press.moved) return true;
  if (Math.hypot(point.x - press.start.x, point.y - press.start.y) * state.dia.zoom < STILL) return false;
  begin();
  press.moved = true;
  return true;
}

function onMouseMove(event: MouseEvent): void {
  if (!drag) return;
  const d = diagram();
  if (!d) return;
  const point = pagePoint(event);

  switch (drag.kind) {
    case "pan":
      scroller.scrollLeft = drag.left - (event.clientX - drag.startX);
      scroller.scrollTop = drag.top - (event.clientY - drag.startY);
      return;

    case "move": {
      const moving = drag;
      const raw = { x: point.x - moving.start.x, y: point.y - moving.start.y };

      // The selection moves as one: its own top-left takes the grid
      // step and the alignment nudge, and everything keeps its offset
      // from it. Alt drags past both.
      let dx = raw.x;
      let dy = raw.y;
      if (!freeDrag) {
        dx = snapTo(moving.bounds.x + raw.x, d.canvas) - moving.bounds.x;
        dy = snapTo(moving.bounds.y + raw.y, d.canvas) - moving.bounds.y;
        const carried = new Set([...moving.origin.keys(), ...moving.ends.keys()]);
        const snap = alignSnap({
          rect: { x: moving.bounds.x + dx, y: moving.bounds.y + dy, w: moving.bounds.w, h: moving.bounds.h },
          others: guideTargets(d, carried),
          tolerance: SNAP_RANGE / state.dia.zoom,
        });
        dx += snap.dx;
        dy += snap.dy;
        guides = snap.guides;
      } else {
        guides = [];
      }

      if (!moving.moved) {
        if (!dx && !dy) return;
        begin();
        moving.moved = true;
      }
      live(() => {
        for (const element of d.elements) {
          const from = moving.origin.get(element.id);
          if (from && isBox(element)) {
            element.x = from.x + dx;
            element.y = from.y + dy;
            continue;
          }
          const loose = moving.ends.get(element.id);
          if (!loose || element.kind !== "link") continue;
          if (!element.from.nodeId) {
            element.from.x = loose.from.x + dx;
            element.from.y = loose.from.y + dy;
          }
          if (!element.to.nodeId) {
            element.to.x = loose.to.x + dx;
            element.to.y = loose.to.y + dy;
          }
          element.points.forEach((point, index) => {
            const was = loose.points[index];
            if (!was) return;
            point.x = was.x + dx;
            point.y = was.y + dy;
          });
        }
      });
      return;
    }

    case "resize": {
      const sizing = drag;
      if (!dragged(sizing, point)) return;
      const element = d.elements.find((item) => item.id === sizing.id);
      if (!element || !isBox(element)) return;
      const dx = point.x - sizing.start.x;
      const dy = point.y - sizing.start.y;
      live(() => {
        if (freeDrag) {
          applyFreeResize(element, sizing.box, sizing.handle, dx, dy);
          guides = [];
          return;
        }
        applyResize(element, sizing.box, sizing.handle, dx, dy, d);
        guides = snapResize(element, sizing.handle, guideTargets(d, new Set([element.id])), d);
      });
      return;
    }

    case "rackitem": {
      const sliding = drag;
      const from = d.elements.find((element) => element.id === sliding.rackId);
      if (!from || from.kind !== "rack") return;
      const item = from.items.find((entry) => entry.id === sliding.itemId);
      if (!item) return;
      // Over another rack, the device moves into that one.
      const over = rackUnder(d, event) ?? from;
      const top = rackUnitAt(over, point.y) + sliding.grab;
      const wanted = Math.max(1, Math.min(over.units - item.size + 1, top - item.size + 1));
      if (item.size > over.units) return;
      // Dropped square on a device of its own height in the same rack,
      // the two trade places: a full rack can still be rearranged.
      const swap = over === from ? swapPartner(from, item, wanted) : null;
      if (swap) {
        if (!sliding.moved) begin();
        sliding.moved = true;
        live(() => {
          const was = item.unit;
          item.unit = swap.unit;
          swap.unit = was;
        });
        return;
      }
      const at = over === from ? rackNearestFit(from, item, wanted) : nearestFitFor(over, item, wanted);
      if (at === null || (over === from && at === item.unit)) return;
      if (!sliding.moved) begin();
      sliding.moved = true;
      live(() => {
        item.unit = at;
        if (over !== from) {
          from.items.splice(from.items.indexOf(item), 1);
          over.items.push(item);
          sliding.rackId = over.id;
          state.dia.selection = new Set([over.id]);
        }
      });
      return;
    }

    case "marquee":
      drag.now = point;
      paint("canvas");
      return;

    case "link":
    case "endpoint": {
      if (drag.kind === "endpoint" && !dragged(drag, point)) return;
      drag.now = point;
      drag.over = nodeUnder(event);
      paint("canvas");
      return;
    }

    case "waypoint": {
      const moving = drag;
      if (!dragged(moving, point)) return;
      moving.now = point;
      const at = freeDrag ? point : snapPoint(d, point);
      live(() => {
        const link = d.elements.find((element) => element.id === moving.linkId);
        if (!link || link.kind !== "link") return;
        const waypoint = link.points[moving.index];
        if (!waypoint) return;
        waypoint.x = Math.round(at.x);
        waypoint.y = Math.round(at.y);
      });
      return;
    }
  }
}

function applyResize(
  element: BoxElement,
  box: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  d: Diagram,
): void {
  let { x, y, w, h } = box;
  if (handle.includes("e")) w = box.w + dx;
  if (handle.includes("s")) h = box.h + dy;
  if (handle.includes("w")) {
    x = box.x + dx;
    w = box.w - dx;
  }
  if (handle.includes("n")) {
    y = box.y + dy;
    h = box.h - dy;
  }
  const min = 24;
  if (w < min) {
    if (handle.includes("w")) x = box.x + box.w - min;
    w = min;
  }
  if (h < min) {
    if (handle.includes("n")) y = box.y + box.h - min;
    h = min;
  }
  element.x = snapTo(x, d.canvas);
  element.y = snapTo(y, d.canvas);
  element.w = Math.max(min, snapTo(w, d.canvas));
  element.h = Math.max(min, snapTo(h, d.canvas));
  if (element.kind === "text") fitCaption(element);
  if (element.kind === "entity") fitEntity(element);
}

/** The same as `applyResize` with Alt held: no grid, no minimum snap. */
function applyFreeResize(element: BoxElement, box: Rect, handle: Handle, dx: number, dy: number): void {
  const min = 24;
  let { x, y, w, h } = box;
  if (handle.includes("e")) w = Math.max(min, box.w + dx);
  if (handle.includes("s")) h = Math.max(min, box.h + dy);
  if (handle.includes("w")) {
    w = Math.max(min, box.w - dx);
    x = box.x + box.w - w;
  }
  if (handle.includes("n")) {
    h = Math.max(min, box.h - dy);
    y = box.y + box.h - h;
  }
  element.x = Math.round(x);
  element.y = Math.round(y);
  element.w = Math.round(w);
  element.h = Math.round(h);
  if (element.kind === "text") fitCaption(element);
  if (element.kind === "entity") fitEntity(element);
}

/**
 * Pulls the edge being dragged onto whatever it nearly lines up with.
 * Only the live edges move, so the opposite side stays where it is.
 */
function snapResize(
  element: BoxElement,
  handle: Handle,
  others: Rect[],
  d: Diagram,
): Guide[] {
  const xEdges = handle.includes("w") ? [0] : handle.includes("e") ? [2] : [];
  const yEdges = handle.includes("n") ? [0] : handle.includes("s") ? [2] : [];
  if (!xEdges.length && !yEdges.length) return [];
  const box: Rect = { x: element.x, y: element.y, w: element.w, h: element.h };
  const snap = alignSnap({
    rect: box,
    others,
    tolerance: SNAP_RANGE / state.dia.zoom,
    xEdges,
    yEdges,
  });
  const min = 24;
  if (snap.dx) {
    if (handle.includes("w") && box.w - snap.dx >= min) {
      element.x = box.x + snap.dx;
      element.w = box.w - snap.dx;
    } else if (handle.includes("e") && box.w + snap.dx >= min) {
      element.w = box.w + snap.dx;
    }
  }
  if (snap.dy) {
    if (handle.includes("n") && box.h - snap.dy >= min) {
      element.y = box.y + snap.dy;
      element.h = box.h - snap.dy;
    } else if (handle.includes("s") && box.h + snap.dy >= min) {
      element.h = box.h + snap.dy;
    }
  }
  if (element.kind === "text") fitCaption(element);
  if (element.kind === "entity") fitEntity(element);
  void d;
  return snap.guides;
}

/** Every gesture that changed the drawing ends the same way. */
function settle(): void {
  const d = diagram();
  guides = [];
  if (d && d.canvas.autoFit) growCanvas(d);
  commit("canvas", "inspector", "doc");
}

function onMouseUp(event: MouseEvent): void {
  if (!drag) return;
  const d = diagram();
  const finished = drag;
  drag = null;
  freeDrag = false;
  if (!d) {
    guides = [];
    return;
  }

  switch (finished.kind) {
    case "marquee": {
      const box = normalized(finished.start, pagePoint(event));
      if (box.w > 3 || box.h > 3) {
        const inside: string[] = [];
        for (const element of d.elements) {
          // A link is caught only when it floats free of any node: one
          // tied to a node comes along with the node instead.
          if (element.kind === "link" && (element.from.nodeId || element.to.nodeId)) continue;
          const rect = rectOf(element, d);
          if (
            rect.x >= box.x &&
            rect.y >= box.y &&
            rect.x + rect.w <= box.x + box.w &&
            rect.y + rect.h <= box.y + box.h
          ) {
            inside.push(element.id);
          }
        }
        addToSelection(inside);
      }
      guides = [];
      paint("canvas", "inspector");
      return;
    }

    case "link": {
      const over = nodeUnder(event);
      const point = pagePoint(event);
      const started = finished.from;
      const landed = landing(d, over, point, event.altKey);

      // Dropping straight back where it started is a click, not a link.
      // Two rows of the same entity are a different matter: a table with
      // a key pointing at its own is an ordinary thing to draw.
      const sameSpot =
        started.nodeId !== null &&
        started.nodeId === landed.nodeId &&
        started.field === landed.field;
      const tooShort =
        started.nodeId === null &&
        landed.nodeId === null &&
        Math.hypot(landed.x - started.x, landed.y - started.y) < 8;
      if (!sameSpot && !tooShort) addLink(started, landed);

      guides = [];
      paint("canvas", "inspector", "palette", "doc");
      return;
    }

    case "endpoint": {
      const point = pagePoint(event);
      if (!dragged(finished, point)) return;
      const over = nodeUnder(event);
      const link = d.elements.find((element) => element.id === finished.linkId) as
        | LinkElement
        | undefined;
      if (link) {
        const landed = landing(d, over, point, event.altKey);
        const was = finished.end === "from" ? link.from.nodeId : link.to.nodeId;
        if (finished.end === "from") link.from = landed;
        else link.to = landed;
        // A cable moved to another device plugs into one of its ports.
        if (link.cable && landed.nodeId !== was) {
          const port = landed.nodeId ? nextPort(d, landed.nodeId, link.cable, link.id) : "";
          if (finished.end === "from") link.fromPort = port;
          else link.toPort = port;
        }
      }
      settle();
      return;
    }

    case "move":
      if (finished.moved) settle();
      else {
        guides = [];
        // The selection may have changed on the press: show it, without
        // repainting the drawing itself.
        paint("inspector");
      }
      return;

    case "resize":
    case "waypoint":
      if (finished.moved) settle();
      return;

    case "rackitem":
      // A press that never moved changed nothing, and redrawing now
      // would swap the device out from under a double-click.
      if (finished.moved) settle();
      return;

    default:
      guides = [];
      return;
  }
}

function onWheel(event: WheelEvent): void {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  zoomBy(event.deltaY < 0 ? 1.1 : 1 / 1.1);
}

export function zoomBy(factor: number): void {
  setZoom(state.dia.zoom * factor);
}

export function setZoom(zoom: number): void {
  state.dia.zoom = Math.min(4, Math.max(0.2, Math.round(zoom * 100) / 100));
  paint("canvas", "chrome");
}

export function zoomToFit(): void {
  const d = diagram();
  if (!scroller || !d) return;
  const padding = 48;
  setZoom(
    Math.min(
      (scroller.clientWidth - padding) / d.canvas.width,
      (scroller.clientHeight - padding) / d.canvas.height,
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Editing text in place
 * ------------------------------------------------------------------ */

let editingField: "label" | "text" = "label";

/** The rack device whose name is being typed, when it is one. */
let editingItem: string | null = null;

function onDoubleClick(event: MouseEvent): void {
  const d = diagram();
  if (!d) return;
  const hit = elementAt(d, event);
  if (!hit) {
    // Empty page: a box of the armed shape, named on the spot.
    if (state.dia.tool !== "select") return;
    const id = addPaletteItem({ kind: "tool", tool: "node" }, pagePoint(event));
    if (id) startEditing(id);
    return;
  }
  selectOnly(hit.id);
  // In a rack, the device double-clicked is the one being named.
  const device = (event.target as Element).closest?.("[data-rack-item]") as HTMLElement | null;
  if (hit.kind === "rack") {
    startEditing(hit.id, "label", device?.dataset.rackItem ?? rackItemByLabel(hit, pagePoint(event)));
    return;
  }
  startEditing(hit.id, event.shiftKey ? "text" : "label");
}

/** The device whose name is written level with a point, in the name column. */
function rackItemByLabel(rack: RackElement, point: Point): string | undefined {
  const box = rackMetrics(rack).cabinet;
  if (point.x >= box.x && point.x <= box.x + box.w) return undefined;
  return rack.items.find((item) => {
    const rect = rackItemRect(rack, item);
    return point.y >= rect.y && point.y <= rect.y + rect.h;
  })?.id;
}

/**
 * Opens a textarea over the element. Nodes carry a heading and a body:
 * a plain double-click edits the heading, shift the body. Captions and
 * zones have only the one field.
 */
export function startEditing(id: string, field: "label" | "text" = "label", itemId?: string): void {
  const d = diagram();
  const element = d?.elements.find((item) => item.id === id);
  // A legend has no prose in it: its lines come from the links it
  // describes, and the inspector is where those are changed.
  if (!d || !element || element.kind === "link" || element.kind === "legend") return;
  state.dia.editing = id;
  editingField = element.kind === "node" ? field : "text";
  editingItem = element.kind === "rack" ? (itemId ?? null) : null;
  editor.value =
    element.kind === "node"
      ? editingField === "label"
        ? element.label
        : element.text
      : element.kind === "zone"
        ? element.label
        : element.kind === "entity"
          ? element.name
          : element.kind === "rack"
            ? (element.items.find((item) => item.id === editingItem)?.label ?? element.title)
            : element.text;
  editor.hidden = false;
  placeEditor();
  begin();
  editor.focus();
  editor.select();
}

function placeEditor(): void {
  const d = diagram();
  const element = d?.elements.find((item) => item.id === state.dia.editing);
  if (!element || element.kind === "link" || element.kind === "legend") return;
  const zoom = state.dia.zoom;
  editor.style.left = `${element.x * zoom}px`;
  editor.style.top = `${element.y * zoom}px`;
  editor.style.width = `${element.w * zoom}px`;
  editor.style.height = `${element.h * zoom}px`;
  editor.style.fontSize = `${element.fontSize * zoom}px`;
  editor.style.textAlign =
    element.kind === "node" || element.kind === "text" ? element.align : "left";
  // An entity's name lives in the band across its top, so the box the
  // editor covers is that band rather than the whole element.
  if (element.kind === "entity") {
    editor.style.height = `${entityMetrics(element).header * zoom}px`;
  }
  if (element.kind === "rack") placeRackEditor(element, zoom);
}

/**
 * A device's name is typed where it is written, beside the cabinet, or
 * over the device when the rack writes no names; the title is typed in
 * the band above the cabinet.
 */
function placeRackEditor(rack: RackElement, zoom: number): void {
  const metrics = rackMetrics(rack);
  const item = rack.items.find((entry) => entry.id === editingItem);
  let box: Rect;
  if (item) {
    const device = rackItemRect(rack, item);
    const room = rack.w - metrics.cabinet.w;
    const height = Math.max(device.h, rack.fontSize * 1.9);
    const y = device.y + device.h / 2 - height / 2;
    box =
      rack.labelSide === "right" && room > 30
        ? { x: metrics.cabinet.x + metrics.cabinet.w + 6, y, w: room - 6, h: height }
        : rack.labelSide === "left" && room > 30
          ? { x: rack.x, y, w: room - 6, h: height }
          : { ...device, y, h: height };
  } else {
    const height = Math.max(metrics.titleBand, rack.fontSize * 2);
    box = { x: metrics.cabinet.x, y: rack.y - (metrics.titleBand ? 0 : height), w: metrics.cabinet.w, h: height };
  }
  editor.style.left = `${box.x * zoom}px`;
  editor.style.top = `${box.y * zoom}px`;
  editor.style.width = `${box.w * zoom}px`;
  editor.style.height = `${box.h * zoom}px`;
  editor.style.textAlign = item ? (rack.labelSide === "left" ? "right" : "left") : "center";
}

function stopEditing(keep: boolean): void {
  const id = state.dia.editing;
  if (!id) return;
  const d = diagram();
  state.dia.editing = null;
  editor.hidden = true;
  const value = editor.value;
  const element = d?.elements.find((item) => item.id === id);
  if (!element || element.kind === "link" || element.kind === "legend") return;
  if (!keep) {
    paint("canvas");
    return;
  }
  if (element.kind === "node") {
    if (editingField === "label") element.label = value;
    else element.text = value;
  } else if (element.kind === "zone") {
    element.label = value;
  } else if (element.kind === "entity") {
    element.name = value.replace(/\s*\n[\s\S]*/, "");
    fitEntity(element);
  } else if (element.kind === "rack") {
    const item = element.items.find((entry) => entry.id === editingItem);
    if (item) item.label = value.trim();
    else keepRackPitch(element, () => (element.title = value.replace(/\s*\n[\s\S]*/, "").trim()));
    editingItem = null;
  } else {
    element.text = value;
    fitCaption(element);
  }
  settle();
}

/** Grows a node to fit the words in it. */
export function fitToContent(element: DiagramElement): void {
  if (element.kind === "text") {
    fitCaption(element);
    return;
  }
  if (element.kind === "entity") {
    fitEntity(element);
    return;
  }
  if (element.kind !== "node") return;
  const width = Math.max(80, element.w) - 24;
  const label = element.label.trim() ? wrapText(element.label, width, element.fontSize, true) : [];
  const body = element.text.trim() ? wrapText(element.text, width, element.fontSize - 1, false) : [];
  const iconRoom = element.icon && element.iconPlacement === "top" ? element.iconSize + 8 : 0;
  element.h = Math.max(
    48,
    Math.round(iconRoom + (label.length + body.length) * element.fontSize * 1.32 + 24),
  );
}
