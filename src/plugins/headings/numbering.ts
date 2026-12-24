/**
 * Which headings start with their number in the outline ("2.1 Scope") and
 * which with a number that is part of what they say ("1.5 million users").
 * Only a number that fits the outline is taken for one: a number too many
 * is seen and deleted, a word taken away is not. Tested in plugin.test.ts.
 */
import type { HeadingBlock } from "../../shared/types";

/** A number at the start of a heading: "2.1 ", "3. ", "3 ". */
const NUMBERED = /^(\s*)([1-9]\d*(?:\.[1-9]\d*)*)\.?(?:\s|&nbsp;)+/;
/** A number past this is a year or an amount, not a heading's place. */
const HIGHEST = 99;

export const withoutNumber = (html: string) => html.replace(NUMBERED, "$1");

interface Entry {
  block: HeadingBlock;
  /** The number it has by its place, and the one it starts with. */
  place: string;
  written: string | null;
  /** The heading it is under, and the one before it there. */
  parent: Entry | null;
  before: Entry | null;
}

/** Each heading's number by its place: 1, 1.1, 1.1.1; the shallowest level used is the first. */
export function placesOf(all: HeadingBlock[]): string[] {
  const top = Math.min(...all.map((block) => block.level));
  const counters = [0, 0, 0];
  return all.map((block) => {
    const depth = block.level - top;
    counters[depth]! += 1;
    counters.fill(0, depth + 1);
    return counters.slice(0, depth + 1).map((n) => Math.max(n, 1)).join(".");
  });
}

function entriesOf(all: HeadingBlock[]): Entry[] {
  const places = placesOf(all);
  /** The last heading of each level that is still open. */
  const open: Entry[] = [];
  return all.map((block, i) => {
    const written = NUMBERED.exec(block.html)?.[2] ?? null;
    const before = open.find((entry) => entry.block.level === block.level) ?? null;
    while (open.length && open[open.length - 1]!.block.level >= block.level) open.pop();
    const entry: Entry = { block, place: places[i]!, written, parent: open[open.length - 1] ?? null, before };
    open.push(entry);
    return entry;
  });
}

const lastOf = (label: string) => Number(label.slice(label.lastIndexOf(".") + 1));
const headOf = (label: string) => label.slice(0, Math.max(0, label.lastIndexOf(".")));

/** Of headings numbered from the same start, those that follow each other: 1 and 2, or three in a row where the first is gone. */
function inSequence(group: Entry[]): Entry[] {
  const byNumber = new Map<number, Entry>();
  for (const entry of group) {
    const n = lastOf(entry.written!);
    if (n <= HIGHEST && !byNumber.has(n)) byNumber.set(n, entry);
  }
  const found: Entry[] = [];
  let run: Entry[] = [];
  for (const n of [...byNumber.keys()].sort((a, b) => a - b)) {
    if (!byNumber.has(n - 1)) run = [];
    run.push(byNumber.get(n)!);
    if (byNumber.has(n + 1)) continue;
    if (run.length > 2 || (run.length === 2 && byNumber.has(1))) found.push(...run);
  }
  return found;
}

/** The headings whose first number is their place in the outline. */
export function numberedAmong(all: HeadingBlock[]): Set<HeadingBlock> {
  const entries = entriesOf(all);
  const found = new Set<Entry>();
  // Where it stands: the first there, or right after one that is numbered.
  for (const entry of entries) {
    const { place, written, parent, before } = entry;
    if (written === place && (!parent || found.has(parent)) && (lastOf(place) === 1 || (before && found.has(before)))) found.add(entry);
  }
  // Added to, taken from or moved about since: they still count on from each other.
  for (const level of [1, 2, 3]) {
    const peers = entries.filter((entry) => entry.block.level === level);
    const groups = new Map<unknown, Entry[]>();
    for (const entry of peers) {
      if (!entry.written) continue;
      const own = entry.written.split(".").length;
      const full = own > 1 && own === entry.place.split(".").length;
      // "2.1" under a heading that is 2, wherever it is now; "1" and "2" count within their section.
      const known = full && entries.some((other) => found.has(other) && other.written === headOf(entry.written!));
      if (!known && own > 1) continue;
      // The first of its section, which moved with it.
      if (known && !entry.before && entry.written === `${entry.parent?.written}.1`) found.add(entry);
      const key = full ? headOf(entry.written) : entry.parent;
      groups.set(key, [...(groups.get(key) ?? []), entry]);
    }
    for (const [key, group] of groups) {
      const beside = typeof key === "string" ? 0 : peers.filter((entry) => entry.parent === key).length;
      if (group.length * 2 > beside) for (const entry of inSequence(group)) found.add(entry);
    }
  }
  return new Set([...found].map((entry) => entry.block));
}
