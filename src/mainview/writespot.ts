/**
 * Write anywhere on the page: where a click on the sheet's blank space
 * (above the first block, between two, below the last) puts the caret.
 * DOM-free, so the rules are tested on plain numbers; editor.ts measures
 * the blocks and acts on the answer.
 *
 *   - An empty paragraph right there takes the caret: clicking about
 *     never piles up empty lines.
 *   - Between two text blocks (paragraph, heading, quote, list) the gap
 *     is a few pixels of the same flow of text: the nearer one takes the
 *     caret, at its end above the click or its start below it.
 *   - Next to anything else (code, a table, a diagram, a picture, a
 *     divider…), or past either end of the page, a new paragraph is
 *     made there: the way to write before a code block at the top of a
 *     page, or between two pictures.
 *   - Just below a last text block (within a line) is still that block.
 */

/** A top-level block as measured on screen. */
export interface SpotRow {
  id: string;
  kind: string;
  /** A paragraph with nothing typed in it. */
  empty: boolean;
  top: number;
  bottom: number;
}

export type Spot =
  | { focus: string; at: "start" | "end" }
  /** A new paragraph at this index of the page's blocks. */
  | { insertAt: number };

/** The kinds that are running text: clicking between two of them stays in the text. */
export const FLOW_KINDS: ReadonlySet<string> = new Set(["paragraph", "heading", "quote", "list"]);

/** How far below a last text block a click still means "the end of it". */
export const TAIL_SLACK = 28;

export function spotFor(rows: readonly SpotRow[], y: number): Spot {
  if (!rows.length) return { insertAt: 0 };
  // The gap the click is in: before the first block whose middle is below it.
  let gap = rows.findIndex((row) => (row.top + row.bottom) / 2 > y);
  if (gap === -1) gap = rows.length;
  const above = rows[gap - 1];
  const below = rows[gap];

  const emptyAbove = !!above && above.kind === "paragraph" && above.empty;
  const emptyBelow = !!below && below.kind === "paragraph" && below.empty;
  if (emptyAbove && emptyBelow) {
    return y - above!.bottom <= below!.top - y ? { focus: above!.id, at: "end" } : { focus: below!.id, at: "start" };
  }
  if (emptyAbove) return { focus: above!.id, at: "end" };
  if (emptyBelow) return { focus: below!.id, at: "start" };

  if (!below) {
    // Below the last block.
    if (FLOW_KINDS.has(above!.kind) && y - above!.bottom <= TAIL_SLACK) return { focus: above!.id, at: "end" };
    return { insertAt: rows.length };
  }
  if (!above) return { insertAt: 0 };
  if (FLOW_KINDS.has(above.kind) && FLOW_KINDS.has(below.kind)) {
    return y - above.bottom <= below.top - y ? { focus: above.id, at: "end" } : { focus: below.id, at: "start" };
  }
  return { insertAt: gap };
}
