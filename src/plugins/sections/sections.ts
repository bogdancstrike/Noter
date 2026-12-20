/**
 * A section is a heading and the blocks under it, up to the next heading
 * of its level or above. These work on a page's block list and return a
 * new list (or null when there is nothing to do).
 */
import { plainText } from "../../shared/richtext";
import type { Block } from "../../shared/types";

export interface Section {
  /** The heading's index. */
  start: number;
  /** One past the section's last block. */
  end: number;
  level: number;
}

function levelAt(blocks: Block[], index: number): number | null {
  const block = blocks[index];
  return block?.kind === "heading" ? block.level : null;
}

/** The section starting at the heading at `start`. */
function sectionFrom(blocks: Block[], start: number): Section {
  const level = levelAt(blocks, start)!;
  let end = start + 1;
  while (end < blocks.length && (levelAt(blocks, end) ?? Infinity) > level) end += 1;
  return { start, end, level };
}

/** The section the block at `index` is in (its heading, or the nearest above); null before any heading. */
export function sectionAt(blocks: Block[], index: number): Section | null {
  for (let i = Math.min(index, blocks.length - 1); i >= 0; i -= 1) if (levelAt(blocks, i) !== null) return sectionFrom(blocks, i);
  return null;
}

/** The section of the same level just before or after, inside the same parent; null at an edge. */
export function sibling(blocks: Block[], section: Section, way: -1 | 1): Section | null {
  if (way === 1) {
    return levelAt(blocks, section.end) === section.level ? sectionFrom(blocks, section.end) : null;
  }
  for (let i = section.start - 1; i >= 0; i -= 1) {
    const level = levelAt(blocks, i);
    if (level === null) continue;
    if (level < section.level) return null;
    if (level === section.level) return sectionFrom(blocks, i);
  }
  return null;
}

/** Swaps the section at `index` with its neighbour. */
export function moveSection(blocks: Block[], index: number, way: -1 | 1): Block[] | null {
  const here = sectionAt(blocks, index);
  if (!here) return null;
  const other = sibling(blocks, here, way);
  if (!other) return null;
  const [first, second] = way === 1 ? [here, other] : [other, here];
  return [...blocks.slice(0, first.start), ...blocks.slice(second.start, second.end), ...blocks.slice(first.start, first.end), ...blocks.slice(second.end)];
}

/**
 * Sorts the sections of the same level as the one at `index`, within
 * its parent section (or the page), by their headings' words; numbers
 * in order. Null when there is nothing to sort or it is sorted already.
 */
export function sortSections(blocks: Block[], index: number, descending = false): Block[] | null {
  const here = sectionAt(blocks, index);
  if (!here) return null;
  let first = here;
  for (let prev = sibling(blocks, first, -1); prev; prev = sibling(blocks, prev, -1)) first = prev;
  const run: Section[] = [first];
  for (let next = sibling(blocks, first, 1); next; next = sibling(blocks, next, 1)) run.push(next);
  if (run.length < 2) return null;
  const title = (section: Section) => plainText((blocks[section.start] as { html: string }).html).trim();
  const sorted = [...run].sort((a, b) => title(a).localeCompare(title(b), undefined, { numeric: true, sensitivity: "base" }) * (descending ? -1 : 1));
  if (sorted.every((section, i) => section === run[i])) return null;
  const last = run.at(-1)!;
  return [...blocks.slice(0, first.start), ...sorted.flatMap((section) => blocks.slice(section.start, section.end)), ...blocks.slice(last.end)];
}

/** The blocks of the section at `index`, and the list without them. */
export function cutSection(blocks: Block[], index: number): { section: Block[]; rest: Block[] } | null {
  const here = sectionAt(blocks, index);
  if (!here) return null;
  return { section: blocks.slice(here.start, here.end), rest: [...blocks.slice(0, here.start), ...blocks.slice(here.end)] };
}
