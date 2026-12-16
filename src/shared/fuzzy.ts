/**
 * Fuzzy matching for the command palette (and anything else that wants
 * to narrow a list by a few typed letters). DOM-free.
 *
 * A query matches a text when its letters appear in the text in order
 * (a subsequence), case ignored. Among all the ways they could line up,
 * the best-scoring one is chosen, and the score rewards what people mean
 * when they type a few letters:
 *
 *   - a letter at the start of the text or of a word ("sl" → "Set Language"),
 *     or at a camelCase hump;
 *   - letters that run on consecutively ("lang" in "language");
 *   - an early first letter, and a short text overall.
 *
 * Gaps cost a little. A query with spaces is first tried as one run of
 * letters ("set py" → "Set language → Python"), and then word by word in
 * any order ("python set"), and the better of the two wins.
 *
 * `positions` are indexes into the text, for highlighting.
 */

export interface FuzzyMatch {
  score: number;
  /** Indexes of the matched characters in the text, ascending. */
  positions: number[];
}

const NEG = -1e9;
/** The reward for every matched character (fzf's weights, more or less). */
const CHAR = 16;
/** The least bonus a character continuing a run gets. */
const CONSECUTIVE = 5;
/** The first gap between two matches costs this, each further skipped character GAP_EXT. */
const GAP_START = 3;
const GAP_EXT = 1;
/** The first letter's place in its word counts double. */
const FIRST_MULTIPLIER = 2;
/** The cost of each character before the first match (capped). */
const LEADING = 0.5;
const LEADING_CAP = 16;
/** The cost of each character in the text, so shorter texts win ties. */
const LENGTH = 0.05;
const PREFIX = 8;

function isWordChar(char: string): boolean {
  return /[\p{L}\p{N}]/u.test(char);
}

/** How much a match at `index` is worth for where it falls in a word. */
export function boundaryBonus(text: string, index: number): number {
  if (index === 0) return 9;
  const prev = text[index - 1]!;
  const char = text[index]!;
  if (!isWordChar(prev) && isWordChar(char)) return 8;
  if (prev === prev.toLowerCase() && prev !== prev.toUpperCase() && char !== char.toLowerCase()) return 7;
  if (/\p{L}/u.test(prev) && /\p{N}/u.test(char)) return 4;
  return 0;
}

function isSubsequence(query: string, text: string): boolean {
  let at = 0;
  for (let i = 0; i < query.length; i++) {
    at = text.indexOf(query[i]!, at);
    if (at === -1) return false;
    at += 1;
  }
  return true;
}

/** The best alignment of one run of letters (no spaces) against the text. */
function matchRun(query: string, text: string, lowerText: string): FuzzyMatch | null {
  const q = query.toLowerCase();
  const n = q.length;
  const m = text.length;
  if (n === 0) return { score: 0, positions: [] };
  if (n > m || !isSubsequence(q, lowerText)) return null;

  const score = new Float64Array(n * m).fill(NEG);
  const back = new Int32Array(n * m).fill(-1);
  // The bonus a run of consecutive matches carries along: every letter of
  // "lang" in "language" is worth as much as its word-start "l".
  const carried = new Float64Array(n * m);

  for (let i = 0; i < n; i++) {
    const row = i * m;
    const prevRow = (i - 1) * m;
    // Best earlier spot for the previous letter at least one character
    // back, less what the gap costs.
    let run = NEG;
    let runAt = -1;
    for (let j = i; j < m; j++) {
      if (i > 0 && j >= 2) {
        run -= GAP_EXT;
        const before = score[prevRow + j - 2]! - GAP_START;
        if (before > run) {
          run = before;
          runAt = j - 2;
        }
      }
      if (lowerText[j] !== q[i]) continue;
      const own = boundaryBonus(text, j);
      if (i === 0) {
        score[row + j] = CHAR + own * FIRST_MULTIPLIER - Math.min(j, LEADING_CAP) * LEADING;
        carried[row + j] = own;
        continue;
      }
      let best = NEG;
      let from = -1;
      let bonus = own;
      const adjacent = j >= 1 ? score[prevRow + j - 1]! : NEG;
      if (adjacent > NEG / 2) {
        bonus = Math.max(own, carried[prevRow + j - 1]!, CONSECUTIVE);
        best = adjacent + CHAR + bonus;
        from = j - 1;
      }
      if (run > NEG / 2 && run + CHAR + own > best) {
        best = run + CHAR + own;
        from = runAt;
        bonus = own;
      }
      if (from === -1) continue;
      score[row + j] = best;
      carried[row + j] = bonus;
      back[row + j] = from;
    }
  }

  const last = (n - 1) * m;
  let end = -1;
  let top = NEG;
  for (let j = n - 1; j < m; j++) {
    if (score[last + j]! > top) {
      top = score[last + j]!;
      end = j;
    }
  }
  if (end === -1) return null;

  const positions = new Array<number>(n);
  for (let i = n - 1, j = end; i >= 0; i--) {
    positions[i] = j;
    j = back[i * m + j]!;
  }
  let total = top - m * LENGTH;
  if (lowerText.startsWith(q)) total += PREFIX;
  return { score: total, positions };
}

/** Matches `query` against `text`; null when it does not match at all. */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { score: 0, positions: [] };
  const lowerText = text.toLowerCase();
  const whole = matchRun(words.join(""), text, lowerText);
  if (words.length === 1) return whole;

  // Word by word, in any order.
  let total = 0;
  const seen = new Set<number>();
  for (const word of words) {
    const found = matchRun(word, text, lowerText);
    if (!found) return whole;
    total += found.score;
    for (const at of found.positions) seen.add(at);
  }
  const split: FuzzyMatch = { score: total - 2 * (words.length - 1), positions: [...seen].sort((a, b) => a - b) };
  if (!whole) return split;
  return whole.score >= split.score ? whole : split;
}

export interface Ranked<T> extends FuzzyMatch {
  item: T;
}

/**
 * Every item that matches, best first. `text` gives the string to match
 * for an item; ties keep the items' own order.
 */
export function fuzzyFilter<T>(items: readonly T[], query: string, text: (item: T) => string): Ranked<T>[] {
  const out: (Ranked<T> & { order: number })[] = [];
  items.forEach((item, order) => {
    const found = fuzzyMatch(query, text(item));
    if (found) out.push({ item, order, ...found });
  });
  out.sort((a, b) => b.score - a.score || a.order - b.order);
  return out.map(({ order: _order, ...rest }) => rest);
}

/**
 * Splits `text` into plain and matched runs, for drawing the highlight
 * without building HTML from strings.
 */
export function highlightRuns(text: string, positions: readonly number[]): { text: string; hit: boolean }[] {
  const hits = new Set(positions);
  const runs: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const hit = hits.has(i);
    const last = runs[runs.length - 1];
    if (last && last.hit === hit) last.text += text[i];
    else runs.push({ text: text[i]!, hit });
  }
  return runs;
}
