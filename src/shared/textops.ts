/**
 * Text operations behind the Sublime-style Edit menu that the text
 * tools do not have already: swapping case, HTML/XML tags (the tag to
 * close, the pair around a selection), and putting several selections
 * in another order. Pure and DOM-free; tested in textops.test.ts.
 */

/** "Hello World" → "hELLO wORLD". */
export function swapCase(text: string): string {
  let out = "";
  for (const ch of text) {
    const upper = ch.toUpperCase();
    out += ch === upper ? ch.toLowerCase() : upper;
  }
  return out;
}

/** Elements HTML never closes. */
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

interface Tag {
  name: string;
  from: number;
  to: number;
  closing: boolean;
}

/** Every start and end tag in `text`, in order; comments, self-closing and void tags left out. */
function tags(text: string): Tag[] {
  const found: Tag[] = [];
  const pattern = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (!match[2]) continue;
    const name = match[2];
    if (match[4] === "/" || (!match[1] && VOID.has(name.toLowerCase()))) continue;
    found.push({ name, from: match.index, to: match.index + match[0].length, closing: match[1] === "/" });
  }
  return found;
}

/** The innermost tag still open at `pos` (what Sublime's Close Tag closes), or null. */
export function tagToClose(text: string, pos: number): string | null {
  const open: string[] = [];
  for (const tag of tags(text.slice(0, pos))) {
    if (!tag.closing) open.push(tag.name);
    else {
      const at = open.lastIndexOf(tag.name);
      if (at !== -1) open.length = at;
    }
  }
  return open.at(-1) ?? null;
}

export interface TagPair {
  /** The start tag's span. */
  openFrom: number;
  openTo: number;
  /** The end tag's span. */
  closeFrom: number;
  closeTo: number;
}

/** Every start tag matched with its end tag. */
export function tagPairs(text: string): TagPair[] {
  const pairs: TagPair[] = [];
  const stack: Tag[] = [];
  for (const tag of tags(text)) {
    if (!tag.closing) {
      stack.push(tag);
      continue;
    }
    const at = stack.map((entry) => entry.name).lastIndexOf(tag.name);
    if (at === -1) continue;
    const open = stack[at]!;
    stack.length = at;
    pairs.push({ openFrom: open.from, openTo: open.to, closeFrom: tag.from, closeTo: tag.to });
  }
  return pairs;
}

/**
 * Sublime's Expand Selection to Tag: the contents of the innermost pair
 * around the selection, or the whole pair when the contents are already
 * selected. Null when no tag holds it.
 */
export function expandToTag(text: string, from: number, to: number): { from: number; to: number } | null {
  let best: { from: number; to: number } | null = null;
  for (const pair of tagPairs(text)) {
    const candidates = [
      { from: pair.openTo, to: pair.closeFrom },
      { from: pair.openFrom, to: pair.closeTo },
    ];
    for (const range of candidates) {
      const holds = range.from <= from && range.to >= to && (range.from < from || range.to > to);
      if (holds && (!best || range.to - range.from < best.to - best.from)) best = range;
    }
  }
  return best;
}

export type Permutation = "sort" | "sort-case" | "reverse" | "unique" | "shuffle";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * Several selections' texts in another order (Permute Selections): the
 * same number back, so each goes where one of them was. "unique" blanks
 * a repeated one rather than dropping it.
 */
export function permute(texts: readonly string[], how: Permutation, random: () => number = Math.random): string[] {
  switch (how) {
    case "sort":
      return [...texts].sort((a, b) => collator.compare(a, b));
    case "sort-case":
      return [...texts].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    case "reverse":
      return [...texts].reverse();
    case "unique": {
      const seen = new Set<string>();
      return texts.map((text) => (seen.has(text) ? "" : (seen.add(text), text)));
    }
    case "shuffle": {
      const out = [...texts];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out;
    }
  }
}

/** Only web and mail addresses go to the system's opener: never a file or a program. */
export function isWebAddress(url: string): boolean {
  return /^(https?:\/\/[^\s]+|mailto:[^\s]+)$/i.test(url.trim());
}
