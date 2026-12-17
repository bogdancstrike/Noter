/**
 * Indentation for the indentation plugin (Sublime's Convert Indentation,
 * Reindent): tabs and spaces, changing the indent size, removing the
 * common indentation. Pure, DOM-free, tested in indent.test.ts. Line
 * endings and a trailing newline are kept.
 */
import { mapLines } from "../text-tools/transforms";

function checkWidth(width: number): void {
  if (!Number.isInteger(width) || width < 1 || width > 16) throw new Error("The tab width must be a whole number from 1 to 16");
}

/** Tabs to spaces, with tab stops every `width` columns (so a tab after text lines up as an editor shows it). */
export function tabsToSpaces(text: string, width = 4): string {
  checkWidth(width);
  return mapLines(text, (lines) =>
    lines.map((line) => {
      let out = "";
      for (const ch of line) {
        if (ch === "\t") out += " ".repeat(width - (out.length % width));
        else out += ch;
      }
      return out;
    }),
  );
}

/** Leading spaces to tabs, `width` spaces a tab; spaces left over (less than a tab) stay. Text after the indentation is not touched. */
export function spacesToTabs(text: string, width = 4): string {
  checkWidth(width);
  return mapLines(text, (lines) =>
    lines.map((line) => {
      const indent = /^[ \t]*/.exec(line)![0];
      const columns = [...indent].reduce((col, ch) => (ch === "\t" ? col + width - (col % width) : col + 1), 0);
      return "\t".repeat(Math.floor(columns / width)) + " ".repeat(columns % width) + line.slice(indent.length);
    }),
  );
}

/** Changes the indent size: each `from` spaces of leading indentation become `to` spaces (tabs count as one level). */
export function reindent(text: string, from: number, to: number): string {
  checkWidth(from);
  checkWidth(to);
  return mapLines(text, (lines) =>
    lines.map((line) => {
      const indent = /^[ \t]*/.exec(line)![0];
      const columns = [...indent].reduce((col, ch) => (ch === "\t" ? col + from : col + 1), 0);
      const levels = Math.floor(columns / from);
      return " ".repeat(levels * to + (columns % from)) + line.slice(indent.length);
    }),
  );
}

/** Removes the indentation every non-blank line shares (Python's textwrap.dedent). */
export function dedent(text: string): string {
  return mapLines(text, (lines) => {
    const indents = lines.filter((line) => line.trim()).map((line) => /^[ \t]*/.exec(line)![0]);
    if (!indents.length) return lines.map((line) => (line.trim() ? line : ""));
    let common = indents[0]!;
    for (const indent of indents) {
      let n = 0;
      while (n < common.length && n < indent.length && common[n] === indent[n]) n++;
      common = common.slice(0, n);
    }
    return lines.map((line) => (line.trim() ? line.slice(common.length) : line.replace(/^[ \t]+$/, "")));
  });
}

/** Adds one level (`unit`, e.g. two spaces or a tab) in front of every non-blank line. */
export function indentLines(text: string, unit = "  "): string {
  return mapLines(text, (lines) => lines.map((line) => (line.trim() ? unit + line : line)));
}

/** Takes one level off: a tab, or up to `width` spaces. */
export function outdentLines(text: string, width = 2): string {
  checkWidth(width);
  const pattern = new RegExp(`^(?:\\t| {1,${width}})`);
  return mapLines(text, (lines) => lines.map((line) => line.replace(pattern, "")));
}
