import type { CanvasBlock, CanvasFile, CanvasScene, DocPage } from "./types";

export type { CanvasScene };

/**
 * The canvas block: an Excalidraw whiteboard kept inside a note.
 *
 * Noter does not model what is on a canvas. The scene is Excalidraw's
 * own JSON, carried opaquely and edited only by Excalidraw, which runs
 * in a view of its own (`src/canvasview/`). What the rest of Noter needs
 * — printing, Word, Markdown, the preview on the sheet — is the cached
 * SVG beside it. This file holds the DOM-free parts: the normaliser
 * every scene read from disk passes through, the printed markup, and
 * the small helpers both sides share. See docs/CANVAS.md.
 */

/** Sizes past which a scene is not trusted to be ours. */
export const CANVAS_LIMITS = {
  elements: 50_000,
  files: 1_000,
  /** One picture's data URI, in characters. */
  fileChars: 40_000_000,
  /** The cached SVG, in characters; a bigger one is dropped and redrawn when next opened. */
  svgChars: 60_000_000,
} as const;

/**
 * The view settings a scene keeps. Everything else in Excalidraw's
 * appState is the editor's own business (open menus, the selection,
 * the collaborators) and is not saved.
 */
export const CANVAS_APPSTATE_KEYS = [
  "viewBackgroundColor",
  "gridSize",
  "gridStep",
  "gridModeEnabled",
  "objectsSnapModeEnabled",
  "scrollX",
  "scrollY",
  "zoom",
  "currentItemStrokeColor",
  "currentItemBackgroundColor",
  "currentItemFillStyle",
  "currentItemStrokeWidth",
  "currentItemStrokeStyle",
  "currentItemRoughness",
  "currentItemOpacity",
  "currentItemFontFamily",
  "currentItemFontSize",
  "currentItemTextAlign",
  "currentItemStartArrowhead",
  "currentItemEndArrowhead",
  "currentItemArrowType",
  "currentItemRoundness",
  "name",
] as const;

const APPSTATE_KEYS = new Set<string>(CANVAS_APPSTATE_KEYS);

export function emptyScene(): CanvasScene {
  return { elements: [], appState: { viewBackgroundColor: "#ffffff" }, files: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * A scene as read from disk, made safe to hand to Excalidraw: elements
 * that are objects with an id and a type (deleted ones dropped), the
 * view settings in `CANVAS_APPSTATE_KEYS` with plain values, and the
 * pictures that some image element still points at.
 */
export function normalizeCanvasScene(raw: unknown): CanvasScene {
  const scene = isRecord(raw) ? raw : {};
  const elementsIn = Array.isArray(scene.elements) ? scene.elements : [];
  const elements: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const entry of elementsIn) {
    if (elements.length >= CANVAS_LIMITS.elements) break;
    if (!isRecord(entry)) continue;
    if (typeof entry.id !== "string" || !entry.id || typeof entry.type !== "string" || !entry.type) continue;
    if (entry.isDeleted === true || seen.has(entry.id)) continue;
    seen.add(entry.id);
    elements.push(entry);
  }

  const appStateIn = isRecord(scene.appState) ? scene.appState : {};
  const appState: CanvasScene["appState"] = {};
  for (const [key, value] of Object.entries(appStateIn)) {
    if (!APPSTATE_KEYS.has(key)) continue;
    if (typeof value === "number" && !Number.isFinite(value)) continue;
    if (typeof value === "string" && value.length > 200) continue;
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
      appState[key] = value as string | number | boolean | null;
    }
  }
  if (typeof appState.viewBackgroundColor !== "string") appState.viewBackgroundColor = "#ffffff";

  const wanted = new Set(
    elements.map((element) => element.fileId).filter((id): id is string => typeof id === "string"),
  );
  const filesIn = isRecord(scene.files) ? scene.files : {};
  const files: Record<string, CanvasFile> = {};
  let count = 0;
  for (const [key, value] of Object.entries(filesIn)) {
    if (count >= CANVAS_LIMITS.files) break;
    if (!wanted.has(key) || !isRecord(value)) continue;
    const dataURL = typeof value.dataURL === "string" ? value.dataURL : "";
    if (!/^data:[\w.+-]+\/[\w.+-]+[;,]/.test(dataURL) || dataURL.length > CANVAS_LIMITS.fileChars) continue;
    const mimeType = typeof value.mimeType === "string" && value.mimeType ? value.mimeType : dataURL.slice(5, dataURL.search(/[;,]/));
    const created = typeof value.created === "number" && Number.isFinite(value.created) ? value.created : 0;
    files[key] = { id: key, mimeType, dataURL, created };
    count += 1;
  }

  return { elements, appState, files };
}

/**
 * An SVG cached beside a scene, kept only if it is one: a single
 * `<svg>` root, with scripts, event handlers, `javascript:` links and
 * embedded HTML taken out. Everything that shows it does so as an
 * `<img>` anyway, where none of those could run; this is belt and
 * braces for anything that one day inlines it.
 */
export function sanitizeCanvasSvg(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let svg = raw.trim();
  if (!svg || svg.length > CANVAS_LIMITS.svgChars) return "";
  svg = svg.replace(/^<\?xml[^>]*>\s*/i, "").replace(/^<!DOCTYPE[^>]*>\s*/i, "");
  if (!/^<svg[\s>]/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) return "";
  return svg
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<script\b[^>]*\/>/gi, "")
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href\s*=\s*["']?)\s*javascript:/gi, "$1#");
}

/**
 * An SVG as a data URI for an `<img>`. Only what would break the
 * attribute or the URI is escaped, so the picture's embedded data
 * (base64 fonts and images) is not tripled in size.
 */
export function svgDataUri(svg: string): string {
  return (
    "data:image/svg+xml;charset=utf-8," +
    svg.replace(/[%#"'<>&\t\r\n]|[^\x00-\x7f]/gu, (char) => encodeURIComponent(char))
  );
}

/** The words on a canvas, for the page list, search and word counts. */
export function canvasText(block: CanvasBlock): string[] {
  const out: string[] = [];
  for (const element of block.scene.elements) {
    if (!isRecord(element)) continue;
    const text = element.type === "text" ? element.originalText ?? element.text : element.type === "frame" ? element.name : null;
    if (typeof text === "string" && text.trim()) out.push(text.trim().replace(/\s+/g, " "));
  }
  return out;
}

/**
 * A page that is one canvas and nothing else. The editor shows it
 * full-size, edge to edge, rather than as a sheet of paper.
 */
export function isCanvasPage(page: DocPage | null | undefined): boolean {
  return !!page && page.blocks.length === 1 && page.blocks[0]!.kind === "canvas";
}

function escapeAttr(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * The printed canvas: its cached SVG as a picture, scaled to the
 * column. A canvas never opened since it was made has no SVG yet and
 * prints as its caption alone.
 */
export function canvasMarkup(block: CanvasBlock): string {
  const caption = block.caption ? `<figcaption>${escapeAttr(block.caption)}</figcaption>` : "";
  const picture = block.svg
    ? `<img class="noter-canvas-img" alt="${escapeAttr(block.caption || "Canvas")}" src="${svgDataUri(block.svg)}" />`
    : `<div class="noter-canvas-empty">${escapeAttr(block.caption || "Empty canvas")}</div>`;
  return `<figure class="noter-figure noter-canvas-figure" id="${escapeAttr(block.id)}">${picture}${caption}</figure>`;
}

/** Print CSS for the canvas figure, added to the saved file's stylesheet. */
export const CANVAS_PRINT_CSS = `
.noter-canvas-figure { margin: 0.6em 0; text-align: center; break-inside: avoid; }
.noter-canvas-img { display: block; max-width: 100%; max-height: 240mm; height: auto; margin: 0 auto; }
.noter-sheet--landscape .noter-canvas-img { max-height: 160mm; }
.noter-canvas-empty { padding: 2em; border: 1px dashed #bbb; color: #888; font-size: 0.9em; }
`;

/* ------------------------------------------------------------------ *
 * The message protocol between the editor and the canvas view
 * ------------------------------------------------------------------ */

/** Every message carries this tag, so stray `postMessage`s are ignored. */
export const CANVAS_TAG = "noter-canvas";

export type CanvasTheme = "light" | "dark";
/** The canvas's own menu entries that the editor carries out; "actions" opens the platform's shared actions for the pick. */
export type CanvasMenuAction = "export-png" | "export-svg" | "export-html" | "export-pdf" | "close" | "actions";

/** From the editor to the canvas view. */
export type ToCanvas =
  /** Show this scene. The first one mounts Excalidraw; later ones replace the scene in place. */
  /**
   * `key` names this load; changes made to it come back with it, so a
   * change that arrives after the frame moved on still finds its block.
   */
  | { type: "load"; key: string; scene: CanvasScene; theme: CanvasTheme; name: string; closable: boolean }
  | { type: "theme"; theme: CanvasTheme }
  /** Draw the scene now; answered by `exported` with the same id. */
  /** `ids`: draw only these elements (an export of picked elements); all of them when left out. */
  | { type: "export"; id: number; format: "svg" | "png"; dark: boolean; ids?: string[] }
  /** Send any change still waiting, and the SVG; answered by `flushed`. */
  | { type: "flush"; id: number }
  /** Pick this element and bring it into view (Reveal at a drawing's element). */
  | { type: "reveal"; id: string };

/** From the canvas view to the editor. */
export type FromCanvas =
  | { type: "ready" }
  /** The scene changed (debounced). Panning and selecting are not changes. */
  | { type: "change"; key: string; scene: CanvasScene }
  /** A fresh cached SVG, light, for printing ("" when the canvas is empty). */
  | { type: "svg"; key: string; svg: string }
  | { type: "exported"; id: number; data: string | null; error?: string }
  | { type: "flushed"; id: number }
  | { type: "focus" }
  | { type: "blur" }
  /** A shortcut that belongs to the app (save, open, close …), passed up. */
  | { type: "key"; key: string; ctrlKey: boolean; shiftKey: boolean; metaKey: boolean; altKey: boolean }
  | { type: "menu"; action: CanvasMenuAction }
  /** The elements picked changed (ids, in no order): the editor mirrors them into the app's Selection. */
  | { type: "pick"; key: string; ids: string[] };

export type CanvasEnvelope<T> = T & { tag: typeof CANVAS_TAG };
