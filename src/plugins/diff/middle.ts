/** Whether two places, one in each list, hold the same. */
export type Same = (i: number, j: number) => boolean;

/** Where to cut two lists: `x` into the one, `y` into the other. */
export interface Cut {
  x: number;
  y: number;
  /** A shortest edit script goes through it; else it is only where the search got furthest. */
  exact: boolean;
  steps: number;
}

/** A diagonal no path is on. */
const NONE = -1e9;

/**
 * The middle of a shortest edit script (Myers 1986, 4b): paths from the
 * start and from the end, each with one change more at a time, until two
 * meet; after `most` changes on each side, or its square in steps, the furthest place reached.
 * The lists are `n` long from `a` and `m` long from `b`, neither empty,
 * and differ at both ends.
 */
export function middle(a: number, n: number, b: number, m: number, same: Same, most: number): Cut {
  const delta = n - m;
  const odd = delta % 2 !== 0;
  const last = Math.min(Math.ceil((n + m) / 2), Math.max(1, Math.floor(most)));
  const zero = last + 1;
  /** How far into `a` a path is on each diagonal: from the start, and from the end. */
  const ahead = new Int32Array(2 * last + 3).fill(NONE);
  const back = new Int32Array(2 * last + 3).fill(NONE);
  ahead[zero + 1] = back[zero + 1] = 0;
  let steps = 0;
  for (let d = 0; d <= last && steps <= most * most; d++) {
    const from = -(d - 2 * Math.max(0, d - m));
    const to = d - 2 * Math.max(0, d - n);
    steps += to - from;
    for (let k = from; k <= to; k += 2) {
      let x = Math.max(ahead[zero + k - 1]! + 1, ahead[zero + k + 1]!);
      if (x < 0 || x > n || x - k > m) {
        ahead[zero + k] = NONE;
        continue;
      }
      const start = x;
      while (x < n && x - k < m && same(a + x, b + x - k)) x++;
      steps += x - start;
      ahead[zero + k] = x;
      const other = delta - k;
      if (odd && Math.abs(other) < d && back[zero + other]! + x >= n) return { x, y: x - k, exact: true, steps };
    }
    for (let k = from; k <= to; k += 2) {
      let x = Math.max(back[zero + k - 1]! + 1, back[zero + k + 1]!);
      if (x < 0 || x > n || x - k > m) {
        back[zero + k] = NONE;
        continue;
      }
      const start = x;
      while (x < n && x - k < m && same(a + n - 1 - x, b + m - 1 - x + k)) x++;
      steps += x - start;
      back[zero + k] = x;
      const other = delta - k;
      if (!odd && Math.abs(other) <= d && ahead[zero + other]! + x >= n) return { x: n - x, y: m - x + k, exact: true, steps };
    }
    // The first round has started from beside its diagonal; that place is no path's.
    if (d === 0) ahead[zero + 1] = back[zero + 1] = NONE;
  }
  let best = 0;
  let cut = { x: 0, y: 0 };
  for (let k = -last; k <= last; k++) {
    const x = ahead[zero + k]!;
    if (x < 0 || 2 * x - k <= best) continue;
    best = 2 * x - k;
    cut = { x, y: x - k };
  }
  return { ...cut, exact: false, steps };
}
