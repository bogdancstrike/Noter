/**
 * Arrow-key moves for the explorer tree and the document tabs: pure
 * functions over a list of rows, so the rules can be tested without a
 * window. The callers own the focus (roving tabindex: one row of the
 * tree, one tab, has `tabindex="0"`, the rest `-1`) and act on the move.
 *
 * The tree follows the WAI-ARIA tree view pattern:
 *   ↓ ↑        the next / previous visible row
 *   Home End   the first / last row
 *   →          a closed row opens; an open one steps to its first child
 *   ←          an open row closes; otherwise up to its parent
 */

/** What the tree needs to know of each visible row, in order. */
export interface TreeRowInfo {
  /** 1 for the top level (`aria-level`). */
  level: number;
  /** `true` open, `false` closed, `null` a leaf (no `aria-expanded`). */
  expanded: boolean | null;
}

/** What a key does: move the focus to a row, open or close the row in hand, or nothing. */
export type TreeMove = { focus: number } | { expand: true } | { collapse: true } | null;

/** The move `key` makes from row `at` (null: not a tree key, or nowhere to go). */
export function treeMove(key: string, rows: readonly TreeRowInfo[], at: number): TreeMove {
  const row = rows[at];
  if (!row) return null;
  const to = (index: number): TreeMove => (index >= 0 && index < rows.length && index !== at ? { focus: index } : null);
  switch (key) {
    case "ArrowDown":
      return to(at + 1);
    case "ArrowUp":
      return to(at - 1);
    case "Home":
      return to(0);
    case "End":
      return to(rows.length - 1);
    case "ArrowRight":
      if (row.expanded === false) return { expand: true };
      // Open: the first child, if the next row is one.
      if (row.expanded === true && (rows[at + 1]?.level ?? 0) > row.level) return to(at + 1);
      return null;
    case "ArrowLeft": {
      if (row.expanded === true) return { collapse: true };
      for (let index = at - 1; index >= 0; index -= 1) {
        if (rows[index]!.level < row.level) return to(index);
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * The tab a key moves to in a row of `count` tabs (← → wrap around,
 * Home End go to the ends), or null when the key is not one of those.
 */
export function tabMove(key: string, count: number, at: number): number | null {
  if (count < 1) return null;
  switch (key) {
    case "ArrowRight":
      return (at + 1) % count;
    case "ArrowLeft":
      return (at - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
