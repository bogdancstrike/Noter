import type {
  Align,
  Cable,
  LinkMark,
  Anchor as BoxAnchor,
  Diagram,
  DiagramCanvas,
  DiagramElement,
  DiagramTextElement,
  Endpoint,
  EntityElement,
  EntityField,
  LegendElement,
  LegendEntry,
  LinkDash,
  LinkElement,
  NodeElement,
  NodeShape,
  Port,
  RackElement,
  Router,
  Waypoint,
  ZoneElement,
} from "./types";
import { ICONS } from "./icons";

/* ------------------------------------------------------------------ *
 * Palette
 *
 * One row of hues, each with a wash for fills and a strong tone for
 * strokes and text. The inspector offers these as swatches; nothing
 * stops a diagram from carrying any other colour.
 * ------------------------------------------------------------------ */

export interface Hue {
  id: string;
  label: string;
  /** Pale fill. */
  wash: string;
  /** Saturated stroke/icon colour. */
  ink: string;
}

export const PALETTE: Hue[] = [
  { id: "slate", label: "Slate", wash: "#f1f5f9", ink: "#475569" },
  { id: "indigo", label: "Indigo", wash: "#eef2ff", ink: "#4f46e5" },
  { id: "blue", label: "Blue", wash: "#eff6ff", ink: "#2563eb" },
  { id: "sky", label: "Sky", wash: "#f0f9ff", ink: "#0284c7" },
  { id: "teal", label: "Teal", wash: "#f0fdfa", ink: "#0d9488" },
  { id: "green", label: "Green", wash: "#f0fdf4", ink: "#16a34a" },
  { id: "amber", label: "Amber", wash: "#fffbeb", ink: "#d97706" },
  { id: "orange", label: "Orange", wash: "#fff7ed", ink: "#ea580c" },
  { id: "rose", label: "Rose", wash: "#fff1f2", ink: "#e11d48" },
  { id: "violet", label: "Violet", wash: "#f5f3ff", ink: "#7c3aed" },
  { id: "paper", label: "Paper", wash: "#ffffff", ink: "#334155" },
  { id: "none", label: "None", wash: "transparent", ink: "#94a3b8" },
];

export const INK = "#1e293b";

/**
 * Ready-made link styles.
 *
 * A network drawing says as much with its lines as with its boxes — a
 * trunk is not a serial run and neither is a tunnel — so the common
 * ones are one click rather than four fields.
 */
export interface LinkPreset {
  id: string;
  label: string;
  hint: string;
  /** Part of the legend a new network drawing starts with. */
  legend?: boolean;
  apply: Partial<
    Pick<LinkElement, "stroke" | "strokeWidth" | "dash" | "router" | "arrowStart" | "arrowEnd" | "cable">
  >;
}

/**
 * A Packet Tracer cable as a preset. The colours, widths and patterns
 * are the ones Topology Bench draws them with, which are Packet
 * Tracer's own:
 * console is the pale blue curl, a cross-over is the dashed copper,
 * fibre is orange and serial is the red lightning bolt.
 */
function cablePreset(
  cable: Cable,
  label: string,
  hint: string,
  stroke: string,
  strokeWidth: number,
  dash: LinkDash = "solid",
  router: Router = "straight",
): LinkPreset {
  return {
    id: `cable-${cable}`,
    label,
    hint,
    apply: { stroke, strokeWidth, dash, router, arrowStart: "none", arrowEnd: "none", cable },
  };
}

export const LINK_PRESETS: LinkPreset[] = [
  {
    id: "ethernet",
    label: "Ethernet",
    hint: "A plain wired link",
    apply: { stroke: "#475569", strokeWidth: 1.6, dash: "solid", arrowStart: "none", arrowEnd: "none" },
  },
  {
    id: "trunk",
    label: "Trunk",
    hint: "An aggregated or uplink port",
    apply: { stroke: "#4f46e5", strokeWidth: 3.5, dash: "solid", arrowStart: "none", arrowEnd: "none" },
  },
  {
    id: "fibre",
    label: "Fibre",
    hint: "An optical run",
    apply: { stroke: "#d97706", strokeWidth: 2, dash: "long", arrowStart: "none", arrowEnd: "none" },
  },
  {
    id: "serial",
    label: "Serial",
    hint: "A serial or leased circuit",
    apply: { stroke: "#475569", strokeWidth: 1.6, dash: "dashdot", arrowStart: "bar", arrowEnd: "bar" },
  },
  {
    id: "wireless",
    label: "Wireless",
    hint: "A radio hop",
    apply: { stroke: "#0284c7", strokeWidth: 2, dash: "dotted", arrowStart: "none", arrowEnd: "none" },
  },
  {
    id: "tunnel",
    label: "VPN tunnel",
    hint: "An encrypted overlay",
    apply: {
      stroke: "#7c3aed",
      strokeWidth: 2,
      dash: "dashed",
      router: "curve",
      arrowStart: "circle",
      arrowEnd: "circle",
    },
  },
  {
    id: "logical",
    label: "Logical",
    hint: "A relationship rather than a cable",
    apply: { stroke: "#94a3b8", strokeWidth: 1.4, dash: "dashed", arrowStart: "none", arrowEnd: "none" },
  },
  {
    id: "flow",
    label: "Flow",
    hint: "A directed step",
    apply: { stroke: "#64748b", strokeWidth: 1.6, dash: "solid", arrowStart: "none", arrowEnd: "arrow" },
  },
  {
    id: "sequence-flow",
    label: "Sequence flow",
    hint: "BPMN: what happens next, inside one pool",
    apply: { stroke: "#334155", strokeWidth: 1.6, dash: "solid", arrowStart: "none", arrowEnd: "arrow" },
  },
  {
    id: "message-flow",
    label: "Message flow",
    hint: "BPMN: a message between pools",
    apply: {
      stroke: "#334155",
      strokeWidth: 1.4,
      dash: "dashed",
      arrowStart: "circle",
      arrowEnd: "open",
    },
  },
  {
    id: "association",
    label: "Association",
    hint: "BPMN: ties an annotation or a data object to a step",
    apply: { stroke: "#94a3b8", strokeWidth: 1.2, dash: "dotted", arrowStart: "none", arrowEnd: "none" },
  },
  {
    id: "wan",
    label: "WAN link",
    hint: "A circuit that leaves the building",
    legend: true,
    apply: {
      stroke: "#c00000",
      strokeWidth: 2.4,
      dash: "solid",
      router: "zigzag",
      arrowStart: "none",
      arrowEnd: "none",
    },
  },
  {
    id: "sfp10g",
    label: "10G SFP+",
    hint: "An optical uplink",
    legend: true,
    apply: { stroke: "#111111", strokeWidth: 4, dash: "solid", arrowStart: "none", arrowEnd: "none" },
  },
  {
    id: "copper10g",
    label: "10GbE copper",
    hint: "A ten gig run",
    legend: true,
    apply: { stroke: "#111111", strokeWidth: 2.6, dash: "solid", arrowStart: "none", arrowEnd: "none" },
  },
  {
    id: "copper1g",
    label: "1GbE copper",
    hint: "An access port",
    legend: true,
    apply: { stroke: "#111111", strokeWidth: 1.2, dash: "solid", arrowStart: "none", arrowEnd: "none" },
  },
  {
    id: "san",
    label: "32Gb SAN",
    hint: "Fibre channel to the storage",
    legend: true,
    apply: { stroke: "#f5c400", strokeWidth: 3, dash: "solid", arrowStart: "none", arrowEnd: "none" },
  },
  cablePreset("console", "Console", "PC serial port to a router or switch console port", "#22C3F2", 2.2, "solid", "curve"),
  cablePreset("straight", "Straight-through", "Ethernet between unlike devices: switch to router, switch to PC", "#1B2A3A", 2),
  cablePreset("cross", "Cross-over", "Ethernet between like devices: switch to switch, router to router", "#1B2A3A", 2, "dashed"),
  cablePreset("fiber_sm", "Fibre SM", "Long-reach single-mode optics", "#F3981C", 2.4),
  cablePreset("fiber_mm", "Fibre MM", "Short-reach multi-mode optics", "#F3981C", 2.4),
  cablePreset("phone", "Phone", "A phone line between modem ports", "#1B2A3A", 2.6, "dotted"),
  cablePreset("coax", "Coaxial", "Coax between a cable modem and the cloud", "#1F6BFF", 2.4),
  cablePreset("serial", "Serial", "A WAN serial link; the DCE end supplies the clock", "#E3261C", 2.2, "solid", "zigzag"),
  cablePreset("octal", "Octal", "Eight-port async cable, one connector to eight RJ-45s", "#62D93A", 2.4),
  cablePreset("ioe", "IoE cable", "Ground, power and data for things and single-board computers", "#6D6A12", 3),
  cablePreset("usb", "USB", "A USB data link", "#7A3FB8", 2.4),
  {
    id: "mgmt",
    label: "1GbE management",
    hint: "Out-of-band management",
    legend: true,
    apply: { stroke: "#2f7fd1", strokeWidth: 1.2, dash: "solid", arrowStart: "none", arrowEnd: "none" },
  },
];

export function hue(id: string): Hue {
  return PALETTE.find((entry) => entry.id === id) ?? PALETTE[1]!;
}

/* ------------------------------------------------------------------ *
 * Identity
 * ------------------------------------------------------------------ */

let counter = 0;

/** A new id: its kind's prefix, the time, a counter and three random characters. */
export function newId(prefix = "e"): string {
  counter += 1;
  let stamp = Date.now().toString(36).slice(-5);
  // "pg" says page (links.ts). For half an hour in every 17 the time starts
  // with g, and a paragraph ("p") would read as one: links to it broke.
  if (prefix === "p" && stamp.startsWith("g")) stamp = `0${stamp.slice(1)}`;
  return `${prefix}${stamp}${counter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/* ------------------------------------------------------------------ *
 * Factories
 * ------------------------------------------------------------------ */

export function defaultCanvas(): DiagramCanvas {
  return {
    width: 900,
    height: 520,
    background: "#ffffff",
    grid: 10,
    showGrid: false,
    snap: true,
    autoFit: true,
  };
}

export function emptyDiagram(): Diagram {
  return { canvas: defaultCanvas(), elements: [] };
}

export function makeNode(partial: Partial<NodeElement> = {}): NodeElement {
  return {
    kind: "node",
    id: newId("n"),
    group: null,
    x: 80,
    y: 80,
    w: 180,
    h: 90,
    shape: "round",
    label: "Node",
    text: "",
    icon: null,
    iconPlacement: "top",
    iconSize: 28,
    iconColor: null,
    fill: "#eef2ff",
    stroke: "#4f46e5",
    strokeWidth: 1.5,
    dashed: false,
    radius: 10,
    textColor: INK,
    fontSize: 14,
    align: "center",
    opacity: 1,
    shadow: false,
    status: "default",
    ...partial,
  };
}

export function makeCaption(partial: Partial<DiagramTextElement> = {}): DiagramTextElement {
  return {
    kind: "text",
    id: newId("t"),
    group: null,
    x: 80,
    y: 80,
    w: 260,
    h: 60,
    text: "Text",
    fontSize: 14,
    color: INK,
    align: "left",
    bold: false,
    italic: false,
    lineHeight: 1.45,
    ...partial,
  };
}

export function makeZone(partial: Partial<ZoneElement> = {}): ZoneElement {
  return {
    kind: "zone",
    id: newId("z"),
    group: null,
    x: 60,
    y: 60,
    w: 420,
    h: 300,
    label: "Zone",
    style: "corner",
    fill: "#6366f1",
    stroke: "#6366f1",
    dashed: true,
    radius: 14,
    opacity: 0.08,
    labelColor: "#4f46e5",
    fontSize: 13,
    shape: "rect",
    security: "",
    ...partial,
  };
}

export function makeLink(
  from: Endpoint,
  to: Endpoint,
  partial: Partial<LinkElement> = {},
): LinkElement {
  return {
    kind: "link",
    id: newId("l"),
    group: null,
    from,
    to,
    points: [],
    router: "orthogonal",
    arrowStart: "none",
    arrowEnd: "arrow",
    label: "",
    stroke: "#64748b",
    strokeWidth: 1.6,
    dash: "solid",
    fontSize: 12,
    cable: null,
    fromPort: "",
    toPort: "",
    status: "none",
    weight: "",
    dce: "from",
    autoMarks: true,
    marks: [],
    ...partial,
  };
}

/** A marker for a link, with the kind's defaults. */
export function makeLinkMark(partial: Partial<LinkMark> = {}): LinkMark {
  return {
    id: newId("mk"),
    kind: "tag",
    t: 0.5,
    side: 1,
    size: 1,
    color: null,
    text: "",
    glyph: "lock",
    icon: null,
    reverse: false,
    ...partial,
  };
}

/**
 * A legend, filled in from the link presets by default: the six lines a
 * network drawing leans on, ready to be cut down to the ones actually
 * used.
 */
export function makeLegend(partial: Partial<LegendElement> = {}): LegendElement {
  const entries: LegendEntry[] =
    partial.entries ??
    LINK_PRESETS.filter((preset) => preset.legend).map((preset) => ({
      id: newId("le"),
      label: preset.label,
      stroke: preset.apply.stroke ?? INK,
      strokeWidth: preset.apply.strokeWidth ?? 1.6,
      dash: preset.apply.dash ?? "solid",
      router: preset.apply.router ?? "straight",
    }));
  return {
    kind: "legend",
    id: newId("lg"),
    group: null,
    x: 60,
    y: 60,
    w: 240,
    h: legendHeight(entries.length),
    title: "Legend",
    entries,
    fill: "#ffffff",
    stroke: "#94a3b8",
    textColor: INK,
    fontSize: 13,
    ...partial,
  };
}

export const LEGEND_PADDING = 12;
export const LEGEND_ROW = 22;

export function legendHeight(rows: number): number {
  return LEGEND_PADDING * 2 + 24 + Math.max(1, rows) * LEGEND_ROW;
}

/* ------------------------------------------------------------------ *
 * Entities
 *
 * An entity is a header and a stack of field rows, so its height is a
 * function of how many fields it has rather than something to drag.
 * `entityMetrics` is the one place that decides those numbers, and the
 * renderer, the hit testing and the auto-fit all read it.
 * ------------------------------------------------------------------ */

export function makeField(partial: Partial<EntityField> = {}): EntityField {
  return {
    id: newId("f"),
    name: "field",
    type: "",
    key: "none",
    required: false,
    ...partial,
  };
}

export function makeEntity(partial: Partial<EntityElement> = {}): EntityElement {
  const entity: EntityElement = {
    kind: "entity",
    id: newId("en"),
    group: null,
    x: 80,
    y: 80,
    w: 220,
    h: 120,
    name: "Entity",
    note: "",
    fields: [makeField({ name: "id", type: "int", key: "pk", required: true })],
    fill: "#ffffff",
    headerFill: "#4f46e5",
    headerText: "#ffffff",
    stroke: "#4f46e5",
    textColor: INK,
    fontSize: 13,
    radius: 8,
    shadow: false,
    ...partial,
  };
  if (partial.h === undefined) entity.h = entityHeight(entity);
  return entity;
}

export interface EntityMetrics {
  /** Height of the name band across the top. */
  header: number;
  /** Height of one field row. */
  row: number;
  /** Left and right padding inside the box. */
  pad: number;
}

export function entityMetrics(entity: EntityElement): EntityMetrics {
  const size = entity.fontSize;
  return {
    header: Math.round(size * (entity.note.trim() ? 3.4 : 2.4)),
    row: Math.round(size * 1.85),
    pad: 10,
  };
}

/** How tall the entity wants to be for the fields it carries. */
export function entityHeight(entity: EntityElement): number {
  const { header, row } = entityMetrics(entity);
  return header + Math.max(1, entity.fields.length) * row + 6;
}

/** Keeps the box the height its field list asks for. */
export function fitEntity(entity: EntityElement): void {
  entity.h = entityHeight(entity);
}

/** The middle of one field's row, as a y in diagram coordinates. */
export function fieldRowY(entity: EntityElement, fieldId: string): number | null {
  const at = entity.fields.findIndex((field) => field.id === fieldId);
  if (at === -1) return null;
  const { header, row } = entityMetrics(entity);
  return entity.y + header + at * row + row / 2;
}

export function endpointOn(nodeId: string, port: Port = "auto"): Endpoint {
  return { nodeId, port, anchor: null, field: null, x: 0, y: 0 };
}

export function freeEndpoint(x: number, y: number): Endpoint {
  return { nodeId: null, port: "auto", anchor: null, field: null, x, y };
}

/** An end pinned to an exact spot on a box, as a fraction of it. */
export function anchoredEndpoint(nodeId: string, anchor: BoxAnchor, field: string | null = null): Endpoint {
  return { nodeId, port: "auto", anchor: { x: anchor.x, y: anchor.y }, field, x: 0, y: 0 };
}

/* ------------------------------------------------------------------ *
 * Queries
 * ------------------------------------------------------------------ */

export type BoxElement =
  | NodeElement
  | DiagramTextElement
  | ZoneElement
  | LegendElement
  | EntityElement
  | RackElement;

export function isBox(element: DiagramElement): element is BoxElement {
  return element.kind !== "link";
}

/** Boxes that carry prose the canvas lets you type into directly. */
export function isLabelled(
  element: DiagramElement,
): element is NodeElement | DiagramTextElement | ZoneElement | EntityElement {
  return (
    element.kind === "node" ||
    element.kind === "text" ||
    element.kind === "zone" ||
    element.kind === "entity"
  );
}

/** Boxes a link can tie itself to. */
export type LinkableElement = NodeElement | EntityElement;

export function isLinkable(element: DiagramElement): element is LinkableElement {
  return element.kind === "node" || element.kind === "entity";
}

export function elementById(diagram: Diagram, id: string): DiagramElement | undefined {
  return diagram.elements.find((element) => element.id === id);
}

export function nodeById(diagram: Diagram, id: string | null): NodeElement | undefined {
  if (!id) return undefined;
  const element = elementById(diagram, id);
  return element && element.kind === "node" ? element : undefined;
}

/** Whatever a link end may be tied to: a node, or an ERD entity. */
export function linkableById(diagram: Diagram, id: string | null): LinkableElement | undefined {
  if (!id) return undefined;
  const element = elementById(diagram, id);
  return element && isLinkable(element) ? element : undefined;
}

/**
 * Drawing order: zones at the back, then links, then nodes and text.
 * Position within a layer is the array order, which "bring to front"
 * and "send to back" shuffle.
 */
export function layered(diagram: Diagram): {
  zones: ZoneElement[];
  /** Cabinets: in front of the zones they stand in, behind the cables run to them. */
  racks: RackElement[];
  links: LinkElement[];
  fronts: (NodeElement | DiagramTextElement | EntityElement)[];
  legends: LegendElement[];
} {
  const zones: ZoneElement[] = [];
  const racks: RackElement[] = [];
  const links: LinkElement[] = [];
  const fronts: (NodeElement | DiagramTextElement | EntityElement)[] = [];
  const legends: LegendElement[] = [];
  for (const element of diagram.elements) {
    if (element.kind === "zone") zones.push(element);
    else if (element.kind === "rack") racks.push(element);
    else if (element.kind === "link") links.push(element);
    else if (element.kind === "legend") legends.push(element);
    else fronts.push(element);
  }
  return { zones, racks, links, fronts, legends };
}

/* ------------------------------------------------------------------ *
 * Groups
 *
 * A group is a shared label on its members, not a container. Selecting
 * one member selects them all, so a group moves, copies and deletes as
 * a unit while every element stays an ordinary element.
 * ------------------------------------------------------------------ */

export function membersOf(diagram: Diagram, group: string): DiagramElement[] {
  return diagram.elements.filter((element) => element.group === group);
}

/** Widens a set of ids to include every element grouped with them. */
export function withGroups(diagram: Diagram, ids: Iterable<string>): Set<string> {
  const wanted = new Set(ids);
  const groups = new Set<string>();
  for (const element of diagram.elements) {
    if (wanted.has(element.id) && element.group) groups.add(element.group);
  }
  if (!groups.size) return wanted;
  for (const element of diagram.elements) {
    if (element.group && groups.has(element.group)) wanted.add(element.id);
  }
  return wanted;
}

export function groupsIn(diagram: Diagram, ids: Iterable<string>): Set<string> {
  const wanted = new Set(ids);
  const groups = new Set<string>();
  for (const element of diagram.elements) {
    if (wanted.has(element.id) && element.group) groups.add(element.group);
  }
  return groups;
}

/* ------------------------------------------------------------------ *
 * Geometry
 * ------------------------------------------------------------------ */

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function centre(box: Rect): Point {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

export function rectOf(element: DiagramElement, diagram: Diagram): Rect {
  if (element.kind !== "link") return { x: element.x, y: element.y, w: element.w, h: element.h };
  const path = linkGeometry(element, diagram);
  const xs = path.points.map((point) => point.x);
  const ys = path.points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The box around several elements, or null when there are none. */
export function boundsOf(diagram: Diagram, ids?: Iterable<string>): Rect | null {
  const wanted = ids ? new Set(ids) : null;
  const rects = diagram.elements
    .filter((element) => !wanted || wanted.has(element.id))
    .map((element) => rectOf(element, diagram));
  if (!rects.length) return null;
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.w));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.h));
  return { x, y, w: right - x, h: bottom - y };
}

export const CANVAS_PADDING = 32;

/**
 * Grows or shrinks the canvas to hold what is on it, and slides
 * everything so the drawing keeps a even margin. Called after edits
 * when the diagram is set to fit itself, which is what lets a block in
 * the document get taller as its diagram does.
 */
export function fitCanvas(diagram: Diagram, padding = CANVAS_PADDING): boolean {
  const bounds = boundsOf(diagram);
  const canvas = diagram.canvas;
  if (!bounds) {
    const changed = canvas.width !== 900 || canvas.height !== 320;
    canvas.width = 900;
    canvas.height = 320;
    return changed;
  }
  const dx = padding - bounds.x;
  const dy = padding - bounds.y;
  if (dx !== 0 || dy !== 0) {
    for (const element of diagram.elements) {
      if (element.kind === "link") {
        if (!element.from.nodeId) {
          element.from.x += dx;
          element.from.y += dy;
        }
        if (!element.to.nodeId) {
          element.to.x += dx;
          element.to.y += dy;
        }
        // Midpoints are diagram coordinates like everything else, so
        // they travel with the drawing rather than staying behind.
        for (const point of element.points) {
          point.x += dx;
          point.y += dy;
        }
        continue;
      }
      element.x += dx;
      element.y += dy;
    }
  }
  const width = Math.max(320, Math.round(bounds.w + padding * 2));
  const height = Math.max(200, Math.round(bounds.h + padding * 2));
  const changed = width !== canvas.width || height !== canvas.height || dx !== 0 || dy !== 0;
  canvas.width = width;
  canvas.height = height;
  return changed;
}

/**
 * Widens the canvas to cover everything on it, without moving anything.
 * This is what runs while a diagram is being drawn: the sheet grows
 * under the drawing instead of shifting it about mid-gesture.
 */
export function growCanvas(diagram: Diagram, padding = CANVAS_PADDING): boolean {
  const bounds = boundsOf(diagram);
  if (!bounds) return false;
  const canvas = diagram.canvas;
  const width = Math.max(canvas.width, Math.round(bounds.x + bounds.w + padding));
  const height = Math.max(canvas.height, Math.round(bounds.y + bounds.h + padding));
  const changed = width !== canvas.width || height !== canvas.height;
  canvas.width = width;
  canvas.height = height;
  return changed;
}

export function hits(box: Rect, point: Point): boolean {
  return (
    point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h
  );
}

/** Outward unit normal for each side. */
const NORMALS: Record<Exclude<Port, "auto">, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

function sidePoint(box: Rect, port: Exclude<Port, "auto">): Point {
  switch (port) {
    case "top":
      return { x: box.x + box.w / 2, y: box.y };
    case "right":
      return { x: box.x + box.w, y: box.y + box.h / 2 };
    case "bottom":
      return { x: box.x + box.w / 2, y: box.y + box.h };
    case "left":
      return { x: box.x, y: box.y + box.h / 2 };
  }
}

/**
 * Where a line aimed at `towards` leaves the shape. Ellipses, circles
 * and diamonds get their own maths so links touch the drawn outline
 * rather than an invisible bounding box.
 */
function boundaryPoint(
  box: Rect,
  shape: NodeShape,
  towards: Point,
): { point: Point; port: Exclude<Port, "auto"> } {
  const mid = centre(box);
  const dx = towards.x - mid.x;
  const dy = towards.y - mid.y;
  if (dx === 0 && dy === 0) return { point: sidePoint(box, "right"), port: "right" };

  const halfW = box.w / 2;
  const halfH = box.h / 2;
  const port: Exclude<Port, "auto"> =
    Math.abs(dx) * halfH > Math.abs(dy) * halfW
      ? dx > 0
        ? "right"
        : "left"
      : dy > 0
        ? "bottom"
        : "top";

  if (shape === "ellipse" || shape === "circle") {
    const angle = Math.atan2(dy, dx);
    return {
      point: { x: mid.x + halfW * Math.cos(angle), y: mid.y + halfH * Math.sin(angle) },
      port,
    };
  }
  if (shape === "diamond") {
    const scale = 1 / (Math.abs(dx) / halfW + Math.abs(dy) / halfH);
    return { point: { x: mid.x + dx * scale, y: mid.y + dy * scale }, port };
  }
  const scale = Math.min(halfW / Math.abs(dx || 1e-6), halfH / Math.abs(dy || 1e-6));
  return { point: { x: mid.x + dx * scale, y: mid.y + dy * scale }, port };
}

export interface Anchor {
  point: Point;
  normal: Point;
}

/**
 * Which side of an entity a field row's link leaves by.
 *
 * A row runs across the box, so the line can only come off its left or
 * its right. When the other end is clearly to one side, that is the
 * side. When the two boxes sit above one another the choice is
 * arbitrary — so it is made the same way at both ends, and the line
 * runs down the right rather than doubling back across the drawing.
 */
function rowSide(box: Rect, towards: Point): "left" | "right" {
  const dx = towards.x - (box.x + box.w / 2);
  if (Math.abs(dx) < box.w * 0.6) return "right";
  return dx > 0 ? "right" : "left";
}

/**
 * The side an exact anchor belongs to: whichever edge of the box it is
 * nearest, which is the direction the line should leave along.
 */
export function sideOfAnchor(anchor: BoxAnchor): Exclude<Port, "auto"> {
  const distances: [Exclude<Port, "auto">, number][] = [
    ["left", anchor.x],
    ["right", 1 - anchor.x],
    ["top", anchor.y],
    ["bottom", 1 - anchor.y],
  ];
  return distances.sort((a, b) => a[1] - b[1])[0]![0];
}

/**
 * Puts a spot inside a box onto its outline, so a link dropped in the
 * middle of a shape still lands on an edge. `snap` divides each side
 * into that many stops; 0 keeps it exactly where it was dropped.
 */
export function anchorOnEdge(box: Rect, point: Point, snap = 0): BoxAnchor {
  const fx = box.w > 0 ? (point.x - box.x) / box.w : 0.5;
  const fy = box.h > 0 ? (point.y - box.y) / box.h : 0.5;
  const clamped = { x: Math.min(1, Math.max(0, fx)), y: Math.min(1, Math.max(0, fy)) };
  const side = sideOfAnchor(clamped);
  const along = side === "left" || side === "right" ? clamped.y : clamped.x;
  const stopped = snap > 0 ? Math.round(along * snap) / snap : along;
  switch (side) {
    case "left":
      return { x: 0, y: stopped };
    case "right":
      return { x: 1, y: stopped };
    case "top":
      return { x: stopped, y: 0 };
    case "bottom":
      return { x: stopped, y: 1 };
  }
}

/** Where an anchor sits, in diagram coordinates. */
export function anchorPoint(box: Rect, anchor: BoxAnchor): Point {
  return { x: box.x + anchor.x * box.w, y: box.y + anchor.y * box.h };
}

function anchorFor(endpoint: Endpoint, diagram: Diagram, towards: Point): Anchor {
  const element = linkableById(diagram, endpoint.nodeId);
  if (!element) return { point: { x: endpoint.x, y: endpoint.y }, normal: { x: 0, y: 0 } };
  const box: Rect = { x: element.x, y: element.y, w: element.w, h: element.h };

  // A field row on an entity: the line lands beside that row, on
  // whichever side the other end is.
  if (endpoint.field && element.kind === "entity") {
    const y = fieldRowY(element, endpoint.field);
    if (y !== null) {
      const side = endpoint.port === "left" || endpoint.port === "right"
        ? endpoint.port
        : rowSide(box, towards);
      return {
        point: { x: side === "left" ? box.x : box.x + box.w, y },
        normal: NORMALS[side],
      };
    }
  }

  if (endpoint.anchor) {
    const anchor = endpoint.anchor;
    return { point: anchorPoint(box, anchor), normal: NORMALS[sideOfAnchor(anchor)] };
  }
  if (endpoint.port !== "auto") {
    return { point: sidePoint(box, endpoint.port), normal: NORMALS[endpoint.port] };
  }
  const shape = element.kind === "node" ? element.shape : "rect";
  const found = boundaryPoint(box, shape, towards);
  return { point: found.point, normal: NORMALS[found.port] };
}

export interface LinkGeometry {
  /** Polyline the link follows; the drawn path may round its corners. */
  points: Point[];
  from: Anchor;
  to: Anchor;
  /** Unit direction the arrowheads point along. */
  startDir: Point;
  endDir: Point;
  /** Where a label sits. */
  mid: Point;
  /**
   * Draw `points` exactly as they are — no rounded elbows, no sawtooth,
   * no spline. A cable between two devices is shaped here, the way
   * Topology Bench shapes it, and needs nothing added on the way out.
   */
  plain?: boolean;
  /**
   * The line the lights, port names and markers are placed along, when
   * it is not the drawn one: a serial cable's Z is decoration, and its
   * furniture follows the straight run underneath, as it does in
   * Topology Bench.
   */
  guide?: Point[];
  /**
   * How far along the furniture's line its middle is, when that is not
   * half way: a cable measures its middle over the whole run from one
   * device's centre to the other's, as Topology Bench does, so the
   * weight and the label sit at the midpoint between the two devices.
   */
  centreAt?: number;
}

function target(endpoint: Endpoint, diagram: Diagram): Point {
  const element = linkableById(diagram, endpoint.nodeId);
  if (element) return centre({ x: element.x, y: element.y, w: element.w, h: element.h });
  return { x: endpoint.x, y: endpoint.y };
}

function unit(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: dx / length, y: dy / length };
}

function dedupe(points: Point[]): Point[] {
  return points.filter(
    (point, index) =>
      index === 0 ||
      Math.abs(point.x - points[index - 1]!.x) > 0.5 ||
      Math.abs(point.y - points[index - 1]!.y) > 0.5,
  );
}

const STUB = 18;

/**
 * A right-angled run from `stops[0]` to the last stop, turning at each
 * one. `startHorizontal` says which way the line leaves the first stop,
 * and `endHorizontal` which way it must arrive at the last, so the
 * elbows either side of a midpoint stay square.
 */
function elbows(stops: Point[], startHorizontal: boolean, endHorizontal: boolean): Point[] {
  const out: Point[] = [stops[0]!];
  let horizontal = startHorizontal;
  for (let i = 1; i < stops.length; i += 1) {
    const from = out[out.length - 1]!;
    const to = stops[i]!;
    // The last leg has to arrive along the far end's own normal, which
    // fixes the corner rather than leaving it to the alternation.
    if (i === stops.length - 1) horizontal = !endHorizontal;
    const square = Math.abs(from.x - to.x) < 0.5 || Math.abs(from.y - to.y) < 0.5;
    if (!square) {
      out.push(horizontal ? { x: to.x, y: from.y } : { x: from.x, y: to.y });
      // The corner turned the line, so the next leg starts the other way.
      horizontal = !horizontal;
    }
    out.push(to);
  }
  return out;
}

export function linkGeometry(link: LinkElement, diagram: Diagram): LinkGeometry {
  const network = cableGeometry(link, diagram);
  if (network) return network;
  const via = link.points ?? [];
  const first = via[0];
  const last = via[via.length - 1];
  // Each end aims at the first midpoint it will meet, so a link dragged
  // through a point leaves its node pointing at that point.
  const from = anchorFor(link.from, diagram, first ?? target(link.to, diagram));
  const to = anchorFor(link.to, diagram, last ?? target(link.from, diagram));

  let points: Point[] = [from.point, ...via.map((point) => ({ x: point.x, y: point.y })), to.point];

  if (link.router === "orthogonal") {
    const a = from.point;
    const b = to.point;
    const p1 = { x: a.x + from.normal.x * STUB, y: a.y + from.normal.y * STUB };
    const p2 = { x: b.x + to.normal.x * STUB, y: b.y + to.normal.y * STUB };
    const aHorizontal = from.normal.x !== 0;
    const bHorizontal = to.normal.x !== 0;

    if (!via.length) {
      const middle: Point[] = [];
      if (aHorizontal && bHorizontal) {
        const mx = (p1.x + p2.x) / 2;
        middle.push({ x: mx, y: p1.y }, { x: mx, y: p2.y });
      } else if (!aHorizontal && !bHorizontal) {
        const my = (p1.y + p2.y) / 2;
        middle.push({ x: p1.x, y: my }, { x: p2.x, y: my });
      } else if (aHorizontal) {
        middle.push({ x: p2.x, y: p1.y });
      } else {
        middle.push({ x: p1.x, y: p2.y });
      }
      points = [a, p1, ...middle, p2, b];
    } else {
      points = [a, ...elbows([p1, ...via, p2], aHorizontal, bHorizontal), b];
    }
    points = dedupe(points);
  } else {
    points = dedupe(points);
  }

  const startDir = unit(points[1] ?? points[0]!, points[0]!);
  const endDir = unit(points[points.length - 2] ?? points[0]!, points[points.length - 1]!);
  const mid = midpoint(points, link.router, from, to);
  return { points, from, to, startDir, endDir, mid };
}

/** Total length of a polyline, and the length of each of its legs. */
function measure(points: Point[]): { total: number; legs: number[] } {
  const legs: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const length = Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
    legs.push(length);
    total += length;
  }
  return { total, legs };
}

/** The point a given distance along a polyline, and the way it faces. */
function walk(points: Point[], legs: number[], distance: number): { point: Point; dir: Point } {
  let left = Math.max(0, distance);
  for (let i = 0; i < legs.length; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = legs[i]!;
    if (left <= length || i === legs.length - 1) {
      const ratio = length === 0 ? 0 : Math.min(1, left / length);
      return {
        point: { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio },
        dir: unit(a, b),
      };
    }
    left -= length;
  }
  return { point: points[0]!, dir: { x: 1, y: 0 } };
}

function midpoint(points: Point[], router: string, from: Anchor, to: Anchor): Point {
  if (router === "curve" && points.length === 2) {
    const a = points[0]!;
    const b = points[points.length - 1]!;
    const pull = Math.hypot(b.x - a.x, b.y - a.y) * 0.4;
    const c1 = { x: a.x + from.normal.x * pull, y: a.y + from.normal.y * pull };
    const c2 = { x: b.x + to.normal.x * pull, y: b.y + to.normal.y * pull };
    return {
      x: (a.x + 3 * c1.x + 3 * c2.x + b.x) / 8,
      y: (a.y + 3 * c1.y + 3 * c2.y + b.y) / 8,
    };
  }
  const { total, legs } = measure(points);
  return walk(points, legs, total / 2).point;
}

/* ------------------------------------------------------------------ *
 * Walking the drawn line
 *
 * Link lights, port names and markers sit a given distance along the
 * line from one end or the other, and have to follow whichever way the
 * line actually goes: round the elbows of a right-angled route, along
 * the bow of a curve. The polyline in `LinkGeometry` is only the route;
 * a curve is drawn as cubics through it, so a curve is sampled here into
 * a polyline close enough to lay things along. A zigzag is walked along
 * the line it saws across, which keeps its marks off the teeth.
 * ------------------------------------------------------------------ */

/** A spot on the line: where it is, which way the line runs, and its left. */
export interface PathPoint {
  x: number;
  y: number;
  /** Unit tangent, in the direction of travel. */
  dir: Point;
  /** Unit normal, to the left of the direction of travel. */
  normal: Point;
}

export interface PathWalker {
  /** Length of the drawn line. */
  length: number;
  /** The spot `distance` along the line from its start. */
  at(distance: number): PathPoint;
}

function cubicPoints(a: Point, c1: Point, c2: Point, b: Point, steps: number): Point[] {
  const out: Point[] = [];
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    out.push({
      x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
      y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
    });
  }
  return out;
}

/** The line a link's furniture is placed along: its guide, or the drawn line. */
export function furniturePath(link: LinkElement, geometry: LinkGeometry): Point[] {
  return geometry.guide ?? drawnPath(link, geometry);
}

/** The line a link is drawn along, as a polyline. */
export function drawnPath(link: LinkElement, geometry: LinkGeometry): Point[] {
  const { points } = geometry;
  if (geometry.plain || link.router !== "curve" || points.length < 2) return points;
  if (points.length === 2) {
    // The same controls `linkPath` draws the single cubic with.
    const a = points[0]!;
    const b = points[1]!;
    const pull = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y) * 0.4);
    const n1 = geometry.from.normal;
    const n2 = geometry.to.normal;
    return [
      a,
      ...cubicPoints(a, { x: a.x + n1.x * pull, y: a.y + n1.y * pull }, { x: b.x + n2.x * pull, y: b.y + n2.y * pull }, b, 24),
    ];
  }
  // And the spline `linkPath` draws through midpoints, tension 0.32.
  const out: Point[] = [points[0]!];
  for (let i = 0; i < points.length - 1; i += 1) {
    const previous = points[i - 1] ?? points[i]!;
    const a = points[i]!;
    const b = points[i + 1]!;
    const next = points[i + 2] ?? b;
    const c1 = { x: a.x + (b.x - previous.x) * 0.32, y: a.y + (b.y - previous.y) * 0.32 };
    const c2 = { x: b.x - (next.x - a.x) * 0.32, y: b.y - (next.y - a.y) * 0.32 };
    out.push(...cubicPoints(a, c1, c2, b, 12));
  }
  return out;
}

export function pathWalker(line: Point[]): PathWalker {
  const points = dedupe(line);
  const { total, legs } = measure(points);
  return {
    length: total,
    at(distance: number): PathPoint {
      if (points.length < 2) {
        const only = points[0] ?? { x: 0, y: 0 };
        return { x: only.x, y: only.y, dir: { x: 1, y: 0 }, normal: { x: 0, y: -1 } };
      }
      const { point, dir } = walk(points, legs, Math.max(0, Math.min(total, distance)));
      return { x: point.x, y: point.y, dir, normal: { x: dir.y, y: -dir.x } };
    },
  };
}

/* ------------------------------------------------------------------ *
 * Drawing the line
 * ------------------------------------------------------------------ */

/** Roughly how long one tooth of a WAN zigzag is, in diagram units. */
const ZIG_WAVE = 34;
const ZIG_AMPLITUDE = 9;

/**
 * The lightning line a WAN or leased circuit is drawn with: straight
 * out of each end, then an even sawtooth across everything in between.
 *
 * Both ends stay on the line the link actually runs along, which is
 * what keeps the arrowheads pointing the right way and lets the jagged
 * middle follow a route with midpoints in it rather than cutting the
 * corner.
 */
export function zigzagPath(points: Point[]): string {
  const line = dedupe(points);
  if (line.length < 2) return "";
  const { total, legs } = measure(line);
  if (total < 12) {
    return `M ${round(line[0]!.x)} ${round(line[0]!.y)} L ${round(line[line.length - 1]!.x)} ${round(line[line.length - 1]!.y)}`;
  }

  // Straight lead-ins, then a whole number of teeth in the middle, so
  // the sawtooth is symmetrical however long the link is.
  const lead = Math.min(14, total * 0.18);
  const span = total - lead * 2;
  const teeth = Math.max(1, Math.round(span / ZIG_WAVE));
  const step = span / (teeth * 2);
  const amplitude = Math.min(ZIG_AMPLITUDE, step * 0.85);

  const out: Point[] = [line[0]!];
  out.push(walk(line, legs, lead).point);
  for (let i = 1; i < teeth * 2; i += 1) {
    const at = walk(line, legs, lead + i * step);
    const side = { x: -at.dir.y, y: at.dir.x };
    const swing = i % 2 === 1 ? amplitude : -amplitude;
    out.push({ x: at.point.x + side.x * swing, y: at.point.y + side.y * swing });
  }
  out.push(walk(line, legs, total - lead).point);
  out.push(line[line.length - 1]!);

  return out
    .map((point, index) => `${index ? "L" : "M"} ${round(point.x)} ${round(point.y)}`)
    .join(" ");
}

/**
 * A smooth line through every point, as one cubic per leg with the
 * control points taken from the neighbours. Used for a curved link that
 * has been dragged through midpoints.
 */
function spline(points: Point[], tension = 0.32): string {
  const parts = [`M ${round(points[0]!.x)} ${round(points[0]!.y)}`];
  for (let i = 0; i < points.length - 1; i += 1) {
    const previous = points[i - 1] ?? points[i]!;
    const a = points[i]!;
    const b = points[i + 1]!;
    const next = points[i + 2] ?? b;
    const c1 = { x: a.x + (b.x - previous.x) * tension, y: a.y + (b.y - previous.y) * tension };
    const c2 = { x: b.x - (next.x - a.x) * tension, y: b.y - (next.y - a.y) * tension };
    parts.push(
      `C ${round(c1.x)} ${round(c1.y)}, ${round(c2.x)} ${round(c2.y)}, ${round(b.x)} ${round(b.y)}`,
    );
  }
  return parts.join(" ");
}

/** SVG path for a link, with rounded elbows on orthogonal routes. */
export function linkPath(link: LinkElement, geometry: LinkGeometry): string {
  const { points } = geometry;
  if (geometry.plain) {
    return points
      .map((point, index) => `${index ? "L" : "M"} ${round(point.x)} ${round(point.y)}`)
      .join(" ");
  }
  if (link.router === "zigzag") {
    return zigzagPath(points);
  }
  if (link.router === "curve") {
    if (points.length > 2) return spline(points);
    const a = points[0]!;
    const b = points[points.length - 1]!;
    const pull = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y) * 0.4);
    const n1 = geometry.from.normal;
    const n2 = geometry.to.normal;
    const c1 = { x: a.x + n1.x * pull, y: a.y + n1.y * pull };
    const c2 = { x: b.x + n2.x * pull, y: b.y + n2.y * pull };
    return `M ${round(a.x)} ${round(a.y)} C ${round(c1.x)} ${round(c1.y)}, ${round(c2.x)} ${round(c2.y)}, ${round(b.x)} ${round(b.y)}`;
  }
  if (link.router === "straight" || points.length < 3) {
    return points
      .map((point, index) => `${index ? "L" : "M"} ${round(point.x)} ${round(point.y)}`)
      .join(" ");
  }
  return roundedPolyline(points, 8);
}

function roundedPolyline(points: Point[], radius: number): string {
  const parts: string[] = [`M ${round(points[0]!.x)} ${round(points[0]!.y)}`];
  for (let i = 1; i < points.length - 1; i += 1) {
    const previous = points[i - 1]!;
    const corner = points[i]!;
    const next = points[i + 1]!;
    const inLength = Math.hypot(corner.x - previous.x, corner.y - previous.y);
    const outLength = Math.hypot(next.x - corner.x, next.y - corner.y);
    const r = Math.min(radius, inLength / 2, outLength / 2);
    const enter = {
      x: corner.x - ((corner.x - previous.x) / (inLength || 1)) * r,
      y: corner.y - ((corner.y - previous.y) / (inLength || 1)) * r,
    };
    const exit = {
      x: corner.x + ((next.x - corner.x) / (outLength || 1)) * r,
      y: corner.y + ((next.y - corner.y) / (outLength || 1)) * r,
    };
    parts.push(`L ${round(enter.x)} ${round(enter.y)}`);
    parts.push(`Q ${round(corner.x)} ${round(corner.y)}, ${round(exit.x)} ${round(exit.y)}`);
  }
  const last = points[points.length - 1]!;
  parts.push(`L ${round(last.x)} ${round(last.y)}`);
  return parts.join(" ");
}

export function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export function snapTo(value: number, canvas: DiagramCanvas): number {
  if (!canvas.snap || canvas.grid <= 0) return Math.round(value);
  return Math.round(value / canvas.grid) * canvas.grid;
}

/**
 * Dash patterns for links, in stroke-width units so a thick line keeps
 * the same rhythm as a thin one. Solid draws nothing.
 */
export const DASH_ARRAY: Record<LinkDash, number[]> = {
  solid: [],
  dashed: [4.5, 3],
  dotted: [0.1, 2.6],
  dashdot: [5, 2.4, 0.1, 2.4],
  long: [10, 4.5],
};

/** The `stroke-dasharray` for a link, or "" when it draws solid. */
export function dashArray(dash: LinkDash, width: number): string {
  const pattern = DASH_ARRAY[dash] ?? [];
  if (!pattern.length) return "";
  const scale = Math.max(0.6, width);
  return pattern.map((step) => round(step * scale)).join(" ");
}

/* ------------------------------------------------------------------ *
 * Alignment guides
 *
 * While something is dragged its edges and centres are compared with
 * every other element's. A match within a few pixels pulls the drag
 * onto that line and hands back a guide to draw, so nodes line up by
 * eye and by number at once.
 * ------------------------------------------------------------------ */

export interface Guide {
  /** "x" is a vertical line at `at`; "y" a horizontal one. */
  axis: "x" | "y";
  at: number;
  /** How far the line reaches, so it touches everything it lines up. */
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
}

/** Left, centre, right of a rect — and top, middle, bottom. */
export function edgesX(rect: Rect): number[] {
  return [rect.x, rect.x + rect.w / 2, rect.x + rect.w];
}

export function edgesY(rect: Rect): number[] {
  return [rect.y, rect.y + rect.h / 2, rect.y + rect.h];
}

export interface SnapRequest {
  /** Where the dragged element would land with no snapping. */
  rect: Rect;
  /** Everything it can line up against. */
  others: Rect[];
  /** How close counts, in diagram units. */
  tolerance?: number;
  /** Which of left/centre/right may snap. Default: all three. */
  xEdges?: number[];
  /** Which of top/middle/bottom may snap. Default: all three. */
  yEdges?: number[];
}

interface Candidate {
  delta: number;
  at: number;
}

function bestOn(
  live: number[],
  wanted: number[],
  others: number[][],
  tolerance: number,
): Candidate | null {
  let best: Candidate | null = null;
  for (const index of wanted) {
    const mine = live[index];
    if (mine === undefined) continue;
    for (const other of others) {
      for (const theirs of other) {
        const delta = theirs - mine;
        if (Math.abs(delta) > tolerance) continue;
        if (!best || Math.abs(delta) < Math.abs(best.delta)) best = { delta, at: theirs };
      }
    }
  }
  return best;
}

const ALL_EDGES = [0, 1, 2];

/**
 * Nudges a dragged rect onto whatever it nearly lines up with, and
 * reports the lines to draw. Both axes are decided independently.
 */
export function alignSnap(request: SnapRequest): SnapResult {
  const tolerance = request.tolerance ?? 6;
  const { rect, others } = request;
  if (!others.length || tolerance <= 0) return { dx: 0, dy: 0, guides: [] };

  const x = bestOn(
    edgesX(rect),
    request.xEdges ?? ALL_EDGES,
    others.map(edgesX),
    tolerance,
  );
  const y = bestOn(
    edgesY(rect),
    request.yEdges ?? ALL_EDGES,
    others.map(edgesY),
    tolerance,
  );

  const landed: Rect = {
    x: rect.x + (x?.delta ?? 0),
    y: rect.y + (y?.delta ?? 0),
    w: rect.w,
    h: rect.h,
  };
  const guides: Guide[] = [];

  if (x) {
    // The guide runs over the dragged rect and everything on the line.
    const sharing = others.filter((other) =>
      edgesX(other).some((edge) => Math.abs(edge - x.at) < 0.5),
    );
    guides.push({
      axis: "x",
      at: x.at,
      from: Math.min(landed.y, ...sharing.map((other) => other.y)),
      to: Math.max(landed.y + landed.h, ...sharing.map((other) => other.y + other.h)),
    });
  }
  if (y) {
    const sharing = others.filter((other) =>
      edgesY(other).some((edge) => Math.abs(edge - y.at) < 0.5),
    );
    guides.push({
      axis: "y",
      at: y.at,
      from: Math.min(landed.x, ...sharing.map((other) => other.x)),
      to: Math.max(landed.x + landed.w, ...sharing.map((other) => other.x + other.w)),
    });
  }

  return { dx: x?.delta ?? 0, dy: y?.delta ?? 0, guides };
}

/* ------------------------------------------------------------------ *
 * Text layout
 *
 * The editor and the saved file lay text out with the same
 * approximation, so a diagram looks the same in the app as in the file.
 * ------------------------------------------------------------------ */

const NARROW = new Set([..."ilj|.,:;'!ft()[]{}-"]);
const WIDE = new Set([..."mwMW@%"]);

export function textWidth(line: string, fontSize: number, bold = false): number {
  let units = 0;
  for (const char of line) {
    if (NARROW.has(char)) units += 0.32;
    else if (WIDE.has(char)) units += 0.86;
    else if (char === char.toUpperCase() && char !== char.toLowerCase()) units += 0.66;
    else units += 0.53;
  }
  return units * fontSize * (bold ? 1.05 : 1);
}

export function wrapText(text: string, maxWidth: number, fontSize: number, bold = false): string[] {
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph.trim() === "") {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && textWidth(candidate, fontSize, bold) > maxWidth) {
        out.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

export function anchorFromAlign(align: Align): "start" | "middle" | "end" {
  return align === "left" ? "start" : align === "right" ? "end" : "middle";
}

export function alignedX(box: Rect, align: Align, padding: number): number {
  if (align === "left") return box.x + padding;
  if (align === "right") return box.x + box.w - padding;
  return box.x + box.w / 2;
}

/* ------------------------------------------------------------------ *
 * A node's words and its icon
 *
 * Where the words of a node go, and where its icon sits among them.
 * The renderer draws from these and a network link aims at them, so
 * the two can never disagree about where a device's picture is.
 * ------------------------------------------------------------------ */

export interface TextLine {
  text: string;
  size: number;
  bold: boolean;
  color: string;
  opacity?: number;
}

/** A node's heading and body, wrapped to a width, one entry per line. */
export function laidOutLines(node: NodeElement, width: number): TextLine[] {
  const lines: TextLine[] = [];
  if (node.label.trim()) {
    for (const line of wrapText(node.label, width, node.fontSize, true)) {
      lines.push({ text: line, size: node.fontSize, bold: true, color: node.textColor });
    }
  }
  if (node.text.trim()) {
    const size = Math.max(10, node.fontSize - 1);
    for (const line of wrapText(node.text, width, size, false)) {
      lines.push({ text: line, size, bold: false, color: node.textColor, opacity: 0.78 });
    }
  }
  return lines;
}

export function lineHeight(size: number): number {
  return size * 1.32;
}

export function blockHeight(lines: TextLine[]): number {
  return lines.reduce((total, line) => total + lineHeight(line.size), 0);
}

/** Extra padding shapes that pinch in at the edges need for their text. */
export function shapeInset(shape: NodeShape): number {
  switch (shape) {
    case "diamond":
    case "gateway-x":
    case "gateway-plus":
    case "gateway-o":
      return 26;
    case "ellipse":
    case "circle":
    case "event-start":
    case "event-intermediate":
    case "event-end":
      return 16;
    case "annotation":
      return 10;
    case "hexagon":
    case "parallelogram":
      return 14;
    case "cloud":
      return 22;
    default:
      return 0;
  }
}

export interface IconSlot {
  /** The square the icon is drawn into. */
  slot: Rect;
  /** Where the artwork itself is inside it, by the icon's own aspect. */
  art: Rect;
  /** Where the words start under the icon, and where they end. */
  captionTop: number;
  captionBottom: number;
  /** How wide the widest line of the words is. */
  captionWidth: number;
}

/**
 * Where a node with its icon above its words, or an icon alone, draws
 * that icon. Null for the other placements, whose icon a link has no
 * reason to aim at.
 */
export function iconSlot(node: NodeElement): IconSlot | null {
  if (!node.icon) return null;
  const midX = node.x + node.w / 2;
  const midY = node.y + node.h / 2;
  let slot: Rect;
  let captionTop: number;
  let captionBottom: number;
  let captionWidth = 0;
  if (node.iconPlacement === "only") {
    const size = Math.min(node.iconSize, node.w - 8, node.h - 8);
    slot = { x: midX - size / 2, y: midY - size / 2, w: size, h: size };
    captionTop = captionBottom = slot.y + size;
  } else if (node.iconPlacement === "top") {
    const size = node.iconSize;
    const padding = 12 + shapeInset(node.shape);
    const lines = laidOutLines(node, Math.max(20, node.w - padding * 2));
    const total = size + (lines.length ? 8 + blockHeight(lines) : 0);
    slot = { x: midX - size / 2, y: midY - total / 2, w: size, h: size };
    captionTop = slot.y + size + 8;
    captionBottom = slot.y + total;
    captionWidth = Math.max(0, ...lines.map((line) => textWidth(line.text, line.size, line.bold)));
  } else {
    return null;
  }
  const [, , vw, vh] = (ICONS[node.icon]?.viewBox ?? "0 0 1 1").split(/\s+/).map(Number);
  const aspect = vw && vh ? vw / vh : 1;
  const art =
    aspect >= 1
      ? { x: slot.x, y: slot.y + (slot.h - slot.h / aspect) / 2, w: slot.w, h: slot.h / aspect }
      : { x: slot.x + (slot.w - slot.w * aspect) / 2, y: slot.y, w: slot.w * aspect, h: slot.h };
  return { slot, art, captionTop, captionBottom, captionWidth };
}

/* ------------------------------------------------------------------ *
 * Cables between devices
 *
 * A cable in Topology Bench runs from the middle of one device's
 * picture to the middle of the other's and is cut back just outside
 * each picture — and outside the words under it, when it leaves
 * downwards through them. Two or more cables between the same pair
 * fan out 16 apart instead of lying on top of each other. A console
 * cable bows out to one side, a serial line takes a single Z in the
 * middle, and everything else is dead straight. The lights, port names
 * and markers are then placed from those cut ends, which is where
 * Packet Tracer puts them.
 *
 * That is what a link carrying a cable between two nodes gets here,
 * as long as nothing overrides it: once a midpoint is dragged in or an
 * end is pinned to a side or a spot, the link is routed like any other.
 * ------------------------------------------------------------------ */

interface DeviceHub {
  centre: Point;
  hw: number;
  hh: number;
  /** The words under the picture, if any. */
  caption: Rect | null;
}

/** Where a device is aimed at, and what of it a cable must clear. */
function deviceHub(node: NodeElement): DeviceHub {
  const icon = iconSlot(node);
  if (icon) {
    const centre = { x: icon.art.x + icon.art.w / 2, y: icon.art.y + icon.art.h / 2 };
    const caption =
      icon.captionWidth > 0
        ? {
            x: centre.x - icon.captionWidth / 2,
            y: icon.art.y + icon.art.h,
            w: icon.captionWidth,
            h: icon.captionBottom - (icon.art.y + icon.art.h),
          }
        : null;
    return { centre, hw: icon.art.w / 2, hh: icon.art.h / 2, caption };
  }
  return { centre: { x: node.x + node.w / 2, y: node.y + node.h / 2 }, hw: node.w / 2, hh: node.h / 2, caption: null };
}

/** Where a ray from `from` along `dir` is inside a box: entry and exit distances. */
function raySpan(from: Point, dir: Point, box: Rect): [number, number] | null {
  let enter = -Infinity;
  let leave = Infinity;
  for (const [origin, d, low, high] of [
    [from.x, dir.x, box.x, box.x + box.w],
    [from.y, dir.y, box.y, box.y + box.h],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (origin < low || origin > high) return null;
      continue;
    }
    const a = (low - origin) / d;
    const b = (high - origin) / d;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return leave >= Math.max(enter, 0) ? [enter, leave] : null;
}

/**
 * How far along (ux, uy) a cable leaves its device: out of the picture,
 * as Topology Bench's `exitDist` has it, and on out of the words under
 * the picture if it would otherwise run on through them. Topology Bench
 * lets it run through and hides it behind a halo; our captions are set
 * wider than its condensed ones, so the light and the port name would
 * land on the words.
 */
function exitDistance(hub: DeviceHub, ux: number, uy: number, pad = 2): number {
  const hw = hub.hw + pad;
  const hh = hub.hh + pad;
  const tx = Math.abs(ux) > 1e-6 ? hw / Math.abs(ux) : Infinity;
  const ty = Math.abs(uy) > 1e-6 ? hh / Math.abs(uy) : Infinity;
  let exit = Math.min(tx, ty);
  if (hub.caption && uy > 0) {
    // The words' width is an estimate, and the port name that goes
    // beside the light needs a little air, so they get more room.
    const room = pad + 6;
    const box = {
      x: hub.caption.x - room,
      y: hub.caption.y - pad,
      w: hub.caption.w + room * 2,
      h: hub.caption.h + pad + room,
    };
    const span = raySpan(hub.centre, { x: ux, y: uy }, box);
    // Only when the line meets the words straight out of the picture:
    // the gap between them is a few units at most.
    if (span && span[0] <= exit + 10 && span[1] > exit) exit = span[1];
  }
  return exit;
}

/** How far a console cable bows out, by its length. */
export function consoleBulge(length: number): number {
  return Math.min(160, Math.max(30, length * 0.4));
}

function networkable(link: LinkElement): boolean {
  const plainEnd = (end: Endpoint) => !!end.nodeId && end.port === "auto" && !end.anchor && !end.field;
  return !!link.cable && !link.points.length && plainEnd(link.from) && plainEnd(link.to);
}

function cableGeometry(link: LinkElement, diagram: Diagram): LinkGeometry | null {
  if (!networkable(link)) return null;
  const a = nodeById(diagram, link.from.nodeId);
  const b = nodeById(diagram, link.to.nodeId);
  if (!a || !b || a === b) return null;

  // The cables between this pair, in drawing order, so each knows its lane.
  const pair = (other: LinkElement) =>
    networkable(other) &&
    ((other.from.nodeId === a.id && other.to.nodeId === b.id) ||
      (other.from.nodeId === b.id && other.to.nodeId === a.id));
  const lanes = diagram.elements.filter((element): element is LinkElement => element.kind === "link" && pair(element));
  const lane = Math.max(0, lanes.indexOf(link));
  const offset = (lane - (lanes.length - 1) / 2) * 16;

  const hubA = deviceHub(a);
  const hubB = deviceHub(b);
  const dx = hubB.centre.x - hubA.centre.x;
  const dy = hubB.centre.y - hubA.centre.y;
  const chord = Math.hypot(dx, dy) || 1;
  const ux = dx / chord;
  const uy = dy / chord;
  // One side of the pair is "left" whichever way round the link runs,
  // so parallel lanes stay apart rather than crossing.
  const flip = a.id < b.id ? 1 : -1;
  const nx = -uy * flip;
  const ny = ux * flip;
  const start = { x: hubA.centre.x + nx * offset, y: hubA.centre.y + ny * offset };
  const end = { x: hubB.centre.x + nx * offset, y: hubB.centre.y + ny * offset };

  let line: Point[];
  if (link.router === "curve") {
    // A quadratic bowed out to the side of its lane, sampled finely.
    const side = offset < 0 ? -1 : 1;
    const bulge = consoleBulge(chord) + Math.abs(offset);
    const control = {
      x: (start.x + end.x) / 2 + nx * side * bulge,
      y: (start.y + end.y) / 2 + ny * side * bulge,
    };
    line = [];
    for (let i = 0; i <= 48; i += 1) {
      const t = i / 48;
      const u = 1 - t;
      line.push({
        x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
        y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
      });
    }
  } else if (link.router === "zigzag" && chord > 60) {
    // The serial Z: two short kinks either side of the middle.
    const mx = (start.x + end.x) / 2;
    const my = (start.y + end.y) / 2;
    const along = 9;
    const across = 7;
    line = [
      start,
      { x: mx - ux * along + nx * across, y: my - uy * along + ny * across },
      { x: mx + ux * along - nx * across, y: my + uy * along - ny * across },
      end,
    ];
  } else {
    line = [start, end];
  }

  // Cut each end back to just outside its device, measured along the
  // line as it leaves — which on a curve is not the chord's direction.
  const first = unit(line[0]!, line[1]!);
  const last = unit(line[line.length - 2]!, line[line.length - 1]!);
  const cutA = exitDistance(hubA, first.x, first.y);
  const cutB = exitDistance(hubB, -last.x, -last.y);
  const trimmed = trimPolyline(line, cutA, cutB);
  const zigzag = link.router === "zigzag" && line.length === 4;

  const startDir = unit(trimmed[1] ?? trimmed[0]!, trimmed[0]!);
  const endDir = unit(trimmed[trimmed.length - 2] ?? trimmed[0]!, trimmed[trimmed.length - 1]!);
  const { total, legs } = measure(trimmed);
  const whole = measure(line).total;
  const centreAt = Math.max(0, Math.min(total, whole / 2 - cutA));
  return {
    points: trimmed,
    from: { point: trimmed[0]!, normal: { x: -startDir.x, y: -startDir.y } },
    to: { point: trimmed[trimmed.length - 1]!, normal: { x: -endDir.x, y: -endDir.y } },
    startDir,
    endDir,
    mid: walk(trimmed, legs, centreAt).point,
    centreAt,
    plain: true,
    guide: zigzag ? [trimmed[0]!, trimmed[trimmed.length - 1]!] : undefined,
  };
}

/**
 * A polyline with `head` cut off its start and `tail` off its end,
 * measured along it. Devices so close that nothing would be left keep
 * a stub between the two cut points' midpoint, so the link stays
 * visible and clickable.
 */
function trimPolyline(points: Point[], head: number, tail: number): Point[] {
  const { total, legs } = measure(points);
  if (head + tail >= total - 2) {
    const middle = walk(points, legs, total / 2).point;
    const dir = unit(points[0]!, points[points.length - 1]!);
    return [
      { x: middle.x - dir.x, y: middle.y - dir.y },
      { x: middle.x + dir.x, y: middle.y + dir.y },
    ];
  }
  const out: Point[] = [walk(points, legs, head).point];
  let travelled = 0;
  for (let i = 0; i < legs.length; i += 1) {
    travelled += legs[i]!;
    if (travelled > head && travelled < total - tail) out.push(points[i + 1]!);
  }
  out.push(walk(points, legs, total - tail).point);
  return dedupe(out);
}

/** Grows a caption box to hold what it now says. */
export function fitCaption(element: DiagramElement): void {
  if (element.kind !== "text") return;
  const lines = wrapText(element.text, element.w, element.fontSize, element.bold);
  element.h = Math.max(
    element.fontSize * element.lineHeight,
    lines.length * element.fontSize * element.lineHeight,
  );
}
