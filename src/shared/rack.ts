import { newId, round, textWidth, wrapText, type Rect } from "./diagram";
import type { RackDeviceKind, RackElement, RackItem } from "./types";

/**
 * Rack diagrams: the model, the geometry, and the SVG.
 *
 * A rack is one element on the canvas, but inside it nothing has a
 * position of its own. The cabinet is a column of rack units, numbered
 * from 1 at the bottom, and a device is a start unit and a height in
 * units; every coordinate is worked out from those two numbers and the
 * element's box. Stretching the element taller makes every unit taller,
 * so the drawing keeps its proportions at any size.
 *
 * `rackMetrics` is the one place that decides where the cabinet, the
 * rails and the units are. The renderer, the canvas's hit testing and
 * its drag of a device from one slot to another all read it, so a
 * device always lands where it is drawn.
 *
 * DOM-free, like the rest of `shared/`: the same function draws the
 * canvas, the sheet's preview and the saved file.
 */

/* ------------------------------------------------------------------ *
 * The model
 * ------------------------------------------------------------------ */

/** How tall a device of each kind usually is, in units. */
export const RACK_DEVICE_SIZE: Record<RackDeviceKind, number> = {
  server: 2,
  storage: 2,
  switch: 1,
  patch: 1,
  router: 1,
  firewall: 1,
  ups: 2,
  pdu: 1,
  monitor: 8,
  keyboard: 1,
  shelf: 2,
  cables: 1,
  blank: 1,
};

/** The height, in diagram units, one rack unit takes in a new rack. */
export const RACK_PITCH = 18;

export function makeRackItem(partial: Partial<RackItem> = {}): RackItem {
  const kind = partial.kind ?? "server";
  return {
    id: newId("ru"),
    label: "",
    kind,
    unit: 1,
    size: RACK_DEVICE_SIZE[kind],
    color: null,
    ...partial,
  };
}

export function makeRack(partial: Partial<RackElement> = {}): RackElement {
  const rack: RackElement = {
    kind: "rack",
    id: newId("rk"),
    group: null,
    x: 80,
    y: 60,
    w: 420,
    h: 400,
    title: "",
    units: 24,
    numbering: true,
    labelSide: "right",
    labelWidth: 180,
    leaders: true,
    items: [],
    frame: "#3b4048",
    textColor: "#1e293b",
    fontSize: 13,
    ...partial,
  };
  if (partial.h === undefined) rack.h = rackHeightFor(rack, RACK_PITCH);
  return rack;
}

/* ------------------------------------------------------------------ *
 * Geometry
 * ------------------------------------------------------------------ */

export interface RackMetrics {
  /** The cabinet: everything but the title and the names. */
  cabinet: Rect;
  /** Height of the band the title takes above the cabinet. */
  titleBand: number;
  /** Width of each upright at the sides of the cabinet. */
  post: number;
  /** Width of each mounting rail, just inside the uprights. */
  rail: number;
  /** The top cap and the plinth. */
  top: number;
  bottom: number;
  /** Height of one rack unit. */
  pitch: number;
  /** The inside of the cabinet between the rails, where devices sit. */
  bay: Rect;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function labelRoom(rack: RackElement): number {
  return rack.labelSide === "none" ? 0 : Math.max(0, Math.min(rack.labelWidth, rack.w - 80));
}

function titleBand(rack: RackElement): number {
  return rack.title.trim() ? Math.round(rack.fontSize * 2) : 0;
}

/** The cabinet's own proportions, which depend only on how wide it is. */
function frameParts(width: number): { post: number; rail: number; top: number; bottom: number } {
  return {
    post: round(clamp(width * 0.07, 8, 22)),
    rail: round(clamp(width * 0.045, 5, 13)),
    top: round(clamp(width * 0.06, 10, 26)),
    bottom: round(clamp(width * 0.085, 14, 34)),
  };
}

export function rackMetrics(rack: RackElement): RackMetrics {
  const room = labelRoom(rack);
  const band = titleBand(rack);
  const cabinet: Rect = {
    x: rack.labelSide === "left" ? rack.x + room : rack.x,
    y: rack.y + band,
    w: Math.max(40, rack.w - room),
    h: Math.max(40, rack.h - band),
  };
  const { post, rail, top, bottom } = frameParts(cabinet.w);
  const units = Math.max(1, rack.units);
  const pitch = Math.max(4, (cabinet.h - top - bottom) / units);
  return {
    cabinet,
    titleBand: band,
    post,
    rail,
    top,
    bottom,
    pitch,
    bay: {
      x: cabinet.x + post,
      y: cabinet.y + top,
      w: cabinet.w - post * 2,
      h: pitch * units,
    },
  };
}

/** How tall the element has to be for its units to be `pitch` each. */
export function rackHeightFor(rack: RackElement, pitch: number): number {
  const width = Math.max(40, rack.w - labelRoom(rack));
  const { top, bottom } = frameParts(width);
  return Math.round(titleBand(rack) + top + bottom + Math.max(1, rack.units) * pitch);
}

/**
 * Changes how many units the cabinet holds while every unit keeps its
 * height, so the cabinet grows or shrinks rather than squashing.
 * Devices that would no longer fit are kept, moved down to fit.
 */
export function setRackUnits(rack: RackElement, units: number): void {
  const pitch = rackMetrics(rack).pitch;
  rack.units = Math.max(1, Math.min(60, Math.round(units)));
  for (const item of rack.items) {
    item.size = Math.max(1, Math.min(rack.units, item.size));
    item.unit = Math.max(1, Math.min(rack.units - item.size + 1, item.unit));
  }
  rack.h = rackHeightFor(rack, pitch);
}

/** Keeps the unit height as it was across a change to the title or the names. */
export function keepRackPitch(rack: RackElement, change: () => void): void {
  const pitch = rackMetrics(rack).pitch;
  change();
  rack.h = rackHeightFor(rack, pitch);
}

/** The top of rack unit `unit` (counted from 1 at the bottom). */
function unitTop(metrics: RackMetrics, units: number, unit: number): number {
  return metrics.bay.y + (units - unit) * metrics.pitch;
}

/** Where one device is drawn: across the rails, over the units it fills. */
export function rackItemRect(rack: RackElement, item: RackItem): Rect {
  const metrics = rackMetrics(rack);
  const topUnit = item.unit + item.size - 1;
  const y = unitTop(metrics, rack.units, topUnit);
  return {
    x: metrics.bay.x + 1,
    y: y + 0.5,
    w: metrics.bay.w - 2,
    h: item.size * metrics.pitch - 1,
  };
}

/** The unit under a y, clamped to the cabinet. */
export function rackUnitAt(rack: RackElement, y: number): number {
  const metrics = rackMetrics(rack);
  const fromTop = Math.floor((y - metrics.bay.y) / metrics.pitch);
  return clamp(rack.units - fromTop, 1, rack.units);
}

/** Whether `size` units starting at `unit` are inside the rack and free. */
export function rackFits(rack: RackElement, unit: number, size: number, except: string | null = null): boolean {
  if (unit < 1 || unit + size - 1 > rack.units) return false;
  return rack.items.every(
    (item) => item.id === except || item.unit + item.size - 1 < unit || item.unit > unit + size - 1,
  );
}

/**
 * The highest free run of `size` units, which is where a new device
 * goes — racks are filled from the top — or null when none is left.
 */
export function rackFreeUnit(rack: RackElement, size: number): number | null {
  for (let unit = rack.units - size + 1; unit >= 1; unit -= 1) {
    if (rackFits(rack, unit, size)) return unit;
  }
  return null;
}

/** The nearest free place to `unit` a device can move to, or null. */
export function rackNearestFit(rack: RackElement, item: RackItem, unit: number): number | null {
  for (let step = 0; step <= rack.units; step += 1) {
    for (const at of step ? [unit + step, unit - step] : [unit]) {
      if (rackFits(rack, at, item.size, item.id)) return at;
    }
  }
  return null;
}

/** How many units are left free. */
export function rackFreeUnits(rack: RackElement): number {
  const used = rack.items.reduce((total, item) => total + item.size, 0);
  return Math.max(0, rack.units - used);
}

/** The devices from the top of the cabinet down, which is how one reads a rack. */
export function rackItemsTopDown(rack: RackElement): RackItem[] {
  return [...rack.items].sort((a, b) => b.unit - a.unit);
}

/** How wide the names want to be, for a rack being fitted to its words. */
export function rackLabelWidth(rack: RackElement): number {
  let widest = 0;
  for (const item of rack.items) {
    for (const line of item.label.split("\n")) widest = Math.max(widest, textWidth(line, rack.fontSize));
  }
  return Math.round(Math.max(60, widest + 28));
}

/* ------------------------------------------------------------------ *
 * Drawing
 * ------------------------------------------------------------------ */

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function rect(x: number, y: number, w: number, h: number, fill: string, extra = ""): string {
  if (w <= 0 || h <= 0) return "";
  return (
    `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" ` +
    `fill="${fill}"${extra ? ` ${extra}` : ""} />`
  );
}

function circle(x: number, y: number, r: number, fill: string, extra = ""): string {
  return `<circle cx="${round(x)}" cy="${round(y)}" r="${round(Math.max(0.3, r))}" fill="${fill}"${extra ? ` ${extra}` : ""} />`;
}

type GradientKind = "shine" | "post" | "screen" | "glare";

const GRADIENTS: Record<GradientKind, { stops: [number, string, number][]; vertical: boolean }> = {
  shine: {
    stops: [
      [0, "#ffffff", 0.34],
      [0.45, "#ffffff", 0.06],
      [0.55, "#000000", 0],
      [1, "#000000", 0.22],
    ],
    vertical: true,
  },
  post: {
    stops: [
      [0, "#000000", 0.28],
      [0.35, "#ffffff", 0.12],
      [1, "#000000", 0.3],
    ],
    vertical: false,
  },
  screen: {
    stops: [
      [0, "#1d4ed8", 1],
      [0.55, "#3b82f6", 1],
      [1, "#60a5fa", 1],
    ],
    vertical: true,
  },
  glare: {
    stops: [
      [0, "#ffffff", 0.28],
      [0.5, "#ffffff", 0.04],
      [1, "#ffffff", 0],
    ],
    vertical: true,
  },
};

/**
 * The gradients one rack is shaded with.
 *
 * Every use gets a gradient of its own, laid out in the drawing's own
 * coordinates over the box it fills. That is more defs than sharing one
 * per look, but WeasyPrint paints a shared bounding-box gradient only on
 * the first shape that uses it, and the PDF would lose its shading on
 * every device after the first. Ids start with the rack's own, so two
 * racks in one saved page never share one.
 */
class Shading {
  private defs: string[] = [];
  constructor(private key: string) {}

  paint(kind: GradientKind, box: Rect): string {
    const id = `${this.key}-${kind}-${this.defs.length}`;
    const { stops, vertical } = GRADIENTS[kind];
    const [x2, y2] = vertical ? [box.x, box.y + box.h] : [box.x + box.w, box.y];
    this.defs.push(
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${round(box.x)}" y1="${round(box.y)}" ` +
        `x2="${round(x2)}" y2="${round(y2)}">` +
        stops
          .map(([at, colour, opacity]) => `<stop offset="${at}" stop-color="${colour}" stop-opacity="${opacity}" />`)
          .join("") +
        `</linearGradient>`,
    );
    return `url(#${id})`;
  }

  markup(): string {
    return this.defs.length ? `<defs>${this.defs.join("")}</defs>` : "";
  }
}

/** The look of each kind: its face, and whether that face is light metal. */
const FACE: Record<RackDeviceKind, { face: string; light: boolean }> = {
  server: { face: "#c9ced5", light: true },
  storage: { face: "#3a3f47", light: false },
  switch: { face: "#262a31", light: false },
  patch: { face: "#1f2227", light: false },
  router: { face: "#34465f", light: false },
  firewall: { face: "#8f1d1d", light: false },
  ups: { face: "#d4d8dd", light: true },
  pdu: { face: "#202328", light: false },
  monitor: { face: "#2c3036", light: false },
  keyboard: { face: "#bfc5cc", light: true },
  shelf: { face: "#9aa1a9", light: true },
  cables: { face: "#1c1f23", light: false },
  blank: { face: "#1d2025", light: false },
};

/** Whether a colour is light enough to want dark marks on it. */
function isLight(colour: string): boolean {
  const hex = colour.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(hex)) return false;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return r * 0.299 + g * 0.587 + b * 0.114 > 150;
}

/** The mounting ears at each end of a device, with a screw in each unit it fills. */
function ears(box: Rect, ear: number, size: number, pitch: number, light: boolean): string {
  const parts: string[] = [];
  const shade = light ? "#aab1b9" : "#15171b";
  for (const x of [box.x, box.x + box.w - ear]) {
    parts.push(rect(x, box.y, ear, box.h, shade));
    for (let unit = 0; unit < size; unit += 1) {
      const cy = box.y + unit * pitch + pitch / 2;
      parts.push(
        circle(x + ear / 2, cy, Math.min(ear, pitch) * 0.2, light ? "#7c848d" : "#4b5159"),
        circle(x + ear / 2 - 0.4, cy - 0.4, Math.min(ear, pitch) * 0.08, "#ffffff", `opacity="0.5"`),
      );
    }
  }
  return parts.join("");
}

/** A grid of little drive trays, each with its status light. */
function driveBays(area: Rect, columns: number, rows: number, light: boolean): string {
  const parts: string[] = [];
  const gap = Math.max(1, Math.min(area.w, area.h) * 0.04);
  const w = (area.w - gap * (columns - 1)) / columns;
  const h = (area.h - gap * (rows - 1)) / rows;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = area.x + column * (w + gap);
      const y = area.y + row * (h + gap);
      parts.push(
        rect(x, y, w, h, light ? "#e9ecef" : "#4a505a", `stroke="${light ? "#8d949c" : "#1a1d21"}" stroke-width="0.5" rx="${round(Math.min(1.2, h * 0.15))}"`),
        // The release latch, a slot across the tray.
        rect(x + w * 0.12, y + h * 0.42, w * 0.56, Math.max(0.6, h * 0.16), light ? "#7d858e" : "#23272d"),
        circle(x + w * 0.84, y + h * 0.5, Math.max(0.5, Math.min(w, h) * 0.12), row % 3 === 2 && column % 4 === 1 ? "#f59e0b" : "#22c55e"),
      );
    }
  }
  return parts.join("");
}

/** A block of network ports: two rows per unit, grouped in sixes. */
function ports(area: Rect, count: number, rows: number, light: boolean, lit = true): string {
  const parts: string[] = [];
  const perRow = Math.max(1, Math.ceil(count / rows));
  const groups = Math.ceil(perRow / 6);
  const groupGap = area.w * 0.03;
  const cell = (area.w - groupGap * (groups - 1)) / perRow;
  const h = Math.min(area.h / rows - 1, cell * 0.9);
  const w = cell * 0.78;
  for (let row = 0; row < rows; row += 1) {
    for (let at = 0; at < perRow; at += 1) {
      const x = area.x + at * cell + Math.floor(at / 6) * groupGap + (cell - w) / 2;
      const y = area.y + row * (area.h / rows) + (area.h / rows - h) / 2;
      parts.push(
        rect(x, y, w, h, light ? "#3a3f46" : "#0b0c0e", `stroke="${light ? "#6b7280" : "#6b7280"}" stroke-width="0.4"`),
        rect(x + w * 0.25, y + (row === 0 ? h * 0.62 : 0), w * 0.5, h * 0.38, light ? "#9ca3af" : "#3c4149"),
      );
      if (lit && (at + row) % 3 !== 2) {
        parts.push(circle(x + w * 0.5, y + (row === 0 ? -h * 0.18 : h * 1.18), Math.max(0.35, h * 0.1), at % 5 === 3 ? "#f59e0b" : "#4ade80"));
      }
    }
  }
  return parts.join("");
}

/** Slots for air, in rows across an area. */
function vents(area: Rect, colour: string): string {
  const parts: string[] = [];
  const rows = Math.max(1, Math.floor(area.h / 3.2));
  const h = Math.max(0.6, (area.h / rows) * 0.45);
  const columns = Math.max(1, Math.floor(area.w / 16));
  const w = area.w / columns;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      parts.push(rect(area.x + column * w + w * 0.1, area.y + row * (area.h / rows), w * 0.8, h, colour, `rx="${round(h / 2)}"`));
    }
  }
  return parts.join("");
}

/** A little LCD readout. */
function lcd(area: Rect): string {
  const lines = Math.max(1, Math.min(3, Math.floor(area.h / 5)));
  const parts = [
    rect(area.x, area.y, area.w, area.h, "#22313f", `rx="1.5" stroke="#111827" stroke-width="0.6"`),
    rect(area.x + 1.5, area.y + 1.5, area.w - 3, area.h - 3, "#7dd3fc", `rx="1" opacity="0.85"`),
  ];
  for (let line = 0; line < lines; line += 1) {
    const y = area.y + 3 + ((area.h - 6) / lines) * (line + 0.5);
    parts.push(rect(area.x + 4, y - 0.5, (area.w - 8) * (line === 0 ? 0.7 : 0.45), 1, "#0c4a6e"));
  }
  return parts.join("");
}

function faceOf(item: RackItem): { face: string; light: boolean } {
  const base = FACE[item.kind];
  if (!item.color) return base;
  return { face: item.color, light: isLight(item.color) };
}

/** One device's front. */
function drawDevice(shade: Shading, item: RackItem, box: Rect, pitch: number): string {
  const { face, light } = faceOf(item);
  const ear = Math.min(box.w * 0.07, Math.max(4, pitch * 0.55));
  const inner: Rect = { x: box.x + ear, y: box.y, w: box.w - ear * 2, h: box.h };
  const pad = Math.max(1, Math.min(pitch * 0.14, 3));
  const body: Rect = { x: inner.x + pad, y: inner.y + pad, w: inner.w - pad * 2, h: inner.h - pad * 2 };
  const mark = light ? "#5b636c" : "#9aa3ad";
  const parts: string[] = [rect(box.x, box.y, box.w, box.h, face, `rx="1"`)];

  switch (item.kind) {
    case "server": {
      // Drive trays on the left three quarters, a control panel on the right.
      const panel = body.w * 0.18;
      const columns = Math.max(2, Math.min(8, Math.round((body.w - panel) / Math.max(pitch * 1.9, 14))));
      const rows = Math.max(1, item.size);
      parts.push(driveBays({ x: body.x, y: body.y, w: body.w - panel - pad * 2, h: body.h }, columns, rows, light));
      const px = body.x + body.w - panel;
      parts.push(
        rect(px, body.y, panel, body.h, light ? "#b3b9c0" : "#2b2f35", `rx="1"`),
        vents({ x: px + 2, y: body.y + 2, w: panel * 0.55, h: body.h - 4 }, light ? "#8a929a" : "#16181c"),
        circle(px + panel * 0.8, body.y + Math.min(body.h * 0.3, pitch * 0.35), Math.max(0.8, pitch * 0.09), "#38bdf8"),
        circle(px + panel * 0.8, body.y + body.h - Math.min(body.h * 0.3, pitch * 0.35), Math.max(0.8, pitch * 0.09), "#4ade80"),
      );
      break;
    }
    case "storage": {
      const columns = Math.max(3, Math.min(12, Math.round(body.w / Math.max(pitch * 1.6, 12))));
      const rows = Math.max(1, item.size * (pitch >= 16 ? 2 : 1));
      parts.push(driveBays(body, columns, rows, light));
      break;
    }
    case "switch": {
      const sfp = body.w * 0.2;
      const lights = body.w * 0.08;
      parts.push(
        rect(body.x, body.y, lights, body.h, light ? "#aeb4bb" : "#1b1e23", `rx="0.8"`),
        circle(body.x + lights * 0.35, body.y + body.h * 0.32, Math.max(0.6, pitch * 0.07), "#4ade80"),
        circle(body.x + lights * 0.35, body.y + body.h * 0.68, Math.max(0.6, pitch * 0.07), "#f59e0b"),
        ports(
          { x: body.x + lights + pad * 2, y: body.y + body.h * 0.12, w: body.w - lights - sfp - pad * 4, h: body.h * 0.76 },
          24 * item.size,
          2 * item.size,
          light,
        ),
      );
      const slots = 4;
      const sw = (sfp - pad * (slots - 1)) / slots;
      for (let at = 0; at < slots; at += 1) {
        const sx = body.x + body.w - sfp + at * (sw + pad);
        parts.push(
          rect(sx, body.y + body.h * 0.25, sw, body.h * 0.5, "#0b0c0e", `stroke="#9ca3af" stroke-width="0.5"`),
          circle(sx + sw / 2, body.y + body.h * 0.12, Math.max(0.5, pitch * 0.06), at < 2 ? "#4ade80" : "#475569"),
        );
      }
      break;
    }
    case "patch": {
      parts.push(
        ports({ x: body.x + pad, y: body.y + body.h * 0.18, w: body.w - pad * 2, h: body.h * 0.64 }, 24 * item.size, item.size, light, false),
      );
      // The numbering strip above each row of ports.
      parts.push(rect(body.x + pad, body.y + body.h * 0.04, body.w - pad * 2, Math.max(0.6, body.h * 0.08), mark, `opacity="0.5"`));
      break;
    }
    case "router": {
      const brand = body.w * 0.3;
      parts.push(
        rect(body.x, body.y + body.h * 0.4, brand * 0.8, Math.max(1, body.h * 0.2), "#60a5fa", `opacity="0.8" rx="0.8"`),
        circle(body.x + brand * 0.9, body.y + body.h / 2, Math.max(0.8, pitch * 0.09), "#4ade80"),
        ports({ x: body.x + brand + pad * 2, y: body.y + body.h * 0.18, w: body.w * 0.4, h: body.h * 0.64 }, 8 * item.size, item.size, light),
      );
      const slot = { x: body.x + body.w * 0.78, y: body.y + body.h * 0.2, w: body.w * 0.2, h: body.h * 0.6 };
      parts.push(rect(slot.x, slot.y, slot.w, slot.h, "#0f141b", `rx="1" stroke="#64748b" stroke-width="0.5"`));
      break;
    }
    case "firewall": {
      parts.push(
        rect(body.x, body.y, body.w * 0.22, body.h, "#0f0f10", `opacity="0.35" rx="1"`),
        rect(body.x + body.w * 0.03, body.y + body.h * 0.35, body.w * 0.14, Math.max(1, body.h * 0.3), "#fecaca", `opacity="0.9" rx="0.8"`),
        ports({ x: body.x + body.w * 0.27, y: body.y + body.h * 0.18, w: body.w * 0.5, h: body.h * 0.64 }, 12 * item.size, item.size, light),
        lcd({ x: body.x + body.w * 0.82, y: body.y + body.h * 0.15, w: body.w * 0.16, h: body.h * 0.7 }),
      );
      break;
    }
    case "ups": {
      if (item.size >= 3) {
        // A big battery cabinet: two doors, each with its louvres.
        const half = (body.w - pad) / 2;
        for (const x of [body.x, body.x + half + pad]) {
          parts.push(
            rect(x, body.y, half, body.h, light ? "#c5cad0" : "#2a2e34", `rx="1.5" stroke="${light ? "#8d949c" : "#111"}" stroke-width="0.6"`),
            vents({ x: x + half * 0.1, y: body.y + body.h * 0.62, w: half * 0.8, h: body.h * 0.28 }, light ? "#9aa1a9" : "#15171b"),
          );
        }
        parts.push(lcd({ x: body.x + half * 0.3, y: body.y + body.h * 0.12, w: half * 0.4, h: Math.min(body.h * 0.3, pitch * 1.2) }));
      } else {
        parts.push(
          vents({ x: body.x, y: body.y + 1, w: body.w * 0.68, h: body.h - 2 }, light ? "#9aa1a9" : "#15171b"),
          lcd({ x: body.x + body.w * 0.72, y: body.y + body.h * 0.12, w: body.w * 0.18, h: body.h * 0.76 }),
          circle(body.x + body.w * 0.95, body.y + body.h * 0.35, Math.max(0.8, pitch * 0.1), "#4ade80"),
          circle(body.x + body.w * 0.95, body.y + body.h * 0.7, Math.max(0.8, pitch * 0.1), light ? "#6b7280" : "#9ca3af"),
        );
      }
      break;
    }
    case "pdu": {
      const outlets = Math.max(4, Math.min(12, Math.floor(body.w / Math.max(pitch * 1.4, 10))));
      const cell = (body.w * 0.86) / outlets;
      parts.push(rect(body.x, body.y + body.h * 0.25, body.w * 0.1, body.h * 0.5, "#dc2626", `rx="1"`));
      for (let at = 0; at < outlets; at += 1) {
        const x = body.x + body.w * 0.13 + at * cell;
        const size = Math.min(cell * 0.72, body.h * 0.8);
        const cy = body.y + body.h / 2;
        parts.push(
          rect(x, cy - size / 2, size, size, "#0b0c0e", `rx="${round(size * 0.2)}" stroke="#4b5563" stroke-width="0.5"`),
          rect(x + size * 0.28, cy - size * 0.2, size * 0.12, size * 0.4, "#6b7280"),
          rect(x + size * 0.6, cy - size * 0.2, size * 0.12, size * 0.4, "#6b7280"),
        );
      }
      break;
    }
    case "monitor": {
      const bezel = Math.max(3, Math.min(body.w, body.h) * 0.05);
      const chin = Math.max(bezel, pitch * 0.9);
      const screen: Rect = { x: body.x + bezel, y: body.y + bezel, w: body.w - bezel * 2, h: body.h - bezel - chin };
      parts.push(
        rect(body.x, body.y, body.w, body.h, "#8b929a", `rx="2"`),
        rect(body.x + 1, body.y + 1, body.w - 2, body.h - 2, "#c8cdd3", `rx="1.5"`),
        rect(screen.x, screen.y, screen.w, screen.h, shade.paint("screen", screen), `stroke="#1f2937" stroke-width="1"`),
        `<path d="M ${round(screen.x)} ${round(screen.y)} L ${round(screen.x + screen.w * 0.55)} ${round(screen.y)} ` +
          `L ${round(screen.x + screen.w * 0.25)} ${round(screen.y + screen.h)} L ${round(screen.x)} ${round(screen.y + screen.h)} Z" ` +
          `fill="${shade.paint("glare", screen)}" />`,
      );
      const buttons = 5;
      const bw = Math.min(body.w * 0.035, chin * 0.8);
      const start = body.x + body.w / 2 - (buttons * bw * 1.6) / 2;
      for (let at = 0; at < buttons; at += 1) {
        parts.push(rect(start + at * bw * 1.6, body.y + body.h - chin / 2 - bw * 0.3, bw, bw * 0.6, "#6b7280", `rx="0.6"`));
      }
      break;
    }
    case "keyboard": {
      const rows = Math.max(2, Math.min(5, Math.round(body.h / 3)));
      const keysPerRow = Math.max(10, Math.round(body.w / Math.max(4, body.h / rows) / 1.2));
      const deck: Rect = { x: body.x + body.w * 0.06, y: body.y + body.h * 0.08, w: body.w * 0.88, h: body.h * 0.6 };
      const kw = deck.w / keysPerRow;
      const kh = deck.h / rows;
      parts.push(rect(deck.x - 1, deck.y - 1, deck.w + 2, deck.h + 2, "#3f454d", `rx="1"`));
      for (let row = 0; row < rows; row += 1) {
        for (let at = 0; at < keysPerRow; at += 1) {
          parts.push(rect(deck.x + at * kw + kw * 0.1, deck.y + row * kh + kh * 0.12, kw * 0.8, kh * 0.76, "#d1d5db", `rx="0.4"`));
        }
      }
      // The drawer's pull.
      parts.push(rect(body.x + body.w * 0.4, body.y + body.h * 0.78, body.w * 0.2, Math.max(1, body.h * 0.14), "#6b7280", `rx="1"`));
      break;
    }
    case "shelf": {
      // A tray: you see through to the back of the cabinet above it.
      parts.length = 0;
      const tray = Math.max(2, pitch * 0.3);
      parts.push(
        rect(box.x, box.y + box.h - tray, box.w, tray, face),
        rect(box.x, box.y + box.h * 0.35, ear, box.h * 0.65, light ? "#aab1b9" : "#15171b"),
        rect(box.x + box.w - ear, box.y + box.h * 0.35, ear, box.h * 0.65, light ? "#aab1b9" : "#15171b"),
        rect(box.x, box.y + box.h - tray, box.w, tray, shade.paint("shine", { x: box.x, y: box.y + box.h - tray, w: box.w, h: tray })),
      );
      return parts.join("");
    }
    case "cables": {
      const fingers = Math.max(4, Math.min(16, Math.floor(body.w / Math.max(pitch * 0.9, 8))));
      const cell = body.w / fingers;
      for (let at = 0; at < fingers; at += 1) {
        parts.push(rect(body.x + at * cell + cell * 0.22, body.y + body.h * 0.1, cell * 0.56, body.h * 0.8, "#0a0b0d", `rx="${round(cell * 0.2)}"`));
      }
      break;
    }
    case "blank": {
      const ribs = Math.max(1, item.size * 2);
      for (let at = 1; at < ribs; at += 1) {
        const y = box.y + (box.h / ribs) * at;
        parts.push(rect(inner.x, y - 0.3, inner.w, 0.6, "#000000", `opacity="0.35"`));
      }
      break;
    }
  }

  parts.push(
    rect(box.x, box.y, box.w, box.h, shade.paint("shine", box), `rx="1" pointer-events="none"`),
    ears(box, ear, item.size, pitch, light),
    rect(box.x, box.y, box.w, box.h, "none", `rx="1" stroke="#000000" stroke-opacity="0.45" stroke-width="0.6"`),
  );
  return parts.join("");
}

/** The cabinet: uprights, cap, plinth, the dark inside and the rails. */
function drawCabinet(shade: Shading, rack: RackElement, metrics: RackMetrics): string {
  const { cabinet, post, rail, top, bottom, pitch, bay } = metrics;
  const frame = esc(rack.frame);
  const parts: string[] = [
    // Feet, then the cabinet itself.
    rect(cabinet.x + post * 0.4, cabinet.y + cabinet.h - 3, post * 1.4, 3, "#1f2226", `rx="1"`),
    rect(cabinet.x + cabinet.w - post * 1.8, cabinet.y + cabinet.h - 3, post * 1.4, 3, "#1f2226", `rx="1"`),
    rect(cabinet.x, cabinet.y, cabinet.w, cabinet.h - 2, frame, `rx="3"`),
    rect(bay.x, bay.y, bay.w, bay.h, "#0b0d10"),
    // The uprights take the light from the side.
    rect(cabinet.x, cabinet.y, post, cabinet.h - 2, shade.paint("post", { ...cabinet, w: post }), `rx="3"`),
    rect(
      cabinet.x + cabinet.w - post,
      cabinet.y,
      post,
      cabinet.h - 2,
      shade.paint("post", { ...cabinet, x: cabinet.x + cabinet.w - post, w: post }),
      `rx="3"`,
    ),
    // The cap and the plinth.
    rect(cabinet.x, cabinet.y, cabinet.w, top, "#000000", `opacity="0.18" rx="3"`),
    rect(cabinet.x + post, cabinet.y + top * 0.35, cabinet.w - post * 2, top * 0.3, "#ffffff", `opacity="0.08"`),
    rect(cabinet.x, cabinet.y + cabinet.h - bottom, cabinet.w, bottom - 2, "#000000", `opacity="0.3"`),
    rect(cabinet.x + post, cabinet.y + cabinet.h - bottom + bottom * 0.3, cabinet.w - post * 2, bottom * 0.25, "#000000", `opacity="0.25"`),
  ];

  // Rails, with three square holes a unit as a real one has.
  for (const x of [bay.x, bay.x + bay.w - rail]) {
    parts.push(
      rect(x, bay.y, rail, bay.h, "#9aa1a9"),
      rect(x, bay.y, rail, bay.h, shade.paint("post", { x, y: bay.y, w: rail, h: bay.h }), `opacity="0.6"`),
    );
    const hole = Math.max(1, Math.min(rail * 0.36, pitch * 0.16));
    for (let unit = 0; unit < rack.units; unit += 1) {
      for (const at of [1 / 6, 1 / 2, 5 / 6]) {
        const cy = bay.y + unit * pitch + pitch * at;
        parts.push(rect(x + rail / 2 - hole / 2, cy - hole / 2, hole, hole, "#2a2d32"));
      }
    }
  }

  // Unit numbers down the left upright, from 1 at the bottom.
  if (rack.numbering) {
    const size = Math.max(4, Math.min(pitch * 0.55, post * 0.62, rack.fontSize * 0.8));
    const every = pitch < size * 1.15 ? 2 : 1;
    for (let unit = 1; unit <= rack.units; unit += 1) {
      if ((unit - 1) % every !== 0) continue;
      const cy = unitTop(metrics, rack.units, unit) + pitch / 2 + size * 0.36;
      parts.push(
        `<text x="${round(cabinet.x + post / 2)}" y="${round(cy)}" text-anchor="middle" font-size="${round(size)}" ` +
          `fill="#e5e7eb" fill-opacity="0.8" font-family="ui-monospace, 'SF Mono', Menlo, Consolas, monospace">${unit}</text>`,
      );
    }
  }
  return parts.join("");
}

/** Each device's name beside it, with a leader line when asked for. */
function drawLabels(rack: RackElement, metrics: RackMetrics): string {
  if (rack.labelSide === "none") return "";
  const { cabinet } = metrics;
  const size = rack.fontSize;
  const right = rack.labelSide === "right";
  const gap = 12;
  const room = Math.max(20, labelRoom(rack) - gap - 4);
  const parts: string[] = [];
  for (const item of rack.items) {
    const text = item.label.trim();
    if (!text) continue;
    const box = rackItemRect(rack, item);
    const lines = wrapText(text, room, size);
    const lineHeight = size * 1.25;
    const mid = box.y + box.h / 2;
    const first = mid - ((lines.length - 1) * lineHeight) / 2 + size * 0.36;
    const x = right ? cabinet.x + cabinet.w + gap : cabinet.x - gap;
    if (rack.leaders) {
      const from = right ? cabinet.x + cabinet.w - metrics.post * 0.5 : cabinet.x + metrics.post * 0.5;
      const to = right ? x - 4 : x + 4;
      parts.push(
        `<line x1="${round(from)}" y1="${round(mid)}" x2="${round(to)}" y2="${round(mid)}" ` +
          `stroke="#94a3b8" stroke-width="0.8" />`,
        circle(from, mid, 1.6, "#94a3b8"),
      );
    }
    parts.push(
      `<text x="${round(x)}" y="${round(first)}" text-anchor="${right ? "start" : "end"}" ` +
        `font-size="${size}" fill="${esc(rack.textColor)}">` +
        lines
          .map((line, index) => `<tspan x="${round(x)}" dy="${index ? round(lineHeight) : 0}">${esc(line)}</tspan>`)
          .join("") +
        `</text>`,
    );
  }
  return parts.join("");
}

/**
 * The whole rack, without its wrapper group. `interactive` tags each
 * device so the canvas can tell which one the pointer is on.
 */
export function renderRackBody(rack: RackElement, interactive: boolean): string {
  const metrics = rackMetrics(rack);
  const shade = new Shading(`noter-rack-${rack.id}`);
  const parts: string[] = [];

  if (interactive) {
    // The whole box answers the pointer, names included.
    parts.push(rect(rack.x, rack.y, rack.w, rack.h, "transparent", `pointer-events="all"`));
  }
  parts.push(drawCabinet(shade, rack, metrics));

  for (const item of rackItemsTopDown(rack)) {
    if (item.unit < 1 || item.unit + item.size - 1 > rack.units) continue;
    const box = rackItemRect(rack, item);
    const drawn = drawDevice(shade, item, box, metrics.pitch);
    parts.push(interactive ? `<g data-rack-item="${esc(item.id)}" class="rack-item">${drawn}</g>` : drawn);
  }

  if (rack.title.trim()) {
    parts.push(
      `<text x="${round(metrics.cabinet.x + metrics.cabinet.w / 2)}" y="${round(rack.y + metrics.titleBand * 0.62)}" ` +
        `text-anchor="middle" font-size="${round(rack.fontSize * 1.12)}" font-weight="700" ` +
        `fill="${esc(rack.textColor)}">${esc(rack.title)}</text>`,
    );
  }
  parts.push(drawLabels(rack, metrics));
  return shade.markup() + parts.join("");
}

/* ------------------------------------------------------------------ *
 * Reading it back
 * ------------------------------------------------------------------ */

/** A one-line reading of the rack, for summaries and plain text. */
export function rackSummary(rack: RackElement): string {
  const names = rackItemsTopDown(rack)
    .map((item) => item.label.trim())
    .filter(Boolean);
  const head = rack.title.trim() || `${rack.units}U rack`;
  return names.length ? `${head}: ${names.join(", ")}` : head;
}
