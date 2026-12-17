/**
 * Line operations for the line-tools plugin (Sublime's line commands,
 * the ones text-tools does not already have). Pure string functions,
 * DOM-free, tested in lines.test.ts. Line endings (LF or CRLF) and a
 * trailing newline are kept, as in text-tools.
 */
import { mapLines } from "../text-tools/transforms";

export { mapLines };

/** A random number in [0, 1); swapped out by the tests. */
export type Random = () => number;

/** Fisher–Yates shuffle of the lines. */
export function shuffleLines(text: string, random: Random = Math.random): string {
  return mapLines(text, (lines) => {
    const out = [...lines];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  });
}

/** Joins the lines with `separator`; with the default, each line's ends are trimmed and blank lines dropped. */
export function joinLines(text: string, separator = " "): string {
  const trailing = /\r?\n$/.exec(text)?.[0] ?? "";
  const body = trailing ? text.slice(0, -trailing.length) : text;
  const lines = body.split(/\r?\n/);
  if (separator === " ") {
    return (
      lines
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ") + trailing
    );
  }
  return lines.join(separator) + trailing;
}

/** Splits every line on `separator` (not trimmed), one piece per line. */
export function splitOn(text: string, separator: string): string {
  if (!separator) throw new Error("Give a separator to split on");
  return mapLines(text, (lines) => lines.flatMap((line) => line.split(separator)));
}

/** Shortest first (stable, so equal lengths keep their order). */
export function sortByLength(text: string, descending = false): string {
  return mapLines(text, (lines) => {
    const sorted = lines.map((line, index) => ({ line, index })).sort((a, b) => a.line.length - b.line.length || a.index - b.index);
    return (descending ? sorted.reverse() : sorted).map((entry) => entry.line);
  });
}

const NUMBER = /[-+]?(?:\d+(?:[.,]\d+)*(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?/i;

/** The first number in a line ("1,234.5" counts commas as thousands), or NaN. */
export function firstNumber(line: string): number {
  const match = NUMBER.exec(line);
  return match ? Number(match[0].replace(/,/g, "")) : Number.NaN;
}

/** Sorts by the first number in each line; lines without one go last, in their order. */
export function sortNumerically(text: string, descending = false): string {
  return mapLines(text, (lines) => {
    const entries = lines.map((line, index) => ({ line, index, value: firstNumber(line) }));
    const numbered = entries.filter((entry) => !Number.isNaN(entry.value));
    const rest = entries.filter((entry) => Number.isNaN(entry.value));
    numbered.sort((a, b) => (descending ? b.value - a.value : a.value - b.value) || a.index - b.index);
    return [...numbered, ...rest].map((entry) => entry.line);
  });
}

/** Keeps the first of lines that differ only in case (and surrounding spaces). */
export function uniqueIgnoreCase(text: string): string {
  return mapLines(text, (lines) => {
    const seen = new Set<string>();
    return lines.filter((line) => {
      const key = line.trim().toLocaleLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });
}

/** Drops a line equal to the one just above it (uniq). */
export function removeAdjacentDuplicates(text: string): string {
  return mapLines(text, (lines) => lines.filter((line, index) => index === 0 || line !== lines[index - 1]));
}

export function trimTrailing(text: string): string {
  return mapLines(text, (lines) => lines.map((line) => line.replace(/[ \t\u00a0]+$/, "")));
}

/** Runs of blank lines become one blank line. */
export function collapseBlankLines(text: string): string {
  return mapLines(text, (lines) => lines.filter((line, index) => line.trim() !== "" || index === 0 || lines[index - 1]!.trim() !== ""));
}

/** "1. ", "2. " … in front of every non-blank line, padded so the text lines up. */
export function numberLines(text: string, start = 1, suffix = ". "): string {
  return mapLines(text, (lines) => {
    const count = lines.filter((line) => line.trim()).length;
    const width = String(start + count - 1).length;
    let n = start;
    return lines.map((line) => {
      if (!line.trim()) return line;
      const label = String(n++).padStart(width, " ");
      return `${label}${suffix}${line}`;
    });
  });
}

const MARKER = /^(\s*)(?:\d+[.)]\s+|[-*+•]\s+(?:\[[ xX]\]\s+)?|\(\d+\)\s+|[a-zA-Z][.)]\s+(?=\S))/;

/** Takes away list markers and line numbers ("1. ", "- ", "* [ ] ", "a) "), keeping indentation. */
export function removeLineNumbers(text: string): string {
  return mapLines(text, (lines) => lines.map((line) => line.replace(MARKER, "$1")));
}

/** Adds text before and after every non-blank line. */
export function wrapLines(text: string, prefix: string, suffix = ""): string {
  return mapLines(text, (lines) => lines.map((line) => (line.trim() ? `${prefix}${line}${suffix}` : line)));
}

/**
 * A pattern from the user: `/regex/flags` is a regular expression,
 * anything else plain text matched case-insensitively.
 */
export function linePattern(source: string): (line: string) => boolean {
  if (!source) throw new Error("Give some text or a /regular expression/ to match");
  const regex = /^\/(.+)\/([a-z]*)$/s.exec(source);
  if (regex) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(regex[1]!, regex[2]!.replace(/[gy]/g, ""));
    } catch (error) {
      throw new Error(`Not a valid regular expression: ${(error as Error).message}`);
    }
    return (line) => pattern.test(line);
  }
  const needle = source.toLocaleLowerCase();
  return (line) => line.toLocaleLowerCase().includes(needle);
}

/** Sublime's Filter Lines: keeps (or, with `keep` false, removes) the lines that match. */
export function filterLines(text: string, pattern: string, keep = true): string {
  const matches = linePattern(pattern);
  return mapLines(text, (lines) => lines.filter((line) => matches(line) === keep));
}

/** Every line twice (each copy right under its original). */
export function duplicateLines(text: string): string {
  return mapLines(text, (lines) => lines.flatMap((line) => [line, line]));
}
