/**
 * Text put into another language, and read back: HTML, XML, CSS, patterns and ids.
 *
 * The one place these rules live in the window's code; the back end's are in
 * `native/src/encode.rs`. Both run the cases of `test/fixtures/encode-cases.json`.
 * It imports only lookup.ts, so everything may import it.
 */
import { lookup } from "./lookup";

const HTML_SPECIAL = /[&<>"]/;

/** Text for the inside of an element or a quoted attribute. */
export function escapeHtml(text: string): string {
  // Most text has nothing to escape: one scan instead of four replaces.
  if (!HTML_SPECIAL.test(text)) return text;
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The same for XML, without the characters XML 1.0 cannot hold at all. */
export function escapeXml(text: string): string {
  return escapeHtml(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
}

const NAMED: Record<string, string> = lookup({
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  copy: "©",
  reg: "®",
  trade: "™",
  middot: "·",
  bull: "•",
  rarr: "→",
  larr: "←",
});

/** The character a numeric entity names, or null when there is none (0, half a surrogate pair, past U+10FFFF). */
function character(code: number): string | null {
  const real = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
  return real ? String.fromCodePoint(code) : null;
}

/** Decodes the entities rich text and XML use: the common names, decimal and hex. Any other stays as written. */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex?: string, decimal?: string, name?: string) => {
    if (name) return NAMED[name.toLowerCase()] ?? whole;
    return character(hex ? Number.parseInt(hex, 16) : Number.parseInt(decimal!, 10)) ?? whole;
  });
}

/**
 * A quoted CSS string. `<` is written as an escape too: inside a page's
 * `<style>`, `</style>` ends the sheet even in the middle of a string.
 */
export function cssString(text: string): string {
  const inside = text.replace(/["\\]/g, "\\$&").replace(/[\u0000-\u001f<]/g, (char) => (char === "\0" ? "" : `\\${char.charCodeAt(0).toString(16)} `));
  return `"${inside}"`;
}

/** Text that a pattern matches as it is written. */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** What a colour or a list of fonts is written with: no way out of the declaration it stands in. */
const CSS_VALUE = /^[\p{L}\p{M}\p{N}\s_,'"#()./%+-]*$/u;

/** A colour or a font from a file, or `fallback` where it is missing or could be read as more than a value. */
export function cssValue<T>(value: unknown, fallback: T): string | T {
  return typeof value === "string" && CSS_VALUE.test(value) && !/url\(/i.test(value) ? value : fallback;
}

/** The longest id kept. */
const ID_LENGTH = 64;

/** 32-bit FNV-1a over the UTF-16 units, as eight hex digits. */
function mark(text: string): string {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * An id read from a file: letters, digits, `_ - . :`, 64 at most, so that it may
 * stand in markup as it is; "" when there is none. Another one has its other
 * characters written as `_` and a mark of the whole text put after it: the same
 * text always gives the same id, and two texts two ids.
 */
export function safeId(value: unknown): string {
  if (typeof value !== "string") return "";
  if (value.length <= ID_LENGTH && !/[^\w.:-]/.test(value)) return value;
  return `${value.slice(0, ID_LENGTH - 9).replace(/[^\w.:-]/g, "_")}_${mark(value)}`;
}
