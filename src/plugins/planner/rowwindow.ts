/**
 * Which rows of a long plan are drawn. A plan of 3,000 tasks shows some
 * thirty at a time, and only those (and a few either side, so scrolling
 * does not draw at every step) are in the page: docs/adr/0002. DOM-free.
 */

/** Rows drawn beyond those in view, above and below. */
export const SPARE = 12;

/** What is in view when the page has no size to ask for yet. */
const ASSUMED_HEIGHT = 800;

/** Rows `from` up to, not including, `to`. */
export type RowWindow = readonly [from: number, to: number];

/** The rows in view. */
export function rowsInView(scrollTop: number, height: number, rowHeight: number, total: number): RowWindow {
  const from = Math.max(0, Math.min(total, Math.floor(scrollTop / rowHeight)));
  return [from, Math.min(total, Math.ceil((Math.max(0, scrollTop) + (height || ASSUMED_HEIGHT)) / rowHeight))];
}

/** The rows to draw for those in view: what is drawn already, as long as it covers them. */
export function rowsToDraw(view: RowWindow, drawn: RowWindow | null, total: number): RowWindow {
  if (drawn && drawn[0] <= view[0] && drawn[1] >= view[1]) return drawn;
  return [Math.max(0, view[0] - SPARE), Math.min(total, view[1] + SPARE)];
}
