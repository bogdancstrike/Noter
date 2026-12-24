/**
 * What changed between two lists: Myers' shortest edit script, searched
 * from both ends at once (middle.ts), so the memory is by the length of
 * the lists. It takes the steps it is given and no more
 * (docs/adr/0002-low-resource-use.md, rule 4): lists with more changes
 * than that are cut where a search got furthest, and what is left of them
 * is compared. The answer is a true one then too, only not always the
 * shortest, and `Budget.coarse` says so. DOM-free; diff.test.ts.
 */
import { COMPARE_STEPS } from "../../shared/limits";
import { middle, type Same } from "./middle";

export type OpKind = "same" | "add" | "del";

export interface Op<T = string> {
  kind: OpKind;
  value: T;
}

/** What is left to spend; several comparisons may share one. */
export interface Budget {
  steps: number;
  /** A comparison needed more: what it found may not be the least that changed. */
  coarse?: boolean;
}

/** A stretch of both lists: `a` from…to, `b` from…to. */
type Stretch = [a: number, aEnd: number, b: number, bEnd: number];
/** Places that are the same in both: in `a`, in `b`, how many in a row. */
type Run = [number, number, number];

/** The edit script from `a` to `b`. In a change, what goes comes before what is new. */
export function diffArrays<T>(a: readonly T[], b: readonly T[], equal?: (x: T, y: T) => boolean, budget: Budget = { steps: COMPARE_STEPS }): Op<T>[] {
  const out: Op<T>[] = [];
  const emit = (kind: OpKind, list: readonly T[], from: number, to: number) => {
    for (let i = from; i < to; i++) out.push({ kind, value: list[i]! });
  };
  let [x, y] = [0, 0];
  for (const [i, j, length] of runsOf([0, a.length, 0, b.length], equal ? (i, j) => equal(a[i]!, b[j]!) : byNumber(a, b), budget)) {
    emit("del", a, x, i);
    emit("add", b, y, j);
    emit("same", a, i, i + length);
    [x, y] = [i + length, j + length];
  }
  emit("del", a, x, a.length);
  emit("add", b, y, b.length);
  return out;
}

/** The same value the same number: to compare one long line with another is then one step. */
function byNumber<T>(a: readonly T[], b: readonly T[]): Same {
  const seen = new Map<T, number>();
  const number = (value: T) => {
    const known = seen.get(value) ?? seen.size;
    if (known === seen.size) seen.set(value, known);
    return known;
  };
  const left = Int32Array.from(a, number);
  const right = Int32Array.from(b, number);
  return (i, j) => left[i] === right[j];
}

/** What is the same, in order. */
function runsOf(all: Stretch, same: Same, budget: Budget): Run[] {
  const runs: Run[] = [];
  const todo: Stretch[] = [all];
  // Half for the shortest script; when that is not enough, the other half in searches short enough to reach the end.
  let most = Math.sqrt(Math.max(0, budget.steps) / 2);
  let short = false;
  while (todo.length) {
    let [a, aEnd, b, bEnd] = todo.pop()!;
    const from = a;
    while (a < aEnd && b < bEnd && same(a, b)) {
      a++;
      b++;
    }
    if (a > from) runs.push([from, b - (a - from), a - from]);
    const [to, toB] = [aEnd, bEnd];
    while (a < aEnd && b < bEnd && same(aEnd - 1, bEnd - 1)) {
      aEnd--;
      bEnd--;
    }
    if (aEnd < to) todo.push([aEnd, to, bEnd, toB]);
    if (a === aEnd || b === bEnd) continue;
    const at = middle(a, aEnd - a, b, bEnd - b, same, most);
    budget.steps -= at.steps;
    if (!at.exact && !short) {
      short = budget.coarse = true;
      most = Math.max(LEAST, budget.steps / 2 / (aEnd - a + bEnd - b));
    }
    todo.push([a + at.x, aEnd, b + at.y, bEnd], [a, a + at.x, b, b + at.y]);
  }
  return runs;
}

/** Changes a search may always look for, however little is left. */
const LEAST = 16;
