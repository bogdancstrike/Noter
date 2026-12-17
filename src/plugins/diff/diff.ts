/**
 * Line and word diffs for the Compare plugin: Myers' algorithm over
 * arrays, a unified diff (as `diff -u` writes it), and the side-by-side
 * HTML the dialog shows, with the changed words marked inside a changed
 * line. Also the text of a block or a page, as compared. DOM-free,
 * tested in diff.test.ts.
 */
import { escapeHtml, plainText } from "../../shared/richtext";
import type { Block, DocPage } from "../../shared/types";

export type OpKind = "same" | "add" | "del";

export interface Op<T = string> {
  kind: OpKind;
  value: T;
}

/**
 * The shortest edit script from `a` to `b` (Myers, O((N+M)·D)), with the
 * common start and end taken off first. Deletions come before
 * insertions within a change.
 */
export function diffArrays<T>(a: readonly T[], b: readonly T[], equal: (x: T, y: T) => boolean = (x, y) => x === y): Op<T>[] {
  let start = 0;
  while (start < a.length && start < b.length && equal(a[start]!, b[start]!)) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && equal(a[endA - 1]!, b[endB - 1]!)) {
    endA--;
    endB--;
  }
  const head: Op<T>[] = a.slice(0, start).map((value) => ({ kind: "same", value }));
  const tail: Op<T>[] = a.slice(endA).map((value) => ({ kind: "same", value }));
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  return [...head, ...myers(x, y, equal), ...tail];
}

function myers<T>(a: readonly T[], b: readonly T[], equal: (x: T, y: T) => boolean): Op<T>[] {
  const n = a.length;
  const m = b.length;
  if (!n) return b.map((value) => ({ kind: "add", value }));
  if (!m) return a.map((value) => ({ kind: "del", value }));
  const max = n + m;
  const offset = max;
  let v: Int32Array = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  let done = false;
  for (let d = 0; d <= max && !done; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let xi = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let yi = xi - k;
      while (xi < n && yi < m && equal(a[xi]!, b[yi]!)) {
        xi++;
        yi++;
      }
      v[offset + k] = xi;
      if (xi >= n && yi >= m) {
        done = true;
        break;
      }
    }
  }
  // Walk back through the trace.
  const ops: Op<T>[] = [];
  let xi = n;
  let yi = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    v = trace[d]!;
    const k = xi - yi;
    const prevK = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? k + 1 : k - 1;
    const prevX = v[offset + prevK]!;
    const prevY = prevX - prevK;
    while (xi > prevX && yi > prevY) {
      ops.push({ kind: "same", value: a[--xi]! });
      yi--;
    }
    if (d > 0) {
      if (xi === prevX) ops.push({ kind: "add", value: b[--yi]! });
      else ops.push({ kind: "del", value: a[--xi]! });
    }
  }
  return reorder(ops.reverse());
}

/** Within each run of changes, deletions first, then insertions. */
function reorder<T>(ops: Op<T>[]): Op<T>[] {
  const out: Op<T>[] = [];
  let dels: Op<T>[] = [];
  let adds: Op<T>[] = [];
  const flush = () => {
    out.push(...dels, ...adds);
    dels = [];
    adds = [];
  };
  for (const op of ops) {
    if (op.kind === "same") {
      flush();
      out.push(op);
    } else (op.kind === "del" ? dels : adds).push(op);
  }
  flush();
  return out;
}

export function splitLines(text: string): string[] {
  if (text === "") return [];
  return text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
}

export function diffLines(a: string, b: string): Op[] {
  return diffArrays(splitLines(a), splitLines(b));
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

/* ---------- the dialog ---------- */

const STYLE = {
  same: "color:var(--muted,#777)",
  del: "background:rgba(220,38,38,.14)",
  add: "background:rgba(22,163,74,.14)",
  delWord: "background:rgba(220,38,38,.35);border-radius:2px",
  addWord: "background:rgba(22,163,74,.35);border-radius:2px",
};

/** A changed line with the words that differ from `other` marked. */
function markedLine(line: string, other: string, side: "del" | "add"): string {
  const ops = diffArrays(words(other), words(line));
  return ops
    .filter((op) => op.kind !== "del")
    .map((op) => (op.kind === "add" ? `<span style="${side === "del" ? STYLE.delWord : STYLE.addWord}">${escapeHtml(op.value)}</span>` : escapeHtml(op.value)))
    .join("");
}

/** The diff as a table: line numbers on both sides, a sign, the line; changed words marked. */
export function diffHtml(ops: readonly Op[], names: { a?: string; b?: string } = {}): string {
  const rows = numbered(ops);
  const body: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const op = rows[i]!;
    if (op.kind === "same") {
      body.push(row(op.aLine, op.bLine, " ", escapeHtml(op.value), STYLE.same));
      continue;
    }
    // A run of deletions then additions: pair them up for word marks.
    let j = i;
    while (j < rows.length && rows[j]!.kind === "del") j++;
    let k = j;
    while (k < rows.length && rows[k]!.kind === "add") k++;
    const dels = rows.slice(i, j);
    const adds = rows.slice(j, k);
    dels.forEach((del, n) => body.push(row(del.aLine, "", "−", adds[n] ? markedLine(del.value, adds[n]!.value, "del") : escapeHtml(del.value), STYLE.del)));
    adds.forEach((add, n) => body.push(row("", add.bLine, "+", dels[n] ? markedLine(add.value, dels[n]!.value, "add") : escapeHtml(add.value), STYLE.add)));
    i = k - 1;
  }
  const head = `<p><b>${escapeHtml(statsLabel(ops))}</b>${names.a || names.b ? ` · <span style="${STYLE.del}">${escapeHtml(names.a ?? "a")}</span> → <span style="${STYLE.add}">${escapeHtml(names.b ?? "b")}</span>` : ""}</p>`;
  return `${head}<table class="plugin-diff" style="border-collapse:collapse;font-family:var(--mono,monospace);font-size:12px;width:100%"><tbody>${body.join("")}</tbody></table>`;
}

function row(aLine: number | string, bLine: number | string, sign: string, html: string, style: string): string {
  const num = "color:var(--muted,#999);text-align:right;padding:0 6px;user-select:none;vertical-align:top";
  return `<tr style="${style}"><td style="${num}">${aLine}</td><td style="${num}">${bLine}</td><td style="padding:0 4px;user-select:none">${sign}</td><td style="white-space:pre-wrap;word-break:break-word">${html}</td></tr>`;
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
