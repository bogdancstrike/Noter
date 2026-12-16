/**
 * Where a piece of text occurs on a page: what Reveal (mainview/reveal.ts)
 * highlights and steps through with its "1 of N" chip.
 *
 * The page's blocks are read the way search reads them (`blockTexts` in
 * search.ts: plain text, so a link's or an @mention's text is part of
 * the sentence it sits in), and every case-insensitive occurrence of the
 * text is listed in reading order. Each occurrence says which block, a
 * TextRange inside it (`field` is the index of the block's text unit),
 * and `nth`, its place among the occurrences in that block, which is how
 * the view finds the same match in the drawn block.
 *
 * DOM-free and pure, so it is tested on its own.
 */
import type { TextRange } from "./itemref";
import { blockTexts } from "./search";
import type { Block } from "./types";

export interface Occurrence {
  blockId: string;
  range: TextRange;
  /** Its index among the occurrences inside the same block, counting from 0. */
  nth: number;
}

/**
 * The text as a person means it: `@Title` and `[[Title]]` (or
 * `[[Title|alias]]`) mean the title; spaces are collapsed.
 */
export function needleOf(text: string): string {
  let out = text.replace(/\s+/g, " ").trim();
  const wiki = /^\[\[([^\]|]*)(?:\|[^\]]*)?\]\]$/.exec(out);
  if (wiki) out = wiki[1]!.trim();
  if (out.startsWith("@") && out.length > 1) out = out.slice(1).trim();
  return out;
}

/** Every start offset of `needle` in `haystack`, case-insensitive, not overlapping. */
function indexesOf(haystack: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  const hay = haystack.toLowerCase();
  const pin = needle.toLowerCase();
  // Lower-casing can change length for a few scripts; then only the exact text is matched.
  const folded = hay.length === haystack.length && pin.length === needle.length;
  const source = folded ? hay : haystack;
  const target = folded ? pin : needle;
  for (let at = source.indexOf(target); at !== -1; at = source.indexOf(target, at + target.length)) out.push(at);
  return out;
}

/** Every occurrence of `text` in `blocks`, in reading order. Empty text finds nothing. */
export function findOccurrences(blocks: readonly Block[], text: string): Occurrence[] {
  const needle = needleOf(text);
  const out: Occurrence[] = [];
  if (!needle) return out;
  for (const block of blocks) {
    let nth = 0;
    blockTexts(block).forEach((unit, field) => {
      for (const start of indexesOf(unit, needle)) {
        out.push({ blockId: block.id, range: { field: String(field), start, end: start + needle.length }, nth });
        nth += 1;
      }
    });
  }
  return out;
}

/**
 * The text a range covers in a block, and which occurrence of that text
 * inside the block it is (so the view can find it again). Null when the
 * range no longer fits the block (it was edited since).
 */
export function textAtRange(block: Block, range: TextRange): { text: string; nth: number } | null {
  const units = blockTexts(block);
  const field = range.field === undefined ? 0 : Number(range.field);
  const unit = units[field];
  if (unit === undefined || range.start < 0 || range.end > unit.length || range.end <= range.start) return null;
  const text = unit.slice(range.start, range.end);
  let nth = 0;
  for (let at = 0; at < field; at += 1) nth += indexesOf(units[at]!, text).length;
  nth += indexesOf(unit, text).filter((start) => start < range.start).length;
  return { text, nth };
}
