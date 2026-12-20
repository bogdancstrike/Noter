/**
 * Replace across notes' search in Rust (native/src/replace.rs): how many
 * matches each note file holds, read and searched on every core, so the
 * planner in script (`shared/replaceplan.ts`) reads only the files that
 * have some. A count of 0 is a promise that the planner would find none
 * there; `UNDECIDED` (a file the Rust side cannot be sure of) and any
 * other count send the file to the planner. Patterns the `regex` crate
 * would read otherwise than JavaScript (lookaround, backreferences, …)
 * are not counted here: the planner reads every file, as without the
 * module (NOTER_NATIVE=0, or a build without Rust).
 */
import { compileReplacer } from "../shared/replace";
import type { ReplaceSpec } from "../shared/replaceplan";
import { nativeFunction } from "./native";

/** A file the planner must read. */
export const UNDECIDED = 0xffffffff;

export interface CountTarget {
  path: string;
  markdown: boolean;
  /** Only these pages (none: the whole note). */
  pageIds?: string[] | null;
}

interface NativeQuery {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  includeLinks: boolean;
}

export function nativeQuery(spec: ReplaceSpec): NativeQuery {
  return {
    query: spec.query,
    // A missing option is off, as the planner reads it.
    caseSensitive: !!spec.options?.caseSensitive,
    wholeWord: !!spec.options?.wholeWord,
    regex: !!spec.options?.regex,
    includeLinks: !!spec.includeLinks,
  };
}

let forced: boolean | null = null;

/** For the tests: count natively (true), never (false), or as the app does (null). */
export function useNativeReplace(on: boolean | null): void {
  forced = on;
}

/**
 * Matches per file (in the order given). With `limit` (the planner's cap on matches), files
 * past the point where the ones before hold that many are not read
 * (`UNDECIDED`: the planner stops before them, or reads them itself).
 * Null with no native module, a query it does not search alike, or one
 * that does not compile (the planner reports why).
 */
export function nativeCounts(spec: ReplaceSpec, files: CountTarget[], limit?: number): Uint32Array | null {
  if (forced === false || !files.length) return null;
  const count = nativeFunction<(query: NativeQuery, files: { path: string; markdown: boolean; pageIds?: string[] | null }[], limit?: number) => Uint32Array | null>("replaceCountFiles");
  if (!count) return null;
  // A lone surrogate cannot cross into Rust as itself; an invalid pattern is the planner's to report.
  if (!spec.query.isWellFormed() || "error" in compileReplacer(spec.query, spec.options)) return null;
  // Node-API reads a missing list as "every page"; null is not a list to it.
  return count(
    nativeQuery(spec),
    files.map((file) => (file.pageIds ? { path: file.path, markdown: file.markdown, pageIds: file.pageIds } : { path: file.path, markdown: file.markdown })),
    limit,
  );
}
