/**
 * Replace, for the Find bar (Ctrl F, Ctrl R) and Find in Notes.
 *
 * DOM-free and string-based, like the sanitizer: a replacement changes
 * the document model, never just what the screen shows. Rich text is
 * replaced in its text only — tags and attributes are never touched, so
 * replacing "b" cannot break a `<b>` — and a match that runs across
 * formatting (`wor<b>ld</b>`) is still found, because the text is read
 * as the reader sees it: the pieces between tags, with entities decoded.
 * The replacement lands where the match starts; the rest of the match
 * is taken out of whichever pieces it ran into, which keeps every tag.
 *
 * In a regular expression search the replacement may use `$1`…`$99`,
 * `$<name>`, `$&` (the whole match) and `$$` (a dollar sign); otherwise
 * it is taken literally.
 */
import { compilePattern, type SearchOptions } from "./search";
import type { Block, DocPage, NoterDoc } from "./types";

export interface Replacer {
  pattern: RegExp;
  /** Expand `$1` and friends in the replacement (regex searches only). */
  expand: boolean;
}

export function compileReplacer(query: string, options: SearchOptions): Replacer | { error: string } {
  if (!query) return { error: "Nothing to find" };
  const pattern = compilePattern(query, options);
  if ("error" in pattern) return pattern;
  return { pattern, expand: options.regex };
}

/** The replacement for one match, with `$1`, `$<name>`, `$&` and `$$` filled in. */
export function expandReplacement(replacement: string, match: RegExpExecArray): string {
  return replacement.replace(/\$(\$|&|<([^>]*)>|(\d{1,2}))/g, (whole, token: string, name?: string, digits?: string) => {
    if (token === "$") return "$";
    if (token === "&") return match[0];
    if (name !== undefined) return match.groups?.[name] ?? "";
    if (digits !== undefined) {
      // `$12` with only one group is `$1` then "2", as String.replace reads it.
      const two = Number(digits);
      if (digits.length === 2 && two < match.length) return match[two] ?? "";
      const one = Number(digits[0]);
      if (one > 0 && one < match.length) return (match[one] ?? "") + digits.slice(1);
      return whole;
    }
    return whole;
  });
}

interface Found {
  start: number;
  end: number;
  text: string;
}

/**
 * Where the replacer matches in plain text, and what each match becomes.
 * Empty matches are skipped, as the finder skips them.
 */
function findAll(text: string, replacer: Replacer, replacement: string): Found[] {
  const { pattern } = replacer;
  const found: Found[] = [];
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) && found.length < 100000) {
    if (match[0].length === 0) {
      // Past the empty match by a whole character: one code unit into a surrogate pair,
      // a `u` pattern starts at the pair again and matched empty there for ever.
      pattern.lastIndex = match.index + ((text.codePointAt(match.index) ?? 0) > 0xffff ? 2 : 1);
      continue;
    }
    found.push({
      start: match.index,
      end: match.index + match[0].length,
      text: replacer.expand ? expandReplacement(replacement, match) : replacement,
    });
  }
  return found;
}

/** Keeps the chosen matches: all, or the `which`-th (counting from 0). */
function pick(found: Found[], which: number | undefined): Found[] {
  if (which === undefined) return found;
  const one = found[which];
  return one ? [one] : [];
}

export interface Replaced<T> {
  value: T;
  count: number;
}

/** Replaces in plain text: a code block, a page title. */
export function replaceInText(text: string, replacer: Replacer, replacement: string, which?: number): Replaced<string> {
  const chosen = pick(findAll(text, replacer, replacement), which);
  if (!chosen.length) return { value: text, count: 0 };
  let out = "";
  let at = 0;
  for (const match of chosen) {
    out += text.slice(at, match.start) + match.text;
    at = match.end;
  }
  return { value: out + text.slice(at), count: chosen.length };
}

/* ------------------------------------------------------------------ *
 * Rich text
 * ------------------------------------------------------------------ */

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** One run of text between tags: its source, and the characters it stands for. */
interface Piece {
  /** Index of the token in the token list. */
  token: number;
  /** The decoded characters, one entry per code unit of the decoded text. */
  chars: string;
  /** Where each decoded code unit came from in the source: [start, end). */
  source: [number, number][];
}

function decodePiece(raw: string, token: number): Piece {
  let chars = "";
  const source: [number, number][] = [];
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === "&") {
      const entity = /^&(#x[0-9a-f]+|#\d+|[a-z]+);/i.exec(raw.slice(i, i + 12));
      if (entity) {
        const code = entity[1]!;
        let value: string | undefined;
        if (code[0] === "#") {
          const number = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
          try {
            value = String.fromCodePoint(number);
          } catch {
            value = undefined;
          }
        } else value = NAMED[code.toLowerCase()];
        if (value !== undefined) {
          for (let k = 0; k < value.length; k += 1) source.push([i, i + entity[0].length]);
          chars += value;
          i += entity[0].length;
          continue;
        }
      }
    }
    source.push([i, i + 1]);
    chars += raw[i];
    i += 1;
  }
  return { token, chars, source };
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ /g, "&nbsp;");
}

/** A match in rich text, in the coordinates of its visible text (`HtmlText.text`). */
export interface HtmlMatch {
  start: number;
  end: number;
  /** What the match becomes. */
  text: string;
}

/** Rich text cut into its tags and its visible text. */
export interface HtmlText {
  tokens: string[];
  pieces: Piece[];
  /** The text as the screen shows it: the runs between tags, joined, entities decoded. */
  text: string;
}

/** Reads rich text as the screen shows it (see `replaceInHtml`). */
export function htmlText(html: string): HtmlText {
  const tokens = html.split(/(<!--[\s\S]*?-->|<[^>]*>)/);
  const pieces: Piece[] = [];
  tokens.forEach((token, index) => {
    if (index % 2 === 1 || !token) return; // a tag or comment, or nothing
    pieces.push(decodePiece(token, index));
  });
  return { tokens, pieces, text: pieces.map((piece) => piece.chars).join("") };
}

/**
 * Applies matches (in the visible text's coordinates, in order, not
 * overlapping) to rich text, touching its text only: each replacement
 * lands where its match starts, and the rest of the match is taken out
 * of whichever runs it reached into, so every tag stays.
 */
export function applyInHtml(source: HtmlText, chosen: readonly HtmlMatch[]): string {
  const tokens = [...source.tokens];
  if (!chosen.length) return tokens.join("");
  let offset = 0;
  for (const piece of source.pieces) {
    const from = offset;
    const to = offset + piece.chars.length;
    offset = to;
    const edits: { start: number; end: number; text: string }[] = [];
    for (const match of chosen) {
      if (match.end <= from || match.start >= to) {
        // A match that starts exactly at the end of an empty run is not ours.
        continue;
      }
      edits.push({
        start: Math.max(match.start, from) - from,
        end: Math.min(match.end, to) - from,
        // The replacement goes where the match starts; elsewhere it is only removed.
        text: match.start >= from ? match.text : "",
      });
    }
    if (!edits.length) continue;
    const raw = tokens[piece.token]!;
    let out = "";
    let at = 0; // in source
    for (const change of edits) {
      const sourceStart = piece.source[change.start]![0];
      const sourceEnd = piece.source[change.end - 1]![1];
      out += raw.slice(at, sourceStart) + escapeText(change.text);
      at = sourceEnd;
    }
    tokens[piece.token] = out + raw.slice(at);
  }
  return tokens.join("");
}

/** Every match of the replacer in plain text, with what each becomes (empty matches skipped). */
export function findMatches(text: string, replacer: Replacer, replacement: string): HtmlMatch[] {
  return findAll(text, replacer, replacement);
}

/**
 * Replaces in rich text, in its text only. The text is read as the
 * screen shows it (the runs between tags, joined, entities decoded), so
 * `which` counts matches the same way a find over the rendered field
 * does. Returns the new HTML and how many matches were replaced.
 */
export function replaceInHtml(html: string, replacer: Replacer, replacement: string, which?: number): Replaced<string> {
  const source = htmlText(html);
  const chosen = pick(findAll(source.text, replacer, replacement), which);
  if (!chosen.length) return { value: html, count: 0 };
  return { value: applyInHtml(source, chosen), count: chosen.length };
}

/* ------------------------------------------------------------------ *
 * The model
 * ------------------------------------------------------------------ */

/**
 * Replaces every match in one block's own words: a paragraph, heading
 * or quote (and its citation), the items of a list, the cells of a
 * table, a code block's text. Other kinds — diagrams, plans, timelines —
 * are found by search but left alone here: their words live in
 * structures that have editors of their own. Mutates the block; returns
 * how many matches were replaced.
 */
export function replaceInBlock(block: Block, replacer: Replacer, replacement: string): number {
  let count = 0;
  const html = (value: string) => {
    const result = replaceInHtml(value, replacer, replacement);
    count += result.count;
    return result.value;
  };
  switch (block.kind) {
    case "heading":
    case "paragraph":
      block.html = html(block.html);
      break;
    case "quote": {
      block.html = html(block.html);
      const cite = replaceInText(block.cite, replacer, replacement);
      block.cite = cite.value;
      count += cite.count;
      break;
    }
    case "list":
      for (const item of block.items) item.html = html(item.html);
      break;
    case "table":
      for (const row of block.rows) for (const cell of row.cells) cell.html = html(cell.html);
      break;
    case "code": {
      const result = replaceInText(block.text, replacer, replacement);
      block.text = result.value;
      count += result.count;
      break;
    }
    default:
      break;
  }
  return count;
}

/** True when `replaceInBlock` can change this kind of block. */
export function isReplaceable(block: Block): boolean {
  return ["heading", "paragraph", "quote", "list", "table", "code"].includes(block.kind);
}

/** Replaces in a page's title and every block. Mutates the page. */
export function replaceInPage(page: DocPage, replacer: Replacer, replacement: string): number {
  const title = replaceInText(page.title, replacer, replacement);
  page.title = title.value;
  let count = title.count;
  for (const block of page.blocks) count += replaceInBlock(block, replacer, replacement);
  return count;
}

/** Replaces in the given pages of a note (all of them for null). Mutates the note. */
export function replaceInDoc(
  doc: NoterDoc,
  replacer: Replacer,
  replacement: string,
  pageIds?: ReadonlySet<string> | null,
): number {
  let count = 0;
  for (const page of doc.pages) {
    if (pageIds && !pageIds.has(page.id)) continue;
    count += replaceInPage(page, replacer, replacement);
  }
  return count;
}
