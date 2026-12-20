/**
 * Blocks that plugins provide (`kind: "plugin"`, shared/types.ts
 * `PluginBlock`): what the printed note, the exports and the word counts
 * need of them, DOM-free.
 *
 * A plugin that registers a block (mainview/plugins/blocks.ts) also
 * registers its *format* here: how the block reads as HTML (the saved
 * file's body, print, PDF), as Markdown and as plain text. Without its
 * plugin (turned off, not installed, the Bun side) a block falls back to
 * the words it carries (`block.text`), in a box naming its type, so
 * nothing is lost and nothing breaks.
 */
import { escapeHtml } from "./richtext";
import type { JsonValue, PluginBlock } from "./types";
import { newId } from "./diagram";

export interface PluginBlockFormat {
  /** The block type, "<plugin id>.<block id>". */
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
  const format = formats.get(type);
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
