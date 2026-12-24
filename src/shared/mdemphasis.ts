/**
 * Emphasis in Markdown text: which `*`, `_`, `~~` and `==` open and
 * close what. The reader (`mdinline.ts`) lists the runs of them in the
 * order of the text and `pairRuns` pairs them up as CommonMark does,
 * from the inside out, with one difference: punctuation beside a run
 * does not keep it from opening or closing (`**Note:**text` is bold).
 *
 * The cost follows the number of runs, whatever they are: a run that
 * finds nothing to close is remembered, and no later one of its sort
 * looks that far back again. In Rust: native/src/markdown/emphasis.rs.
 */

/** A run of one delimiter character. */
export interface Run {
  char: string;
  /** How long it is, and how much of it has no partner. */
  length: number;
  left: number;
  canOpen: boolean;
  canClose: boolean;
  /** The same on both sides, a word or punctuation: nothing says whether it opens or closes. */
  even: boolean;
  /** Punctuation before and a word after: it looks like an opening, so it closes only what is as long as itself. */
  late: boolean;
  /** How many of its characters each pair took, the innermost first. */
  opens: number[];
  closes: number[];
}

const SPACE = /\s/;
const BRACKET = /[([{]/;
export const ALNUM = /[\p{L}\p{N}]/u;

/** The run of `length` characters at `at`, in a text that is `from`…`to` of `src`. */
export function runAt(src: string, at: number, length: number, from: number, to: number): Run {
  const char = src[at]!;
  const before = at > from ? src[at - 1]! : "";
  const after = at + length < to ? src[at + length]! : "";
  const wordBefore = ALNUM.test(before);
  const wordAfter = ALNUM.test(after);
  const word = char === "_";
  // `(**x`: the bracket has just opened, so the run opens too. Before a space it can only close (`**max(** a`).
  const bracketed = BRACKET.test(before) && after.trim() !== "";
  return {
    char,
    length,
    left: length,
    canOpen: after !== "" && !SPACE.test(after) && !(word && wordBefore),
    canClose: before !== "" && !SPACE.test(before) && !bracketed && !(word && wordAfter),
    even: before.trim() !== "" && after.trim() !== "" && wordBefore === wordAfter,
    late: !wordBefore && wordAfter,
    opens: [],
    closes: [],
  };
}

/** `~` and `=` mean something only in twos. */
const least = (run: Run) => (run.char === "~" || run.char === "=" ? 2 : 1);

/** Whether `closer` may close `opener`. It asks for nothing that pairing changes, so a "no" stays one. */
function closes(closer: Run, opener: Run): boolean {
  if (closer.char !== opener.char) return false;
  if (closer.late && closer.length !== opener.length && !(opener.length === 3 && closer.length === 2)) return false;
  // CommonMark's rule of three: `*a**b c*` is one emphasis, its `**` text.
  if (least(opener) === 2 || !(opener.even || closer.even)) return true;
  return (opener.length + closer.length) % 3 !== 0 || (opener.length % 3 === 0 && closer.length % 3 === 0);
}

/** Pairs the runs of one text, given in its order. */
export function pairRuns(runs: Run[]): void {
  const open: number[] = [];
  /** For each sort of closer, the run before which nothing it could close is left. */
  const floor = new Map<string, number>();
  runs.forEach((run, index) => {
    if (run.canClose) {
      const sort = `${run.char}${run.even}${run.late ? `=${run.length}` : run.length % 3}`;
      while (run.left >= least(run)) {
        let at = open.length - 1;
        const stop = floor.get(sort) ?? 0;
        while (at >= 0 && open[at]! >= stop && !closes(run, runs[open[at]!]!)) at -= 1;
        if (at < 0 || open[at]! < stop) {
          floor.set(sort, index);
          break;
        }
        const opener = runs[open[at]!]!;
        const size = opener.left >= 2 && run.left >= 2 ? 2 : 1;
        opener.opens.push(size);
        run.closes.push(size);
        opener.left -= size;
        run.left -= size;
        // What opened in between closes nowhere.
        open.length = opener.left >= least(opener) ? at + 1 : at;
      }
    }
    if (run.canOpen && run.left >= least(run)) open.push(index);
  });
}

/** Emphasis nested deeper than this is left as it was typed. */
const DEEPEST = 100;

/** Writes paired runs as tags, in the order of the text. */
export class RunWriter {
  private depth = 0;

  write(run: Run): string {
    let out = "";
    for (const size of run.closes) {
      out += this.depth > DEEPEST ? run.char.repeat(size) : `</${tagOf(run, size)}>`;
      this.depth -= 1;
    }
    out += run.char.repeat(run.left);
    for (let k = run.opens.length - 1; k >= 0; k -= 1) {
      this.depth += 1;
      out += this.depth > DEEPEST ? run.char.repeat(run.opens[k]!) : `<${tagOf(run, run.opens[k]!)}>`;
    }
    return out;
  }
}

function tagOf(run: Run, size: number): string {
  return run.char === "~" ? "s" : run.char === "=" ? "mark" : size === 2 ? "b" : "i";
}

/** Text inside a pair of marks, the spaces at its edges kept outside them (`** a **` is no emphasis). */
export function wrapped(text: string, mark: string): string {
  const inner = text.trim();
  if (!inner) return text;
  const start = text.indexOf(inner);
  return `${text.slice(0, start)}${mark}${inner}${mark}${text.slice(start + inner.length)}`;
}
