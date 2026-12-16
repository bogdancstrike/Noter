/**
 * The library: every note saved on disk that Find in Notes can reach
 * without it being open — the notes under ~/Noter (any depth, within
 * reason) and the recent list.
 *
 * Each file is read and indexed once (`shared/search.ts` `buildIndex`)
 * and kept in memory keyed by path; the entry is rebuilt only when the
 * file's modification time or size changes, so a second search over the
 * same library reads nothing from disk but a `stat` per file.
 *
 * The walk is bounded (depth, file count, file size) so a home folder
 * full of other things cannot make a search slow; it skips hidden
 * folders, the templates folder (templates are not notes) and anything
 * that is not a `.noter.html` file.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fromHtml } from "../shared/serialize";
import { compileMask, type PathMask } from "../shared/glob";
import {
  buildIndex,
  docUnits,
  query,
  rowsOf,
  type LibrarySearchResult,
  type SearchIndex,
  type SearchOptions,
} from "../shared/search";
import type { NoterDoc } from "../shared/types";
import { fileInfo, ROOT_DIR } from "./files";
import { TEMPLATES_DIR } from "./usertemplates";

const MAX_DEPTH = 5;
const MAX_FILES = 2000;
/** A note bigger than this is mostly pictures; its words are not worth the read. */
const MAX_BYTES = 40 * 1024 * 1024;

interface Entry {
  mtime: number;
  size: number;
  doc: NoterDoc;
  index: SearchIndex;
}

const cache = new Map<string, Entry>();

/** Collects the `.noter.html` files under a folder, depth- and count-limited. */
export function walkNotes(root: string, skip: ReadonlySet<string>, out: Set<string>, depth = 0): void {
  if (depth > MAX_DEPTH || out.size >= MAX_FILES) return;
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return; // a folder we may not read, or one that is gone
  }
  for (const name of names) {
    if (name.startsWith(".") || name === "node_modules") continue;
    const full = join(root, name);
    if (skip.has(full)) continue;
    if (name.toLowerCase().endsWith(".noter.html")) {
      out.add(full);
      if (out.size >= MAX_FILES) return;
      continue;
    }
    try {
      if (statSync(full).isDirectory()) walkNotes(full, skip, out, depth + 1);
    } catch {
      /* a broken link */
    }
  }
}

/** Every note the library holds, as absolute paths. */
export function libraryFiles(): string[] {
  const found = new Set<string>();
  walkNotes(ROOT_DIR, new Set([TEMPLATES_DIR]), found);
  for (const path of fileInfo().recent) {
    if (path.toLowerCase().endsWith(".noter.html")) found.add(resolve(path));
  }
  return [...found];
}

/** The cached index for a file, read again only if the file changed. */
function entryFor(path: string): Entry | null {
  let stats;
  try {
    stats = statSync(path);
  } catch {
    cache.delete(path);
    return null;
  }
  const known = cache.get(path);
  if (known && known.mtime === stats.mtimeMs && known.size === stats.size) return known;
  if (stats.size > MAX_BYTES) return null;
  try {
    const doc = fromHtml(readFileSync(path, "utf8"));
    if (!doc) return null;
    const entry = { mtime: stats.mtimeMs, size: stats.size, doc, index: buildIndex(docUnits(doc)) };
    cache.set(path, entry);
    return entry;
  } catch {
    return null;
  }
}

/**
 * Searches the library. `exclude` names files the view already searched
 * because they are open (their unsaved state is the one that counts);
 * `mask` is Find in Notes' file mask (include/exclude globs, `shared/glob.ts`).
 */
export function searchLibrary(
  text: string,
  options: SearchOptions,
  exclude: string[],
  limit = 500,
  mask?: PathMask | null,
): LibrarySearchResult {
  const skip = new Set(exclude.map((path) => resolve(path)));
  const passes = compileMask(mask);
  const result: LibrarySearchResult = { rows: [], matchCount: 0, fileCount: 0, truncated: false };
  for (const path of libraryFiles()) {
    if (skip.has(path) || !passes(path)) continue;
    const entry = entryFor(path);
    if (!entry) continue;
    result.fileCount += 1;
    const found = query(entry.index, text, options, null, Math.max(0, limit - result.rows.length));
    if (found.error) return { ...result, error: found.error };
    result.matchCount += found.matchCount;
    result.truncated ||= found.truncated;
    result.rows.push(...rowsOf(entry.doc, found.hits, path, path));
  }
  return result;
}
