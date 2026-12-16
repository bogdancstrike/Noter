/**
 * JSON Canvas 1.0 (https://jsoncanvas.org), both ways: Obsidian's open
 * format for infinite canvases, and the way a Noter drawing leaves for
 * (and comes back from) another tool.
 *
 * The two models are close enough to map directly:
 *
 *   canvas `text` node   ↔  a node: the first line its label, the rest its text
 *   canvas `file` node   →  a "document" node named after the file
 *   canvas `link` node   →  a "cloud" node carrying the URL
 *   canvas `group`       ↔  a zone
 *   canvas edge          ↔  a link between two boxes (sides ↔ ports,
 *                            `toEnd`/`fromEnd` ↔ arrowheads)
 *
 * Captions, entities, racks and legends have no canvas equivalent and go
 * out as text nodes holding their words. A link with a loose end has no
 * edge form (an edge joins two nodes) and is left out. Colours go out
 * as the six canvas presets where a hue matches one, and come back as a
 * pale fill with a strong outline, the way Noter draws a coloured node.
 *
 * DOM-free, like the rest of `shared/`.
 */
import { endpointOn, fitCanvas, hue, makeLink, makeNode, makeZone, newId, sideOfAnchor, emptyDiagram } from "./diagram";
import type { Diagram, DiagramElement, Endpoint, LinkElement, NodeElement, Port } from "./types";

export type CanvasSide = "top" | "right" | "bottom" | "left";

export interface CanvasNode {
  id: string;
  type: "text" | "file" | "link" | "group";
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
  background?: string;
  backgroundStyle?: string;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: CanvasSide;
  fromEnd?: "none" | "arrow";
  toNode: string;
  toSide?: CanvasSide;
  toEnd?: "none" | "arrow";
  color?: string;
  label?: string;
}

export interface JsonCanvas {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

/** The six preset colours, in the spec's order, as Noter palette hues. */
const PRESET_HUES = ["rose", "orange", "amber", "green", "teal", "violet"];

/** A hex colour as the preset it matches ("1"…"6"), or undefined. */
function presetOf(color: string): string | undefined {
  const lower = color.toLowerCase();
  const at = PRESET_HUES.findIndex((id) => hue(id).ink.toLowerCase() === lower || hue(id).wash.toLowerCase() === lower);
  return at === -1 ? undefined : String(at + 1);
}

/** A canvas colour (preset or hex) as an outline and a fill. */
function coloursOf(color: string | undefined): { stroke: string; fill: string } | null {
  if (!color) return null;
  const preset = /^[1-6]$/.exec(color.trim());
  if (preset) {
    const entry = hue(PRESET_HUES[Number(color) - 1]!);
    return { stroke: entry.ink, fill: entry.wash };
  }
  const hex = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(color.trim());
  if (!hex) return null;
  const full = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join("") : hex[1]!;
  const stroke = `#${full.toLowerCase()}`;
  // The fill is the colour washed out towards white.
  const wash = [0, 2, 4]
    .map((i) => Math.round(parseInt(full.slice(i, i + 2), 16) * 0.12 + 255 * 0.88).toString(16).padStart(2, "0"))
    .join("");
  return { stroke, fill: `#${wash}` };
}

/* ------------------------------------------------------------------ *
 * Noter → canvas
 * ------------------------------------------------------------------ */

const round = (value: number) => Math.round(value);

function sideOf(endpoint: Endpoint): CanvasSide | undefined {
  if (endpoint.anchor) return sideOfAnchor(endpoint.anchor);
  return endpoint.port === "auto" ? undefined : endpoint.port;
}

/** The words of a box, as the Markdown a canvas text node holds. */
function textOf(element: Exclude<DiagramElement, LinkElement>): string {
  switch (element.kind) {
    case "node":
      return [element.label, element.text].filter((part) => part.trim()).join("\n\n");
    case "text":
      return element.text;
    case "entity":
      return [`**${element.name}**`, element.note, ...element.fields.map((field) => `- ${field.name}${field.type ? `: ${field.type}` : ""}`)]
        .filter(Boolean)
        .join("\n");
    case "rack":
      return [`**${element.title || "Rack"}**`, ...element.items.map((item) => `- U${item.unit}: ${item.label}`)].join("\n");
    case "legend":
      return [`**${element.title || "Legend"}**`, ...element.entries.map((entry) => `- ${entry.label}`)].join("\n");
    default:
      return "";
  }
}

/** A Noter drawing as a JSON Canvas document. */
export function diagramToCanvas(diagram: Diagram): JsonCanvas {
  const nodes: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  const exported = new Set<string>();
  // Groups first: the spec draws nodes in array order, so zones sit behind.
  const ordered = [...diagram.elements].sort((a, b) => Number(b.kind === "zone") - Number(a.kind === "zone"));
  for (const element of ordered) {
    if (element.kind === "link") continue;
    const box = { id: element.id, x: round(element.x), y: round(element.y), width: round(element.w), height: round(element.h) };
    if (element.kind === "zone") {
      const color = presetOf(element.stroke);
      nodes.push({ ...box, type: "group", ...(element.label ? { label: element.label } : {}), ...(color ? { color } : {}) });
    } else {
      const color = element.kind === "node" ? presetOf(element.stroke) ?? presetOf(element.fill) : undefined;
      nodes.push({ ...box, type: "text", text: textOf(element), ...(color ? { color } : {}) });
    }
    exported.add(element.id);
  }
  for (const element of diagram.elements) {
    if (element.kind !== "link") continue;
    const from = element.from.nodeId;
    const to = element.to.nodeId;
    if (!from || !to || !exported.has(from) || !exported.has(to)) continue;
    const edge: CanvasEdge = { id: element.id, fromNode: from, toNode: to };
    const fromSide = sideOf(element.from);
    const toSide = sideOf(element.to);
    if (fromSide) edge.fromSide = fromSide;
    if (toSide) edge.toSide = toSide;
    if (element.arrowStart !== "none") edge.fromEnd = "arrow";
    if (element.arrowEnd === "none") edge.toEnd = "none";
    if (element.label) edge.label = element.label;
    const color = presetOf(element.stroke);
    if (color) edge.color = color;
    edges.push(edge);
  }
  return { nodes, edges };
}

/** As a file's text: tab-indented, the way Obsidian writes it. */
export function canvasJson(canvas: JsonCanvas): string {
  return JSON.stringify(canvas, null, "\t");
}

/* ------------------------------------------------------------------ *
 * canvas → Noter
 * ------------------------------------------------------------------ */

const SIDES: CanvasSide[] = ["top", "right", "bottom", "left"];

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Markdown's emphasis and heading marks off a line, for a label. */
function bareLine(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, "")
    .replace(/\*\*|__|==|~~/g, "")
    .replace(/\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_w, target: string, alias: string) => alias || target)
    .trim();
}

/**
 * A JSON Canvas document (text or parsed) as a Noter drawing. Anything
 * malformed is skipped rather than refused; a document with no nodes
 * gives an empty drawing. Throws only when the text is not JSON at all
 * or is not a canvas.
 */
export function canvasToDiagram(input: string | unknown): Diagram {
  const raw = typeof input === "string" ? JSON.parse(input) : input;
  if (!raw || typeof raw !== "object" || (!Array.isArray((raw as JsonCanvas).nodes) && !Array.isArray((raw as JsonCanvas).edges))) {
    throw new Error("This is not a JSON Canvas file.");
  }
  const canvas = raw as Partial<JsonCanvas>;
  const diagram = emptyDiagram();
  const ids = new Map<string, string>();

  for (const entry of Array.isArray(canvas.nodes) ? canvas.nodes : []) {
    if (!entry || typeof entry !== "object") continue;
    const x = num(entry.x, 0);
    const y = num(entry.y, 0);
    const w = Math.max(20, num(entry.width, 250));
    const h = Math.max(20, num(entry.height, 60));
    const colours = coloursOf(str(entry.color) || undefined);
    if (entry.type === "group") {
      const zone = makeZone({ x, y, w, h, label: str(entry.label) });
      if (colours) Object.assign(zone, { stroke: colours.stroke, fill: colours.stroke, labelColor: colours.stroke });
      diagram.elements.push(zone);
      if (str(entry.id)) ids.set(str(entry.id), zone.id);
      continue;
    }
    let label = "";
    let text = "";
    const extra: Partial<NodeElement> = {};
    if (entry.type === "file") {
      const file = str(entry.file);
      label = file.replace(/^.*\//, "").replace(/\.md$/i, "") || "File";
      text = file + (str(entry.subpath) ? str(entry.subpath) : "");
      extra.shape = "document";
    } else if (entry.type === "link") {
      label = str(entry.url).replace(/^https?:\/\//, "").replace(/\/$/, "") || "Link";
      text = str(entry.url);
      extra.shape = "cloud";
    } else {
      const lines = str(entry.text).replace(/\r\n?/g, "\n").split("\n");
      const first = lines.findIndex((line) => line.trim());
      label = first === -1 ? "" : bareLine(lines[first]!);
      text = first === -1 ? "" : lines.slice(first + 1).join("\n").trim();
    }
    const node = makeNode({ x, y, w, h, label, text, shape: "round", align: "center", ...extra });
    if (colours) Object.assign(node, colours);
    diagram.elements.push(node);
    if (str(entry.id)) ids.set(str(entry.id), node.id);
  }

  for (const entry of Array.isArray(canvas.edges) ? canvas.edges : []) {
    if (!entry || typeof entry !== "object") continue;
    const from = ids.get(str(entry.fromNode));
    const to = ids.get(str(entry.toNode));
    if (!from || !to) continue;
    const port = (side: unknown): Port => (SIDES.includes(side as CanvasSide) ? (side as CanvasSide) : "auto");
    const link = makeLink(endpointOn(from, port(entry.fromSide)), endpointOn(to, port(entry.toSide)), {
      id: newId("l"),
      router: "curve",
      arrowStart: entry.fromEnd === "arrow" ? "arrow" : "none",
      arrowEnd: entry.toEnd === "none" ? "none" : "arrow",
      label: str(entry.label),
    });
    const colours = coloursOf(str(entry.color) || undefined);
    if (colours) link.stroke = colours.stroke;
    diagram.elements.push(link);
  }

  // Canvas coordinates run anywhere, negative included; a drawing starts
  // at its own margin and is as big as what is on it.
  diagram.canvas.autoFit = true;
  fitCanvas(diagram);
  return diagram;
}
