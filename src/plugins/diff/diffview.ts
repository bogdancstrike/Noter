/**
 * What Compare's dialog shows: the lines with their numbers on both sides,
 * the changed words marked. What is drawn is bounded, whatever is compared:
 * long stretches of unchanged lines are folded, a line of many pages is cut
 * to its change, and what is still too much ends with a line that says so.
 * DOM-free, tested in diffview.test.ts.
 */
import { escapeHtml } from "../../shared/encode";
import { COMPARE_STEPS } from "../../shared/limits";
import { diffArrays, type Budget, type Op } from "./arrays";
import { diffLines, statsLabel, words } from "./diff";

/** Lines drawn before unchanged ones are folded, and at most. */
const ROWS = 2_000;
/** Unchanged lines kept beside a change when they are folded. */
const CONTEXT = 3;
/** Characters drawn at most, and of one line. */
const CHARS = 1_000_000;
const LINE_CHARS = 100_000;
/** Characters looked at for changed words in all; a line past it is marked from its first change to its last. */
const WORD_CHARS = 400_000;
/** And steps to find them, beside those for the lines. */
const WORD_STEPS = COMPARE_STEPS / 4;

const STYLE = {
  same: "color:var(--muted,#777)",
  del: "background:rgba(220,38,38,.14)",
  add: "background:rgba(22,163,74,.14)",
  delWord: "background:rgba(220,38,38,.35);border-radius:2px",
  addWord: "background:rgba(22,163,74,.35);border-radius:2px",
};

type Side = "del" | "add";
interface Marking extends Budget {
  chars: number;
}

const marked = (side: Side, text: string) => (text ? `<span style="${side === "del" ? STYLE.delWord : STYLE.addWord}">${escapeHtml(text)}</span>` : "");

/** Two lines that took each other's place, as HTML, with what differs marked. */
function markedPair(before: string, after: string, left: Marking): Record<Side, string> {
  const size = before.length + after.length;
  if (size > left.chars) return roughPair(before, after);
  left.chars -= size;
  const out = { del: "", add: "" };
  const run = { del: "", add: "" };
  const flush = () => {
    for (const side of ["del", "add"] as const) {
      out[side] += marked(side, run[side]);
      run[side] = "";
    }
  };
  for (const op of diffArrays(words(before), words(after), undefined, left)) {
    if (op.kind !== "same") {
      run[op.kind] += op.value;
      continue;
    }
    flush();
    const same = escapeHtml(op.value);
    out.del += same;
    out.add += same;
  }
  flush();
  return out;
}

/** The same with one mark, from the first difference to the last; of a very long line, only that part. */
function roughPair(before: string, after: string): Record<Side, string> {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start++;
  let end = 0;
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  // Not through the middle of a character pair.
  if (start && /[\ud800-\udbff]/.test(before[start - 1]!)) start--;
  if (end && /[\udc00-\udfff]/.test(before[before.length - end]!)) end--;
  const around = 200;
  const draw = (side: Side, text: string) => {
    const cut = text.length > LINE_CHARS;
    const changed = text.slice(start, text.length - end);
    const head = cut && start > around ? `…${text.slice(start - around, start)}` : text.slice(0, start);
    const tail = cut && end > around ? `${text.slice(text.length - end, text.length - end + around)}…` : text.slice(text.length - end);
    return escapeHtml(head) + marked(side, clipped(changed)) + escapeHtml(tail);
  };
  return { del: draw("del", before), add: draw("add", after) };
}

const clipped = (text: string) => (text.length > LINE_CHARS ? `${text.slice(0, LINE_CHARS)}…` : text);

function row(aLine: number | string, bLine: number | string, sign: string, html: string, style: string): string {
  const num = "color:var(--muted,#999);text-align:right;padding:0 6px;user-select:none;vertical-align:top";
  return `<tr style="${style}"><td style="${num}">${aLine}</td><td style="${num}">${bLine}</td><td style="padding:0 4px;user-select:none">${sign}</td><td style="white-space:pre-wrap;word-break:break-word">${html}</td></tr>`;
}

const note = (text: string) => row("", "", "", `<i>${escapeHtml(text)}</i>`, STYLE.same);

/** Where the run of ops of this kind that starts at `from` ends. */
function endOf(ops: readonly Op[], from: number, kind: Op["kind"]): number {
  let at = from;
  while (at < ops.length && ops[at]!.kind === kind) at++;
  return at;
}

interface Names {
  a?: string;
  b?: string;
}

/** Two texts compared line by line, as HTML; says so when they differ too much to find the least that changed. */
export function compareHtml(a: string, b: string, names: Names = {}): string {
  const budget: Budget = { steps: COMPARE_STEPS };
  const ops = diffLines(a, b, budget);
  return diffHtml(ops, names, budget.coarse);
}

/** The diff as a table: line numbers on both sides, a sign, the line; changed words marked. */
export function diffHtml(ops: readonly Op[], names: Names = {}, coarse = false): string {
  const body: string[] = [];
  const left: Marking = { steps: WORD_STEPS, chars: WORD_CHARS };
  const fold = ops.length > ROWS;
  let chars = 0;
  let [aLine, bLine] = [0, 0];
  let cut = false;
  const full = () => chars > CHARS || body.length >= ROWS;
  const push = (html: string) => {
    body.push(html);
    chars += html.length;
  };
  let at = 0;
  while (at < ops.length && !full()) {
    const same = endOf(ops, at, "same");
    // Folded: only the lines beside a change, on either side of it.
    const hidden = fold ? { from: at ? at + CONTEXT : at, to: same < ops.length ? same - CONTEXT : same } : { from: at, to: at };
    for (; at < same && !full(); at++) {
      if (at === hidden.from && hidden.to > at) {
        const count = hidden.to - at;
        push(note(`… ${count.toLocaleString("en")} unchanged line${count === 1 ? "" : "s"}`));
        [aLine, bLine, at] = [aLine + count, bLine + count, hidden.to];
        if (at >= same) break;
      }
      push(row(++aLine, ++bLine, " ", escapeHtml(clipped(ops[at]!.value)), STYLE.same));
    }
    if (full()) break;
    // What goes, then what is new, line beside line for the marks.
    const dels = endOf(ops, at, "del");
    const adds = endOf(ops, dels, "add");
    const news: string[] = [];
    const before = body.length;
    for (let n = 0; n < Math.max(dels - at, adds - dels) && body.length + news.length < ROWS && chars <= CHARS; n++) {
      const [old, now] = [at + n < dels ? ops[at + n]!.value : null, dels + n < adds ? ops[dels + n]!.value : null];
      const html = old !== null && now !== null ? markedPair(old, now, left) : { del: escapeHtml(clipped(old ?? "")), add: escapeHtml(clipped(now ?? "")) };
      if (old !== null) push(row(aLine + n + 1, "", "−", html.del, STYLE.del));
      if (now !== null) news.push(row("", bLine + n + 1, "+", html.add, STYLE.add));
      chars += html.add.length;
    }
    if (body.length - before + news.length < adds - at) cut = true;
    body.push(...news);
    [aLine, bLine, at] = [aLine + dels - at, bLine + adds - dels, adds];
  }
  if (cut || at < ops.length) body.push(note("… There is more than is shown here."));
  const head = `<p><b>${escapeHtml(statsLabel(ops))}</b>${names.a || names.b ? ` · <span style="${STYLE.del}">${escapeHtml(names.a ?? "a")}</span> → <span style="${STYLE.add}">${escapeHtml(names.b ?? "b")}</span>` : ""}</p>`;
  const said = coarse ? `<p><i>Compared coarsely: these texts differ in so many places that some lines may be shown as changed that are not.</i></p>` : "";
  return `${head}${said}<table class="plugin-diff" style="border-collapse:collapse;font-family:var(--mono,monospace);font-size:12px;width:100%"><tbody>${body.join("")}</tbody></table>`;
}
