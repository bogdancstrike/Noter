/** A pipe table's lines in Markdown. In Rust: native/src/markdown/table.rs. */
import { Ahead, runLength } from "./mdscan";

/** `| --- | :-: |`: the line under a table's head. It has at least one cell of dashes; the outer pipes may be left out. */
export function isTableRule(line: string): boolean {
  const cells = line.trim().split("|").map((cell) => cell.trim());
  if (cells.length > 1 && !cells[0]) cells.shift();
  if (cells.length > 1 && !cells[cells.length - 1]) cells.pop();
  return cells.every((cell) => /^:?-+:?$/.test(cell));
}

/**
 * The cells of a row. A pipe in a code span or a `[[link|label]]` parts
 * nothing; a backtick or a `[[` that is never closed is only text.
 */
export function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const ahead = new Ahead(text);
  const cells: string[] = [];
  let current = "";
  let at = 0;
  const take = (end: number) => {
    current += text.slice(at, end);
    at = end;
  };
  while (at < text.length) {
    const c = text[at]!;
    if (c === "\\") {
      // An escaped pipe, backtick or backslash; before a pipe, a backslash is always the pipe's.
      const next = text[at + 1];
      take(at + (next === "|" || next === "`" || (next === "\\" && text[at + 2] !== "|") ? 2 : 1));
    } else if (c === "`") {
      const length = runLength(text, at);
      const close = ahead.closingTicks(length, at + length);
      take(close === -1 ? at + length : close + length);
    } else if (text.startsWith("[[", at) && ahead.next("]]", at + 2) !== -1) {
      const end = ahead.next("]]", at + 2) + 2;
      // Inside a wiki link `\|` is Obsidian's way to write its bar in a table.
      current += text.slice(at, end).replace(/\\\|/g, "|");
      at = end;
    } else if (c === "|") {
      cells.push(current.trim());
      current = "";
      at += 1;
    } else take(at + 1);
  }
  cells.push(current.trim());
  return cells;
}
