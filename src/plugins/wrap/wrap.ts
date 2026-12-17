/**
 * Hard wrapping for the wrap plugin (Sublime's Wrap Paragraph at Ruler,
 * Vim's gq). Pure, DOM-free, tested in wrap.test.ts.
 *
 * Text is read as paragraphs: runs of lines that share a prefix (their
 * indentation, a "> " quote mark, or a list marker on the first line,
 * whose width the following lines hang under), split by blank lines.
 * Each paragraph is filled to the width; a word longer than the width
 * gets a line of its own and is never split. Line endings and a
 * trailing newline are kept.
 */

interface Para {
  /** The prefix of the paragraph's first line ("  - ", "> "). */
  first: string;
  /** The prefix of the lines after it ("    ", "> "). */
  rest: string;
  words: string[];
}

/** Indentation, quote marks, then an optional list marker. */
const LEAD = /^([ \t]*(?:>[ \t]?)*[ \t]*)((?:[-*+•]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

function lead(line: string): { quote: string; marker: string } {
  const match = LEAD.exec(line)!;
  return { quote: match[1]!, marker: match[2] ?? "" };
}

function split(text: string): { lines: string[]; eol: string; trailing: boolean } {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const trailing = /\r?\n$/.test(text);
  const body = trailing ? text.replace(/\r?\n$/, "") : text;
  return { lines: body.split(/\r?\n/), eol, trailing };
}

/** Groups lines into paragraphs; blank lines (and the prefix-only lines of a quote) stay as they are, as strings. */
function paragraphs(lines: string[]): (Para | string)[] {
  const out: (Para | string)[] = [];
  let current: Para | null = null;
  for (const line of lines) {
    const { quote, marker } = lead(line);
    const body = line.slice(quote.length + marker.length);
    if (!body.trim()) {
      out.push(line.trimEnd());
      current = null;
      continue;
    }
    const words = body.trim().split(/\s+/);
    // A new paragraph: after a blank, at a list marker, or where the prefix changes.
    if (!current || marker || quote.replace(/\s+$/, "") !== current.rest.replace(/\s+$/, "") || (quote.length !== current.rest.length && !current.rest.trim())) {
      current = { first: quote + marker, rest: quote + " ".repeat(marker.length), words };
      out.push(current);
    } else {
      current.words.push(...words);
    }
  }
  return out;
}

function fill(para: Para, width: number): string[] {
  const lines: string[] = [];
  let line = para.first;
  let empty = true;
  for (const word of para.words) {
    if (empty) {
      line += word;
      empty = false;
    } else if (line.length + 1 + word.length <= width) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      line = para.rest + word;
    }
  }
  lines.push(line);
  return lines;
}

/** Fills every paragraph to `width` columns. */
export function wrapText(text: string, width: number): string {
  if (!Number.isFinite(width) || width < 1) throw new Error("The width must be a number of columns, 1 or more");
  const { lines, eol, trailing } = split(text);
  const out = paragraphs(lines).flatMap((para) => (typeof para === "string" ? [para] : fill(para, width)));
  return out.join(eol) + (trailing ? eol : "");
}

/** Joins each paragraph's lines into one, keeping blank lines, list items and quote marks. */
export function unwrapText(text: string): string {
  return wrapText(text, Number.MAX_SAFE_INTEGER);
}
