/**
 * Line and word diffs for the Compare plugin, a unified diff (as
 * `diff -u` writes it), and the text of a block or a page, as compared.
 * What changed is found by arrays.ts and shown by diffview.ts. DOM-free,
 * tested in diff.test.ts.
 */
import { plainText } from "../../shared/richtext";
import type { Block, DocPage } from "../../shared/types";
import { diffArrays, type Budget, type Op } from "./arrays";

export function splitLines(text: string): string[] {
  if (text === "") return [];
  return text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
}

export function diffLines(a: string, b: string, budget?: Budget): Op[] {
  return diffArrays(splitLines(a), splitLines(b), undefined, budget);
}

/** Words, runs of spaces and single punctuation marks. */
export function words(line: string): string[] {
  return line.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];
}

export function diffStats(ops: readonly Op<unknown>[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const op of ops) {
    if (op.kind === "add") added++;
    else if (op.kind === "del") removed++;
  }
  return { added, removed };
}

/** "+3 −2". */
export function statsLabel(ops: readonly Op<unknown>[]): string {
  const { added, removed } = diffStats(ops);
  return `+${added} −${removed}`;
}

/* ---------- unified diff ---------- */

interface Numbered extends Op {
  aLine: number;
  bLine: number;
}

/** Each line with its number on both sides. */
function numbered(ops: readonly Op[]): Numbered[] {
  let aLine = 0;
  let bLine = 0;
  return ops.map((op) => {
    if (op.kind !== "add") aLine++;
    if (op.kind !== "del") bLine++;
    return { ...op, aLine, bLine };
  });
}

function range(start: number, count: number): string {
  if (count === 1) return String(start);
  return `${count === 0 ? start - 1 : start},${count}`;
}

/** A unified diff, as `diff -u` prints it. "" when the texts are the same. */
export function unifiedDiff(a: string, b: string, options: { context?: number; aName?: string; bName?: string } = {}): string {
  const context = options.context ?? 3;
  const ops = numbered(diffLines(a, b));
  const changes = ops.map((op, i) => (op.kind === "same" ? -1 : i)).filter((i) => i !== -1);
  if (!changes.length) return "";
  // Group changes whose context would touch.
  const hunks: [number, number][] = [];
  for (const i of changes) {
    const from = Math.max(0, i - context);
    const to = Math.min(ops.length - 1, i + context);
    const last = hunks[hunks.length - 1];
    if (last && from <= last[1] + 1) last[1] = to;
    else hunks.push([from, to]);
  }
  const lines = [`--- ${options.aName ?? "a"}`, `+++ ${options.bName ?? "b"}`];
  for (const [from, to] of hunks) {
    const slice = ops.slice(from, to + 1);
    const aCount = slice.filter((op) => op.kind !== "add").length;
    const bCount = slice.filter((op) => op.kind !== "del").length;
    // The first line of each side in the hunk (or, for an empty side, the line before it).
    const firstA = slice.find((op) => op.kind !== "add")?.aLine ?? slice[0]!.aLine + 1;
    const firstB = slice.find((op) => op.kind !== "del")?.bLine ?? slice[0]!.bLine + 1;
    lines.push(`@@ -${range(firstA, aCount)} +${range(firstB, bCount)} @@`);
    for (const op of slice) lines.push(`${op.kind === "same" ? " " : op.kind === "add" ? "+" : "-"}${op.value}`);
  }
  return `${lines.join("\n")}\n`;
}

/* ---------- what a block or page says ---------- */

/** Rich text as plain lines: each `<br>` a line break. */
function htmlLines(html: string): string {
  return html
    .split(/<br\s*\/?>/i)
    .map((part) => plainText(part))
    .join("\n");
}

/** The text of a block as compared: a code block's text, a list's items (indented), a table's rows (tab-separated). */
export function blockText(block: Block): string {
  switch (block.kind) {
    case "code":
      return block.text;
    case "paragraph":
    case "heading":
      return htmlLines(block.html);
    case "quote":
      return htmlLines(block.html) + (block.cite ? `\n— ${block.cite}` : "");
    case "list":
      return block.items.map((item) => `${"  ".repeat(item.indent)}${block.style === "todo" ? (item.done ? "[x] " : "[ ] ") : ""}${plainText(item.html)}`).join("\n");
    case "table":
      return block.rows.map((row) => row.cells.map((cell) => plainText(cell.html)).join("\t")).join("\n");
    default:
      return "";
  }
}

/** A page's text: its blocks' text, a blank line between. */
export function pageText(page: DocPage): string {
  return page.blocks
    .map(blockText)
    .filter((text) => text !== "")
    .join("\n\n");
}

/** A short label for a block in a picker: its first words. */
export function blockLabel(block: Block, max = 60): string {
  const first = blockText(block).trim().split("\n")[0]!.trim();
  return first.length > max ? `${first.slice(0, max - 1)}…` : first;
}
