/**
 * The window's limits on work whose size it does not choose (ADR-0002, rule 4), in one place.
 * The back end's own are in `native/src/limits.rs`.
 */

/** Milliseconds one search with a pattern may take; checked between two pieces of text. */
export const REGEX_MS = 250;
/** How deep links and emphasis may nest in Markdown before the rest is left as it was typed. */
export const MARKDOWN_DEPTH = 100;
/** Cells (old pieces × new pieces) two unequal stretches may have and still be compared piece by piece. */
export const COMPARE_CELLS = 4_000_000;
