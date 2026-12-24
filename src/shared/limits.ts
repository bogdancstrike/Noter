/**
 * The window's limits on work whose size it does not choose (ADR-0002, rule 4), in one place.
 * The back end's own are in `native/src/limits.rs`.
 */

/** Milliseconds one search with a pattern may take; checked between two pieces of text. */
export const REGEX_MS = 250;
/** How deep links and emphasis may nest in Markdown before the rest is left as it was typed. */
export const MARKDOWN_DEPTH = 100;
/** Steps a comparison may take in all, a third of a second of them at most; past it what changed is found less finely, and said so (plugins/diff/arrays.ts). */
export const COMPARE_STEPS = 60_000_000;
/** How deep lists and objects may nest in JSON that the JSON tools lay out. */
export const JSON_DEPTH = 1_000;
