/**
 * Text put into another language, and read back: HTML, XML, CSS, patterns and ids.
 *
 * The one place these rules live in the window's code; the back end's are in
 * `native/src/encode.rs`. Both run the cases of `test/fixtures/encode-cases.json`.
 * It imports nothing, so everything may import it.
 */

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

const NAMED: Record<string, string> = {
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
};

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

/** The longest id kept. */
const ID_LENGTH = 64;

/**
 * An id read from a file: letters, digits, `_ - . :` (any other character
 * becomes `_`), 64 at most; "" when there is none. It may then stand in markup
 * as it is, and the same text always gives the same id, so what names it still does.
 */
export function safeId(value: unknown): string {
  if (typeof value !== "string") return "";
  return /[^\w.:-]/.test(value) ? value.slice(0, ID_LENGTH).replace(/[^\w.:-]/g, "_") : value.slice(0, ID_LENGTH);
}
