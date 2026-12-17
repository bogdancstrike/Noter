/**
 * Markdown text tools for the markdown-text plugin (Obsidian's Advanced
 * Tables formatter, Sublime's MarkdownEditing): tables, lists, task
 * boxes, headings and stripping formatting, on Markdown written as text
 * (a code block, a plain field, a pasted note). Pure, DOM-free, tested
 * in markdown.test.ts. Line endings and a trailing newline are kept.
 */
import { mapLines } from "../text-tools/transforms";

const width = (text: string) => [...text].length;

/* ---------- tables ---------- */

type Align = "none" | "left" | "center" | "right";

const DELIMITER_CELL = /^:?-+:?$/;

/** The cells of a table row: outer pipes dropped, split on pipes that are not escaped (`\|`). */
export function tableCells(line: string): string[] {
  let body = line.trim();
  if (body.startsWith("|")) body = body.slice(1);
  if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
  return body.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

function isRow(line: string): boolean {
  return /(?<!\\)\|/.test(line);
}

function isDelimiterRow(line: string): boolean {
  return isRow(line) && tableCells(line).every((cell) => DELIMITER_CELL.test(cell));
}

function alignOf(cell: string): Align {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : "none";
}

function padCell(cell: string, size: number, align: Align): string {
  const gap = size - width(cell);
  if (align === "right") return " ".repeat(gap) + cell;
  if (align === "center") return " ".repeat(Math.floor(gap / 2)) + cell + " ".repeat(Math.ceil(gap / 2));
  return cell + " ".repeat(gap);
}

function delimiter(size: number, align: Align): string {
  if (align === "center") return `:${"-".repeat(size - 2)}:`;
  if (align === "right") return `${"-".repeat(size - 1)}:`;
  if (align === "left") return `:${"-".repeat(size - 1)}`;
  return "-".repeat(size);
}

function formatOne(lines: string[]): string[] {
  const indent = /^[ \t]*/.exec(lines[0]!)![0];
  const rows = lines.map(tableCells);
  const columns = Math.max(...rows.map((row) => row.length));
  const aligns: Align[] = Array.from({ length: columns }, (_, i) => alignOf(rows[1]![i] ?? ""));
  const widths = Array.from({ length: columns }, (_, i) =>
    Math.max(3, ...rows.map((row, r) => (r === 1 ? 0 : width(row[i] ?? "")))),
  );
  return rows.map((row, r) => {
    const cells = Array.from({ length: columns }, (_, i) =>
      r === 1 ? delimiter(widths[i]!, aligns[i]!) : padCell(row[i] ?? "", widths[i]!, aligns[i]!),
    );
    return `${indent}| ${cells.join(" | ")} |`;
  });
}

/**
 * Formats every Markdown table in the text: pipes lined up, cells
 * padded (and aligned as the `:--:` row says), missing cells added.
 * Throws when there is no table.
 */
export function formatTables(text: string): string {
  let found = false;
  const out = mapLines(text, (lines) => {
    const result: string[] = [];
    let i = 0;
    while (i < lines.length) {
      if (isRow(lines[i]!) && i + 1 < lines.length && isDelimiterRow(lines[i + 1]!)) {
        let end = i + 2;
        while (end < lines.length && isRow(lines[end]!)) end++;
        result.push(...formatOne(lines.slice(i, end)));
        found = true;
        i = end;
      } else {
        result.push(lines[i]!);
        i++;
      }
    }
    return result;
  });
  if (!found) throw new Error("No Markdown table here (a header row, then a |---| row)");
  return out;
}

/* ---------- lists ---------- */

const ITEM = /^([ \t]*)([-*+]|\d+[.)])([ \t]+)(\[[ xX]\][ \t]+)?(.*)$/;

interface Item {
  indent: string;
  marker: string;
  space: string;
  box: string;
  text: string;
}

function item(line: string): Item | null {
  const match = ITEM.exec(line);
  if (!match) return null;
  return { indent: match[1]!, marker: match[2]!, space: match[3]!, box: match[4] ?? "", text: match[5]! };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Sorts the top-level items of a list in natural order; each item keeps the lines indented under it. Markers keep their places, so numbers still count up. */
export function sortList(text: string, descending = false): string {
  return mapLines(text, (lines) => {
    const items = lines.map(item);
    const levels = items.filter((entry): entry is Item => !!entry).map((entry) => entry.indent.length);
    if (!levels.length) throw new Error("No list items here (lines starting with -, * or 1.)");
    const top = Math.min(...levels);
    const head: string[] = [];
    const groups: { key: string; lines: string[] }[] = [];
    lines.forEach((line, index) => {
      const entry = items[index];
      if (entry && entry.indent.length === top) groups.push({ key: entry.text, lines: [line] });
      else if (groups.length) groups[groups.length - 1]!.lines.push(line);
      else head.push(line);
    });
    // Blank lines at the end of the last item stay at the end.
    const tail: string[] = [];
    const last = groups[groups.length - 1]!.lines;
    while (last.length > 1 && !last[last.length - 1]!.trim()) tail.unshift(last.pop()!);
    // Markers stay where they were, so "1. 2. 3." still counts up after the sort.
    const markers = groups.map((group) => item(group.lines[0]!)!.marker);
    groups.sort((a, b) => collator.compare(a.key, b.key) * (descending ? -1 : 1));
    groups.forEach((group, index) => {
      const entry = item(group.lines[0]!)!;
      group.lines[0] = `${entry.indent}${markers[index]}${entry.space}${entry.box}${entry.text}`;
    });
    return [...head, ...groups.flatMap((group) => group.lines), ...tail];
  });
}

/** Ticks an open task, opens a ticked one, and gives a box to a bullet (or a plain line) that has none. */
export function toggleTasks(text: string): string {
  return mapLines(text, (lines) =>
    lines.map((line) => {
      if (!line.trim()) return line;
      const entry = item(line);
      if (!entry) {
        const indent = /^[ \t]*/.exec(line)![0];
        return `${indent}- [ ] ${line.slice(indent.length)}`;
      }
      const box = !entry.box ? "[ ] " : /\[ \]/.test(entry.box) ? "[x] " : "[ ] ";
      return `${entry.indent}${entry.marker}${entry.space}${box}${entry.text}`;
    }),
  );
}

/** Renumbers ordered items: each level counts on from its first item's number; going back out resumes the outer count. */
function renumberLines(lines: string[]): string[] {
  const counters = new Map<number, number>();
  return lines.map((line) => {
    const entry = item(line);
    if (!entry) {
      if (line.trim() && !/^[ \t]/.test(line)) counters.clear();
      return line;
    }
    const level = entry.indent.length;
    for (const key of [...counters.keys()]) if (key > level) counters.delete(key);
    const ordered = /^(\d+)([.)])$/.exec(entry.marker);
    if (!ordered) {
      counters.delete(level);
      return line;
    }
    const next = counters.has(level) ? counters.get(level)! + 1 : Number(ordered[1]);
    counters.set(level, next);
    return `${entry.indent}${next}${ordered[2]}${entry.space}${entry.box}${entry.text}`;
  });
}

export function renumberList(text: string): string {
  return mapLines(text, renumberLines);
}

/** "- a" → "1. a", counting each level on its own. */
export function bulletsToNumbered(text: string): string {
  return mapLines(text, (lines) =>
    renumberLines(
      lines.map((line) => {
        const entry = item(line);
        return entry && !/\d/.test(entry.marker) ? `${entry.indent}1.${entry.space}${entry.box}${entry.text}` : line;
      }),
    ),
  );
}

/** "1. a" → "- a". */
export function numberedToBullets(text: string, bullet = "-"): string {
  return mapLines(text, (lines) =>
    lines.map((line) => {
      const entry = item(line);
      return entry && /\d/.test(entry.marker) ? `${entry.indent}${bullet}${entry.space}${entry.box}${entry.text}` : line;
    }),
  );
}

/* ---------- headings ---------- */

/** Applies `fn` to lines outside fenced code blocks. */
function outsideFences(text: string, fn: (line: string) => string): string {
  return mapLines(text, (lines) => {
    let fence: string | null = null;
    return lines.map((line) => {
      const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
      if (mark && (!fence || mark.startsWith(fence))) {
        fence = fence ? null : mark;
        return line;
      }
      return fence ? line : fn(line);
    });
  });
}

/** Moves every heading one level: `by` -1 makes `##` a `#`, +1 makes it `###`. Bounded to 1–6; other lines stay. */
export function shiftHeadings(text: string, by: number): string {
  return outsideFences(text, (line) => {
    const match = /^(#{1,6})(\s+.*|)$/.exec(line);
    if (!match) return line;
    const level = Math.max(1, Math.min(6, match[1]!.length + by));
    return "#".repeat(level) + match[2]!;
  });
}

/* ---------- stripping ---------- */

/** Markdown to plain words: headings, quotes, emphasis, code spans, links, images and wiki links. List markers stay. */
export function stripMarkdown(text: string): string {
  return outsideFences(text, (line) =>
    line
      .replace(/^(\s*)#{1,6}\s+/, "$1")
      .replace(/^(\s*)(?:>\s?)+/, "$1")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
      .replace(/(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])/g, "$1")
      .replace(/(?<![\w_])_(?=\S)(.+?)(?<=\S)_(?![\w_])/g, "$1")
      .replace(/~~(.+?)~~/g, "$1")
      .replace(/==(.+?)==/g, "$1"),
  );
}
