/**
 * Changing the words of stored rich text without touching its markup:
 * what `api.document.transformPageText` (plugins) runs over every text
 * on a page, for character-level changes such as smart quotes, dashes
 * or stripping accents.
 *
 * The text between tags is decoded, handed to the transform, and
 * escaped again. Inline code (`<code>…</code>`) is left as it is.
 *
 * When the transform keeps the length (quotes, case), it is run once
 * over the whole text, so it sees the words around a bold or a link
 * ("<b>“hi</b>”" gets its closing quote right), and the result is cut
 * back at the same places. Otherwise it runs on each run of text alone.
 *
 * DOM-free, tested in htmltext.test.ts.
 */
import type { Block } from "./types";

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", "#39": "'" };

/** Decodes the entities rich text uses (named basics, decimal and hex); unknown ones stay as they are. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[name.toLowerCase()] ?? whole;
  });
}

/** Escapes text for the inside of an element. A no-break space is written `&nbsp;`, as the editor does. */
export function encodeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\u00a0/g, "&nbsp;");
}

interface Part {
  /** Markup (a tag), kept as it is. */
  tag: boolean;
  /** For text: whether it sits inside inline code. */
  frozen: boolean;
  value: string;
}

function parts(html: string): Part[] {
  const out: Part[] = [];
  let codeDepth = 0;
  for (const [index, value] of html.split(/(<[^>]*>)/).entries()) {
    if (index % 2 === 1) {
      if (/^<code\b/i.test(value)) codeDepth += 1;
      else if (/^<\/code\s*>/i.test(value)) codeDepth = Math.max(0, codeDepth - 1);
      out.push({ tag: true, frozen: true, value });
    } else if (value) {
      out.push({ tag: false, frozen: codeDepth > 0, value: decodeEntities(value) });
    }
  }
  return out;
}

/** Runs `transform` over the text of `html`, keeping tags and inline code. Returns `html` itself when nothing changed. */
export function mapHtmlText(html: string, transform: (text: string) => string): string {
  if (!html) return html;
  const all = parts(html);
  const texts = all.filter((part) => !part.tag && !part.frozen);
  if (!texts.length) return html;
  const joined = texts.map((part) => part.value).join("");
  const whole = transform(joined);
  if (whole.length === joined.length) {
    let at = 0;
    for (const part of texts) {
      const next = at + part.value.length;
      part.value = whole.slice(at, next);
      at = next;
    }
  } else {
    for (const part of texts) part.value = transform(part.value);
  }
  const out = all.map((part) => (part.tag ? part.value : encodeText(part.value))).join("");
  // Unchanged words: keep the stored markup exactly (its entity spellings too).
  const before = parts(html).map((part) => (part.tag ? part.value : encodeText(part.value))).join("");
  return out === before ? html : out;
}

/**
 * Runs `transform` over the words of one block in place: paragraphs,
 * headings, quotes, list items and table cells through `mapHtmlText`;
 * with `code`, a code block's whole text too. Other kinds are left
 * alone. True when something changed.
 */
export function transformBlockText(block: Block, transform: (text: string) => string, options: { code?: boolean } = {}): boolean {
  let changed = false;
  const html = (value: string): string => {
    const next = mapHtmlText(value, transform);
    if (next !== value) changed = true;
    return next;
  };
  switch (block.kind) {
    case "paragraph":
    case "heading":
    case "quote":
      block.html = html(block.html);
      break;
    case "list":
      for (const item of block.items) item.html = html(item.html);
      break;
    case "table":
      for (const row of block.rows) for (const cell of row.cells) cell.html = html(cell.html);
      break;
    case "code": {
      if (!options.code) break;
      const next = transform(block.text);
      if (next !== block.text) {
        block.text = next;
        changed = true;
      }
      break;
    }
    default:
      break;
  }
  return changed;
}
