/**
 * What changed between two lists: Myers' shortest edit script, for as many
 * steps as it is given (docs/adr/0002-low-resource-use.md, rule 4). Lists
 * with more changes than that are cut at what is once in both, and the
 * pieces compared; a piece that is still too different is shown whole,
 * all of the old and then all of the new. So every answer is a true one,
 * and only how fine it is depends on the size. DOM-free; diff.test.ts.
 */
import { COMPARE_CELLS } from "../../shared/limits";

export type OpKind = "same" | "add" | "del";

export interface Op<T = string> {
  kind: OpKind;
  value: T;
}

/** What is left to spend, in steps; several comparisons may share one. */
export interface Budget {
  cells: number;
}

/** A stretch of both lists: `a` from…to, `b` from…to. */
interface Stretch {
  a: number;
  aEnd: number;
  b: number;
  bEnd: number;
}

type Same = (i: number, j: number) => boolean;
/** Places that are the same in both: in `a`, in `b`, how many in a row. */
type Run = [number, number, number];

/** The edit script from `a` to `b`. In a change, what goes comes before what is new. */
export function diffArrays<T>(a: readonly T[], b: readonly T[], equal?: (x: T, y: T) => boolean, budget: Budget = { cells: COMPARE_CELLS }): Op<T>[] {
  const all: Stretch = { a: 0, aEnd: a.length, b: 0, bEnd: b.length };
  const out: Op<T>[] = [];
  const emit = (kind: OpKind, list: readonly T[], from: number, to: number) => {
    for (let i = from; i < to; i++) out.push({ kind, value: list[i]! });
  };
  let [x, y] = [0, 0];
  for (const [i, j, length] of equal ? solve(all, (i, j) => equal(a[i]!, b[j]!), budget, budget.cells, whole) : compare(all, a, b, budget)) {
    emit("del", a, x, i);
    emit("add", b, y, j);
    emit("same", a, i, i + length);
    [x, y] = [i + length, j + length];
  }
  emit("del", a, x, a.length);
  emit("add", b, y, b.length);
  return out;
}

/** A stretch too different for what there was to spend: nothing in it is the same. */
const whole = (): Run[] => [];

function compare<T>(all: Stretch, a: readonly T[], b: readonly T[], budget: Budget): Run[] {
  // The same value the same number: to compare one long line with another is then one step.
  const seen = new Map<T, number>();
  const number = (value: T) => {
    const known = seen.get(value) ?? seen.size;
    if (known === seen.size) seen.set(value, known);
    return known;
  };
  const left = Int32Array.from(a, number);
  const right = Int32Array.from(b, number);
  const same: Same = (i, j) => left[i] === right[j];
  // Half for the whole, and what is left for the pieces when that was not enough.
  return solve(all, same, budget, budget.cells / 2, (inner) => {
    const pieces = piecesOf(inner, left, right, seen.size);
    let rest = pieces.reduce((sum, piece) => sum + sizeOf(piece), 0);
    return pieces.flatMap((piece) => {
      // Each has its share, so that one bad piece does not cost the others theirs.
      const share = Math.max(sizeOf(piece), (budget.cells * sizeOf(piece)) / rest);
      rest -= sizeOf(piece);
      return solve(piece, same, budget, share, whole);
    });
  });
}

const sizeOf = (piece: Stretch) => piece.aEnd - piece.a + piece.bEnd - piece.b;

/** What is the same in a stretch: its start and end, and between them what Myers finds, or `otherwise` when that takes more than `cells`. */
function solve(stretch: Stretch, same: Same, budget: Budget, cells: number, otherwise: (inner: Stretch) => Run[]): Run[] {
  const inner = { ...stretch };
  while (inner.a < inner.aEnd && inner.b < inner.bEnd && same(inner.a, inner.b)) {
    inner.a++;
    inner.b++;
  }
  while (inner.a < inner.aEnd && inner.b < inner.bEnd && same(inner.aEnd - 1, inner.bEnd - 1)) {
    inner.aEnd--;
    inner.bEnd--;
  }
  const between = inner.a === inner.aEnd || inner.b === inner.bEnd ? [] : (myers(inner, same, budget, cells) ?? otherwise(inner));
  return [[stretch.a, stretch.b, inner.a - stretch.a], ...between, [inner.aEnd, inner.bEnd, stretch.aEnd - inner.aEnd]];
}

/** The runs of the shortest edit script, or null when it takes more than `cells` steps to find. */
function myers({ a, aEnd, b, bEnd }: Stretch, same: Same, budget: Budget, cells: number): Run[] | null {
  const n = aEnd - a;
  const m = bEnd - b;
  // Step d keeps 2d + 1 numbers, so d steps keep their square.
  const most = Math.min(n + m, Math.floor(Math.sqrt(Math.max(0, cells))));
  if (Math.abs(n - m) > most) return null;
  const mid = most + 1;
  const reach = new Int32Array(2 * most + 3);
  const trace: Int32Array[] = [];
  let spent = 0;
  for (let d = 0; d <= most && spent <= cells; d++) {
    trace.push(reach.slice(mid - d, mid + d + 1));
    spent += 2 * d + 1;
    for (let k = -d; k <= d && spent <= cells; k += 2) {
      let x = k === -d || (k !== d && reach[mid + k - 1]! < reach[mid + k + 1]!) ? reach[mid + k + 1]! : reach[mid + k - 1]! + 1;
      const from = x;
      while (x < n && x - k < m && same(a + x, b + x - k)) x++;
      spent += x - from;
      reach[mid + k] = x;
      if (x < n || x - k < m) continue;
      budget.cells -= spent;
      return walkBack(trace, n, m).map(([i, j, length]) => [a + i, b + j, length]);
    }
  }
  budget.cells -= spent;
  return null;
}

/** The way back through the steps, as runs of what is the same, in order. */
function walkBack(trace: Int32Array[], n: number, m: number): Run[] {
  const runs: Run[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const reach = trace[d]!;
    const k = x - y;
    const down = k === -d || (k !== d && reach[d + k - 1]! < reach[d + k + 1]!);
    const fromX = d === 0 ? 0 : down ? reach[d + k + 1]! : reach[d + k - 1]!;
    const startX = d === 0 || down ? fromX : fromX + 1;
    if (x > startX) runs.push([startX, startX - k, x - startX]);
    x = fromX;
    y = fromX - (down ? k + 1 : k - 1);
  }
  return runs.reverse();
}

/** The stretch cut at the values that are in it once on each side, those that come in the same order. A piece starts with one. */
function piecesOf(stretch: Stretch, left: Int32Array, right: Int32Array, values: number): Stretch[] {
  const once = (list: Int32Array, from: number, to: number) => {
    // Where each value is; 0 for nowhere, -1 for more than one place.
    const places = new Int32Array(values);
    for (let i = from; i < to; i++) places[list[i]!] = places[list[i]!] ? -1 : i + 1;
    return places;
  };
  const inLeft = once(left, stretch.a, stretch.aEnd);
  const inRight = once(right, stretch.b, stretch.bEnd);
  const anchors: { i: number; j: number; before: number }[] = [];
  /** The last anchor of the best chain of each length. */
  const ends: number[] = [];
  for (let i = stretch.a; i < stretch.aEnd; i++) {
    const j = inRight[left[i]!]! - 1;
    if (inLeft[left[i]!]! < 1 || j < 0) continue;
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (anchors[ends[middle]!]!.j < j) low = middle + 1;
      else high = middle;
    }
    ends[low] = anchors.push({ i, j, before: low ? ends[low - 1]! : -1 }) - 1;
  }
  const pieces: Stretch[] = [];
  let { aEnd, bEnd } = stretch;
  for (let at = ends[ends.length - 1] ?? -1; at >= 0; at = anchors[at]!.before) {
    const { i, j } = anchors[at]!;
    pieces.push({ a: i, aEnd, b: j, bEnd });
    [aEnd, bEnd] = [i, j];
  }
  // With no anchor this is all of it, which was tried: not again.
  if (pieces.length) pieces.push({ a: stretch.a, aEnd, b: stretch.b, bEnd });
  return pieces.reverse();
}
