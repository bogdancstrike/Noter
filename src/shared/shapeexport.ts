/**
 * Exporting picked shapes and drawing elements (docs/PLATFORM.md,
 * "Integration matrix", Export): a picture of just those items, SVG or
 * PNG, with a Markdown file beside it that lists their labels and the
 * pages they link to.
 *
 *   - `subDiagram`: a diagram cut down to the picked shapes, the
 *     connectors between them (and the two ends of a picked connector),
 *     its sheet fitted to them. The studio's own renderer draws it.
 *   - `drawingIds`: the Excalidraw elements a pick stands for: the picked
 *     ones, the text bound inside a picked shape, the shape a picked text
 *     sits in. The drawing's frame draws them (`canvasview`, "export").
 *   - `itemsMarkdown`: the Markdown file.
 *
 * DOM-free.
 */
import { fitCanvas } from "./diagram";
import type { Diagram } from "./types";

/** The margin around the picked shapes in the picture. */
export const PICTURE_PADDING = 16;

/** The diagram with only `ids` (and what they need) on it, fitted to them; null when none of them is there. */
export function subDiagram(diagram: Diagram, ids: Iterable<string>): Diagram | null {
  const wanted = new Set(ids);
  const keep = new Set<string>();
  for (const element of diagram.elements) {
    if (!wanted.has(element.id)) continue;
    keep.add(element.id);
    // A picked connector brings the boxes it runs between: it is drawn from them.
    if (element.kind === "link") {
      if (element.from.nodeId) keep.add(element.from.nodeId);
      if (element.to.nodeId) keep.add(element.to.nodeId);
    }
  }
  if (!keep.size) return null;
  // Connectors between kept boxes go with them (a line with a loose end only when picked).
  for (const element of diagram.elements) {
    if (element.kind !== "link" || keep.has(element.id)) continue;
    const ends = [element.from.nodeId, element.to.nodeId];
    if (ends.every((end) => end && keep.has(end))) keep.add(element.id);
  }
  const copy = JSON.parse(JSON.stringify(diagram)) as Diagram;
  copy.elements = copy.elements.filter((element) => keep.has(element.id));
  copy.canvas = { ...copy.canvas, showGrid: false };
  fitCanvas(copy, PICTURE_PADDING);
  return copy;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** The ids of the drawing's elements to draw for a pick of `ids`: with their bound texts and containers. */
export function drawingIds(elements: readonly unknown[], ids: Iterable<string>): string[] {
  const wanted = new Set(ids);
  const out = new Set<string>();
  for (const element of elements) {
    if (!isRecord(element) || element.isDeleted === true || typeof element.id !== "string") continue;
    if (wanted.has(element.id)) {
      out.add(element.id);
      // A text inside a shape: the shape is part of what it looks like.
      if (typeof element.containerId === "string") out.add(element.containerId);
    }
  }
  for (const element of elements) {
    if (!isRecord(element) || element.isDeleted === true || typeof element.id !== "string") continue;
    // The words written inside a picked shape go with it.
    if (typeof element.containerId === "string" && out.has(element.containerId)) out.add(element.id);
  }
  return [...out];
}

/** One item in the Markdown: its label, what else is written on it, and the links it holds. */
export interface ExportedItem {
  label: string;
  /** Other lines written on it (a shape's body text). */
  details: string[];
  /** Its links as written in Markdown: `[[Page]]`, `[[Note#Page]]`. */
  links: string[];
}

/** A file name from a title: no characters a file system refuses, not too long. */
export function fileStem(text: string, fallback: string): string {
  return text.replace(/[\\/:*?"<>|#]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || fallback;
}

/**
 * The Markdown beside the picture: a title, the picture (`image`, a file
 * name next to it; none for a Markdown alone), then one entry per item
 * with its other lines and its links.
 */
export function itemsMarkdown(title: string, image: string | null, items: readonly ExportedItem[]): string {
  const lines = [`# ${title}`, ""];
  if (image) lines.push(`![${title}](${encodeURI(image)})`, "");
  for (const item of items) {
    lines.push(`- **${item.label.replace(/\*/g, "\\*")}**`);
    for (const detail of item.details) {
      const text = detail.trim();
      if (text && text !== item.label) lines.push(`  ${text.replace(/\n+/g, " ")}`);
    }
    if (item.links.length) lines.push(`  - Links to ${item.links.join(", ")}`);
  }
  return `${lines.join("\n")}\n`;
}
