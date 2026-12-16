/**
 * Text transforms for the text-tools plugin. Pure string functions,
 * DOM-free, tested in transforms.test.ts.
 *
 * Line operations keep a trailing newline if the text had one, so
 * sorting a selection that ends at a line break does not swallow it.
 */

function splitLines(text: string): { lines: string[]; eol: string; trailing: boolean } {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const trailing = text.endsWith("\n");
  const body = trailing ? text.slice(0, text.endsWith("\r\n") ? -2 : -1) : text;
  return { lines: body.split(/\r?\n/), eol, trailing };
}

function joinLines(lines: string[], eol: string, trailing: boolean): string {
  return lines.join(eol) + (trailing ? eol : "");
}

/** Applies `fn` to the lines of `text`, keeping its line endings. */
export function mapLines(text: string, fn: (lines: string[]) => string[]): string {
  const { lines, eol, trailing } = splitLines(text);
  return joinLines(fn(lines), eol, trailing);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export interface SortOptions {
  descending?: boolean;
  /** Compare as written ("B" before "a"); the default is natural, case-insensitive order. */
  caseSensitive?: boolean;
}

/** Sorts lines in natural order: "item 2" before "item 10", case ignored. */
export function sortLines(text: string, options: SortOptions = {}): string {
  return mapLines(text, (lines) => {
    const sorted = [...lines].sort((a, b) =>
      options.caseSensitive ? (a < b ? -1 : a > b ? 1 : 0) : collator.compare(a, b),
    );
    return options.descending ? sorted.reverse() : sorted;
  });
}

/** Drops repeated lines, keeping the first of each. */
export function uniqueLines(text: string, caseSensitive = true): string {
  return mapLines(text, (lines) => {
    const seen = new Set<string>();
    return lines.filter((line) => {
      const key = caseSensitive ? line : line.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });
}

export function reverseLines(text: string): string {
  return mapLines(text, (lines) => [...lines].reverse());
}

/** Reverses the characters (by code point, so emoji survive). */
export function reverseText(text: string): string {
  return [...text].reverse().join("");
}

/** Trims every line's ends and drops trailing blank lines. */
export function trimLines(text: string): string {
  return mapLines(text, (lines) => lines.map((line) => line.trim()));
}

export function removeBlankLines(text: string): string {
  return mapLines(text, (lines) => lines.filter((line) => line.trim() !== ""));
}

export function upperCase(text: string): string {
  return text.toUpperCase();
}

export function lowerCase(text: string): string {
  return text.toLowerCase();
}

const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "nor", "of", "on", "or", "the", "to", "up", "via", "vs"]);

/** Title Case, leaving short joining words small except first and last. */
export function titleCase(text: string): string {
  return mapLines(text, (lines) =>
    lines.map((line) => {
      const parts = line.split(/(\s+)/);
      const words = parts.filter((part) => part.trim());
      let index = 0;
      return parts
        .map((part) => {
          if (!part.trim()) return part;
          const first = index === 0;
          const last = index === words.length - 1;
          index += 1;
          const lower = part.toLowerCase();
          if (!first && !last && SMALL_WORDS.has(lower)) return lower;
          return lower.replace(/^(\P{L}*)(\p{L})/u, (_all, lead: string, letter: string) => lead + letter.toUpperCase());
        })
        .join("");
    }),
  );
}

/** "Sentence case. Like this." */
export function sentenceCase(text: string): string {
  return text.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_all, lead: string, letter: string) => lead + letter.toUpperCase());
}

/**
 * The words of an identifier or phrase: "parseHTTPResponse code_v2" →
 * ["parse", "HTTP", "Response", "code", "v2"].
 */
export function identifierWords(text: string): string[] {
  return text
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function perLine(text: string, fn: (words: string[]) => string): string {
  return mapLines(text, (lines) => lines.map((line) => (line.trim() ? fn(identifierWords(line)) : line)));
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

export function camelCase(text: string): string {
  return perLine(text, (words) => words.map((word, i) => (i === 0 ? word.toLowerCase() : cap(word))).join(""));
}

export function pascalCase(text: string): string {
  return perLine(text, (words) => words.map(cap).join(""));
}

export function snakeCase(text: string): string {
  return perLine(text, (words) => words.map((word) => word.toLowerCase()).join("_"));
}

export function constantCase(text: string): string {
  return perLine(text, (words) => words.map((word) => word.toUpperCase()).join("_"));
}

export function kebabCase(text: string): string {
  return perLine(text, (words) => words.map((word) => word.toLowerCase()).join("-"));
}

/** A URL-safe slug: accents dropped, lower case, hyphens between words. */
export function slugify(text: string): string {
  return mapLines(text, (lines) =>
    lines.map((line) =>
      line
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    ),
  );
}
