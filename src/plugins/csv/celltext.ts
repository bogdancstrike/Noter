/**
 * A table cell's words as a CSV file holds them, and back: a line break
 * is a line break and every space counts. HTML shows several spaces as
 * one and none at a line's end, so there they are written `&nbsp;`, as a
 * text editor writes them. A no-break space between two words is the
 * file's own and stays one. Pure, DOM-free; tested in celltext.test.ts.
 */
import { decodeEntities, escapeHtml } from "../../shared/encode";

/** Ends a cell whose last line is empty: a line break at the very end of rich text is a placeholder, and is dropped. */
const LAST_LINE = "<b></b>";
const EDGE_SPACE = /^[ \t]|[ \t]$| (?= )/g;
/** What `cellHtml` and an editor write for a space that HTML would not show. */
const SHOWN_SPACE = /(?<=^|[ \u00a0])\u00a0|\u00a0(?=[ \u00a0]|$)/gm;
const TAG = /<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gi;

/** Text as the HTML of a cell. */
export function cellHtml(text: string): string {
  const lines = text.split(/\r\n?|\n/).map((line) => escapeHtml(line).replace(EDGE_SPACE, (space) => (space === "\t" ? "&#9;" : "&nbsp;")));
  return lines.join("<br>") + (lines.length > 1 && !lines[lines.length - 1] ? LAST_LINE : "");
}

/** The text of a cell's HTML, nothing trimmed. A paragraph pasted into the cell is a line of its own. */
export function cellText(html: string): string {
  const source = html.replace(/<br\s*\/?>((?:<\/[^>]*>)*)$/i, "$1");
  /** For each open `<span>`, whether it is a line of its own. */
  const spans: boolean[] = [];
  let out = "";
  let ended = false;
  const add = (text: string) => {
    if (!text) return;
    out += (ended ? "\n" : "") + text;
    ended = false;
  };
  let at = 0;
  for (const tag of source.matchAll(TAG)) {
    add(decodeEntities(source.slice(at, tag.index)));
    at = tag.index + tag[0].length;
    const name = tag[2]!.toLowerCase();
    if (name === "br") add("\n");
    else {
      let line = name === "div" || name === "p";
      if (name === "span") line = tag[1] ? spans.pop() ?? false : spans[spans.push(/\b(para|indent)\b/.test(tag[3]!)) - 1]!;
      if (line && out && !out.endsWith("\n")) ended = true;
    }
  }
  add(decodeEntities(source.slice(at)));
  return out.replace(SHOWN_SPACE, " ");
}

/** The text of the cell the back end made of a CSV field. */
export function readerText(html: string): string {
  return decodeEntities(html.replace(/<br>/g, "\n"));
}

/** A field as a cell shows it: at a line's edge every kind of space is a plain one, the only kind that stays there when the cell is visited. */
export function shownHtml(field: string): string {
  return cellHtml(field.replace(/\r\n?/g, "\n").replace(/^[^\S\n]+|[^\S\n]+$/gm, (spaces) => " ".repeat(spaces.length)));
}

/** The field a cell is written as, `field` being what it was read from: that very text while nobody changed the cell, else its new text with the line breaks the field had. */
export function fieldText(html: string, field: string): string {
  const text = cellText(html);
  if (text === cellText(shownHtml(field))) return field;
  return field.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text;
}
