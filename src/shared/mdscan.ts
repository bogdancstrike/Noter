/**
 * Looking ahead in a line or paragraph of Markdown, at a cost that does
 * not grow with how often one looks: the inline reader (`mdinline.ts`)
 * and the table reader ask "where is the next `]]`?" at every opening,
 * and a text of nothing but openings must not be scanned once for each.
 *
 * Questions come in the order of the text; each answer is kept until the
 * reader has passed it. The same code is in Rust (native/src/markdown/scan.rs).
 */
export class Ahead {
  private readonly seen = new Map<string, { from: number; at: number }>();
  /** Where each run of backticks starts, by the length of the run, and how many of them are passed. */
  private ticks: Map<number, { starts: number[]; passed: number }> | null = null;

  constructor(private readonly src: string) {}

  /** The first `needle` at or after `from`, or -1. */
  next(needle: string, from: number): number {
    const known = this.seen.get(needle);
    if (known && known.from <= from && (known.at === -1 || known.at >= from)) return known.at;
    const at = this.src.indexOf(needle, from);
    this.seen.set(needle, { from, at });
    return at;
  }

  /** The run of exactly `length` backticks that closes a code span whose text starts at `from`, or -1. */
  closingTicks(length: number, from: number): number {
    const runs = (this.ticks ??= tickRuns(this.src)).get(length);
    if (!runs) return -1;
    while (runs.passed < runs.starts.length && runs.starts[runs.passed]! < from) runs.passed += 1;
    return runs.starts[runs.passed] ?? -1;
  }
}

function tickRuns(src: string): Map<number, { starts: number[]; passed: number }> {
  const out = new Map<number, { starts: number[]; passed: number }>();
  for (let at = src.indexOf("`"); at !== -1; ) {
    const length = runLength(src, at);
    const runs = out.get(length);
    if (runs) runs.starts.push(at);
    else out.set(length, { starts: [at], passed: 0 });
    at = src.indexOf("`", at + length);
  }
  return out;
}

/** How many times the character at `at` stands there in a row. */
export function runLength(src: string, at: number): number {
  let end = at + 1;
  while (end < src.length && src[end] === src[at]) end += 1;
  return end - at;
}
