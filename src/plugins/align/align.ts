/**
 * Alignment for the align plugin (Sublime's Alignment package): lines
 * up `=`, `:`, `,`, `|` or any text across the lines of the selection.
 * Pure, DOM-free, tested in align.test.ts.
 *
 * Only lines that hold the separator move; the others stay as they are.
 * Each line keeps its own indentation. Widths count code points.
 */
import { mapLines } from "../text-tools/transforms";

const width = (text: string) => [...text].length;
const pad = (text: string, size: number) => text + " ".repeat(Math.max(0, size - width(text)));

/** An assignment or comparison operator: =, ==, ===, !=, +=, -=, :=, =>, <=, ??=, **= … */
const ASSIGNMENT = /(?:\*\*|\?\?|<<|>>>?|&&|\|\||[-+*/%&|^.:!<>?])?={1,3}>?/;

/**
 * Lines up the first assignment operator of each line, the operators
 * right-aligned so their `=` share a column: `a  += 1` over `bb  = 2`.
 */
export function alignAssignments(text: string): string {
  return mapLines(text, (lines) => {
    const parts = lines.map((line) => {
      const match = ASSIGNMENT.exec(line);
      if (!match || !line.slice(0, match.index).trim()) return null;
      return { left: line.slice(0, match.index).trimEnd(), op: match[0], right: line.slice(match.index + match[0].length).trimStart() };
    });
    const leftWidth = Math.max(0, ...parts.map((part) => (part ? width(part.left) : 0)));
    const opWidth = Math.max(0, ...parts.map((part) => (part ? part.op.length : 0)));
    return lines.map((line, index) => {
      const part = parts[index];
      if (!part) return line;
      const op = " ".repeat(opWidth - part.op.length) + part.op;
      return `${pad(part.left, leftWidth)} ${op}${part.right ? ` ${part.right}` : ""}`;
    });
  });
}

export interface AlignOptions {
  /** Keep the separator against the text before it (`key:   value`) rather than lining up the separator itself (`key   : value`). */
  attach?: boolean;
}

/** Lines up the first `separator` of each line. */
export function alignOn(text: string, separator: string, options: AlignOptions = {}): string {
  if (!separator) throw new Error("Give some text to align on");
  return mapLines(text, (lines) => {
    const parts = lines.map((line) => {
      const at = line.indexOf(separator);
      if (at === -1) return null;
      return { left: line.slice(0, at).trimEnd(), right: line.slice(at + separator.length).trimStart() };
    });
    const leftWidth = Math.max(0, ...parts.map((part) => (part ? width(part.left) + (options.attach ? width(separator) : 0) : 0)));
    return lines.map((line, index) => {
      const part = parts[index];
      if (!part) return line;
      const right = part.right ? ` ${part.right}` : "";
      if (options.attach) return (pad(part.left + separator, leftWidth) + right).trimEnd();
      return `${pad(part.left, leftWidth)} ${separator}${right}`;
    });
  });
}

/** Splits every line on every `separator` and pads the columns (CSV, `|` tables). */
export function alignAll(text: string, separator: string, options: AlignOptions = {}): string {
  if (!separator) throw new Error("Give some text to align on");
  return mapLines(text, (lines) => {
    const rows = lines.map((line) => {
      if (!line.includes(separator)) return null;
      const indent = /^[ \t]*/.exec(line)![0];
      return { indent, cells: line.slice(indent.length).split(separator).map((cell) => cell.trim()) };
    });
    const widths: number[] = [];
    for (const row of rows) row?.cells.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, width(cell))));
    return lines.map((line, index) => {
      const row = rows[index];
      if (!row) return line;
      const last = row.cells.length - 1;
      let out: string;
      if (options.attach) {
        out = row.cells.map((cell, i) => (i < last ? pad(cell + separator, widths[i]! + width(separator)) : cell)).join(" ");
      } else {
        out = row.cells.map((cell, i) => (i < last ? pad(cell, widths[i]!) : cell)).join(` ${separator} `);
        if (widths[0] === 0) out = out.slice(1);
      }
      return row.indent + out.trimEnd();
    });
  });
}
