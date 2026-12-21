/**
 * Blocks that plugins provide (`kind: "plugin"`, shared/types.ts
 * `PluginBlock`): what the printed note, the exports and the word counts
 * need of them, DOM-free.
 *
 * A plugin may also own a block saved under a top-level kind of its own
 * (`api.registerBlock({ kind })`): the planner's `"project"` blocks,
 * whose stored form is older than plugins. Its format is registered
 * under the kind, and the reader, the printed note, Markdown and Word
 * ask it here the same way (`blockFormat`); without the plugin such a
 * block is kept exactly as it was read and prints as a placeholder.
 *
 * A plugin that registers a block (mainview/plugins/blocks.ts) also
 * registers its *format* here: how the block reads as HTML (the saved
 * file's body, print, PDF), as Markdown and as plain text. Without its
 * plugin (turned off, not installed, the Bun side) a block falls back to
 * the words it carries (`block.text`), in a box naming its type, so
 * nothing is lost and nothing breaks.
 */
import { escapeHtml } from "./richtext";
import type { Block, JsonValue, PluginBlock } from "./types";
import { newId } from "./diagram";

/** A picture of a block that Word needs as a PNG beside its SVG (rasterised in the view; `id` names it). */
export interface BlockPicture {
  id: string;
  svg: string;
}

/** What a block's Word form is made with (shared/docx.ts), so a plugin's block writes real Word parts. */
export interface WordParts {
  /** A drawing as a figure: the SVG, with the PNG rasterised under `id` (see `pictures`). */
  figure(id: string, svg: string, caption?: string): string;
  /** A table: the first row a header when `header`; cells are HTML (b, i, a … as the editor writes them). */
  table(rows: string[][], options?: { header?: boolean; id?: string }): string;
  /** A paragraph of plain text. */
  paragraph(text: string, options?: { italic?: boolean; bold?: boolean }): string;
}

export interface PluginBlockFormat {
  /** The block type, "<plugin id>.<block id>"; or, for a block saved under a kind of its own, that kind ("project"). */
  type: string;
  /** A name for the kind, as menus and placeholders say it ("Callout"). */
  label: string;
  /** The block as HTML for the saved file, print and PDF. Escape what came from the note. */
  html?(block: PluginBlock): string;
  /** The block as Markdown. */
  markdown?(block: PluginBlock): string;
  /** The block's words (search, word counts, the fallbacks). Defaults to `block.text`. */
  text?(block: PluginBlock): string;
}

/** What a block's Markdown form is made with (shared/markdown.ts). */
export interface MarkdownParts {
  /** A drawing: kept as an attachment beside the Markdown (a vault export) or inline; returns the Markdown that shows it. */
  drawing(svg: string, name: string): string;
  /** A GitHub table; cells are Markdown already (escape them with `cell`). */
  table(head: string[], rows: string[][]): string;
  /** Text made safe for a table cell. */
  cell(text: string): string;
}

/** The format of a block saved under a top-level kind of a plugin's (`"project"`): its blocks as they are stored. */
export interface KindBlockFormat {
  /** The kind, e.g. "project". */
  type: string;
  label: string;
  /** The block as the reader may trust it, from what was read (`id` already checked). Without it the block is kept as read. */
  normalize?(raw: Record<string, unknown>, id: string): Block;
  /** The block for the saved file, print and PDF, on a page of the orientation given. */
  html?(block: Block, page: { orientation: "portrait" | "landscape" }): string;
  markdown?(block: Block, md: MarkdownParts): string;
  text?(block: Block): string;
  /** The block in a Word document, made of Word parts. */
  docx?(block: Block, word: WordParts): string;
  /** The drawings Word needs as PNG pictures (each `id` as `figure` is given it). */
  pictures?(block: Block): BlockPicture[];
  /** The block as one SVG drawing (File › Export › SVG of a drawing, when it is the one asked for). */
  svg?(block: Block): string;
  /** Gives a copy of the block (duplicated, pasted) new ids for its own parts, in place. */
  renew?(block: Block): void;
  /** Counted in the status bar as this ("plan": "2 plans"). */
  noun?: string;
}

/** The registered kind formats (their plugins are on). */
export function kindFormats(): KindBlockFormat[] {
  return [...kindFormatMap.values()];
}

/**
 * Top-level kinds that belong to a plugin. Their blocks are kept exactly
 * as they were read while their plugin is off (or not installed), and
 * shown as placeholders; core code never draws or changes them.
 */
export const PLUGIN_KINDS: ReadonlyMap<string, { label: string; plugin: string; name: string }> = new Map([
  ["project", { label: "Project plan", plugin: "planner", name: "Project planner" }],
]);

const kindFormatMap = new Map<string, KindBlockFormat>();

/** Registers how a plugin's top-level kind of block reads, prints and exports. */
export function registerKindFormat(format: KindBlockFormat): () => void {
  kindFormatMap.set(format.type, format);
  for (const listener of listeners) listener();
  return () => {
    if (kindFormatMap.get(format.type) !== format) return;
    kindFormatMap.delete(format.type);
    for (const listener of listeners) listener();
  };
}

/** The format registered for a top-level kind (its plugin is on), if any. */
export function kindFormat(kind: string): KindBlockFormat | undefined {
  return kindFormatMap.get(kind);
}

/** Whether a block is one of a plugin's top-level kinds. */
export function isPluginKind(block: Pick<Block, "kind">): boolean {
  return PLUGIN_KINDS.has(block.kind);
}

/** The words a plugin-kind block carries without its plugin: its caption, else its name. */
function kindWords(block: Block): string {
  const raw = block as unknown as Record<string, unknown>;
  const inner = Object.values(raw).find((value) => value && typeof value === "object" && typeof (value as { name?: unknown }).name === "string") as { name: string } | undefined;
  const caption = typeof raw.caption === "string" ? raw.caption.trim() : "";
  return caption || inner?.name?.trim() || "";
}

/** A name for a plugin kind: its format's label, else the one it is known by. */
export function kindLabel(kind: string): string {
  return kindFormatMap.get(kind)?.label ?? PLUGIN_KINDS.get(kind)?.label ?? kind.replace(/^\w/, (c) => c.toUpperCase());
}

/** The words of a plugin-kind block. */
export function kindBlockText(block: Block): string {
  const format = kindFormatMap.get(block.kind);
  if (!format?.text) return kindWords(block);
  return attempt(() => format.text!(block), () => kindWords(block), block.kind);
}

/** A plugin-kind block as HTML: its plugin's, else a box with its words naming what it is. */
export function kindBlockHtml(block: Block, orientation: "portrait" | "landscape" = "portrait"): string {
  const format = kindFormatMap.get(block.kind);
  const label = kindLabel(block.kind);
  const fallback = () => {
    const words = kindWords(block);
    return (
      `<div class="noter-plugin-block" id="${escapeHtml(block.id)}" data-type="${escapeHtml(block.kind)}">` +
      `<p class="noter-plugin-block__empty">${escapeHtml(label)}${words ? `: ${escapeHtml(words)}` : ""}</p></div>`
    );
  };
  if (!format?.html) return fallback();
  return attempt(() => format.html!(block, { orientation }), fallback, block.kind);
}

/** A plugin-kind block as Markdown: its plugin's, else its words. */
export function kindBlockMarkdown(block: Block, md: MarkdownParts): string {
  const format = kindFormatMap.get(block.kind);
  const label = kindLabel(block.kind);
  const fallback = () => {
    const words = kindWords(block);
    return `*${label}${words ? `: ${words}` : ""}*`;
  };
  if (!format?.markdown) return fallback();
  return attempt(() => format.markdown!(block, md), fallback, block.kind);
}

const formats = new Map<string, PluginBlockFormat>();
const listeners = new Set<() => void>();

/** Registers how a plugin block type prints and exports. A later one replaces an earlier one. */
export function registerPluginBlockFormat(format: PluginBlockFormat): () => void {
  formats.set(format.type, format);
  for (const listener of listeners) listener();
  return () => {
    if (formats.get(format.type) !== format) return;
    formats.delete(format.type);
    for (const listener of listeners) listener();
  };
}

export function pluginBlockFormat(type: string): PluginBlockFormat | undefined {
  return formats.get(type);
}

/** Called when a format comes or goes (the editor repaints its blocks). */
export function onPluginBlockFormats(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A new plugin block. */
export function pluginBlock(type: string, data: JsonValue = null, text = ""): PluginBlock {
  return { kind: "plugin", id: newId("pb"), type, data, text };
}

/** The plugin id a block type belongs to ("callout" for "callout.callout"). */
export function pluginOfType(type: string): string {
  const at = type.lastIndexOf(".");
  return at > 0 ? type.slice(0, at) : type;
}

/** A readable name for a type no plugin has registered: "callout.callout" → "Callout". */
export function typeLabel(type: string): string {
  const format = formats.get(type) ?? kindFormatMap.get(type);
  if (format) return format.label;
  const last = type.slice(type.lastIndexOf(".") + 1) || type || "Plugin block";
  return last.replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Calls a plugin's formatter; a throw falls back rather than breaking the whole export. */
function attempt<T>(run: () => T, fallback: () => T, type: string): T {
  try {
    const made = run();
    return typeof made === "string" ? made : fallback();
  } catch (error) {
    console.error(`plugin block ${type}: formatting failed`, error);
    return fallback();
  }
}

/** The words of a plugin block: the plugin's own `text`, else what the block carries. */
export function pluginBlockText(block: PluginBlock): string {
  const format = formats.get(block.type);
  if (!format?.text) return block.text;
  return attempt(() => format.text!(block), () => block.text, block.type);
}

/** What prints when the plugin is not there: the words, in a box that names the kind. */
export function fallbackHtml(block: PluginBlock): string {
  const paragraphs = block.text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p>${escapeHtml(part).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return (
    `<div class="noter-plugin-block" id="${escapeHtml(block.id)}" data-type="${escapeHtml(block.type)}">` +
    (paragraphs || `<p class="noter-plugin-block__empty">${escapeHtml(typeLabel(block.type))}</p>`) +
    `</div>`
  );
}

/** The block as HTML for the saved file and print. */
export function pluginBlockHtml(block: PluginBlock): string {
  const format = formats.get(block.type);
  if (!format?.html) return typeof block.printed === "string" ? block.printed : fallbackHtml(block);
  return attempt(() => format.html!(block), () => fallbackHtml(block), block.type);
}

/** The block as Markdown: the plugin's own, else its words as paragraphs. */
export function pluginBlockMarkdown(block: PluginBlock): string {
  const format = formats.get(block.type);
  const fallback = () => pluginBlockText(block).trim();
  if (!format?.markdown) return fallback();
  return attempt(() => format.markdown!(block), fallback, block.type);
}

/**
 * A JSON value as the plugin gave it, checked: only what JSON can carry
 * (no functions, dates or cycles), so the block saves and undoes as it
 * looks. Anything else becomes null.
 */
export function jsonValue(value: unknown, depth = 0): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (depth > 1000 || typeof value !== "object") return null;
  if (Array.isArray(value)) return value.map((item) => jsonValue(item, depth + 1));
  // fromEntries makes own properties, so a "__proto__" key stays a key.
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined && typeof item !== "function" && typeof item !== "symbol")
      .map(([key, item]) => [key, jsonValue(item, depth + 1)]),
  );
}
